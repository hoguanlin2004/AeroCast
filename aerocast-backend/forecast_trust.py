"""
Forecast trust: calibrated ranges and exceedance chances for the 3-day forecast, and its record
per city (GET /api/forecast/reliability).

Uncertainty uses group-conditional (Mondrian) split-conformal prediction: for each horizon and
forecast band, the quantiles of (actual - forecast) on held-out 2026 data. The live record scores
each day's logged forecast against the median of that day's live readings.
"""

import json
import statistics
import threading
import time
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import numpy as np
from flask import Blueprint, jsonify

import db

LEVELS = np.arange(1, 100) / 100          # predictive quantiles at 1%, 2%, ..., 99%
LIVE_CACHE_SECONDS = 600
MIN_READINGS = 3                          # live readings a day needs before it can score a forecast
CATEGORY_EDGES = [50, 100, 150, 200, 300]

bp = Blueprint("forecast_trust", __name__)
_cfg = {"data_dir": None}
_cal = {"mtime": None, "data": None}
_rel = {"mtime": None, "data": None}
_eval = {"mtime": None, "data": None}
_live = {"at": 0.0, "data": None}
_lock = threading.Lock()


def init_app(app, *, data_dir, planet_pulse=None):
    _cfg["data_dir"] = Path(data_dir)
    if planet_pulse is not None:
        planet_pulse.add_listener(log_forecasts)
    app.register_blueprint(bp)


def _load(cache, name):
    path = _cfg["data_dir"] / name
    if not path.exists():
        return None
    mtime = path.stat().st_mtime
    if cache["mtime"] != mtime:
        cache.update(mtime=mtime, data=json.loads(path.read_text(encoding="utf-8")))
    return cache["data"]


def calibration():
    return _load(_cal, "forecast_calibration.json")


def reliability_table():
    return _load(_rel, "forecast_reliability.json")


def checked_coverage():
    """How often the 80% range contained the outcome on held-out 2026 weeks, per horizon."""
    ev = _load(_eval, "forecast_trust_eval.json")
    if ev is None:
        return None
    return [ev["horizons"][h]["coverage80"] for h in sorted(ev["horizons"])]


# Calibration (also used by build_forecast_trust.py)

def fit_bands(pred, resid, edges, min_rows=300):
    """Group residuals by forecast band and keep their quantiles; small bands merge downward."""
    pred, resid = np.asarray(pred, float), np.asarray(resid, float)
    bands = [[edges[i], edges[i + 1]] for i in range(len(edges) - 1)]
    merged = []
    for lo, hi in bands:
        n = int(((pred >= lo) & (pred < hi)).sum())
        if merged and (n < min_rows or merged[-1][2] < min_rows):
            merged[-1][1] = hi
            merged[-1][2] += n
        else:
            merged.append([lo, hi, n])
    while len(merged) > 1 and merged[-1][2] < min_rows:   # a thin top band joins the one below
        lo, hi, n = merged.pop()
        merged[-1][1] = hi
        merged[-1][2] += n
    centers, q = [], []
    for lo, hi, _ in merged:
        sel = (pred >= lo) & (pred < hi)
        # centre on where the forecasts actually sit in the band, not its midpoint
        centers.append(round(float(np.median(pred[sel])), 2))
        q.append([round(float(v), 2) for v in np.quantile(resid[sel], LEVELS)])
    return {"edges": [b[0] for b in merged] + [merged[-1][1]], "centers": centers, "q": q,
            "rows": [b[2] for b in merged]}


def quantiles_for(band, pred):
    """Predictive quantiles (at LEVELS) for one forecast value, from one horizon's bands."""
    c = band["centers"]
    q = band["q"]
    if pred <= c[0]:
        r = np.asarray(q[0])
    elif pred >= c[-1]:
        r = np.asarray(q[-1])
    else:
        i = int(np.searchsorted(c, pred)) - 1
        w = (pred - c[i]) / (c[i + 1] - c[i])
        r = (1 - w) * np.asarray(q[i]) + w * np.asarray(q[i + 1])
    return np.maximum.accumulate(np.clip(pred + r, 0, 500))


