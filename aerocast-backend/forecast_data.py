"""
Data preparation for the multi-day AQI forecast, shared by the forecast notebook and the app.

Source: WAQI's historical daily data (one row per city, day and measure; the daily median is used).
Pollutant values are US EPA AQI sub-indices, and the day's AQI is the highest of them.
WAQI's terms: non-commercial use with credit, no redistribution (data/waqi_daily/ is git-ignored).
"""

import glob
from pathlib import Path

import numpy as np
import pandas as pd

POLLUTANTS = ["pm25", "pm10", "o3", "no2", "so2", "co"]
WEATHER = ["temperature", "humidity", "pressure", "wind-speed"]
KEEP_SPECIES = POLLUTANTS + WEATHER

# Placeholder values in the WAQI CSVs (e.g. 999).
MAX_VALID_SUBINDEX = 500
# Plausible weather ranges (pressure allows for high-altitude cities); anything else -> NaN.
WEATHER_RANGES = {"temperature": (-60, 60), "humidity": (0, 100), "pressure": (500, 1100), "wind-speed": (0, 60)}
# Ranges for the optional extra measures.
EXTRA_RANGES = {"dew": (-60, 40), "precipitation": (0, 500), "wind-gust": (0, 100)}

# "today" needs one live reading; "history" also needs the previous days' AQI.
TODAY_FEATURES = POLLUTANTS + ["aqi"] + WEATHER + ["month", "dayofweek", "city_mean_aqi"]
HISTORY_FEATURES = TODAY_FEATURES + ["aqi_lag1", "aqi_lag2", "aqi_roll7", "pm25_lag1"]

HORIZONS = (1, 2, 3)

# Live WAQI `iaqi` keys -> training column names.
LIVE_KEYS = {
    "pm25": "pm25", "pm10": "pm10", "o3": "o3", "no2": "no2", "so2": "so2", "co": "co",
    "t": "temperature", "h": "humidity", "p": "pressure", "w": "wind-speed",
}


def load_waqi_daily(folder, extra_species=()):
    """Read the WAQI CSVs in `folder`: one row per city and day, one column per measure.

    Handles comment lines, repeated headers and days duplicated across yearly files.
    """
    files = sorted(glob.glob(str(Path(folder) / "*.csv")))
    if not files:
        raise FileNotFoundError(f"No CSV files in {folder}")
    keep = KEEP_SPECIES + [s for s in extra_species if s not in KEEP_SPECIES]
    parts = []
    for order, f in enumerate(files):
        d = pd.read_csv(f, comment="#", dtype=str)
        d = d[d["Date"] != "Date"]
        d = d[d["Specie"].isin(keep)]
        d["median"] = pd.to_numeric(d["median"], errors="coerce")
        d["file_order"] = order
        parts.append(d[["Date", "Country", "City", "Specie", "median", "file_order"]])
    long = pd.concat(parts, ignore_index=True)
    long = long.sort_values("file_order").drop_duplicates(["Date", "Country", "City", "Specie"], keep="last")
    long["Date"] = pd.to_datetime(long["Date"])

    wide = long.pivot_table(index=["Country", "City", "Date"], columns="Specie", values="median").reset_index()
    wide.columns.name = None
    for c in keep:
        if c not in wide:
            wide[c] = np.nan

    # Drop placeholder values, then compute the day's AQI.
    for c in POLLUTANTS:
        wide.loc[(wide[c] < 0) | (wide[c] > MAX_VALID_SUBINDEX), c] = np.nan
    for c, (lo, hi) in {**WEATHER_RANGES, **EXTRA_RANGES}.items():
        if c in wide:
            wide.loc[(wide[c] < lo) | (wide[c] > hi), c] = np.nan
    wide["aqi"] = wide[POLLUTANTS].max(axis=1)
    wide = wide[wide["aqi"].notna()].copy()
    wide["city_key"] = wide["Country"] + "|" + wide["City"]
    return wide.sort_values(["city_key", "Date"]).reset_index(drop=True)


