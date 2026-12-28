"""
Policy Lab: did a measure (a low-emission zone, a traffic ban, a lockdown...) change a city's air
once the weather is accounted for?

Method: a weather-normalised counterfactual ("deweathering", Grange et al., 2018). A Random
Forest learns the pollutant from weather, season, weekday and trend before the measure, then
predicts the measure period from the weather that actually happened (effect = actual - expected).
A block-bootstrap interval and in-time placebos (same-length periods before the measure) decide
the verdict. The result shows association with the measure's timing, not proof.

Data: data/policy_index.json and data/policy_daily.npy (build_policy_data.py). The .npy is a copy
of WAQI's daily data, so it is git-ignored and never served.
"""

import json
import threading
from collections import OrderedDict
from datetime import date, timedelta
from pathlib import Path

import numpy as np
from flask import Blueprint, jsonify, request
from sklearn.ensemble import RandomForestRegressor
from sklearn.impute import SimpleImputer
from sklearn.metrics import mean_absolute_error, r2_score
from sklearn.pipeline import make_pipeline

TRAIN_DAYS = 730
MIN_TRAIN_DAYS = 180          # rows with data needed to learn a city's normal
MIN_EFFECT_DAYS = 7
DEFAULT_WINDOW = 90           # days analysed when no end date is given
MAX_WINDOW = 366
MIN_WEATHER_SHARE = 0.7       # a weather measure is used if reported on 70% of the training days
N_PLACEBOS = 20               # with 20, "larger than every placebo" happens by chance about 1 time in 21
CLEAR_P = 0.05                # "clear": larger than (about) every placebo
POSSIBLE_P = 0.15
MIN_PLACEBOS_CLEAR = 15
BOOTSTRAP = 1000
BLOCK = 7
CACHE_SIZE = 64
LIST_MIN_DAYS = 365  # same as build_policy_data.MIN_POLLUTANT_DAYS

POLLUTANT_LABELS = {
    "no2": "NO₂ (traffic, combustion)", "pm25": "PM2.5 (smoke, burning, industry)",
    "pm10": "PM10 (dust, construction)", "o3": "Ozone (sunlit smog)", "so2": "SO₂ (industry, ships, coal)",
    "co": "CO (traffic, burning)", "aqi": "Overall AQI",
}
EXAMPLES = [
    {"label": "Paris, COVID-19 lockdown", "city": "FR|Paris", "pollutant": "no2", "start": "2020-03-17", "end": "2020-05-10"},
    {"label": "Delhi, COVID-19 lockdown", "city": "IN|Delhi", "pollutant": "no2", "start": "2020-03-25", "end": "2020-05-31"},
    {"label": "Madrid, COVID-19 lockdown", "city": "ES|Madrid", "pollutant": "no2", "start": "2020-03-14", "end": "2020-05-03"},
    {"label": "London, COVID-19 lockdown", "city": "GB|London", "pollutant": "no2", "start": "2020-03-23", "end": "2020-05-12"},
    {"label": "Milan, COVID-19 lockdown", "city": "IT|Milan", "pollutant": "no2", "start": "2020-03-09", "end": "2020-05-03"},
    {"label": "Wuhan, COVID-19 lockdown", "city": "CN|Wuhan", "pollutant": "no2", "start": "2020-01-23", "end": "2020-04-08"},
]

bp = Blueprint("policy_lab", __name__)
_cfg = {"data_dir": None}
_data = {"index": None, "array": None, "by_key": {}, "short_history": None}
_cache = OrderedDict()
_lock = threading.Lock()


class PolicyError(ValueError):
    """A request the evaluator cannot answer (the message is shown to the user)."""


def init_app(app, *, data_dir):
    _cfg["data_dir"] = Path(data_dir)
    app.register_blueprint(bp)


def _index():
    if _data["index"] is None:
        path = _cfg["data_dir"] / "policy_index.json"
        if not path.exists():
            return None
        _data["index"] = json.loads(path.read_text(encoding="utf-8"))
        _data["by_key"] = {c["k"]: i for i, c in enumerate(_data["index"]["cities"])}
    return _data["index"]


def _array():
    if _data["array"] is None:
        path = _cfg["data_dir"] / "policy_daily.npy"
        if not path.exists():
            return None
        _data["array"] = np.load(path, mmap_mode="r")   # read only the rows a request needs
    return _data["array"]


