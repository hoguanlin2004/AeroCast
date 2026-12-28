"""Builds the comparison outputs (tuning_comparison.xlsx/.csv/.md, all_trials.csv and figures/*.png)
from the checkpoint files, so they can be rebuilt at any time with --report-only.
"""
import json

import numpy as np
import pandas as pd

from .config import MODEL_ORDER, STRATEGY_LABELS, STRATEGY_ORDER
from .spaces import SPECS


def _fmt_params(p: dict) -> str:
    if not p:
        return "library defaults"
    return ", ".join(f"{k}={round(v, 4) if isinstance(v, float) else v}" for k, v in sorted(p.items()))


def load_finals(checkpoints) -> list:
    return [json.loads(p.read_text(encoding="utf-8")) for p in sorted(checkpoints.glob("*/*_final.json"))]


def load_trials(checkpoints) -> pd.DataFrame:
    rows = []
    for path in sorted(checkpoints.glob("*/*_trials.jsonl")):
        with open(path, encoding="utf-8") as f:
            rows += [json.loads(line) for line in f if line.strip()]
    if not rows:
        return pd.DataFrame()
    df = pd.DataFrame(rows)
    df["Model"] = df["model"].map(lambda k: SPECS[k].label)
    df["Strategy"] = df["strategy"].map(STRATEGY_LABELS)
    df["Hyperparameters"] = df["params"].map(_fmt_params)
    return df


def summary_table(finals: list) -> pd.DataFrame:
    rows = []
    for r in finals:
        cv, te = r["cv"], r["test"]
        rows.append({
            "Model": r["model_label"],
            "Strategy": STRATEGY_LABELS[r["strategy"]],
            "Hyperparameters": _fmt_params(r["params"]),
            "Candidates searched": r.get("candidates", 0),
            "Search time (min)": round(r.get("search_time_s", 0) / 60, 1),
            "Search CV RMSE": r.get("search_best_rmse"),
            "CV RMSE mean": cv["rmse_mean"], "CV RMSE sd": cv["rmse_std"],
            "CV MAE mean": cv["mae_mean"], "CV MAE sd": cv["mae_std"],
            "CV R² mean": cv["r2_mean"], "CV R² sd": cv["r2_std"],
            "CV category acc": cv["category_acc_mean"],
            "Test MAE": te["mae"], "Test MSE": te["mse"], "Test RMSE": te["rmse"], "Test R²": te["r2"],
            "Test within ±10": te["within10"], "Test within ±20": te["within20"],
            "Test category acc": te["category_acc"],
            "Train R²": r["train_r2"], "Train–test R² gap": r["train_r2"] - te["r2"],
            "Trees used": r.get("trees_used"),
            "Fit time (s)": r["fit_time_s"], "Model size (MB)": r["model_size_mb"],
            "_model": r["model"], "_strategy": r["strategy"],
        })
    df = pd.DataFrame(rows)
    if df.empty:
        return df
    df["_m"] = df["_model"].map({k: i for i, k in enumerate(MODEL_ORDER)})
    df["_s"] = df["_strategy"].map({k: i for i, k in enumerate(STRATEGY_ORDER)})
    df = df.sort_values(["_m", "_s"]).reset_index(drop=True)
    # Rank by cross-validated RMSE, never the test set.
    df["Rank within model (CV RMSE)"] = df.groupby("_model")["CV RMSE mean"].rank(method="min").astype(int)
    df["Best for model"] = np.where(df["Rank within model (CV RMSE)"] == 1, "yes", "")
    best = df["CV RMSE mean"].idxmin()
    df["Best overall"] = ""
    df.loc[best, "Best overall"] = "yes"
    return df.drop(columns=["_m", "_s"])


