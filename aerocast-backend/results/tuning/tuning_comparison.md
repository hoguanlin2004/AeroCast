| Model | Strategy | Hyperparameters | CV RMSE | Test MAE | Test RMSE | Test R² | Category acc | Rank |
|---|---|---|---|---|---|---|---|---|
| Linear Regression | Baseline (library defaults) | alpha=0.0, degree=1 | 15.346 ± 0.042 | 11.192 | 15.379 | 0.8725 | 82.20% | 4 |
| Linear Regression | Grid Search | alpha=1.0, degree=2 | 14.004 ± 0.055 | 9.470 | 14.066 | 0.8933 | 84.81% | 2 |
| Linear Regression | Random Search **(best)** | alpha=1.2703, degree=2 | 14.004 ± 0.055 | 9.470 | 14.066 | 0.8933 | 84.81% | 1 |
| Linear Regression | Bayesian Optimisation (Optuna TPE) | alpha=0.0306, degree=2 | 14.004 ± 0.055 | 9.470 | 14.066 | 0.8933 | 84.81% | 3 |
| Decision Tree | Baseline (library defaults) | library defaults | 15.594 ± 0.095 | 7.271 | 15.536 | 0.8698 | 92.71% | 5 |
| Decision Tree | Grid Search **(best)** | max_depth=14, min_samples_leaf=50 | 12.014 ± 0.062 | 6.531 | 11.937 | 0.9232 | 92.30% | 1 |
| Decision Tree | Random Search | max_depth=17, min_samples_leaf=61 | 12.047 ± 0.071 | 6.570 | 11.988 | 0.9225 | 92.19% | 3 |
| Decision Tree | Bayesian Optimisation (Optuna TPE) | max_depth=15, min_samples_leaf=56 | 12.034 ± 0.072 | 6.541 | 11.945 | 0.9231 | 92.22% | 2 |
| Decision Tree | Manual (current project settings) | max_depth=12, min_samples_leaf=5 | 12.231 ± 0.078 | 6.530 | 12.095 | 0.9211 | 92.75% | 4 |
| Random Forest | Baseline (library defaults) | library defaults | 10.878 ± 0.031 | 5.908 | 10.835 | 0.9367 | 93.15% | 4 |
| Random Forest | Grid Search **(best)** | max_depth=20, max_features=0.5, min_samples_leaf=1, n_estimators=200 | 10.663 ± 0.019 | 5.919 | 10.620 | 0.9392 | 93.21% | 1 |
| Random Forest | Random Search | max_depth=33, max_features=0.6267, min_samples_leaf=2, n_estimators=152 | 10.671 ± 0.019 | 5.859 | 10.634 | 0.9390 | 93.28% | 2 |
| Random Forest | Bayesian Optimisation (Optuna TPE) | max_depth=19, max_features=0.4568, min_samples_leaf=2, n_estimators=153 | 10.671 ± 0.017 | 5.919 | 10.637 | 0.9390 | 93.23% | 3 |
| Random Forest | Manual (current project settings) | max_depth=14, min_samples_leaf=3, n_estimators=100 | 10.913 ± 0.036 | 5.956 | 10.890 | 0.9360 | 93.29% | 5 |
| Gradient Boosting | Baseline (library defaults) | library defaults | 11.315 ± 0.033 | 6.912 | 11.313 | 0.9310 | 92.67% | 5 |
| Gradient Boosting | Grid Search | l2_regularization=1.0, learning_rate=0.05, max_leaf_nodes=255, min_samples_leaf=20 | 10.604 ± 0.023 | 5.906 | 10.549 | 0.9400 | 93.69% | 3 |
| Gradient Boosting | Random Search | l2_regularization=7.8606, learning_rate=0.0258, max_leaf_nodes=238, min_samples_leaf=83 | 10.578 ± 0.031 | 5.899 | 10.519 | 0.9403 | 93.59% | 2 |
| Gradient Boosting | Bayesian Optimisation (Optuna TPE) **(best)** | l2_regularization=5.5454, learning_rate=0.0319, max_leaf_nodes=255, min_samples_leaf=34 | 10.577 ± 0.029 | 5.897 | 10.532 | 0.9402 | 93.70% | 1 |
| Gradient Boosting | Manual (current project settings) | learning_rate=0.05, max_leaf_nodes=127, min_samples_leaf=100 | 10.609 ± 0.025 | 5.997 | 10.566 | 0.9398 | 93.43% | 4 |
