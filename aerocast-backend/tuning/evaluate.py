"""Final evaluation, the same for every model and strategy: 5-fold CV on the full training set,
then one fit scored on the untouched 20% test set. Each strategy's best configuration is chosen by
CV RMSE during the search, never by the test set.
"""
import gc
import json
import logging
import os
import tempfile
import time

from sklearn.model_selection import cross_validate

from .metrics import CV_SCORERS, cv_summary, regression_metrics

log = logging.getLogger("tuning")


def _model_size_mb(model) -> float:
    """Size of the saved model file in MB."""
    import joblib
    fd, path = tempfile.mkstemp(suffix=".joblib")
    os.close(fd)
    try:
        joblib.dump(model, path)
        return round(os.path.getsize(path) / 1e6, 2)
    finally:
        os.remove(path)


def final_evaluation(spec, strategy, params, split, cv, out_path, search_info=None) -> dict:
    if out_path.exists():
        return json.loads(out_path.read_text(encoding="utf-8"))

    started = time.time()
    cv_result = cross_validate(spec.build(params), split.X_train, split.y_train, cv=cv, scoring=CV_SCORERS,
                               n_jobs=spec.cv_jobs, return_estimator=False, error_score="raise")
    cv_stats = cv_summary(cv_result)
    del cv_result
    gc.collect()

    model = spec.build(params)
    t0 = time.time()
    model.fit(split.X_train, split.y_train)
    fit_s = time.time() - t0
    t0 = time.time()
    pred = model.predict(split.X_test)
    predict_s = time.time() - t0
    test = regression_metrics(split.y_test, pred)
    train_r2 = regression_metrics(split.y_train, model.predict(split.X_train))["r2"]
    extra = {}
    if hasattr(model, "n_iter_"):
        extra["trees_used"] = int(model.n_iter_)            # Gradient Boosting with early stopping
    size_mb = _model_size_mb(model)
    del model, pred
    gc.collect()

    record = {
        "model": spec.key, "model_label": spec.label, "strategy": strategy, "params": params,
        "cv": cv_stats, "test": test, "train_r2": train_r2, "fit_time_s": round(fit_s, 2),
        "predict_time_s": round(predict_s, 3), "model_size_mb": size_mb,
        "eval_wall_time_s": round(time.time() - started, 1), **extra, **(search_info or {}),
    }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(record, indent=2), encoding="utf-8")
    log.info("%s %-8s FINAL  CV RMSE %.4f ± %.4f | test RMSE %.4f, MAE %.4f, R² %.4f | %.0fs",
             spec.key, strategy, cv_stats["rmse_mean"], cv_stats["rmse_std"], test["rmse"], test["mae"],
             test["r2"], record["eval_wall_time_s"])
    return record
