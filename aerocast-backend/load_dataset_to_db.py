"""
Loads the cleaned dataset into the air_quality_records table (SQLite or MySQL, per DATABASE_URL).

    python load_dataset_to_db.py            # loads if the table is empty
    python load_dataset_to_db.py --replace  # wipes the table and loads again

The dashboard reads the CSV in memory, so the app runs without this table.
Dates come from the CSV's day-first `Date` column; `Date_parsed` is wrong (parsed month-first).
"""
import argparse
from pathlib import Path

import pandas as pd
from dotenv import load_dotenv

load_dotenv()

import db  # noqa: E402 - after load_dotenv() so DATABASE_URL is set
from sqlalchemy import delete, func, select  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

CSV_PATH = Path(__file__).resolve().parent / "data" / "global_air_quality_cleaned.csv"

COLUMN_MAP = {
    "Country": "country", "City": "city", "Year": "year", "AQI": "aqi",
    "PM2.5 (ug/m3)": "pm25", "PM10 (ug/m3)": "pm10", "NO (ug/m3)": "no", "NO2 (ug/m3)": "no2",
    "NOx (ppb)": "nox", "NH3 (ug/m3)": "nh3", "CO (mg/m3)": "co", "SO2 (ug/m3)": "so2",
    "O3 (ug/m3)": "o3", "Wind_Speed (km/h)": "wind_speed", "Humidity (%)": "humidity",
}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--replace", action="store_true", help="delete existing rows first")
    args = parser.parse_args()

    if not db.init_db():
        raise SystemExit(f"Cannot use the database ({db.BACKEND}): {db.db_status()['error']}")

    with Session(db.engine) as session:
        existing = session.execute(select(func.count(db.AirQualityRecord.id))).scalar_one()
        if existing and not args.replace:
            print(f"air_quality_records already has {existing:,} rows. Nothing to do (use --replace to reload).")
            return
        if existing:
            session.execute(delete(db.AirQualityRecord))
            session.commit()

    raw = pd.read_csv(CSV_PATH, usecols=list(COLUMN_MAP) + ["Date"])
    raw["record_date"] = pd.to_datetime(raw["Date"], dayfirst=True).dt.date
    out = raw.drop(columns=["Date"]).rename(columns=COLUMN_MAP)
    print(f"Loading {len(out):,} rows into {db.BACKEND} ...")
    # 1,000 rows x 16 columns stays under SQLite's 32,766-parameter limit per INSERT.
    out.to_sql("air_quality_records", db.engine, if_exists="append", index=False, chunksize=1000, method="multi")
    print("Done.")


if __name__ == "__main__":
    main()
