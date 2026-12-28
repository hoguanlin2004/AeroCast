"""
Air League: each city plays against its own expected AQI every day (shown on the Home page).

Past seasons come from data/air_league.json (build_air_league.py, which documents the rules).
The live season is the current month, built from the readings stored after each Planet Pulse
refresh. A day counts once it is over and has at least MIN_READINGS readings.
"""

import json
import statistics
import threading
import time
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from pathlib import Path

from flask import Blueprint, jsonify, request

import db
import planet_pulse

MIN_READINGS = 3  # readings needed for a day to count
MIN_LIVE_CITIES = 50      # a day counts for the live season once this many cities have a result
LIVE_CACHE_SECONDS = 600  # the live season's table is recomputed at most this often

bp = Blueprint("air_league", __name__)
_cfg = {"data_dir": None}
_data = {"mtime": None, "league": None, "by_id": {}, "index": {}}
_live = {"at": 0.0, "season": None}
_lock = threading.Lock()


def init_app(app, *, data_dir):
    _cfg["data_dir"] = Path(data_dir)
    planet_pulse.add_listener(_record_readings)
    app.register_blueprint(bp)


def status():
    league = _league()
    live = _live_season() if league else None
    return {"built": league is not None, "seasons": len(league["seasons"]) if league else 0,
            "live_season_days": live["days"] if live else 0}


def _error(message, code):
    return jsonify({"error": message}), code


def _league():
    path = _cfg["data_dir"] / "air_league.json"
    if not path.exists():
        return None
    mtime = path.stat().st_mtime
    if _data["mtime"] != mtime:  # re-read only when the file changes
        league = json.loads(path.read_text(encoding="utf-8"))
        _data.update(mtime=mtime, league=league, by_id={s["id"]: s for s in league["seasons"]},
                     index={c["k"]: i for i, c in enumerate(league["cities"])})
    return _data["league"]


# Rules

def _expected(league, ci, day):
    """Expected AQI for city index `ci` on `day`, or None if the city has no baseline that month."""
    normals = league["normals"].get(f"{day.year}-{day.month:02d}")
    factors = league["factors"].get(str(day.year))
    if not normals or normals[ci] is None:
        return None
    factor = factors[ci][day.weekday()] if factors and factors[ci] else 1.0
    return normals[ci] * factor


def _result(expected, actual, rules):
    diff = expected - actual
    margin = max(rules["draw_points"], rules["draw_share"] * expected)
    return ("W" if diff > margin else "L" if diff < -margin else "D"), diff


def _row(ci, played_days, season_days, rules):
    """Same layout as build_air_league.table_rows: played_days is a date-sorted list of
    (result, diff, actual, expected)."""
    res = [p[0] for p in played_days]
    best = run = 0
    for x in res:
        run = run + 1 if x != "L" else 0
        best = max(best, run)
    n = len(res)
    return [ci, n, res.count("W"), res.count("D"), res.count("L"), round(sum(p[1] for p in played_days)),
            "".join(res[-5:]), round(sum(p[2] for p in played_days) / n), round(sum(p[3] for p in played_days) / n),
            best, int(n >= rules["qualify_share"] * season_days)]


# Live season (readings stored after each Planet Pulse refresh)

def _record_readings(readings):
    if _league() is None:
        return
    rows = []
    for r in readings:
        if r["k"] not in _data["index"]:
            continue
        try:
            local_day = date.fromisoformat((r.get("lt") or r["t"])[:10])
            observed = datetime.fromisoformat(r["t"].replace("Z", "+00:00")).astimezone(timezone.utc).replace(tzinfo=None)
        except (KeyError, ValueError):
            continue
        rows.append((r["k"], observed, local_day, float(r["aqi"])))
    db.save_league_readings(rows)
    with _lock:
        _live["at"] = 0.0  # new readings: recompute the live season on the next request


def _live_season():
    """The current month's standings from the stored live readings (cached)."""
    with _lock:
        if time.time() - _live["at"] < LIVE_CACHE_SECONDS:
            return _live["season"]
    league = _league()
    today = datetime.now(timezone.utc).date()
    first = today.replace(day=1)
    sid = f"{today.year}-{today.month:02d}"
    season = None
    if league is not None and sid not in _data["by_id"] and sid in league["normals"]:
        values = defaultdict(list)
        for key, day, aqi in db.league_readings_since(first):
            if first <= day < today and key in _data["index"]:
                values[(key, day)].append(aqi)
        played = defaultdict(list)
        per_day = Counter()
        for (key, day), vals in values.items():
            if len(vals) < MIN_READINGS:
                continue
            ci = _data["index"][key]
            exp = _expected(league, ci, day)
            if exp is None:
                continue
            actual = statistics.median(vals)
            res, diff = _result(exp, actual, league["rules"])
            played[ci].append((day, res, diff, actual, exp))
            per_day[day] += 1
        season_days = sum(1 for n in per_day.values() if n >= MIN_LIVE_CITIES)
        if season_days:
            rows = [_row(ci, [p[1:] for p in sorted(days)], season_days, league["rules"]) for ci, days in played.items()]
            label = f"{today:%B %Y} · live, {season_days} day{'' if season_days == 1 else 's'} so far"
            season = {"id": sid, "label": label, "kind": "live", "days": season_days, "complete": False, "rows": rows}
    with _lock:
        _live.update(at=time.time(), season=season)
    return season


