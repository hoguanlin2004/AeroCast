"""
Builds data/air_league.json for the Air League on the Home page.

Each day, every city plays against its expected AQI: its median AQI for that calendar month
over the previous four years, times a weekday factor. A day is a win if the AQI is below expected
by more than max(5 AQI, 10%), a loss if above by that margin, and a draw otherwise (3/1/0 points).
Seasons start in January 2023, the first month with four full baseline years.

Needs data/waqi_daily_archive/ and data/planet_pulse.json (run build_planet_pulse.py first).
Run: python build_air_league.py (about two minutes)
"""

import calendar
import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

import forecast_data as fd

BASE = Path(__file__).resolve().parent
ARCHIVE = BASE / "data" / "waqi_daily_archive"
CURRENT = BASE / "data" / "waqi_daily"
PULSE = BASE / "data" / "planet_pulse.json"
OUT = BASE / "data" / "air_league.json"

FIRST_SEASON = (2023, 1)
BASELINE_YEARS = 4
MIN_BASELINE_DAYS = 30  # baseline days needed in a calendar month for an expected AQI
MIN_FACTOR_DAYS = 300         # baseline days needed for weekday factors (otherwise every weekday is 1.0)
FACTOR_RANGE = (0.85, 1.15)
DRAW_POINTS, DRAW_SHARE = 5, 0.10
QUALIFY_SHARE = 0.8           # a city must play 80% of a season's days to be ranked in it
FUTURE_MONTHS = 14            # the archive's last month (live readings can still fall in it) + 13 more

REGION_LABELS = {"asia": "Asia", "europe": "Europe", "americas": "Americas",
                 "mea": "Middle East & Africa", "oceania": "Oceania"}
REGIONS = {
    "asia": "AF BD CN HK ID IN JP KG KR KZ LA LK MM MN MO MY NP PH PK SG TH TJ TM TW UZ VN",
    "europe": "AT BA BE BG CH CY CZ DE DK EE ES FI FR GB GE GR HR HU IE IS IT LT MK NL NO PL PT RO RS RU SE SK UA XK",
    "americas": "AR BO BR CA CL CO CR CW EC GT MX PE PR SV US",
    "mea": "AE BH CI DZ ET GH GN IL IQ IR JO KW ML RE SA TR UG ZA",   # Turkey follows the UN's Western Asia
    "oceania": "AU NZ",
}
COUNTRY_REGION = {code: region for region, codes in REGIONS.items() for code in codes.split()}


def month_id(y, m):
    return f"{y}-{m:02d}"


def normals_for(daily, year, month):
    """Median daily AQI per city in this calendar month over the previous BASELINE_YEARS years."""
    base = daily[(daily["m"] == month) & daily["y"].between(year - BASELINE_YEARS, year - 1)]
    g = base.groupby("city_key")["aqi"]
    sizes = g.size()
    return g.median()[sizes >= MIN_BASELINE_DAYS]


def factors_for(daily, year):
    """Weekday factor per city (rows) and weekday 0-6 (columns), from the previous BASELINE_YEARS years."""
    base = daily[daily["y"].between(year - BASELINE_YEARS, year - 1)]
    sizes = base.groupby("city_key").size()
    base = base[base["city_key"].isin(sizes[sizes >= MIN_FACTOR_DAYS].index)]
    by_day = base.groupby(["city_key", "wd"])["aqi"].mean().unstack("wd")
    overall = base.groupby("city_key")["aqi"].mean()
    return by_day.div(overall, axis=0).clip(*FACTOR_RANGE).reindex(columns=range(7)).fillna(1.0)


def play(days, normals, factors):
    """Score every city-day of a season against its expected AQI."""
    d = days[days["city_key"].isin(normals.index)].copy()
    d["normal"] = d["city_key"].map(normals)
    lookup = factors.stack()
    idx = pd.MultiIndex.from_arrays([d["city_key"], d["wd"]])
    d["expected"] = d["normal"].to_numpy() * lookup.reindex(idx).fillna(1.0).to_numpy()
    d["diff"] = d["expected"] - d["aqi"]
    margin = np.maximum(DRAW_POINTS, DRAW_SHARE * d["expected"])
    d["res"] = np.where(d["diff"] > margin, "W", np.where(d["diff"] < -margin, "L", "D"))
    return d[["city_key", "Date", "aqi", "expected", "diff", "res"]]


def table_rows(results, city_index, season_days):
    """One row per city: [city, played, won, drawn, lost, AQI difference, last five, average AQI,
    expected AQI, longest unbeaten run, qualified]."""
    rows = []
    for key, g in results.sort_values("Date").groupby("city_key", sort=False):
        r = g["res"].to_numpy()
        best = run = 0
        for x in r:
            run = run + 1 if x != "L" else 0
            best = max(best, run)
        played = len(r)
        rows.append([city_index[key], played, int((r == "W").sum()), int((r == "D").sum()), int((r == "L").sum()),
                     int(round(g["diff"].sum())), "".join(r[-5:]), int(round(g["aqi"].mean())),
                     int(round(g["expected"].mean())), best, int(played >= QUALIFY_SHARE * season_days)])
    return rows


