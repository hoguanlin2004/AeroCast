"""
Builds data/weather_relationships.json for the Dashboard's "How weather affects air quality"
section, from the WAQI daily data in data/waqi_daily/. Only summaries are written (band averages
and a correlation table), never the raw rows.

The correlations are computed within each city (each city's own average is subtracted first), so
they show how a city's air changes with its weather, not that windy cities are cleaner.

Run: python build_weather_summary.py (about half a minute)
"""

import json
from pathlib import Path

import numpy as np
import pandas as pd

import forecast_data as fd

BASE = Path(__file__).resolve().parent
OUT = BASE / "data" / "weather_relationships.json"
MIN_ROWS = 1000  # bands with fewer city-days than this are left out as too noisy

POLLUTANT_LABELS = {"aqi": "AQI", "pm25": "PM2.5", "pm10": "PM10", "no2": "NO2", "o3": "O3"}
WEATHER_LABELS = {"temperature": "Temperature", "humidity": "Humidity", "wind_kmh": "Wind speed", "pressure": "Pressure"}


def band_means(df, col, edges, labels, measures):
    cut = pd.cut(df[col], edges, labels=labels, right=False)
    g = df.groupby(cut, observed=True)
    counts = g.size()
    keep = counts[counts >= MIN_ROWS].index
    means = g[measures].mean().loc[keep].round(1)
    return {
        "bands": [str(b) for b in keep],
        "counts": [int(counts[b]) for b in keep],
        "series": {POLLUTANT_LABELS[m]: [None if pd.isna(v) else float(v) for v in means[m]] for m in measures},
    }


def main():
    w = fd.load_waqi_daily(BASE / "data" / "waqi_daily")
    w["wind_kmh"] = w["wind-speed"] * 3.6

    wind = band_means(
        w, "wind_kmh", [0, 5, 10, 15, 20, 30, np.inf],
        ["0-5", "5-10", "10-15", "15-20", "20-30", "30+"], ["pm25", "pm10", "no2"],
    )
    # Temperature is compared as each city's deviation from its own average; raw temperatures
    # would mix cities (hot tropical cities are also humid, and humidity lowers ozone).
    anomaly = w[["city_key", "temperature", "o3", "no2", "pm25"]].copy()
    for c in ["temperature", "o3", "no2", "pm25"]:
        anomaly[c] = anomaly[c] - anomaly.groupby("city_key")[c].transform("mean")
    temp = band_means(
        anomaly, "temperature", [-np.inf, -10, -5, -2, 2, 5, 10, np.inf],
        ["10+ colder", "5-10 colder", "2-5 colder", "usual (within 2)", "2-5 warmer", "5-10 warmer", "10+ warmer"],
        ["o3", "no2", "pm25"],
    )

    rows, cols = list(POLLUTANT_LABELS), list(WEATHER_LABELS)
    within = w[["city_key"] + rows + cols].copy()
    for c in rows + cols:
        within[c] = within[c] - within.groupby("city_key")[c].transform("mean")
    corr = within[rows + cols].corr().loc[rows, cols].round(2)

    summary = {
        "source": "WAQI historical daily dataset (aqicn.org/data-platform/covid19). Data is not fully verified.",
        "period": [str(w["Date"].min().date()), str(w["Date"].max().date())],
        "city_days": int(len(w)),
        "cities": int(w["city_key"].nunique()),
        "countries": int(w["Country"].nunique()),
        "pollutant_scale": "US EPA AQI sub-index",
        "wind_kmh": wind,
        "temperature_vs_usual": {**temp, "note": "x: degrees C above/below the city's average; "
                                                 "y: change from the city's average level"},
        "correlation": {
            "rows": [POLLUTANT_LABELS[r] for r in rows],
            "cols": [WEATHER_LABELS[c] for c in cols],
            "matrix": corr.values.tolist(),
            "method": "within-city (each city's own average removed first)",
        },
    }
    OUT.write_text(json.dumps(summary, indent=1))
    print(f"Wrote {OUT.name}: {summary['city_days']:,} city-days, {summary['cities']} cities, "
          f"{summary['countries']} countries, {summary['period'][0]} to {summary['period'][1]}")
    print("Wind (km/h) -> PM2.5:", dict(zip(wind["bands"], wind["series"]["PM2.5"])))
    for p in ("O3", "NO2", "PM2.5"):
        print(f"Temperature vs usual -> change in {p}:", dict(zip(temp["bands"], temp["series"][p])))
    print("Correlation:\n", corr.to_string())


if __name__ == "__main__":
    main()
