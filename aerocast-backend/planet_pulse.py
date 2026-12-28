"""
Planet Pulse, the 3D globe on the Dashboard.

GET /api/pulse/timelapse: weekly average AQI per city, 2015-2026 (build_planet_pulse.py).
GET /api/pulse/live: the latest WAQI reading for each globe city, with tomorrow's forecast.

Live readings are refreshed in a background thread every REFRESH_MINUTES and cached in
data/pulse_live_cache.json. Distant or stale stations are skipped.
"""

import base64
import gzip
import json
import math
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
import requests
from flask import Blueprint, Response, jsonify, request

import forecast_data as fd

REFRESH_MINUTES = 60
WORKERS = 6  # calls in flight at once
PAUSE_SECONDS = 0.25      # pause after each call, per worker
MAX_STATION_KM = 60
MAX_AGE_HOURS = 30
CACHE_MAX_AGE_HOURS = 12  # an older cache file is ignored

bp = Blueprint("planet_pulse", __name__)
_cfg = {"data_dir": None, "token": "", "forecast": None}
_listeners = []  # called after each completed pass (Air League)
_timelapse = {"mtime": None, "raw": None, "gz": None}
_lock = threading.Lock()
_state = {"cities": {}, "updated": None, "running": False, "done": 0, "total": 0, "error": None}
_started = False
_session = requests.Session()


def init_app(app, *, data_dir, waqi_token, forecast):
    """Register the endpoints. `forecast` is app.py's loaded forecast bundle (or None)."""
    _cfg.update(data_dir=Path(data_dir), token=waqi_token, forecast=forecast)
    app.register_blueprint(bp)


def add_listener(fn):
    """Call fn(readings) after every completed live pass; readings are the public city dicts."""
    _listeners.append(fn)


def live_snapshot():
    """Latest live readings, starting the refresh if needed (None if live data is off)."""
    if not _cfg["token"] or not _timelapse_path().exists():
        return None
    _ensure_started()
    with _lock:
        return {"status": "ready" if _state["updated"] else "warming", "updated": _state["updated"],
                "refreshing": _state["running"], "cities": list(_state["cities"].values())}


def status():
    """Short summary for /api/health."""
    path = _cfg["data_dir"] / "planet_pulse.json" if _cfg["data_dir"] else None
    with _lock:
        return {"timelapse_built": bool(path and path.exists()), "live_updated": _state["updated"],
                "live_cities": len(_state["cities"]), "refreshing": _state["running"]}


def _error(message, status_code):
    return jsonify({"error": message}), status_code


def _timelapse_path():
    return _cfg["data_dir"] / "planet_pulse.json"


def _cache_path():
    return _cfg["data_dir"] / "pulse_live_cache.json"


# GET /api/pulse/timelapse

@bp.route("/api/pulse/timelapse", methods=["GET"])
def timelapse():
    path = _timelapse_path()
    if not path.exists():
        return _error("The Planet Pulse time-lapse hasn't been built yet. Run build_planet_pulse.py.", 501)
    mtime = path.stat().st_mtime
    if _timelapse["mtime"] != mtime:  # re-read only when the file changes
        raw = path.read_bytes()
        _timelapse.update(mtime=mtime, raw=raw, gz=gzip.compress(raw, 6))
    use_gzip = "gzip" in (request.headers.get("Accept-Encoding") or "").lower()
    resp = Response(_timelapse["gz"] if use_gzip else _timelapse["raw"], mimetype="application/json")
    if use_gzip:
        resp.headers["Content-Encoding"] = "gzip"
    resp.headers["Vary"] = "Accept-Encoding"
    resp.headers["Cache-Control"] = "public, max-age=3600"
    return resp


# GET /api/pulse/live

@bp.route("/api/pulse/live", methods=["GET"])
def live():
    if not _cfg["token"]:
        return _error("Live readings aren't configured yet. Set WAQI_TOKEN in your environment.", 501)
    if not _timelapse_path().exists():
        return _error("Run build_planet_pulse.py first: the globe's city list comes from it.", 501)
    _ensure_started()
    fc = _cfg["forecast"]
    with _lock:
        body = {
            "status": "ready" if _state["updated"] else "warming",
            "refreshing": _state["running"],
            "updated": _state["updated"],
            "progress": {"done": _state["done"], "total": _state["total"]},
            "cities": list(_state["cities"].values()),
            "error": _state["error"],
        }
    body["refresh_minutes"] = REFRESH_MINUTES
    body["forecast"] = None if fc is None else {
        "model": fc["label"], "days_ahead": 1, "typical_error": fc["typical_error"].get(1)}
    return jsonify(body)


# Background refresh

def _ensure_started():
    global _started
    with _lock:
        if _started:
            return
        _started = True
    threading.Thread(target=_loop, name="planet-pulse-refresh", daemon=True).start()


def _load_cities():
    data = json.loads(_timelapse_path().read_text(encoding="utf-8"))
    return [{"k": c["k"], "lat": c["lat"], "lon": c["lon"]} for c in data["cities"]]


def _loop():
    cities = _load_cities()
    while True:
        age = _load_cache()
        if age is not None and age < REFRESH_MINUTES * 60:
            time.sleep(REFRESH_MINUTES * 60 - age)  # fresh enough (maybe refreshed by another process)
            continue
        try:
            _refresh_once(cities)
        except Exception:  # never let one bad pass kill the thread
            with _lock:
                _state.update(running=False, error="The last live refresh failed. It will be retried.")
        time.sleep(REFRESH_MINUTES * 60)