def main():
    folder = ARCHIVE if any(ARCHIVE.glob("*.csv")) else CURRENT
    print(f"Reading {folder.relative_to(BASE)} ...")
    w = fd.load_waqi_daily(folder)
    w, removed = fd.drop_implausible(w)
    pulse = json.loads(PULSE.read_text(encoding="utf-8"))
    cities = [{"k": c["k"], "n": c["n"], "c": c["c"], "r": COUNTRY_REGION.get(c["c"], "asia")} for c in pulse["cities"]]
    unknown = sorted({c["c"] for c in pulse["cities"] if c["c"] not in COUNTRY_REGION})
    if unknown:
        print("  ! countries without a region (placed in Asia):", unknown)
    city_index = {c["k"]: i for i, c in enumerate(cities)}

    daily = w[w["city_key"].isin(city_index)][["city_key", "Date", "aqi"]].copy()
    daily["y"], daily["m"], daily["wd"] = daily["Date"].dt.year, daily["Date"].dt.month, daily["Date"].dt.day_of_week
    daily = daily[daily["y"] >= FIRST_SEASON[0] - BASELINE_YEARS]
    last_day = daily["Date"].max()
    print(f"  {len(daily):,} city-days from {daily['Date'].min():%d %b %Y} to {last_day:%d %b %Y}; "
          f"faulty readings removed: {sum(removed.values()):,}")

    seasons, by_year, factor_cache = [], {}, {}
    y, m = FIRST_SEASON
    while (y, m) <= (last_day.year, last_day.month):
        if y not in factor_cache:
            factor_cache[y] = factors_for(daily, y)
        days = daily[(daily["y"] == y) & (daily["m"] == m)]
        season_days = days["Date"].nunique()
        res = play(days, normals_for(daily, y, m), factor_cache[y])
        by_year.setdefault(y, []).append((res, season_days))
        complete = season_days == calendar.monthrange(y, m)[1]
        label = datetime(y, m, 1).strftime("%B %Y") + ("" if complete else f" (to {days['Date'].max():%d %b})")
        seasons.append({"id": month_id(y, m), "label": label, "kind": "month", "days": int(season_days),
                        "complete": bool(complete), "rows": table_rows(res, city_index, season_days)})
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)

    for year, parts in by_year.items():
        res = pd.concat([p[0] for p in parts], ignore_index=True)
        days = sum(p[1] for p in parts)
        complete = len(parts) == 12 and all(s["complete"] for s in seasons if s["id"].startswith(f"{year}-"))
        label = str(year) + ("" if complete else f" (to {res['Date'].max():%d %b})")
        seasons.append({"id": str(year), "label": label, "kind": "year", "days": int(days),
                        "complete": bool(complete), "rows": table_rows(res, city_index, days)})

    # Expected AQI for the live season, from the archive's last month onwards.
    normals, factors = {}, {}
    y, m = last_day.year, last_day.month
    for _ in range(FUTURE_MONTHS):
        n = normals_for(daily, y, m)
        normals[month_id(y, m)] = [None if c["k"] not in n.index else round(float(n[c["k"]]), 1) for c in cities]
        if str(y) not in factors:
            f = factors_for(daily, y)
            factors[str(y)] = [None if c["k"] not in f.index else [round(float(v), 3) for v in f.loc[c["k"]]]
                               for c in cities]
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)

    league = {
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source": "WAQI historical daily dataset (aqicn.org/data-platform/covid19) and the originating agencies; "
                  "WAQI states the data is not fully verified.",
        "rules": {"baseline_years": BASELINE_YEARS, "draw_points": DRAW_POINTS, "draw_share": DRAW_SHARE,
                  "qualify_share": QUALIFY_SHARE, "points": {"W": 3, "D": 1, "L": 0},
                  "row": ["city", "played", "won", "drawn", "lost", "aqi_difference", "form", "avg_aqi",
                          "expected_aqi", "best_unbeaten_run", "qualified"]},
        "last_data_day": last_day.strftime("%Y-%m-%d"),
        "regions": REGION_LABELS,
        "cities": cities,
        "seasons": seasons,
        "normals": normals,
        "factors": factors,
    }
    OUT.write_text(json.dumps(league, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")

    # Short report to sanity-check the results.
    allres = pd.concat([p[0] for parts in by_year.values() for p in parts])
    share = allres["res"].value_counts(normalize=True).round(3).to_dict()
    print(f"Wrote {OUT.name}: {len(seasons)} seasons ({sum(s['kind'] == 'month' for s in seasons)} months), "
          f"{len(cities)} cities, {OUT.stat().st_size / 1e6:.2f} MB")
    print("Share of results over all seasons:", share)
    latest = next(s for s in reversed(seasons) if s["kind"] == "month" and s["complete"])
    ranked = sorted((r for r in latest["rows"] if r[10]), key=lambda r: (-(3 * r[2] + r[3]), -r[5], -r[2]))
    print(f"\n{latest['label']}: {len(ranked)} qualified cities. Top 5 and bottom 3:")
    for pos, r in [(i + 1, x) for i, x in enumerate(ranked[:5])] + [(len(ranked) - 2 + i, x) for i, x in enumerate(ranked[-3:])]:
        c = cities[r[0]]
        print(f"  {pos:3d}. {c['n']:22s} {c['c']}  P{r[1]:3d} W{r[2]:3d} D{r[3]:3d} L{r[4]:3d}  "
              f"pts {3 * r[2] + r[3]:3d}  diff {r[5]:+5d}  form {r[6]}  avg {r[7]} vs expected {r[8]}")
    sg = next((r for r in next(s for s in seasons if s["id"] == "2026-10")["rows"] if cities[r[0]]["k"] == "SG|Singapore"), None)
    if sg:
        print(f"\nCheck: Singapore in October 2026 (haze): W{sg[2]} D{sg[3]} L{sg[4]}, diff {sg[5]:+d}, "
              f"avg {sg[7]} vs expected {sg[8]}")
    print("Live normals available for:", ", ".join(normals))


if __name__ == "__main__":
    main()
