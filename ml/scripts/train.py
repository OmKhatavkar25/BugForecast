"""Train the change-frequency baseline, Logistic Regression and Random Forest on CHRONOLOGICAL partitions.

    python scripts/train.py

1. load + validate dataset           2. chronological train / validation / test (+ purge, + holdout repo)
3. fit preprocessing on TRAIN only   4. train LR (small C grid) and RF
5. compare on VALIDATION             6. select + FREEZE the deployable model (Logistic Regression)

The test partition and the held-out repository are NOT touched here (see evaluate.py).
"""
from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone

import joblib
import numpy as np
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import FunctionTransformer, StandardScaler

from common import (
    ARTIFACT_DIR, CACHE_DIR, MODEL_VERSION, RANDOM_STATE, baseline_scores, evaluate_scores, feature_names,
    load_dataset, load_schema, log1p_features, make_partitions,
)

C_GRID = [0.01, 0.1, 1.0, 10.0]


def make_lr_pipeline(C: float) -> Pipeline:
    return Pipeline([
        ("log1p", FunctionTransformer(log1p_features, validate=False)),
        ("scale", StandardScaler()),  # fitted on the training partition only
        ("clf", LogisticRegression(C=C, class_weight="balanced", max_iter=5000, random_state=RANDOM_STATE)),
    ])


def make_rf() -> RandomForestClassifier:
    return RandomForestClassifier(n_estimators=300, min_samples_leaf=5, max_depth=10, class_weight="balanced_subsample",
                                  n_jobs=-1, random_state=RANDOM_STATE)


def slim(m: dict) -> dict:
    drop = {"per_snapshot_recall", "per_snapshot_keys"}
    return {k: v for k, v in m.items() if k not in drop}


def main() -> None:
    schema = load_schema()
    feats = feature_names(schema)
    df = load_dataset(schema=schema)
    parts = make_partitions(df, schema["prediction_horizon_days"])
    Xtr, ytr = parts.train[feats].to_numpy(float), parts.train["label"].to_numpy()

    results = {"baseline_commits_last_90d": slim(evaluate_scores(parts.validation, baseline_scores(parts.validation)))}

    lr_runs = {}
    best_c, best_pipe, best_key = None, None, None
    for C in C_GRID:
        pipe = make_lr_pipeline(C).fit(Xtr, ytr)
        proba = pipe.predict_proba(parts.validation[feats].to_numpy(float))[:, 1]
        m = evaluate_scores(parts.validation, proba)
        lr_runs[str(C)] = slim(m)
        key = (m["recall_at_20_macro"], m["pr_auc_average_precision"], -C)
        if best_key is None or key > best_key:
            best_c, best_pipe, best_key = C, pipe, key
    results["logistic_regression"] = {"selected_C": best_c, **lr_runs[str(best_c)], "grid": lr_runs}

    rf = make_rf().fit(Xtr, ytr)
    rf_val = evaluate_scores(parts.validation, rf.predict_proba(parts.validation[feats].to_numpy(float))[:, 1])
    results["random_forest"] = slim(rf_val)

    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    joblib.dump({"lr": best_pipe, "rf": rf, "C": best_c, "features": feats}, CACHE_DIR / "models.joblib")

    coef_hash = hashlib.sha256(np.concatenate([best_pipe[-1].coef_.ravel(), best_pipe[-1].intercept_]).tobytes()).hexdigest()[:16]
    rf_better = results["random_forest"]["recall_at_20_macro"] > results["logistic_regression"]["recall_at_20_macro"]
    run = {
        "model_version": MODEL_VERSION,
        "trained_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "selected_model": "logistic_regression",
        "selection_note": ("Logistic Regression is deployed for exact explanations and simple ONNX integration. "
                           + ("Random Forest scored higher on validation Recall@20% (macro): this accuracy/explainability trade-off is disclosed."
                              if rf_better else "Random Forest did not beat it on validation Recall@20% (macro).")),
        "frozen_coefficient_hash": coef_hash,
        "partitions": {
            "train_rows": len(parts.train), "validation_rows": len(parts.validation), "test_rows": len(parts.test),
            "cross_project_rows": len(parts.cross_project), "validation_start": str(parts.val_start.date()),
            "test_start": str(parts.test_start.date()), "training_cutoff": str(parts.training_cutoff.date()),
            "purged_rows": {"train": parts.purged_train, "validation": parts.purged_validation},
            "holdout_repository": parts.holdout,
        },
        "validation": results,
    }
    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    (ARTIFACT_DIR / "training_run.json").write_text(json.dumps(run, indent=2) + "\n", encoding="utf8")

    print(f"train={len(parts.train)} validation={len(parts.validation)} (validation starts {parts.val_start.date()})")
    for name, m in results.items():
        print(f"  {name:28s} recall@20={m['recall_at_20_macro']:.3f} precision@20={m['precision_at_20_macro']:.3f} "
              f"pr_auc={m['pr_auc_average_precision']:.3f} roc_auc={m['roc_auc']:.3f}")
    print(f"selected: logistic_regression (C={best_c}); frozen hash {coef_hash}")


if __name__ == "__main__":
    main()
