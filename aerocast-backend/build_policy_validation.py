"""
Validates the Policy Lab evaluator and writes data/policy_validation.json.

1. Known effect: the 2020 COVID-19 lockdowns should show large NO2 decreases.
2. False alarms: 60 random "measures" that never happened (random city, start in 2023-2025,
   30/60/90 days). The share flagged "clear" is the false-alarm rate (slightly overstated,
   since real events can fall in these periods).

Run after build_policy_data.py: python build_policy_validation.py (about three minutes)
"""

import json
import random
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import policy_lab as P

BASE = Path(__file__).resolve().parent
OUT = BASE / "data" / "policy_validation.json"
N_RANDOM = 60
SEED = 7


def main():
    P._cfg["data_dir"] = BASE / "data"
    idx = P._index()
    rows = []
    for ex in P.EXAMPLES:
        r = P.evaluate(ex["city"], ex["pollutant"], ex["start"], ex["end"])
        rows.append({"label": ex["label"], "verdict": r["verdict"]["code"], "pct": r["effect"]["pct"],
                     "ci_pct": r["effect"]["ci_pct"], "p_value": r["placebo"]["p_value"], "oob_r2": r["fit"]["r2"]})
        print(f"{ex['label']:28s} {r['verdict']['label']:18s} {r['effect']['pct']:+.0%}  p={r['placebo']['p_value']}")

    rng = random.Random(SEED)
    candidates = [c["k"] for c in idx["cities"] if "no2" in idx["coverage"][c["k"]]["pollutants"]
                  and idx["coverage"][c["k"]]["pollutants"]["no2"][0] <= "2021-01-01"]
    nulls, tries = [], 0
    while len(nulls) < N_RANDOM and tries < N_RANDOM * 4:
        tries += 1
        city = rng.choice(candidates)
        start = date(2023, 1, 1) + timedelta(days=rng.randrange(0, 1000))
        length = rng.choice((30, 60, 90))
        try:
            r = P.evaluate(city, "no2", str(start), str(start + timedelta(days=length - 1)))
        except P.PolicyError:
            continue
        ci = r["effect"]["ci_pct"] or [0, 0]
        nulls.append({"city": city, "start": str(start), "days": length, "verdict": r["verdict"]["code"],
                      "pct": r["effect"]["pct"], "p_value": r["placebo"]["p_value"],
                      "interval_excludes_zero": bool(ci[0] > 0 or ci[1] < 0)})
    share = lambda key, val: round(sum(n[key] == val for n in nulls) / len(nulls), 3)  # noqa: E731
    summary = {
        "random_tests": len(nulls),
        "clear_rate": share("verdict", "clear"),
        "possible_rate": share("verdict", "possible"),
        "interval_alone_rate": round(sum(n["interval_excludes_zero"] for n in nulls) / len(nulls), 3),
        "lockdowns_clear": sum(r["verdict"] == "clear" for r in rows), "lockdowns": len(rows),
    }
    OUT.write_text(json.dumps({"generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                               "summary": summary, "lockdowns": rows, "random_tests": nulls}, indent=1))
    print(f"\nRandom no-measure tests: {len(nulls)}; flagged clear {summary['clear_rate']:.1%}, possible "
          f"{summary['possible_rate']:.1%}; interval alone would have flagged {summary['interval_alone_rate']:.1%}")
    print(f"Lockdowns flagged clear: {summary['lockdowns_clear']} of {summary['lockdowns']}")


if __name__ == "__main__":
    main()
