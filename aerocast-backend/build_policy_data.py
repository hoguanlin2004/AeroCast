"""
Builds the Policy Lab's data: each city's daily pollutants and weather, 2015-2026.

  data/policy_daily.npy   float16 array [city, day, measure], NaN = no data (about 70 MB).
                          Git-ignored: it is a copy of WAQI's daily data and is never served.
  data/policy_index.json  city rows, first day, measures and each city's pollutant coverage.

Source: data/waqi_daily_archive/, cleaned with forecast_data.drop_implausible.
Run: python build_policy_data.py (about two minutes)
"""

import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

import forecast_data as fd

BASE = Path(__file__).resolve().parent
ARCHIVE = BASE / "data" / "waqi_daily_archive"
CURRENT = BASE / "data" / "waqi_daily"
OUT_ARRAY = BASE / "data" / "policy_daily.npy"
OUT_INDEX = BASE / "data" / "policy_index.json"

POLLUTANTS = ["no2", "pm25", "pm10", "o3", "so2", "co", "aqi"]
WEATHER = ["temperature", "humidity", "pressure", "wind-speed", "dew", "precipitation"]
MEASURES = POLLUTANTS + WEATHER
MIN_POLLUTANT_DAYS = 365   # a pollutant is offered for a city only with at least a year of data


def main():
    folder = ARCHIVE if any(ARCHIVE.glob("*.csv")) else CURRENT
    print(f"Reading {folder.relative_to(BASE)} (with dew point and rainfall) ...")
    w = fd.load_waqi_daily(folder, extra_species=("dew", "precipitation"))
    w, removed = fd.drop_implausible(w)
    pulse = json.loads((BASE / "data" / "planet_pulse.json").read_text(encoding="utf-8"))
    cities = [{"k": c["k"], "n": c["n"], "c": c["c"]} for c in pulse["cities"]]
    index = {c["k"]: i for i, c in enumerate(cities)}
    w = w[w["city_key"].isin(index)]

    first = w["Date"].min().normalize()
    last = w["Date"].max().normalize()
    n_days = (last - first).days + 1
    arr = np.full((len(cities), n_days, len(MEASURES)), np.nan, dtype=np.float16)
    ci = w["city_key"].map(index).to_numpy()
    di = (w["Date"] - first).dt.days.to_numpy()
    for j, m in enumerate(MEASURES):
        arr[ci, di, j] = w[m].to_numpy(dtype=np.float32).astype(np.float16)
    np.save(OUT_ARRAY, arr)

    coverage = {}
    for c in cities:
        rows = arr[index[c["k"]]]
        avail = {}
        for j, m in enumerate(POLLUTANTS):
            days = np.where(~np.isnan(rows[:, j]))[0]
            if len(days) >= MIN_POLLUTANT_DAYS:
                avail[m] = [str((first + pd.Timedelta(days=int(days[0]))).date()),
                            str((first + pd.Timedelta(days=int(days[-1]))).date()), int(len(days))]
        weather = {m: int((~np.isnan(rows[:, len(POLLUTANTS) + j])).sum()) for j, m in enumerate(WEATHER)}
        coverage[c["k"]] = {"pollutants": avail, "weather_days": weather}

    OUT_INDEX.write_text(json.dumps({
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source": "WAQI historical daily dataset (aqicn.org/data-platform/covid19); faulty sensor readings removed",
        "first_day": str(first.date()), "n_days": n_days, "measures": MEASURES,
        "pollutants": POLLUTANTS, "weather": WEATHER, "cities": cities, "coverage": coverage,
    }, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")

    usable = sum(1 for c in coverage.values() if c["pollutants"])
    print(f"Wrote {OUT_ARRAY.name}: {arr.shape} ({OUT_ARRAY.stat().st_size / 1e6:.0f} MB), {OUT_INDEX.name}: "
          f"{usable} cities with at least one pollutant over {MIN_POLLUTANT_DAYS} days; faulty readings removed: "
          f"{sum(removed.values()):,}")
    for key in ("FR|Paris", "IN|Delhi", "ES|Madrid", "GB|London", "CN|Wuhan", "IT|Milan", "US|Los Angeles"):
        cov = coverage.get(key)
        print(f"  {key:16s}", "not in the city list" if cov is None else
              f"NO2 {cov['pollutants'].get('no2')}, weather days {cov['weather_days']}")


if __name__ == "__main__":
    main()