def _refresh_once(cities):
    with _lock:
        _state.update(running=True, done=0, total=len(cities), error=None)
    results = []
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        for future in as_completed([pool.submit(_fetch_city, c) for c in cities]):
            r = future.result()  # results are handled in this thread only
            if r is not None:
                results.append(r)
                with _lock:
                    new_city = r["k"] not in _state["cities"]
                if new_city:
                    # First pass shows cities as they arrive; later ones swap the set at the end.
                    _add_forecasts([r])
            with _lock:
                _state["done"] += 1
                if r is not None and r["k"] not in _state["cities"]:
                    _state["cities"][r["k"]] = _public(r)
    _add_forecasts(results)  # one batch for the whole pass
    updated = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    fresh = {r["k"]: _public(r) for r in results}
    with _lock:
        if fresh:
            _state.update(cities=fresh, updated=updated, error=None)
        else:
            _state["error"] = "No live readings came back from WAQI. It will be retried."
        _state["running"] = False
    if fresh:
        _save_cache(fresh, updated)
        for fn in _listeners:
            try:
                fn(list(fresh.values()))
            except Exception:  # a listener's problem must never stop the refresh loop
                pass


def _fetch_city(city):
    """The latest usable WAQI reading near a city, or None."""
    try:
        res = _session.get(f"https://api.waqi.info/feed/geo:{city['lat']};{city['lon']}/",
                           params={"token": _cfg["token"]}, timeout=10)
        payload = res.json()
    except (requests.RequestException, ValueError):
        return None
    finally:
        time.sleep(PAUSE_SECONDS)
    data = payload.get("data") if isinstance(payload, dict) and payload.get("status") == "ok" else None
    if not isinstance(data, dict):
        return None
    try:
        aqi = float(data.get("aqi"))  # stations without a current reading report "-"
    except (TypeError, ValueError):
        return None
    station = data.get("city") or {}
    geo = station.get("geo") or []
    if len(geo) == 2 and _km(city["lat"], city["lon"], float(geo[0]), float(geo[1])) > MAX_STATION_KM:
        return None
    when = _parse_time((data.get("time") or {}).get("iso"))
    if when is None or (datetime.now(timezone.utc) - when).total_seconds() > MAX_AGE_HOURS * 3600:
        return None
    # Drop faulty sensors before forecasting; WAQI's own "aqi" already ignores them.
    iaqi = fd.plausible_iaqi({k: v.get("v") for k, v in (data.get("iaqi") or {}).items()
                              if k in fd.LIVE_KEYS and isinstance(v, dict)})
    local = (data.get("time") or {}).get("iso")
    return {
        "k": city["k"], "aqi": int(round(max(0.0, aqi))), "dom": data.get("dominentpol") or None,
        "t": when.strftime("%Y-%m-%dT%H:%M:%SZ"), "lt": local, "st": station.get("name"), "uid": data.get("idx"),
        "_iaqi": iaqi, "_local": local,
    }


def _add_forecasts(results):
    """Tomorrow's AQI for every reading, predicted in one batch."""
    fc = _cfg["forecast"]
    usable = [r for r in results if any(isinstance(r["_iaqi"].get(k), (int, float)) for k in fd.POLLUTANTS)]
    if fc is None or not usable:
        return
    rows = pd.concat(
        [fd.live_feature_row(r["_iaqi"], pd.Timestamp(r["_local"]), fc["city_means"].get(r["k"])) for r in usable],
        ignore_index=True,
    )
    pred = fc["models"][1].predict(rows)
    if fc["target_mode"] == "change":
        pred = pred + rows["aqi"].to_numpy()
    import forecast_trust  # local import: forecast_trust imports this module
    for r, value in zip(usable, np.clip(pred, 0, 500)):
        r["tom"] = int(round(float(value)))
        u = forecast_trust.forecast_uncertainty(1, float(value))
        if u:
            r["tr"] = [int(round(x)) for x in u["range80"]]        # tomorrow's calibrated 80% range


def _public(r):
    return {k: v for k, v in r.items() if not k.startswith("_")}


def _save_cache(cities, updated):
    path = _cache_path()
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps({"updated": updated, "saved": time.time(), "cities": list(cities.values())}))
    tmp.replace(path)


def _load_cache():
    """Load the cache file into memory; return its age in seconds, or None if missing or too old."""
    try:
        data = json.loads(_cache_path().read_text())
        age = time.time() - float(data["saved"])
    except (OSError, ValueError, KeyError, TypeError):
        return None
    if age > CACHE_MAX_AGE_HOURS * 3600:
        return None
    with _lock:
        if data.get("updated") != _state["updated"]:
            _state.update(cities={c["k"]: c for c in data.get("cities", [])}, updated=data.get("updated"))
    return age


def _parse_time(iso):
    try:
        t = datetime.fromisoformat(iso)
    except (TypeError, ValueError):
        return None
    return (t if t.tzinfo else t.replace(tzinfo=timezone.utc)).astimezone(timezone.utc)


def _km(lat1, lon1, lat2, lon2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 12742 * math.asin(math.sqrt(a))


def decode_values(summary):
    """The time-lapse matrix as AQI values (NaN = no data), for tests and notebooks."""
    raw = np.frombuffer(base64.b64decode(summary["values"]), dtype=np.uint8).astype(float)
    mat = raw.reshape(len(summary["cities"]), summary["n_weeks"])
    return np.where(mat == 0, np.nan, (mat - 1) * 2)
