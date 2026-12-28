"""Settings shared by every step of the tuning comparison."""
from dataclasses import dataclass, field
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
DATA_PATH = BACKEND_DIR / "data" / "raw" / "global_air_quality_2014_2025.csv"
DEFAULT_RESULTS_DIR = BACKEND_DIR / "results" / "tuning"

RANDOM_STATE = 42  # same seed as the training notebook
TEST_SIZE = 0.2  # 80/20 split, as in the training notebook

MODEL_ORDER = ("lr", "dt", "rf", "gb")
STRATEGY_ORDER = ("baseline", "grid", "random", "bayesian", "manual")
STRATEGY_LABELS = {
    "baseline": "Baseline (library defaults)",
    "grid": "Grid Search",
    "random": "Random Search",
    "bayesian": "Bayesian Optimisation (Optuna TPE)",
    "manual": "Manual (current project settings)",
}
SEARCH_STRATEGIES = ("grid", "random", "bayesian")


@dataclass
class RunConfig:
    """Options for one run (the defaults are the full run)."""
    results_dir: Path = DEFAULT_RESULTS_DIR
    search_folds: int = 3  # CV folds during the search
    eval_folds: int = 5  # CV folds for the final evaluation
    search_rows: int | None = None  # None = whole training set; int = fixed random sample
    max_trials: int | None = None  # caps every search budget (for quick tests)
    models: tuple = MODEL_ORDER
    strategies: tuple = ("baseline", "grid", "random", "bayesian", "manual")
    selection_metric: str = "rmse"  # lower is better, as in the training notebook
    extra: dict = field(default_factory=dict)

    @property
    def checkpoints(self) -> Path:
        return self.results_dir / "checkpoints"

    @property
    def optuna_storage(self) -> str:
        return f"sqlite:///{(self.results_dir / 'optuna_studies.db').as_posix()}"