def add_features_and_targets(wide, horizons=HORIZONS):
    """Add calendar and previous-day features and the AQI `h` days ahead (target_h).

    Lags and targets are matched by calendar date, so a missing day gives NaN.
    """
    df = wide.copy()
    df["month"] = df["Date"].dt.month
    df["dayofweek"] = df["Date"].dt.dayofweek

    by_day = df.set_index(["city_key", "Date"])

    def shifted(col, days):
        lookup = by_day[col]
        idx = pd.MultiIndex.from_arrays([df["city_key"], df["Date"] + pd.Timedelta(days=days)])
        return lookup.reindex(idx).to_numpy()

    df["aqi_lag1"] = shifted("aqi", -1)
    df["aqi_lag2"] = shifted("aqi", -2)
    df["pm25_lag1"] = shifted("pm25", -1)
    # Mean AQI over the last 7 calendar days including today (needs at least 4 of them).
    lags = np.column_stack([df["aqi"].to_numpy()] + [shifted("aqi", -k) for k in range(1, 7)])
    counts = np.sum(~np.isnan(lags), axis=1)
    sums = np.nansum(lags, axis=1)
    roll = np.divide(sums, counts, out=np.full(len(df), np.nan), where=counts > 0)
    df["aqi_roll7"] = np.where(counts >= 4, roll, np.nan)

    for h in horizons:
        df[f"target_{h}"] = shifted("aqi", h)
    return df


def city_mean_table(df):
    """Mean AQI per city, from training rows only (no test leakage)."""
    return df.groupby("city_key")["aqi"].mean()


def attach_city_mean(df, city_means):
    out = df.copy()
    out["city_mean_aqi"] = out["city_key"].map(city_means)
    return out


# Rules for faulty sensors: one broken sensor would otherwise set the whole city's AQI.
# Not applied to the forecast's training data.
GASES = ["o3", "no2", "so2", "co"]
MAX_PLAUSIBLE_GAS = 300  # a higher gas sub-index is unrealistic city-wide
PM25_SUSPECT = 250  # PM2.5 this high...
PM10_CEILING = 100  # ...with PM10 this low means more fine than total dust


def drop_implausible(wide):
    """Blank implausible pollutant values and recompute `aqi`. Returns (table, removed counts)."""
    wide = wide.copy()
    counts = {}
    for c in GASES:
        bad = wide[c] >= MAX_PLAUSIBLE_GAS
        counts[c] = int(bad.sum())
        wide.loc[bad, c] = np.nan
    bad_pm = (wide["pm25"] >= PM25_SUSPECT) & (wide["pm10"] <= PM10_CEILING)
    counts["pm25 above pm10"] = int(bad_pm.sum())
    wide.loc[bad_pm, "pm25"] = np.nan
    wide["aqi"] = wide[POLLUTANTS].max(axis=1)
    return wide[wide["aqi"].notna()].copy(), counts


def plausible_iaqi(iaqi):
    """The same rules for one live WAQI reading ({key: value}); returns a cleaned copy."""
    num = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool)  # noqa: E731
    out = {k: v for k, v in iaqi.items() if not (k in GASES and num(v) and v >= MAX_PLAUSIBLE_GAS)}
    pm25, pm10 = out.get("pm25"), out.get("pm10")
    if num(pm25) and num(pm10) and pm25 >= PM25_SUSPECT and pm10 <= PM10_CEILING:
        out.pop("pm25")
    return out


def live_feature_row(iaqi, when, city_mean=None):
    """Turn a live WAQI reading into a TODAY_FEATURES row (missing measures stay NaN)."""
    row = {col: np.nan for col in TODAY_FEATURES}
    for key, col in LIVE_KEYS.items():
        v = iaqi.get(key)
        if isinstance(v, (int, float)) and not isinstance(v, bool):
            row[col] = float(v)
    for c, (lo, hi) in WEATHER_RANGES.items():
        if not np.isnan(row[c]) and not lo <= row[c] <= hi:
            row[c] = np.nan
    for c in POLLUTANTS:
        if not np.isnan(row[c]) and not 0 <= row[c] <= MAX_VALID_SUBINDEX:
            row[c] = np.nan
    present = [row[c] for c in POLLUTANTS if not np.isnan(row[c])]
    row["aqi"] = max(present) if present else np.nan
    ts = pd.Timestamp(when)
    row["month"] = ts.month
    row["dayofweek"] = ts.dayofweek
    row["city_mean_aqi"] = np.nan if city_mean is None else float(city_mean)
    return pd.DataFrame([row], columns=TODAY_FEATURES)
