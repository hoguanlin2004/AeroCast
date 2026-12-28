"""
Builds the monthly history behind the Dashboard's Data & models charts, the report card and the
CSV export: data/waqi_monthly.csv.gz (one row per city and month) and data/waqi_monthly_meta.json.

Only monthly summaries are written, so these files can be committed (WAQI's terms forbid sharing
the daily data).

Run after build_policy_data.py: python build_dashboard_history.py
"""
import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

BASE = Path(__file__).resolve().parent
DATA = BASE / "data"
OUT_TABLE = DATA / "waqi_monthly.csv.gz"
OUT_META = DATA / "waqi_monthly_meta.json"

POLLUTANTS = ["pm25", "pm10", "no2", "so2", "o3", "co"]
CATEGORY_EDGES = [50, 100, 150, 200, 300]  # US EPA category boundaries
CATEGORY_COLUMNS = ["good", "moderate", "usg", "unhealthy", "very_unhealthy", "hazardous"]
FIRST_MONTH = "2015-01"                        # the archive starts on 29 Dec 2014; three days aren't a month


def city_months(rows, months):
    """Monthly summary of one city's daily rows (columns: the pollutants, then aqi)."""
    df = pd.DataFrame(rows, columns=POLLUTANTS + ["aqi"])
    df["month"] = months
    df = df[df["aqi"].notna()]
    if df.empty:
        return None
    g = df.groupby("month")
    out = pd.DataFrame({"days": g["aqi"].count(), "aqi": g["aqi"].mean(), "aqi_max": g["aqi"].max()})
    for p in POLLUTANTS:
        out[p] = g[p].mean()
        out[f"{p}_days"] = g[p].count()
    cats = pd.Series(np.digitize(df["aqi"].to_numpy(), CATEGORY_EDGES, right=True), index=df.index)
    counts = cats.groupby(df["month"]).value_counts().unstack(fill_value=0).reindex(columns=range(6), fill_value=0)
    for j, name in enumerate(CATEGORY_COLUMNS):
        out[name] = counts[j]
    return out


def main():
    idx = json.loads((DATA / "policy_index.json").read_text(encoding="utf-8"))
    arr = np.load(DATA / "policy_daily.npy", mmap_mode="r")
    first_day = pd.Timestamp(idx["first_day"])
    days = pd.date_range(first_day, periods=idx["n_days"], freq="D")
    months = days.strftime("%Y-%m").to_numpy()
    cols = [idx["measures"].index(m) for m in POLLUTANTS + ["aqi"]]

    frames = []
    for i, city in enumerate(idx["cities"]):
        summary = city_months(np.asarray(arr[i][:, cols], dtype=np.float32), months)
        if summary is not None:
            summary.insert(0, "city", city["k"])
            frames.append(summary.reset_index())
    table = pd.concat(frames, ignore_index=True)
    table = table[table["month"] >= FIRST_MONTH].sort_values(["city", "month"]).reset_index(drop=True)

    for c in ["aqi", "aqi_max"] + POLLUTANTS:
        table[c] = table[c].round(1)
    int_cols = ["days"] + [f"{p}_days" for p in POLLUTANTS] + CATEGORY_COLUMNS
    table[int_cols] = table[int_cols].astype(int)
    table = table[["city", "month", "days", "aqi", "aqi_max"]
                  + [c for p in POLLUTANTS for c in (p, f"{p}_days")] + CATEGORY_COLUMNS]
    table.to_csv(OUT_TABLE, index=False, compression="gzip")

    last_day = days[-1]
    all_months = pd.period_range(FIRST_MONTH, last_day.strftime("%Y-%m"), freq="M").strftime("%Y-%m")
    present = set(table["month"])
    meta = {
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source": "WAQI historical daily dataset (aqicn.org/data-platform/covid19); faulty sensor readings removed",
        "first_day": f"{FIRST_MONTH}-01",
        "last_day": str(last_day.date()),
        "missing_months": [m for m in all_months if m not in present],
        "rows": int(len(table)),
        "city_days": int(table["days"].sum()),
        "cities": int(table["city"].nunique()),
        "countries": int(table["city"].str.split("|").str[0].nunique()),
    }
    OUT_META.write_text(json.dumps(meta, indent=1), encoding="utf-8")
    print(f"Wrote {OUT_TABLE.name} ({OUT_TABLE.stat().st_size / 1e6:.2f} MB): {meta['rows']:,} city-months, "
          f"{meta['city_days']:,} city-days, {meta['cities']} cities in {meta['countries']} countries, "
          f"{meta['first_day']} to {meta['last_day']}; {len(meta['missing_months'])} months with no data at all")


if __name__ == "__main__":
    main()
