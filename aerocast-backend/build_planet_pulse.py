"""
Builds data/planet_pulse.json, the time-lapse layer of the Planet Pulse globe: each city's average
daily AQI per week (Monday to Sunday), rounded to 2 AQI points. Only this weekly summary is
written, because WAQI's terms forbid redistributing the daily data.

Sources (git-ignored): data/waqi_daily_archive/ and data/waqi_meta/airquality-covid19-cities.json.
Faulty sensors are removed with forecast_data.drop_implausible, and each bookmarked event is kept
only if the data shows it.

Run: python build_planet_pulse.py (about two minutes)
"""

import base64
import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

import forecast_data as fd

BASE = Path(__file__).resolve().parent
ARCHIVE = BASE / "data" / "waqi_daily_archive"
CURRENT = BASE / "data" / "waqi_daily"
CITY_LIST = BASE / "data" / "waqi_meta" / "airquality-covid19-cities.json"
OUT = BASE / "data" / "planet_pulse.json"

MIN_DAYS_PER_WEEK = 3
MIN_WEEKS_PER_CITY = 8
GAP_SHARE = 0.05          # a week where fewer than 5% of the usual cities report is a data gap
EVENT_THRESHOLD = 151     # an event's focus city must reach Unhealthy that week ...
EVENT_MIN_ABNORMAL = 101  # ... or at least "Unhealthy for sensitive groups"
EVENT_RATIO = 1.8         # ... while running at 1.8x its usual (median) week

# Dataset name -> name in WAQI's city list, where the two differ.
ALIASES = {("US", "Washington D.C."): ("US", "Washington, D.C.")}

# Time-lapse bookmarks. "focus" is a city key, or a list of countries to search for the
# worst-hit city.
EVENTS = [
    {"id": "black-summer", "label": "Australia's Black Summer bushfires",
     "window": ("2019-12-09", "2020-01-26"), "focus": "AU|Canberra",
     "about": "Smoke from record bushfires covered south-east Australia."},
    {"id": "us-west-fires", "label": "US West Coast wildfires",
     "window": ("2020-08-31", "2020-09-27"), "focus": ["US"],
     "about": "Wildfire smoke spread along the US West Coast."},
    {"id": "chile-fires", "label": "Chile's summer wildfires",
     "window": ("2023-01-30", "2023-02-19"), "focus": ["CL"],
     "about": "Forest fires in south-central Chile brought smoke to nearby cities."},
    {"id": "canada-smoke", "label": "Canadian wildfire smoke reaches the US",
     "window": ("2023-05-29", "2023-07-09"), "focus": ["US", "CA"],
     "about": "Smoke from Canada's wildfires drifted over cities across North America."},
    {"id": "india-smog", "label": "North India's winter smog",
     "window": ("2023-10-23", "2023-11-26"), "focus": "IN|Delhi",
     "about": "Cold, still air traps smoke and traffic fumes over the Indo-Gangetic plain every winter."},
    {"id": "thai-burning", "label": "Thailand's burning season",
     "window": ("2024-03-04", "2024-05-12"), "focus": ["TH"],
     "about": "Crop and forest burning in northern Thailand peaks before the rains."},
    {"id": "sea-haze", "label": "Southeast Asian haze",
     "window": ("2026-09-07", "2026-10-25"), "focus": "SG|Singapore",
     "about": "Smoke haze from regional fires drifted over Singapore and Malaysia."},
]

CATEGORIES = [(50, "Good"), (100, "Moderate"), (150, "Unhealthy for sensitive groups"),
              (200, "Unhealthy"), (300, "Very unhealthy"), (10_000, "Hazardous")]


def category(aqi):
    return next(name for hi, name in CATEGORIES if aqi <= hi)


def load_city_list():
    meta = json.loads(CITY_LIST.read_text(encoding="utf-8"))
    places = {}
    for entry in meta["data"]:
        p = entry["Place"]
        places[(p["country"], p["name"])] = {"lat": p["geo"][0], "lon": p["geo"][1], "pop": p.get("pop")}
    return places


def weekly_matrix(w):
    """Mean daily AQI per city and week (weeks start on Monday)."""
    w = w[["city_key", "Country", "City", "Date", "aqi"]].copy()
    w["week"] = w["Date"] - pd.to_timedelta(w["Date"].dt.day_of_week, unit="D")
    g = w.groupby(["city_key", "week"])["aqi"].agg(["mean", "count"])
    g = g[g["count"] >= MIN_DAYS_PER_WEEK]["mean"].unstack("week")
    weeks = pd.date_range(g.columns.min(), g.columns.max(), freq="7D")
    return g.reindex(columns=weeks)


def find_gaps(counts, weeks):
    usual = counts.max()
    gap = counts < GAP_SHARE * usual
    runs, start = [], None
    for i, is_gap in enumerate(gap):
        if is_gap and start is None:
            start = i
        if not is_gap and start is not None:
            runs.append((start, i - 1))
            start = None
    if start is not None:
        runs.append((start, len(gap) - 1))
    out = []
    for a, b in runs:
        first, last = weeks[a], weeks[b] + pd.Timedelta(days=6)
        label = (f"{first:%b}–{last:%b %Y}" if first.year == last.year else f"{first:%b %Y}–{last:%b %Y}")
        out.append({"from": a, "to": b, "label": label})
    return out


