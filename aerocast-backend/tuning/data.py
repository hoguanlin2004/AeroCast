"""Data preparation, identical to AeroCast_Model_Training.ipynb, so the tuned models are compared
on the deployed models' data. The prepared split is cached in the results folder.
"""
from dataclasses import dataclass

import numpy as np
import pandas as pd
from sklearn.model_selection import KFold, train_test_split

from .config import DATA_PATH, RANDOM_STATE, TEST_SIZE

FEATURES = ["pm25", "pm10", "no", "no2", "nox", "nh3", "co", "so2", "o3", "wind_speed", "humidity"]
TARGET = "aqi"
RENAME = {
    "PM2.5 (ug/m3)": "pm25", "PM10 (ug/m3)": "pm10", "NO (ug/m3)": "no", "NO2 (ug/m3)": "no2",
    "NOx (ppb)": "nox", "NH3 (ug/m3)": "nh3", "CO (mg/m3)": "co", "SO2 (ug/m3)": "so2", "O3 (ug/m3)": "o3",
    "Wind_Speed (km/h)": "wind_speed", "Humidity (%)": "humidity", "AQI": "aqi",
}
IQR_COLS = ["aqi", "pm25", "pm10", "no2", "so2", "co", "o3"]


@dataclass
class Split:
    X_train: pd.DataFrame
    X_test: pd.DataFrame
    y_train: pd.Series
    y_test: pd.Series


def _prepare_from_csv(path=DATA_PATH) -> Split:
    df = pd.read_csv(path, usecols=list(RENAME)).rename(columns=RENAME)
    for col in IQR_COLS:                       # IQR capping (winsorisation), as in the notebook
        q1, q3 = df[col].quantile(0.25), df[col].quantile(0.75)
        df[col] = df[col].clip(q1 - 1.5 * (q3 - q1), q3 + 1.5 * (q3 - q1))
    if df[FEATURES + [TARGET]].isnull().any().any():
        raise ValueError("Unexpected missing values in the modelling columns")
    X_train, X_test, y_train, y_test = train_test_split(
        df[FEATURES], df[TARGET], test_size=TEST_SIZE, random_state=RANDOM_STATE)
    return Split(X_train, X_test, y_train, y_test)


def load_split(cache_dir) -> Split:
    """Return the train/test split, from the cached checkpoint if it exists."""
    cache = cache_dir / "split.npz"
    if cache.exists():
        z = np.load(cache)
        return Split(pd.DataFrame(z["X_train"], columns=FEATURES, index=z["train_idx"]),
                     pd.DataFrame(z["X_test"], columns=FEATURES, index=z["test_idx"]),
                     pd.Series(z["y_train"], index=z["train_idx"], name=TARGET),
                     pd.Series(z["y_test"], index=z["test_idx"], name=TARGET))
    s = _prepare_from_csv()
    cache_dir.mkdir(parents=True, exist_ok=True)
    np.savez(cache, X_train=s.X_train.to_numpy(), X_test=s.X_test.to_numpy(), y_train=s.y_train.to_numpy(),
             y_test=s.y_test.to_numpy(), train_idx=s.X_train.index.to_numpy(), test_idx=s.X_test.index.to_numpy())
    return s


def search_subset(split: Split, rows: int | None):
    """The training rows every search uses (all of them, or one fixed random sample)."""
    if rows is None or rows >= len(split.X_train):
        return split.X_train, split.y_train
    X = split.X_train.sample(rows, random_state=RANDOM_STATE)
    return X, split.y_train.loc[X.index]


def folds(n_splits: int) -> KFold:
    """The fold generator used everywhere (fixed seed, so every candidate sees the same folds)."""
    return KFold(n_splits=n_splits, shuffle=True, random_state=RANDOM_STATE)