def _season(sid):
    live = _live_season()
    if live and live["id"] == sid:
        return live
    return _data["by_id"].get(sid)


def _meta(s):
    return {"id": s["id"], "label": s["label"], "kind": s["kind"], "days": s["days"], "complete": s["complete"]}


def _previous_id(season):
    if season["kind"] == "year":
        return str(int(season["id"]) - 1)
    y, m = (int(x) for x in season["id"].split("-"))
    y, m = (y - 1, 12) if m == 1 else (y, m - 1)
    return f"{y}-{m:02d}"


# Endpoints

@bp.route("/api/league/seasons", methods=["GET"])
def seasons():
    league = _league()
    if league is None:
        return _error("The Air League hasn't been built yet. Run build_air_league.py.", 501)
    live = _live_season()
    hist = list(reversed(league["seasons"]))
    items = ([_meta(live)] if live else []) + [_meta(s) for s in hist if s["kind"] == "month"] + \
            [_meta(s) for s in hist if s["kind"] == "year"]
    default = live["id"] if live else next(s["id"] for s in hist if s["kind"] == "month" and s["complete"])
    return jsonify({"seasons": items, "default": default, "regions": league["regions"],
                    "rules": league["rules"], "last_data_day": league["last_data_day"]})


@bp.route("/api/league/table", methods=["GET"])
def table():
    league = _league()
    if league is None:
        return _error("The Air League hasn't been built yet. Run build_air_league.py.", 501)
    season = _season(request.args.get("season") or "")
    if season is None:
        return _error("Unknown season. Pick one from /api/league/seasons.", 404)
    region = request.args.get("region", "all")
    if region != "all" and region not in league["regions"]:
        return _error("Unknown region.", 400)
    cities = league["cities"]
    in_region = [r for r in season["rows"] if region == "all" or cities[r[0]]["r"] == region]
    ranked = sorted((r for r in in_region if r[10]),
                    key=lambda r: (-(3 * r[2] + r[3]), -r[5], -r[2], cities[r[0]]["n"]))
    rows = [{"pos": i + 1, "k": cities[r[0]]["k"], "n": cities[r[0]]["n"], "c": cities[r[0]]["c"],
             "p": r[1], "w": r[2], "d": r[3], "l": r[4], "gd": r[5], "pts": 3 * r[2] + r[3],
             "form": r[6], "avg": r[7], "exp": r[8], "run": r[9]} for i, r in enumerate(ranked)]

    awards = {"champion": rows[0] if rows else None, "best_run": None, "most_improved": None}
    if rows:
        awards["best_run"] = max(rows, key=lambda x: (x["run"], x["pts"]))
        prev = _data["by_id"].get(_previous_id(season))
        if prev:
            prev_ppm = {cities[r[0]]["k"]: (3 * r[2] + r[3]) / r[1] for r in prev["rows"] if r[10]}
            gains = [(x["pts"] / x["p"] - prev_ppm[x["k"]], x) for x in rows if x["k"] in prev_ppm]
            if gains:
                gain, best = max(gains, key=lambda g: g[0])
                awards["most_improved"] = {**best, "gain_per_match": round(gain, 2),
                                           "before": round(prev_ppm[best["k"]], 2), "before_label": prev["label"]}
    return jsonify({"season": _meta(season), "region": region, "rows": rows,
                    "unqualified": sum(1 for r in in_region if not r[10]), "awards": awards})


@bp.route("/api/league/today", methods=["GET"])
def today():
    league = _league()
    if league is None:
        return _error("The Air League hasn't been built yet. Run build_air_league.py.", 501)
    snap = planet_pulse.live_snapshot()
    if snap is None:
        return _error("Today's matches need live readings. Set WAQI_TOKEN in your environment.", 501)
    counts = {"W": 0, "D": 0, "L": 0}
    matches = []
    for c in snap["cities"]:
        ci = _data["index"].get(c["k"])
        if ci is None:
            continue
        try:
            day = date.fromisoformat((c.get("lt") or c["t"])[:10])
        except (KeyError, ValueError):
            continue
        exp = _expected(league, ci, day)
        if exp is None:
            continue
        res, diff = _result(exp, c["aqi"], league["rules"])
        counts[res] += 1
        city = league["cities"][ci]
        matches.append({"k": c["k"], "n": city["n"], "c": city["c"], "r": city["r"],
                        "aqi": c["aqi"], "exp": round(exp), "res": res, "diff": round(diff)})
    return jsonify({"status": snap["status"], "refreshing": snap["refreshing"], "updated": snap["updated"],
                    "counts": counts, "matches": matches})
