"""Metric definitions shared by every model and strategy."""
import numpy as np
from sklearn.metrics import make_scorer, mean_absolute_error, mean_squared_error, r2_score

# US EPA AQI category cut-offs, as used on the website and in the notebooks.
CATEGORY_CUTS = [50, 100, 150, 200, 300]


def aqi_category(values):
    return np.digitize(np.asarray(values, dtype=float), CATEGORY_CUTS, right=True)


def category_accuracy(y_true, y_pred):
    return float(np.mean(aqi_category(y_true) == aqi_category(y_pred)))


def regression_metrics(y_true, y_pred) -> dict:
    """Everything reported for the hold-out test set."""
    y_true = np.asarray(y_true, dtype=float)
    y_pred = np.asarray(y_pred, dtype=float)
    err = np.abs(y_true - y_pred)
    mse = mean_squared_error(y_true, y_pred)
    return {
        "mae": float(mean_absolute_error(y_true, y_pred)),
        "mse": float(mse),
        "rmse": float(np.sqrt(mse)),
        "r2": float(r2_score(y_true, y_pred)),
        "within10": float(np.mean(err <= 10)),
        "within20": float(np.mean(err <= 20)),
        "category_acc": category_accuracy(y_true, y_pred),
    }


# scikit-learn maximises scores, so error metrics come back negative; cv_summary() flips them.
CV_SCORERS = {
    "rmse": "neg_root_mean_squared_error",
    "mae": "neg_mean_absolute_error",
    "r2": "r2",
    "category_acc": make_scorer(category_accuracy),
}
NEGATED = {"rmse", "mae"}


def cv_summary(cv_result: dict) -> dict:
    """Mean and standard deviation of each metric across the folds of sklearn's cross_validate()."""
    out = {}
    for name in CV_SCORERS:
        scores = np.asarray(cv_result[f"test_{name}"], dtype=float)
        if name in NEGATED:
            scores = -scores
        out[f"{name}_mean"] = float(scores.mean())
        out[f"{name}_std"] = float(scores.std())
    out["fit_time_mean"] = float(np.mean(cv_result["fit_time"]))
    return out