def _short_history(idx):
    """Countries where no city has a year of data yet (listed on the page with no cities)."""
    if _data["short_history"] is None:
        listed = {c["c"] for c in idx["cities"] if idx["coverage"][c["k"]]["pollutants"]}
        unlisted = {}
        for c in idx["cities"]:
            if c["c"] not in listed:
                unlisted.setdefault(c["c"], []).append(c["k"])
        arr = _array()
        cols = [idx["measures"].index(p) for p in idx["pollutants"]]
        out = []
        for country, keys in sorted(unlisted.items()):
            days = 0
            if arr is not None:
                for key in keys:
                    rows = np.asarray(arr[_data["by_key"][key]][:, cols], dtype=np.float32)
                    days = max(days, int((~np.isnan(rows)).sum(axis=0).max()))
            out.append({"c": country, "cities": len(keys), "days": days})
        _data["short_history"] = out
    return _data["short_history"]


def status():
    idx = _index()
    return {"index_built": idx is not None, "data_available": (_cfg["data_dir"] / "policy_daily.npy").exists()}


# Analysis

def _features(rows, days, weather_cols):
    """Weather (columns chosen for this city), season, weekday and trend for the given day numbers."""
    doy = np.array([(d.timetuple().tm_yday - 1) / 365.25 for d in days])
    wd = np.array([d.weekday() for d in days], dtype=float)
    t = np.array([d.toordinal() for d in days], dtype=float) / 365.25
    return np.column_stack([rows[:, weather_cols], np.sin(2 * np.pi * doy), np.cos(2 * np.pi * doy), wd, t])


def _model(n_trees, seed=42, oob=False):
    # keep_empty_features: an all-missing measure stays a column, so the columns always match.
    return make_pipeline(SimpleImputer(strategy="median", keep_empty_features=True),
                         RandomForestRegressor(n_estimators=n_trees, min_samples_leaf=3, max_features=0.6,
                                               oob_score=oob, n_jobs=-1, random_state=seed))


def _window_effect(series, first_day, train_from, train_to, eff_from, eff_to, weather_cols, n_trees, oob=False):
    """Train on [train_from, train_to] and predict [eff_from, eff_to] (inclusive day numbers).
    Returns (model, train mask info, effect arrays) or None when there is too little data."""
    y_col = series.shape[1] - 1
    tr = np.arange(max(train_from, 0), train_to + 1)
    ev = np.arange(eff_from, min(eff_to, series.shape[0] - 1) + 1)
    tr = tr[~np.isnan(series[tr, y_col])]
    ev = ev[~np.isnan(series[ev, y_col])]
    if len(tr) < MIN_TRAIN_DAYS or len(ev) < MIN_EFFECT_DAYS:
        return None
    to_days = lambda idx: [first_day + timedelta(days=int(i)) for i in idx]  # noqa: E731
    X_tr = _features(series[tr], to_days(tr), weather_cols)
    X_ev = _features(series[ev], to_days(ev), weather_cols)
    model = _model(n_trees, oob=oob).fit(X_tr, series[tr, y_col])
    expected = model.predict(X_ev)
    return model, tr, ev, X_tr, series[tr, y_col], series[ev, y_col], expected


