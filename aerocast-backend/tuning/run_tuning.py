"""Command-line entry point. Run from the aerocast-backend folder:

    python -m tuning.run_tuning                          # everything (resumes automatically)
    python -m tuning.run_tuning --models gb rf           # only some models
    python -m tuning.run_tuning --strategies baseline grid
    python -m tuning.run_tuning --search-rows 80000      # search on a fixed sample (faster)
    python -m tuning.run_tuning --report-only            # rebuild the tables/charts from checkpoints
    python -m tuning.run_tuning --fresh                  # discard checkpoints and start again

Progress, timings and memory use are logged to the console and to <results>/run.log.
"""
import argparse
import gc
import logging
import shutil
import sys
import time

from .config import RunConfig, SEARCH_STRATEGIES
from .data import folds, load_split, search_subset
from .evaluate import final_evaluation
from .report import build_report
from .search import TrialLog, bayesian_search, grid_search, random_search
from .spaces import SPECS

log = logging.getLogger("tuning")


def _memory_note():
    try:
        import psutil
        return f"[RAM in use: {psutil.Process().memory_info().rss / 1e9:.2f} GB]"
    except ImportError:
        return ""


def _setup_logging(results_dir):
    results_dir.mkdir(parents=True, exist_ok=True)
    fmt = logging.Formatter("%(asctime)s  %(message)s", "%Y-%m-%d %H:%M:%S")
    log.setLevel(logging.INFO)
    log.handlers.clear()
    for h in (logging.StreamHandler(sys.stdout), logging.FileHandler(results_dir / "run.log", encoding="utf-8")):
        h.setFormatter(fmt)
        log.addHandler(h)


def run(cfg: RunConfig):
    _setup_logging(cfg.results_dir)
    log.info("=== AeroCast tuning comparison | models %s | strategies %s | search rows %s | search %d-fold, "
             "final %d-fold ===", cfg.models, cfg.strategies, cfg.search_rows or "all training rows",
             cfg.search_folds, cfg.eval_folds)
    split = load_split(cfg.checkpoints)
    X_search, y_search = search_subset(split, cfg.search_rows)
    search_cv, eval_cv = folds(cfg.search_folds), folds(cfg.eval_folds)
    log.info("Train %d rows, test %d rows, search on %d rows %s", len(split.X_train), len(split.X_test),
             len(X_search), _memory_note())

    for key in cfg.models:
        spec = SPECS[key]
        budget = spec.budget if cfg.max_trials is None else min(spec.budget, cfg.max_trials)
        model_dir = cfg.checkpoints / key
        log.info("--- %s: budget %d candidates per search strategy ---", spec.label, budget)

        for strategy in cfg.strategies:
            final_path = model_dir / f"{strategy}_final.json"
            if strategy in SEARCH_STRATEGIES:
                trial_log = TrialLog(model_dir / f"{strategy}_trials.jsonl")
                started = time.time()
                if strategy == "grid":
                    grid_search(spec, X_search, y_search, search_cv, trial_log, budget, _memory_note)
                elif strategy == "random":
                    random_search(spec, X_search, y_search, search_cv, trial_log, budget, _memory_note)
                else:
                    bayesian_search(spec, X_search, y_search, search_cv, trial_log, budget, cfg.optuna_storage,
                                    _memory_note)
                best = trial_log.best(cfg.selection_metric)
                if best is None:
                    log.warning("%s %s: no successful candidate; skipped", key, strategy)
                    continue
                ok = [r for r in trial_log.records if r.get("status") == "ok"]
                info = {"candidates": len(ok), "failed": len(trial_log.records) - len(ok),
                        "search_time_s": round(sum(r.get("wall_time_s", 0) for r in ok), 1),
                        "search_best_rmse": best["rmse_mean"], "search_rows": len(X_search),
                        "search_folds": cfg.search_folds}
                if not final_path.exists():
                    log.info("%s %s search finished in %.1f min; best %s", key, strategy,
                             (time.time() - started) / 60, best["params"])
                final_evaluation(spec, strategy, best["params"], split, eval_cv, final_path, info)
            elif strategy == "baseline":
                final_evaluation(spec, "baseline", spec.baseline, split, eval_cv, final_path)
            elif strategy == "manual" and spec.manual is not None:
                final_evaluation(spec, "manual", spec.manual, split, eval_cv, final_path)
            gc.collect()
        build_report(cfg.results_dir, cfg.checkpoints)      # refresh the shared table after every model

    summary = build_report(cfg.results_dir, cfg.checkpoints)
    log.info("=== Done. Unified table: %s ===", cfg.results_dir / "tuning_comparison.xlsx")
    return summary


def main(argv=None):
    p = argparse.ArgumentParser(description="AeroCast hyperparameter tuning comparison")
    p.add_argument("--models", nargs="+", choices=list(SPECS), default=list(SPECS))
    p.add_argument("--strategies", nargs="+", choices=["baseline", "grid", "random", "bayesian", "manual"],
                   default=["baseline", "grid", "random", "bayesian", "manual"])
    p.add_argument("--search-rows", type=int, default=None, help="score search candidates on a fixed sample")
    p.add_argument("--search-folds", type=int, default=3)
    p.add_argument("--eval-folds", type=int, default=5)
    p.add_argument("--max-trials", type=int, default=None, help="cap every search budget (smoke tests only)")
    p.add_argument("--results-dir", default=None)
    p.add_argument("--report-only", action="store_true")
    p.add_argument("--fresh", action="store_true", help="delete existing checkpoints first")
    a = p.parse_args(argv)

    cfg = RunConfig(models=tuple(a.models), strategies=tuple(a.strategies), search_rows=a.search_rows,
                    search_folds=a.search_folds, eval_folds=a.eval_folds, max_trials=a.max_trials)
    if a.results_dir:
        from pathlib import Path
        cfg.results_dir = Path(a.results_dir).resolve()
    if a.fresh and cfg.results_dir.exists():
        shutil.rmtree(cfg.results_dir)
    if a.report_only:
        _setup_logging(cfg.results_dir)
        s = build_report(cfg.results_dir, cfg.checkpoints)
        log.info("Report rebuilt from checkpoints: %s rows", 0 if s is None else len(s))
        return
    run(cfg)


if __name__ == "__main__":
    main()