def resolve_events(mat, cities):
    week_index = {d: i for i, d in enumerate(mat.columns)}
    usual = mat.median(axis=1)
    kept = []
    for ev in EVENTS:
        lo, hi = (pd.Timestamp(x) for x in ev["window"])
        cols = [d for d in mat.columns if lo <= d <= hi]
        if isinstance(ev["focus"], str):
            candidates = [ev["focus"]] if ev["focus"] in mat.index else []
        else:
            candidates = [k for k in mat.index if k.split("|", 1)[0] in ev["focus"]]
        sub = mat.loc[candidates, cols] if candidates and cols else pd.DataFrame()
        if sub.empty or sub.isna().all().all():
            print(f"  ! {ev['label']}: no data in the window, left out")
            continue
        # The worst week relative to each city's usual level, so a normally clean city hit by smoke
        # wins over a city that is always polluted.
        ratio = sub.div(usual.loc[sub.index], axis=0)
        city_key, week = ratio.stack().idxmax()
        value = float(sub.loc[city_key, week])
        times = value / float(usual.loc[city_key])
        if not (value >= EVENT_THRESHOLD or (value >= EVENT_MIN_ABNORMAL and times >= EVENT_RATIO)):
            print(f"  ! {ev['label']}: worst week AQI {value:.0f}, {times:.1f}x usual ({city_key}), left out")
            continue
        c = cities[city_key]
        note = (f"{c['n']} averaged AQI {value:.0f} ({category(value)}) in the week of "
                f"{week:%d %b %Y}, {times:.1f} times its usual level.")
        kept.append({"id": ev["id"], "label": ev["label"], "week": week_index[week], "city": city_key,
                     "lat": c["lat"], "lon": c["lon"], "about": ev["about"], "note": note})
        print(f"  ok {ev['label']}: {note}")
    return kept


def main():
    folder = ARCHIVE if any(ARCHIVE.glob("*.csv")) else CURRENT
    print(f"Reading {folder.relative_to(BASE)} ...")
    w = fd.load_waqi_daily(folder)
    w, removed = fd.drop_implausible(w)
    print(f"  implausible readings treated as missing: {sum(removed.values()):,} {removed}")
    places = load_city_list()

    mat = weekly_matrix(w)
    mat = mat[mat.notna().sum(axis=1) >= MIN_WEEKS_PER_CITY]

    names = w.drop_duplicates("city_key").set_index("city_key")[["Country", "City"]]
    cities, unplaced = {}, []
    for key in mat.index:
        country, city = names.loc[key, "Country"], names.loc[key, "City"]
        place = places.get(ALIASES.get((country, city), (country, city)))
        if place is None:
            unplaced.append(key)
            continue
        cities[key] = {"k": key, "n": city, "c": country, "lat": round(place["lat"], 3),
                       "lon": round(place["lon"], 3), "pop": int(place["pop"] or 0)}
    if unplaced:
        print(f"  ! {len(unplaced)} cities have no coordinates and are left out: {unplaced}")
    mat = mat.loc[list(cities)]

    weeks = list(mat.columns)
    counts = mat.notna().sum(axis=0).to_numpy()
    gaps = find_gaps(counts, weeks)
    events = resolve_events(mat, cities)

    # 0 = no data; otherwise AQI = (byte - 1) * 2, so 1..251 covers AQI 0..500.
    values = mat.to_numpy(dtype=float)
    encoded = np.where(np.isnan(values), 0, np.clip(np.rint(np.nan_to_num(values) / 2), 0, 250) + 1)
    blob = base64.b64encode(encoded.astype(np.uint8).tobytes()).decode("ascii")

    summary = {
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source": "WAQI historical daily dataset (aqicn.org/data-platform/covid19) and the originating "
                  "agencies. Weekly averages of the daily city AQI; WAQI states the data is not fully verified.",
        "measure": "Average daily AQI (US EPA scale) per week, Monday to Sunday",
        "first_week": weeks[0].strftime("%Y-%m-%d"),
        "n_weeks": len(weeks),
        "encoding": "base64 of uint8 values, one row of n_weeks per city in city order; 0 = no data, "
                    "otherwise AQI = (value - 1) * 2",
        "stats": {"cities": len(cities), "countries": len({c["c"] for c in cities.values()}),
                  "city_days": int(len(w)),
                  "period": [str(w["Date"].min().date()), str(w["Date"].max().date())]},
        "cities": list(cities.values()),
        "values": blob,
        "gaps": gaps,
        "events": events,
    }
    OUT.write_text(json.dumps(summary, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")

    print(f"Wrote {OUT.name}: {len(cities)} cities in {summary['stats']['countries']} countries, "
          f"{len(weeks)} weeks from {weeks[0]:%d %b %Y} to {weeks[-1]:%d %b %Y}, "
          f"{OUT.stat().st_size / 1e6:.2f} MB")
    print("Data gaps:", ", ".join(g["label"] for g in gaps) or "none")
    print(f"Cities reporting per week: median {int(np.median(counts))}, max {int(counts.max())}")


if __name__ == "__main__":
    main()