def _block_bootstrap_ci(diff, rng):
    n = len(diff)
    starts_max = max(1, n - BLOCK + 1)
    means = np.empty(BOOTSTRAP)
    for b in range(BOOTSTRAP):
        idx = np.concatenate([np.arange(s, s + BLOCK) for s in rng.integers(0, starts_max, size=n // BLOCK + 1)])[:n]
        means[b] = diff[np.clip(idx, 0, n - 1)].mean()
    return np.percentile(means, [2.5, 97.5])


def evaluate(city_key, pollutant, start, end=None, train_days=TRAIN_DAYS):
    idx, arr = _index(), _array()
    if idx is None or arr is None:
        raise PolicyError("The Policy Lab data isn't on this server. Run build_policy_data.py.")
    if pollutant not in idx["pollutants"]:
        raise PolicyError(f"Unknown pollutant. Choose one of: {', '.join(idx['pollutants'])}.")
    ci = _data["by_key"].get(city_key)
    if ci is None:
        raise PolicyError("Unknown city. Pick one from the list.")
    first_day = date.fromisoformat(idx["first_day"])
    last_day = first_day + timedelta(days=idx["n_days"] - 1)
    start_d = date.fromisoformat(start)
    if start_d > last_day - timedelta(days=MIN_EFFECT_DAYS):
        raise PolicyError(f"The data runs to {last_day:%d %b %Y}, so the measure must start at least "
                          f"{MIN_EFFECT_DAYS} days before then.")
    if start_d < first_day + timedelta(days=MIN_TRAIN_DAYS):
        raise PolicyError(f"The data starts on {first_day:%d %b %Y}. Choose a start at least {MIN_TRAIN_DAYS} days "
                          "later, so the model has a normal period to learn from.")
    end_d = date.fromisoformat(end) if end else min(start_d + timedelta(days=DEFAULT_WINDOW - 1), last_day)
    if end_d < start_d:
        raise PolicyError("The end date is before the start date.")
    if (end_d - start_d).days + 1 > MAX_WINDOW:
        raise PolicyError(f"Analyse at most {MAX_WINDOW} days at a time.")
    end_d = min(end_d, last_day)

    measures = idx["measures"]
    rows = np.asarray(arr[ci], dtype=np.float32)                    # this city only: [day, measure]
    s, e = (start_d - first_day).days, (end_d - first_day).days
    tr_from = s - train_days
    train_slice = rows[max(tr_from, 0):s]
    # Weather coverage is judged on training days that have the pollutant.
    has_target = train_slice[~np.isnan(train_slice[:, measures.index(pollutant)])]
    weather_cols = [measures.index(w) for w in idx["weather"]
                    if len(has_target) and np.mean(~np.isnan(has_target[:, measures.index(w)])) >= MIN_WEATHER_SHARE]
    if len(weather_cols) < 2:
        raise PolicyError("There isn't enough weather data for this city before that date to separate weather from "
                          "the measure. Try a later date or another city.")
    series = np.column_stack([rows, rows[:, measures.index(pollutant)]])   # last column = the target

    main = _window_effect(series, first_day, tr_from, s - 1, s, e, weather_cols, 200, oob=True)
    if main is None:
        raise PolicyError(f"Not enough {pollutant.upper()} readings: the model needs at least {MIN_TRAIN_DAYS} days "
                          f"in the {train_days // 365} years before the start, and {MIN_EFFECT_DAYS} during the period.")
    model, tr, ev, X_tr, y_tr, actual, expected = main

    # r2 is out-of-bag; holdout_r2 trains on the first 80% and predicts the last 20% as a block.
    cut = int(len(tr) * 0.8)
    check = _model(100).fit(X_tr[:cut], y_tr[:cut]).predict(X_tr[cut:])
    fit = {"r2": round(float(model[-1].oob_score_), 3),
           "holdout_r2": round(float(r2_score(y_tr[cut:], check)), 3),
           "mae": round(float(mean_absolute_error(y_tr, model[-1].oob_prediction_)), 2),
           "train_days": int(len(tr)), "train_from": str(first_day + timedelta(days=int(tr[0]))),
           "train_to": str(first_day + timedelta(days=int(tr[-1]))),
           "weather": [measures[c] for c in weather_cols]}

    diff = actual - expected
    base = float(expected.mean())
    effect = float(diff.mean())
    pct = effect / base if base > 0 else 0.0
    lo, hi = _block_bootstrap_ci(diff, np.random.default_rng(42))

    # In-time placebos: same-length periods before the measure, each judged by a model trained before it.
    length = e - s + 1
    step = max(14, length // 2)
    placebo = []
    k = 1
    while len(placebo) < N_PLACEBOS and k <= 40:
        p_start = s - length - (k - 1) * step
        k += 1
        if p_start - MIN_TRAIN_DAYS < 0:
            break
        r = _window_effect(series, first_day, p_start - train_days, p_start - 1, p_start, p_start + length - 1,
                           weather_cols, 100)
        if r is None:
            continue
        _, _, _, _, _, p_actual, p_expected = r
        if p_expected.mean() > 0:
            placebo.append(float((p_actual - p_expected).mean() / p_expected.mean()))
    p_value = (1 + sum(abs(x) >= abs(pct) for x in placebo)) / (len(placebo) + 1) if placebo else None

    # Placebos, not the bootstrap interval, decide the verdict: they also show model drift.
    excludes_zero = lo > 0 or hi < 0
    direction = "decrease" if effect < 0 else "increase"
    if excludes_zero and p_value is not None and len(placebo) >= MIN_PLACEBOS_CLEAR and p_value <= max(CLEAR_P, 1 / (len(placebo) + 1)):
        verdict = ("clear", f"Clear {direction}")
    elif excludes_zero and p_value is not None and p_value <= POSSIBLE_P:
        verdict = ("possible", f"Possible {direction}")
    else:
        verdict = ("none", "No clear change")

    # Weekly averages for the chart: the last 26 training weeks and the measure period.
    oob = model[-1].oob_prediction_
    show_from = max(int(tr[0]), s - 182)
    day_vals = {int(d): (float(a), float(x)) for d, a, x in zip(tr, y_tr, oob) if d >= show_from}
    day_vals.update({int(d): (float(a), float(x)) for d, a, x in zip(ev, actual, expected)})
    weeks = {}
    for d, (a, x) in day_vals.items():
        day = first_day + timedelta(days=d)
        monday = day - timedelta(days=day.weekday())
        weeks.setdefault(monday, []).append((a, x))
    chart = [{"week": str(w), "actual": round(float(np.mean([v[0] for v in vals])), 1),
              "expected": round(float(np.mean([v[1] for v in vals])), 1)}
             for w, vals in sorted(weeks.items()) if len(vals) >= 3]

    city = idx["cities"][ci]
    return {
        "city": {"k": city["k"], "n": city["n"], "c": city["c"]},
        "pollutant": pollutant, "pollutant_label": POLLUTANT_LABELS.get(pollutant, pollutant),
        "scale": "US EPA AQI sub-index (WAQI's scale)",
        "period": {"start": str(start_d), "end": str(end_d), "days_with_data": int(len(ev))},
        "actual_mean": round(float(actual.mean()), 1), "expected_mean": round(base, 1),
        "effect": {"abs": round(effect, 1), "pct": round(pct, 3),
                   "ci_abs": [round(float(lo), 1), round(float(hi), 1)],
                   "ci_pct": [round(float(lo) / base, 3), round(float(hi) / base, 3)] if base > 0 else None},
        "placebo": {"n": len(placebo), "pct": [round(x, 3) for x in placebo],
                    "range_pct": [round(min(placebo), 3), round(max(placebo), 3)] if placebo else None,
                    "p_value": round(p_value, 3) if p_value is not None else None},
        "verdict": {"code": verdict[0], "label": verdict[1]},
        "fit": fit, "chart": chart,
        "method": "Random Forest weather-normalised counterfactual with in-time placebo tests (policy_lab.py).",
    }


def evaluate_cached(city_key, pollutant, start, end=None):
    key = (city_key, pollutant, start, end or "")
    with _lock:
        if key in _cache:
            _cache.move_to_end(key)
            return _cache[key]
    result = evaluate(city_key, pollutant, start, end)
    with _lock:
        _cache[key] = result
        while len(_cache) > CACHE_SIZE:
            _cache.popitem(last=False)
    return result


# Endpoints

@bp.route("/api/policy/cities", methods=["GET"])
def cities():
    idx = _index()
    if idx is None:
        return jsonify({"error": "The Policy Lab hasn't been built yet. Run build_policy_data.py."}), 501
    listed = [{"k": c["k"], "n": c["n"], "c": c["c"],
               "pollutants": {p: v[:2] for p, v in idx["coverage"][c["k"]]["pollutants"].items()}}
              for c in idx["cities"] if idx["coverage"][c["k"]]["pollutants"]]
    keys = {c["k"] for c in listed}
    validation = None
    vpath = _cfg["data_dir"] / "policy_validation.json"
    if vpath.exists():
        v = json.loads(vpath.read_text(encoding="utf-8"))
        validation = {**v["summary"], "lockdowns_detail": v["lockdowns"]}
    return jsonify({
        "validation": validation,
        "available": _array() is not None,
        "first_day": idx["first_day"],
        "last_day": str(date.fromisoformat(idx["first_day"]) + timedelta(days=idx["n_days"] - 1)),
        "pollutants": {p: POLLUTANT_LABELS[p] for p in idx["pollutants"]},
        "cities": listed,
        # countries with less than a year of data in every city
        "short_history": _short_history(idx),
        "min_days": LIST_MIN_DAYS,
        "examples": [x for x in EXAMPLES if x["city"] in keys],
    })


@bp.route("/api/policy/evaluate", methods=["GET"])
def evaluate_endpoint():
    a = request.args
    city, pollutant, start, end = a.get("city", ""), a.get("pollutant", "no2"), a.get("start", ""), a.get("end") or None
    try:
        date.fromisoformat(start)
        if end:
            date.fromisoformat(end)
    except ValueError:
        return jsonify({"error": "Give dates as YYYY-MM-DD."}), 400
    try:
        return jsonify(evaluate_cached(city, pollutant, start, end))
    except PolicyError as exc:
        return jsonify({"error": str(exc)}), 422
