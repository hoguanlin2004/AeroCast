"""
Builds the forecast-trust files from the deployed 3-day forecast's held-out 2026 predictions:
data/forecast_calibration.json, data/forecast_reliability.json and data/forecast_trust_eval.json.
Nothing is retrained.

The calibration is checked on alternating two-week blocks of the 2026 test days (fitted on even
blocks, judged on odd ones): range coverage, Brier scores against simpler baselines,
reliability-diagram points and early-warning rates.
The deployed calibration is then refitted on all test days.

Run: python build_forecast_trust.py (about a minute)
"""

import json
from datetime import datetime, timezone
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from scipy.stats import norm

import forecast_data as fd
import forecast_trust as ft

BASE = Path(__file__).resolve().parent
DATA = BASE / "data"
MODELS = BASE / "models"
TEST_START = pd.Timestamp("2026-01-01")
EDGES = [0, 25, 50, 75, 100, 150, 200, 300, 500.01]
THRESHOLDS = (50, 100, 150)
WARN_TRIGGERS = (0.3, 0.5)
MIN_CITY_DAYS = 60            # fewer test days than this: "not enough data" for the reliability map
SKILL_MARGIN = 0.03           # within +/-3% of "same as today" counts as about the same


def category(v):
    return np.digitize(np.asarray(v, float), ft.CATEGORY_EDGES, right=True)


def load_test():
    info = json.loads((DATA / "forecast_results.json").read_text())
    key, mode = info["deploy_key"], info["target_mode"]
    wide = fd.load_waqi_daily(DATA / "waqi_daily")
    wide, removed = fd.drop_implausible(wide)
    df = fd.add_features_and_targets(wide)
    df = fd.attach_city_mean(df, pd.Series(json.loads((DATA / "forecast_city_means.json").read_text())))
    tests = {}
    for h in fd.HORIZONS:
        t = df[(df["Date"] >= TEST_START) & df[f"target_{h}"].notna()].copy()
        model = joblib.load(MODELS / f"forecast_{key}_h{h}.joblib")
        p = model.predict(t[fd.TODAY_FEATURES]) + (t["aqi"].to_numpy() if mode == "change" else 0)
        t["pred"] = np.clip(p, 0, 500)
        t["y"] = t[f"target_{h}"]
        tests[h] = t[["city_key", "Date", "aqi", "pred", "y"]].reset_index(drop=True)
    return tests, info, removed


def chances(Q, threshold):
    return np.array([ft.chance_above(q, threshold) for q in Q])


def reliability_points(prob, outcome):
    pts = []
    edges = np.linspace(0, 1, 11)
    for lo, hi in zip(edges[:-1], edges[1:]):
        sel = (prob >= lo) & (prob < hi if hi < 1 else prob <= hi)
        if sel.sum() >= 50:
            pts.append({"stated": round(float(prob[sel].mean()), 3), "happened": round(float(outcome[sel].mean()), 3),
                        "n": int(sel.sum())})
    return pts


