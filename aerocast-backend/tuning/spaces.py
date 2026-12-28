"""Search spaces: each model's baseline settings, Grid Search points, and Random Search and Bayesian
Optimisation ranges. All three strategies search the same hyperparameters over the same ranges,
with the same budget (the grid size).
"""
import math
from dataclasses import dataclass
from typing import Callable

from sklearn.ensemble import HistGradientBoostingRegressor, RandomForestRegressor
from sklearn.linear_model import LinearRegression, Ridge
from sklearn.model_selection import ParameterGrid
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import PolynomialFeatures, StandardScaler
from sklearn.tree import DecisionTreeRegressor

from .config import RANDOM_STATE


def _log_uniform(rng, low, high):
    return float(math.exp(rng.uniform(math.log(low), math.log(high))))


def _log_int(rng, low, high):
    return int(round(_log_uniform(rng, low, high)))


@dataclass
class ModelSpec:
    key: str
    label: str
    build: Callable[[dict], object]       # params -> unfitted estimator
    baseline: dict                        # library defaults (the untuned starting point)
    grid: dict                            # Grid Search points
    sample: Callable                      # Random Search: rng -> params (same ranges as Bayesian)
    suggest: Callable                     # Bayesian (Optuna): trial -> params
    manual: dict | None = None            # the project's current hand-chosen settings, for reference
    cv_jobs: int = 1                      # parallel CV folds (1 for models that already use every core)
    notes: str = ""

    @property
    def budget(self) -> int:
        return len(ParameterGrid(self.grid))

    def grid_candidates(self):
        return [dict(p) for p in ParameterGrid(self.grid)]


# Linear Regression
def _build_linear(p):
    degree, alpha = int(p.get("degree", 1)), float(p.get("alpha", 0.0))
    steps = [PolynomialFeatures(degree, include_bias=False)] if degree > 1 else []
    steps += [StandardScaler(), Ridge(alpha=alpha) if alpha > 0 else LinearRegression()]
    return make_pipeline(*steps)


LINEAR = ModelSpec(
    key="lr", label="Linear Regression",
    build=_build_linear,
    baseline={"degree": 1, "alpha": 0.0},                      # ordinary least squares, as deployed
    grid={"degree": [1, 2], "alpha": [0.01, 0.1, 1.0, 10.0, 100.0, 1000.0]},
    sample=lambda rng: {"degree": int(rng.integers(1, 3)), "alpha": _log_uniform(rng, 1e-3, 1e4)},
    suggest=lambda t: {"degree": t.suggest_int("degree", 1, 2), "alpha": t.suggest_float("alpha", 1e-3, 1e4, log=True)},
    cv_jobs=3,
    notes="Plain least-squares Linear Regression has no hyperparameters, so the tuned variants are its "
          "regularised form (Ridge, penalty alpha) with an optional degree-2 polynomial feature expansion. "
          "Inputs are standardised so the penalty treats every feature equally.",
)

# Decision Tree
DECISION_TREE = ModelSpec(
    key="dt", label="Decision Tree",
    build=lambda p: DecisionTreeRegressor(random_state=RANDOM_STATE, **p),
    baseline={},                                               # unlimited depth, leaf size 1
    grid={"max_depth": [6, 10, 14, 20, 30], "min_samples_leaf": [1, 5, 20, 50]},
    sample=lambda rng: {"max_depth": int(rng.integers(4, 41)), "min_samples_leaf": _log_int(rng, 1, 100)},
    suggest=lambda t: {"max_depth": t.suggest_int("max_depth", 4, 40),
                       "min_samples_leaf": t.suggest_int("min_samples_leaf", 1, 100, log=True)},
    manual={"max_depth": 12, "min_samples_leaf": 5},
    cv_jobs=3,
)

# Random Forest
RANDOM_FOREST = ModelSpec(
    key="rf", label="Random Forest",
    build=lambda p: RandomForestRegressor(random_state=RANDOM_STATE, n_jobs=-1, **p),
    baseline={},                                               # 100 trees, unlimited depth, all features
    grid={"n_estimators": [100, 200], "max_depth": [12, 20, 40], "min_samples_leaf": [1, 5],
          "max_features": [0.5, 1.0]},
    sample=lambda rng: {"n_estimators": int(rng.integers(50, 201)), "max_depth": int(rng.integers(8, 41)),
                        "min_samples_leaf": _log_int(rng, 1, 20), "max_features": float(rng.uniform(0.3, 1.0))},
    suggest=lambda t: {"n_estimators": t.suggest_int("n_estimators", 50, 200),
                       "max_depth": t.suggest_int("max_depth", 8, 40),
                       "min_samples_leaf": t.suggest_int("min_samples_leaf", 1, 20, log=True),
                       "max_features": t.suggest_float("max_features", 0.3, 1.0)},
    manual={"n_estimators": 100, "max_depth": 14, "min_samples_leaf": 3},
    cv_jobs=1,
    notes="max_depth 40 is effectively unlimited for this data. The number of trees is capped at 200 "
          "because fully grown forests of more trees need several GB of memory each.",
)

# Gradient Boosting
_GB_FIXED = dict(max_iter=2000, early_stopping=True, validation_fraction=0.1, n_iter_no_change=30,
                 random_state=RANDOM_STATE)

GRADIENT_BOOSTING = ModelSpec(
    key="gb", label="Gradient Boosting",
    build=lambda p: HistGradientBoostingRegressor(**({**_GB_FIXED, **p} if p else {"random_state": RANDOM_STATE})),
    baseline={},                                               # library defaults: 100 trees, lr 0.1, 31 leaves
    grid={"learning_rate": [0.05, 0.1, 0.2], "max_leaf_nodes": [31, 127, 255], "min_samples_leaf": [20, 100],
          "l2_regularization": [0.0, 1.0]},
    sample=lambda rng: {"learning_rate": _log_uniform(rng, 0.02, 0.3), "max_leaf_nodes": _log_int(rng, 15, 255),
                        "min_samples_leaf": _log_int(rng, 5, 200), "l2_regularization": float(rng.uniform(0.0, 10.0))},
    suggest=lambda t: {"learning_rate": t.suggest_float("learning_rate", 0.02, 0.3, log=True),
                       "max_leaf_nodes": t.suggest_int("max_leaf_nodes", 15, 255, log=True),
                       "min_samples_leaf": t.suggest_int("min_samples_leaf", 5, 200, log=True),
                       "l2_regularization": t.suggest_float("l2_regularization", 0.0, 10.0)},
    manual={"learning_rate": 0.05, "max_leaf_nodes": 127, "min_samples_leaf": 100},
    cv_jobs=1,
    notes="scikit-learn's HistGradientBoostingRegressor. Tuned variants use early stopping (up to 2,000 "
          "trees, stopping when a held-back 10% of each training fold stops improving for 30 rounds), so "
          "the number of trees is chosen automatically. The baseline is the library default (100 trees).",
)

SPECS = {s.key: s for s in (LINEAR, DECISION_TREE, RANDOM_FOREST, GRADIENT_BOOSTING)}