def chance_above(qs, threshold):
    """P(actual > threshold) from predictive quantiles at LEVELS (linear between quantiles)."""
    qs = np.asarray(qs, float)
    if threshold < qs[0]:
        return float(1 - LEVELS[0] / 2)
    if threshold >= qs[-1]:
        return float((1 - LEVELS[-1]) / 2)
    cdf = float(np.interp(threshold, qs, LEVELS))
    return 1.0 - cdf


def forecast_uncertainty(h, pred):
    """What /api/forecast adds to each day: an 80% range and the quantiles (for any threshold)."""
    cal = calibration()
    if cal is None or str(h) not in cal["horizons"]:
        return None
    qs = quantiles_for(cal["horizons"][str(h)], float(pred))
    return {"range80": [round(float(qs[9]), 1), round(float(qs[89]), 1)],
            "quantiles": [round(float(v), 1) for v in qs]}


def reliability_for(city_key):
    """Trust details for /api/forecast: city test record, all-city figures and live record."""
    table = reliability_table()
    if table is None:
        return None
    live = live_record()
    return {
        "city": table["cities"].get(city_key) if city_key else None,
        "overall": table["overall"]["horizons"]["1"],
        "period": table["period"],
        "live": (live or {}).get("cities", {}).get(city_key) if city_key else None,
        "live_overall": None if not live else {k: live[k] for k in ("since", "days", "forecasts", "mae", "category_acc")},
    }


# Live record: forecasts logged after each refresh, scored the day after.

def log_forecasts(readings):
    rows = []
    for r in readings:
        if not isinstance(r.get("tom"), (int, float)):
            continue
        try:
            day = date.fromisoformat((r.get("lt") or r["t"])[:10])
            issued = datetime.fromisoformat(r["t"].replace("Z", "+00:00")).astimezone(timezone.utc).replace(tzinfo=None)
        except (KeyError, ValueError):
            continue
        rows.append((r["k"], day + timedelta(days=1), float(r["tom"]), issued))
    db.save_forecast_log(rows)
    with _lock:
        _live["at"] = 0.0


def _category(v):
    return int(np.digitize(v, CATEGORY_EDGES, right=True))


def live_record():
    """Score logged forecasts whose day is over (cached)."""
    with _lock:
        if time.time() - _live["at"] < LIVE_CACHE_SECONDS:
            return _live["data"]
    today = datetime.now(timezone.utc).date()
    since = today - timedelta(days=60)
    values = defaultdict(list)
    for key, day, aqi in db.league_readings_since(since - timedelta(days=1)):
        values[(key, day)].append(aqi)
    medians = {k: statistics.median(v) for k, v in values.items() if len(v) >= MIN_READINGS}
    scored = []
    for key, day, predicted in db.forecast_log_since(since):
        actual = medians.get((key, day))
        if day >= today or actual is None:
            continue
        scored.append((key, day, predicted, actual, medians.get((key, day - timedelta(days=1)))))
    data = None
    if scored:
        err = [abs(p - a) for _, _, p, a, _ in scored]
        pers = [(abs(prev - a), abs(p - a)) for _, _, p, a, prev in scored if prev is not None]
        by_city = defaultdict(list)
        for key, _, p, a, _ in scored:
            by_city[key].append(abs(p - a))
        data = {
            "since": min(s[1] for s in scored).isoformat(), "days": len({s[1] for s in scored}),
            "forecasts": len(scored), "mae": round(sum(err) / len(err), 2),
            "category_acc": round(sum(_category(p) == _category(a) for _, _, p, a, _ in scored) / len(scored), 4),
            "persistence_mae": round(sum(x[0] for x in pers) / len(pers), 2) if pers else None,
            "model_mae_same_days": round(sum(x[1] for x in pers) / len(pers), 2) if pers else None,
            "cities": {k: {"n": len(v), "mae": round(sum(v) / len(v), 2)} for k, v in by_city.items()},
        }
    with _lock:
        _live.update(at=time.time(), data=data)
    return data


@bp.route("/api/forecast/reliability", methods=["GET"])
def reliability():
    table = reliability_table()
    if table is None:
        return jsonify({"error": "The reliability table hasn't been built yet. Run build_forecast_trust.py."}), 501
    return jsonify({"method": table["method"], "period": table["period"], "overall": table["overall"],
                    "cities": table["cities"], "live": live_record()})