def evaluate(t, h):
    block = ((t["Date"] - TEST_START).dt.days // 14) % 2
    cal, ev = t[block == 0], t[block == 1]
    band = ft.fit_bands(cal["pred"], cal["y"] - cal["pred"], EDGES)
    Q = np.vstack([ft.quantiles_for(band, p) for p in ev["pred"].to_numpy()])
    y, p = ev["y"].to_numpy(), ev["pred"].to_numpy()
    err_cal = (cal["y"] - cal["pred"]).to_numpy()
    mae_cal, rmse_cal = float(np.mean(np.abs(err_cal))), float(np.sqrt(np.mean(err_cal ** 2)))
    bad = y > 100

    def cover(lo, hi, mask=None):
        inside = (y >= lo) & (y <= hi)
        return round(float(inside[mask].mean() if mask is not None else inside.mean()), 4)

    out = {
        "rows_fitted": int(len(cal)), "rows_checked": int(len(ev)), "bands": band["edges"],
        "coverage80": cover(Q[:, 9], Q[:, 89]), "coverage90": cover(Q[:, 4], Q[:, 94]),
        "coverage80_bad_days": cover(Q[:, 9], Q[:, 89], bad),
        "width80": round(float(np.mean(Q[:, 89] - Q[:, 9])), 1),
        "old_range": {"half_width": round(mae_cal, 2), "coverage": cover(p - mae_cal, p + mae_cal),
                      "coverage_bad_days": cover(p - mae_cal, p + mae_cal, bad)},
        "thresholds": {},
    }
    for T in THRESHOLDS:
        o = (y > T).astype(float)
        probs = {
            "calibrated": chances(Q, T),
            "single number (0% or 100%)": (p > T).astype(float),
            "normal error model": 1 - norm.cdf((T - p) / rmse_cal),
            "base rate": np.full(len(y), float(np.mean(cal["y"] > T))),
        }
        brier = {k: round(float(np.mean((v - o) ** 2)), 4) for k, v in probs.items()}
        out["thresholds"][str(T)] = {
            "base_rate": round(float(o.mean()), 4), "brier": brier,
            "skill_vs_base_rate": round(1 - brier["calibrated"] / brier["base rate"], 3),
            "reliability": reliability_points(probs["calibrated"], o),
        }
        if T == 100:
            warn = {"single number": p > T}
            warn.update({f"{int(c * 100)}% chance": probs["calibrated"] >= c for c in WARN_TRIGGERS})
            out["early_warning_100"] = {
                name: {"bad_days_warned": round(float(w[o == 1].mean()), 3),
                       "false_alarms": round(float((o[w] == 0).mean()), 3) if w.any() else None,
                       "warnings": int(w.sum())}
                for name, w in warn.items()}
    return out


def city_reliability(tests):
    cities, rows = {}, {h: t for h, t in tests.items()}
    keys = sorted(set(tests[1]["city_key"]))
    groups = {h: dict(tuple(t.groupby("city_key"))) for h, t in rows.items()}
    for k in keys:
        rec = {"mae": [], "pmae": [], "skill": [], "cat": []}
        for h in fd.HORIZONS:
            g = groups[h].get(k)
            if g is None or len(g) == 0:
                rec["mae"].append(None); rec["pmae"].append(None); rec["skill"].append(None); rec["cat"].append(None)
                continue
            mae = float(np.mean(np.abs(g["y"] - g["pred"])))
            pmae = float(np.mean(np.abs(g["y"] - g["aqi"])))
            rec["mae"].append(round(mae, 2))
            rec["pmae"].append(round(pmae, 2))
            rec["skill"].append(round(1 - mae / pmae, 3) if pmae > 0 else None)
            rec["cat"].append(round(float(np.mean(category(g["y"]) == category(g["pred"]))), 3))
        g1 = groups[1].get(k)
        n = int(len(g1)) if g1 is not None else 0
        rec["n"] = n
        rec["bias"] = round(float(np.mean(g1["pred"] - g1["y"])), 2) if n else None
        s = rec["skill"][0]
        rec["grade"] = ("few" if n < MIN_CITY_DAYS or s is None else
                        "better" if s >= SKILL_MARGIN else "worse" if s <= -SKILL_MARGIN else "similar")
        cities[k] = rec
    return cities


def main():
    tests, info, removed = load_test()
    print(f"Test predictions rebuilt with {info['deploy_model']} ({info['target_mode']}); faulty readings removed: "
          f"{sum(removed.values()):,}")

    evaluation, horizons, overall = {}, {}, {}
    for h, t in tests.items():
        evaluation[str(h)] = evaluate(t, h)
        horizons[str(h)] = ft.fit_bands(t["pred"], t["y"] - t["pred"], EDGES)   # deployed: all test days
        y, p, a = t["y"], t["pred"], t["aqi"]
        overall[str(h)] = {"rows": int(len(t)), "mae": round(float(np.mean(np.abs(y - p))), 3),
                           "persistence_mae": round(float(np.mean(np.abs(y - a))), 3),
                           "category_acc": round(float(np.mean(category(y) == category(p))), 4)}

    period = [str(tests[1]["Date"].min().date()), str(tests[1]["Date"].max().date())]
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    method = ("Group-conditional (Mondrian) split-conformal prediction: empirical quantiles of the forecast "
              "error per horizon and forecast band, from the deployed model's held-out 2026 predictions "
              "(faulty sensors removed).")
    (DATA / "forecast_calibration.json").write_text(json.dumps({
        "generated": stamp, "method": method, "period": period, "levels": [round(float(x), 2) for x in ft.LEVELS],
        "model": info["deploy_model"], "horizons": horizons}, separators=(",", ":")))

    cities = city_reliability(tests)
    grades = pd.Series([c["grade"] for c in cities.values()]).value_counts().to_dict()
    (DATA / "forecast_reliability.json").write_text(json.dumps({
        "generated": stamp, "period": period, "model": info["deploy_model"],
        "method": ("Deployed model on the held-out 2026 test days (faulty sensors removed). skill = 1 - MAE / "
                   "MAE of 'tomorrow = today'; grade from the 1-day skill: better (+3% or more), similar, worse "
                   f"(-3% or less), few (under {MIN_CITY_DAYS} test days)."),
        "overall": {"horizons": overall, "grades": grades}, "cities": cities}, separators=(",", ":")))
    (DATA / "forecast_trust_eval.json").write_text(json.dumps({
        "generated": stamp, "period": period, "split": "alternating two-week blocks of 2026 (fit on even, check on odd)",
        "horizons": evaluation}, indent=1))

    # Report
    for h in ("1", "2", "3"):
        e = evaluation[h]
        print(f"\n{h} day(s) ahead  (fitted on {e['rows_fitted']:,} days, checked on {e['rows_checked']:,})")
        print(f"  80% range contains the outcome {e['coverage80']:.1%} of the time (bad-air days {e['coverage80_bad_days']:.1%}), "
              f"average width {e['width80']} AQI; 90% range {e['coverage90']:.1%}")
        print(f"  old 'forecast +/- {e['old_range']['half_width']}' range: {e['old_range']['coverage']:.1%} "
              f"(bad-air days {e['old_range']['coverage_bad_days']:.1%})")
        for T, r in e["thresholds"].items():
            b = r["brier"]
            print(f"  P(AQI > {T}): base rate {r['base_rate']:.1%}; Brier calibrated {b['calibrated']}, single number "
                  f"{b['single number (0% or 100%)']}, normal {b['normal error model']}, base rate {b['base rate']} "
                  f"(skill vs base rate {r['skill_vs_base_rate']:+.1%})")
        if h == "1":
            print("  reliability, AQI > 100:", [(pt["stated"], pt["happened"]) for pt in e["thresholds"]["100"]["reliability"]])
            for name, w in e["early_warning_100"].items():
                print(f"  warning for AQI > 100 by {name:14s}: {w['bad_days_warned']:.1%} of bad-air days warned, "
                      f"{w['false_alarms']:.1%} false alarms ({w['warnings']:,} warnings)")
    print("\nOverall on cleaned 2026 data:", {h: (o["mae"], o["persistence_mae"], o["category_acc"]) for h, o in overall.items()})
    print("Reliability grades (cities):", grades)


if __name__ == "__main__":
    main()