def _excel(summary, trials, path):
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    spaces = []
    for key in MODEL_ORDER:
        s = SPECS[key]
        spaces.append({"Model": s.label, "Baseline": _fmt_params(s.baseline),
                       "Grid points": "; ".join(f"{k}: {v}" for k, v in s.grid.items()),
                       "Budget per strategy (= grid size)": s.budget,
                       "Manual (current) settings": _fmt_params(s.manual) if s.manual else "same as baseline",
                       "Notes": s.notes})
    method = pd.DataFrame({"Item": [
        "Data", "Split", "Search scoring", "Search budget", "Selection rule", "Final evaluation", "Test metrics",
        "Random Search", "Bayesian Optimisation", "Checkpoints"], "Detail": [
        "Kaggle World Air Pollution and AQI Dataset (2014-2025), 331,920 rows, prepared exactly as in AeroCast_Model_Training.ipynb (IQR capping, 11 features).",
        "80/20 train/test, random_state=42: the same split as the deployed models. The test set is never used for tuning or selection.",
        "Every candidate is scored with K-fold cross-validation on the training data, with the same shuffled folds (random_state=42) for every model and strategy.",
        "Grid Search evaluates every grid point; Random Search and Bayesian Optimisation get exactly the same number of trials.",
        "Each strategy's best configuration is the one with the lowest cross-validated RMSE.",
        "Each strategy's best configuration, the baseline and the manual settings are all re-evaluated identically: 5-fold CV on the full training set, then one fit on the full training set scored on the test set.",
        "MAE, MSE, RMSE, R², share within ±10 and ±20 AQI, and US EPA health-category accuracy.",
        "Candidates drawn with a seeded random generator from the same ranges (and the same log/linear scales) as Bayesian Optimisation.",
        "Optuna 4 with the Tree-structured Parzen Estimator (TPE) sampler, seed 42; studies stored in SQLite.",
        "Every scored candidate and every final evaluation is written to disk immediately; a stopped run resumes where it left off.",
    ]})
    trial_cols = ["Model", "Strategy", "trial", "status", "Hyperparameters", "rmse_mean", "rmse_std", "mae_mean",
                  "r2_mean", "category_acc_mean", "wall_time_s"]
    trials_out = trials[[c for c in trial_cols if c in trials.columns]].rename(columns={
        "trial": "Trial", "status": "Status", "rmse_mean": "CV RMSE mean", "rmse_std": "CV RMSE sd",
        "mae_mean": "CV MAE mean", "r2_mean": "CV R² mean", "category_acc_mean": "CV category acc",
        "wall_time_s": "Time (s)"}) if not trials.empty else trials

    sheets = {"Summary": summary.drop(columns=["_model", "_strategy"]), "All trials": trials_out,
              "Search spaces": pd.DataFrame(spaces), "Method": method}
    with pd.ExcelWriter(path, engine="openpyxl") as xl:
        for name, df in sheets.items():
            df.to_excel(xl, sheet_name=name, index=False)
            ws = xl.sheets[name]
            ws.freeze_panes = "C2" if name in ("Summary", "All trials") else "B2"
            for cell in ws[1]:
                cell.font = Font(bold=True, color="FFFFFF")
                cell.fill = PatternFill("solid", fgColor="0D9488")
                cell.alignment = Alignment(wrap_text=True, vertical="center")
            for i, col in enumerate(df.columns, 1):
                lengths = df[col].map(lambda v: len(str(v)))
                typical = int(lengths.quantile(0.9)) if len(lengths) else 0
                width = min(60, max(10, typical + 2, len(str(col)) // 2 + 4))
                ws.column_dimensions[get_column_letter(i)].width = width
                if pd.api.types.is_float_dtype(df[col]):
                    pct = any(w in col for w in ("acc", "within"))
                    for row in ws.iter_rows(min_row=2, min_col=i, max_col=i):
                        row[0].number_format = "0.00%" if pct else "0.0000"
            if name == "Summary":
                hl = PatternFill("solid", fgColor="E6F6F4")
                best_col = list(df.columns).index("Best for model") + 1
                for row in ws.iter_rows(min_row=2):
                    if row[best_col - 1].value == "yes":
                        for c in row:
                            c.fill = hl


def _markdown(summary) -> str:
    cols = ["Model", "Strategy", "Hyperparameters", "CV RMSE", "Test MAE", "Test RMSE", "Test R²",
            "Category acc", "Rank"]
    lines = ["| " + " | ".join(cols) + " |", "|" + "---|" * len(cols)]
    for _, r in summary.iterrows():
        star = " **(best)**" if r["Best for model"] == "yes" else ""
        lines.append("| " + " | ".join([
            r["Model"], r["Strategy"] + star, r["Hyperparameters"],
            f"{r['CV RMSE mean']:.3f} ± {r['CV RMSE sd']:.3f}", f"{r['Test MAE']:.3f}", f"{r['Test RMSE']:.3f}",
            f"{r['Test R²']:.4f}", f"{100 * r['Test category acc']:.2f}%", str(r["Rank within model (CV RMSE)"]),
        ]) + " |")
    return "\n".join(lines) + "\n"


def _charts(summary, trials, fig_dir):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    fig_dir.mkdir(parents=True, exist_ok=True)
    colors = {"baseline": "#94a3b8", "grid": "#f59e0b", "random": "#0d9488", "bayesian": "#6366f1", "manual": "#e11d48"}
    models = [SPECS[k].label for k in MODEL_ORDER if k in set(summary["_model"])]

    fig, axes = plt.subplots(1, 2, figsize=(16, 5))
    for ax, (col, sd, title) in zip(axes, [("CV RMSE mean", "CV RMSE sd", "5-fold CV RMSE on the training set (mean ± sd)"),
                                           ("Test RMSE", None, "RMSE on the hold-out test set")]):
        strategies = [s for s in STRATEGY_ORDER if s in set(summary["_strategy"])]
        w = 0.8 / len(strategies)
        for i, s in enumerate(strategies):
            sub = summary[summary["_strategy"] == s].set_index("Model")
            vals = [sub[col].get(m, np.nan) for m in models]
            errs = [sub[sd].get(m, np.nan) for m in models] if sd else None
            x = np.arange(len(models)) + (i - (len(strategies) - 1) / 2) * w
            ax.bar(x, vals, w, yerr=errs, capsize=2, label=STRATEGY_LABELS[s], color=colors[s])
        ax.set_xticks(np.arange(len(models)), models)
        ax.set_ylim(summary[col].min() * 0.9, summary[col].max() * 1.03)   # zoomed in so differences are visible
        ax.set_ylabel("RMSE (AQI points, lower is better)")
        ax.set_title(title)
        ax.spines[["top", "right"]].set_visible(False)
    axes[0].legend(fontsize=8)
    fig.tight_layout()
    fig.savefig(fig_dir / "tuning_rmse_comparison.png", dpi=150, bbox_inches="tight")
    plt.close(fig)

    if not trials.empty:
        ok = trials[trials["status"] == "ok"]
        keys = [k for k in MODEL_ORDER if k in set(ok["model"])]
        fig, axes = plt.subplots(1, len(keys), figsize=(4.5 * len(keys), 4), squeeze=False)
        for ax, k in zip(axes[0], keys):
            for s in ("grid", "random", "bayesian"):
                t = ok[(ok["model"] == k) & (ok["strategy"] == s)].sort_values("trial")
                if len(t):
                    ax.plot(np.arange(1, len(t) + 1), t["rmse_mean"].cummin(), label=STRATEGY_LABELS[s],
                            color=colors[s], lw=2)
            ax.set(title=SPECS[k].label, xlabel="Candidates evaluated", ylabel="Best CV RMSE so far")
            ax.spines[["top", "right"]].set_visible(False)
        axes[0][0].legend(fontsize=8)
        fig.suptitle("How quickly each search strategy finds a good configuration", fontweight="bold")
        fig.tight_layout()
        fig.savefig(fig_dir / "tuning_search_convergence.png", dpi=150, bbox_inches="tight")
        plt.close(fig)


def build_report(results_dir, checkpoints):
    finals = load_finals(checkpoints)
    if not finals:
        return None
    summary = summary_table(finals)
    trials = load_trials(checkpoints)
    summary.drop(columns=["_model", "_strategy"]).to_csv(results_dir / "tuning_comparison.csv", index=False)
    if not trials.empty:
        trials.drop(columns=["params"]).to_csv(results_dir / "all_trials.csv", index=False)
    (results_dir / "tuning_comparison.md").write_text(_markdown(summary), encoding="utf-8")
    _excel(summary, trials, results_dir / "tuning_comparison.xlsx")
    _charts(summary, trials, results_dir / "figures")
    return summary
