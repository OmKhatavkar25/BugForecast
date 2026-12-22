"""Evaluate the FROZEN models once on the untouched test partition and on the held-out repository.

    python scripts/evaluate.py

Writes ml/artifacts/evaluation.json. Do not iterate on model choices after looking at these numbers.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone

import joblib

from common import (
    ARTIFACT_DIR, CACHE_DIR, MODEL_VERSION, baseline_scores, bootstrap_difference, evaluate_scores,
    feature_names, load_dataset, load_schema, make_partitions,
)

NOTE_METRICS = {
    "recall_at_20": "bug-fixed files in the top 20% / all bug-fixed files, ranked WITHIN each snapshot, budget = ceil(0.2 * files), ties broken by file path",
    "aggregation": "macro = mean over snapshots with at least one positive; micro = pooled counts. Snapshots without positives are reported separately.",
}


def strip(m: dict) -> dict:
    return {k: v for k, v in m.items() if k not in {"per_snapshot_recall", "per_snapshot_keys"}}


def evaluate_split(name: str, df, models, feats) -> dict:
    X = df[feats].to_numpy(float)
    out = {"rows": int(len(df)), "positives": int(df["label"].sum()), "base_rate": round(float(df["label"].mean()), 4)}
    scored = {
        "baseline_commits_last_90d": baseline_scores(df),
        "logistic_regression": models["lr"].predict_proba(X)[:, 1],
        "random_forest": models["rf"].predict_proba(X)[:, 1],
    }
    full = {k: evaluate_scores(df, s) for k, s in scored.items()}
    for k, m in full.items():
        out[k] = strip(m)
    out["bootstrap_recall_at_20_macro"] = {
        "logistic_regression_minus_baseline": bootstrap_difference(
            full["logistic_regression"]["per_snapshot_recall"], full["logistic_regression"]["per_snapshot_keys"],
            full["baseline_commits_last_90d"]["per_snapshot_recall"], full["baseline_commits_last_90d"]["per_snapshot_keys"]),
        "random_forest_minus_baseline": bootstrap_difference(
            full["random_forest"]["per_snapshot_recall"], full["random_forest"]["per_snapshot_keys"],
            full["baseline_commits_last_90d"]["per_snapshot_recall"], full["baseline_commits_last_90d"]["per_snapshot_keys"]),
    }
    return out


def main() -> None:
    schema = load_schema()
    feats = feature_names(schema)
    df = load_dataset(schema=schema)
    parts = make_partitions(df, schema["prediction_horizon_days"])
    models = joblib.load(CACHE_DIR / "models.joblib")
    run = json.loads((ARTIFACT_DIR / "training_run.json").read_text(encoding="utf8"))

    evaluation = {
        "model_version": MODEL_VERSION,
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "feature_schema_version": schema["schema_version"],
        "prediction_horizon_days": schema["prediction_horizon_days"],
        "metric_definitions": NOTE_METRICS,
        "partitions": run["partitions"],
        "validation": run["validation"],
        "test": evaluate_split("test", parts.test, models, feats),
        "cross_project": {"repository": parts.holdout, **evaluate_split("cross_project", parts.cross_project, models, feats)},
        "disclaimer": (
            "Labels are commit-message proxies for bug-fix activity. Scores are RELATIVE rankings, not calibrated defect "
            "probabilities. Results vary between repositories; if the model does not beat the baseline that is reported as measured."
        ),
    }
    (ARTIFACT_DIR / "evaluation.json").write_text(json.dumps(evaluation, indent=2) + "\n", encoding="utf8")

    for split in ("test", "cross_project"):
        print(f"\n{split} ({evaluation[split]['rows']} rows, base rate {evaluation[split]['base_rate']})")
        for k in ("baseline_commits_last_90d", "logistic_regression", "random_forest"):
            m = evaluation[split][k]
            print(f"  {k:28s} recall@20={m['recall_at_20_macro']:.3f} precision@20={m['precision_at_20_macro']:.3f} "
                  f"pr_auc={m['pr_auc_average_precision']:.3f} roc_auc={m['roc_auc']:.3f}")
        b = evaluation[split]["bootstrap_recall_at_20_macro"]["logistic_regression_minus_baseline"]
        print(f"  LR - baseline recall@20 (macro): {b['mean_difference']} CI95 {b['ci95']} over {b['snapshots']} snapshots")


if __name__ == "__main__":
    main()
