"""The three search strategies. Every candidate is scored the same way and checkpointed as soon as it
finishes, so a stopped run loses at most one candidate. Checkpoints are in
<results>/checkpoints/<model>/ (one JSON line per candidate) and <results>/optuna_studies.db.
"""
import gc
import json
import logging
import os
import time

import numpy as np
from sklearn.model_selection import cross_validate

from .config import RANDOM_STATE
from .metrics import CV_SCORERS, cv_summary

log = logging.getLogger("tuning")


def _jsonable(params: dict) -> dict:
    """Plain Python types, so parameters can be written to JSON and compared reliably."""
    out = {}
    for k, v in params.items():
        if isinstance(v, (np.integer,)):
            v = int(v)
        elif isinstance(v, (np.floating,)):
            v = float(v)
        out[k] = v
    return dict(sorted(out.items()))


class TrialLog:
    """Append-only JSON-lines checkpoint for one model and one strategy."""

    def __init__(self, path):
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        self.records = []
        if path.exists():
            with open(path, encoding="utf-8") as f:
                self.records = [json.loads(line) for line in f if line.strip()]

    def done_indices(self):
        return {r["trial"] for r in self.records if r.get("status") == "ok"}

    def append(self, record: dict):
        with open(self.path, "a", encoding="utf-8") as f:
            f.write(json.dumps(record) + "\n")
            f.flush()
            os.fsync(f.fileno())            # make sure it is on disk before moving on
        self.records.append(record)

    def best(self, metric="rmse"):
        ok = [r for r in self.records if r.get("status") == "ok"]
        return min(ok, key=lambda r: r[f"{metric}_mean"]) if ok else None


def score_candidate(spec, params, X, y, cv) -> dict:
    """Cross-validate one configuration (fold models are not kept)."""
    estimator = spec.build(params)
    started = time.time()
    result = cross_validate(estimator, X, y, cv=cv, scoring=CV_SCORERS, n_jobs=spec.cv_jobs,
                            return_estimator=False, error_score="raise")
    summary = cv_summary(result)
    summary["wall_time_s"] = round(time.time() - started, 2)
    del estimator, result
    gc.collect()
    return summary


def _run_candidates(spec, strategy, candidates, X, y, cv, trial_log, memory_note):
    """Score a fixed list of candidates (Grid and Random), skipping any already checkpointed."""
    done = trial_log.done_indices()
    for i, params in enumerate(candidates):
        if i in done:
            continue
        params = _jsonable(params)
        try:
            s = score_candidate(spec, params, X, y, cv)
            trial_log.append({"model": spec.key, "strategy": strategy, "trial": i, "status": "ok",
                              "params": params, **s})
            log.info("%s %-8s %3d/%d  RMSE %.4f  (%.0fs)  %s  %s", spec.key, strategy, i + 1, len(candidates),
                     s["rmse_mean"], s["wall_time_s"], params, memory_note())
        except MemoryError:
            gc.collect()
            trial_log.append({"model": spec.key, "strategy": strategy, "trial": i, "status": "failed",
                              "params": params, "error": "MemoryError"})
            log.warning("%s %s trial %d ran out of memory; recorded as failed and skipped", spec.key, strategy, i)


def grid_search(spec, X, y, cv, trial_log, budget, memory_note):
    candidates = spec.grid_candidates()[:budget]
    _run_candidates(spec, "grid", candidates, X, y, cv, trial_log, memory_note)


def random_search(spec, X, y, cv, trial_log, budget, memory_note):
    # Seeded, so a resumed run gets the same candidate list.
    rng = np.random.default_rng(RANDOM_STATE)
    candidates = [spec.sample(rng) for _ in range(budget)]
    _run_candidates(spec, "random", candidates, X, y, cv, trial_log, memory_note)


def bayesian_search(spec, X, y, cv, trial_log, budget, storage, memory_note):
    """Optuna (TPE sampler). The study is stored in SQLite, so a stopped run resumes."""
    import optuna
    optuna.logging.set_verbosity(optuna.logging.WARNING)

    study = optuna.create_study(study_name=f"aerocast_{spec.key}", storage=storage, load_if_exists=True,
                                direction="minimize", sampler=optuna.samplers.TPESampler(seed=RANDOM_STATE))
    for t in study.get_trials(deepcopy=False, states=(optuna.trial.TrialState.RUNNING,)):
        study._storage.set_trial_state_values(t._trial_id, state=optuna.trial.TrialState.FAIL)
    complete = len(study.get_trials(deepcopy=False, states=(optuna.trial.TrialState.COMPLETE,)))
    remaining = budget - complete
    if remaining <= 0:
        return

    def objective(trial):
        params = _jsonable(spec.suggest(trial))
        s = score_candidate(spec, params, X, y, cv)
        for k, v in s.items():
            trial.set_user_attr(k, v)
        trial_log.append({"model": spec.key, "strategy": "bayesian", "trial": trial.number, "status": "ok",
                          "params": params, **s})
        log.info("%s bayesian %3d/%d  RMSE %.4f  (%.0fs)  %s  %s", spec.key, trial.number + 1, budget,
                 s["rmse_mean"], s["wall_time_s"], params, memory_note())
        return s["rmse_mean"]

    study.optimize(objective, n_trials=remaining, gc_after_trial=True, catch=(MemoryError,))
