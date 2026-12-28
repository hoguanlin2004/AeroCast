"""Hyperparameter tuning comparison for the AQI prediction models: an untuned baseline against Grid
Search, Random Search and Bayesian Optimisation (Optuna), on the same split, folds and metrics.

Run from the aerocast-backend folder:
    python -m tuning.run_tuning              # full run (resumes after a crash)
    python -m tuning.run_tuning --report-only
"""
