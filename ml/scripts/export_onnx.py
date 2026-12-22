"""Export the frozen Logistic Regression pipeline (log1p -> StandardScaler -> LogisticRegression) to ONNX.

    python scripts/export_onnx.py

Produces ml/artifacts/model.onnx, metadata.json and parity_samples.json (used by the Node.js parity test).
skl2onnx cannot convert FunctionTransformer(np.log1p), so the log1p step is built as an ONNX graph
(Add 1 -> Log) and merged with the converted scaler + classifier: model.onnx is the COMPLETE pipeline.
"""
from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone

import joblib
import numpy as np
import onnx
import onnxruntime as ort
from onnx import TensorProto, compose, helper
from skl2onnx import convert_sklearn
from skl2onnx.common.data_types import FloatTensorType
from sklearn.pipeline import Pipeline

from common import (
    ARTIFACT_DIR, CACHE_DIR, MODEL_VERSION, feature_names, load_dataset, load_schema, log1p_features, make_partitions,
)

OPSET = 17
IR_VERSION = 9
PARITY_TOLERANCE = 1e-4


def build_log1p_model(n_features: int) -> onnx.ModelProto:
    x = helper.make_tensor_value_info("input", TensorProto.FLOAT, [None, n_features])
    y = helper.make_tensor_value_info("log1p_out", TensorProto.FLOAT, [None, n_features])
    one = helper.make_tensor("one", TensorProto.FLOAT, [1], [1.0])
    nodes = [helper.make_node("Add", ["input", "one"], ["plus_one"]), helper.make_node("Log", ["plus_one"], ["log1p_out"])]
    graph = helper.make_graph(nodes, "log1p", [x], [y], initializer=[one])
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", OPSET)])
    model.ir_version = IR_VERSION
    return model


def export_pipeline(pipe: Pipeline, n_features: int) -> onnx.ModelProto:
    """pipe = [log1p, scale, clf]; returns one ONNX model: input -> (label, probabilities)."""
    scale, clf = pipe.named_steps["scale"], pipe.named_steps["clf"]
    inner = Pipeline([("scale", scale), ("clf", clf)])
    m2 = convert_sklearn(
        inner,
        initial_types=[("log1p_out", FloatTensorType([None, n_features]))],
        options={id(clf): {"zipmap": False}},  # numeric probability tensor instead of a list of dicts
        target_opset={"": OPSET, "ai.onnx.ml": 3},
    )
    m2.ir_version = IR_VERSION
    merged = compose.merge_models(build_log1p_model(n_features), m2, io_map=[("log1p_out", "log1p_out")])
    merged.ir_version = IR_VERSION
    onnx.checker.check_model(merged)
    return merged


def run_onnx(model: onnx.ModelProto, x32: np.ndarray) -> tuple[np.ndarray, list[str], str]:
    sess = ort.InferenceSession(model.SerializeToString(), providers=["CPUExecutionProvider"])
    outs = [o.name for o in sess.get_outputs()]
    result = sess.run(None, {sess.get_inputs()[0].name: x32})
    by_name = dict(zip(outs, result))
    return by_name["probabilities"], outs, sess.get_inputs()[0].name


def drift_reference(train_x: np.ndarray, names: list[str]) -> dict:
    ref = {}
    for j, n in enumerate(names):
        col = train_x[:, j]
        edges = np.unique(np.quantile(col, np.linspace(0.1, 0.9, 9)))
        idx = np.searchsorted(edges, col, side="left")  # number of edges strictly below the value
        counts = np.bincount(idx, minlength=len(edges) + 1) / len(col)
        ref[n] = {"edges": [float(e) for e in edges], "expected": [float(c) for c in counts],
                  "mean": float(col.mean()), "std": float(col.std())}
    return ref


def parity_vectors(train_x: np.ndarray, n_features: int) -> np.ndarray:
    rng = np.random.default_rng(7)
    sample = train_x[rng.choice(len(train_x), size=min(20, len(train_x)), replace=False)]
    edge = np.vstack([np.zeros(n_features), np.full(n_features, 5.0), train_x.max(axis=0) * 3])
    return np.vstack([sample, edge]).astype(np.float32)


def main() -> None:
    schema = load_schema()
    names = feature_names(schema)
    n = len(names)
    saved = joblib.load(CACHE_DIR / "models.joblib")
    pipe: Pipeline = saved["lr"]
    clf = pipe.named_steps["clf"]
    scale = pipe.named_steps["scale"]
    assert list(clf.classes_) == [0, 1], "positive class must be index 1"

    df = load_dataset(schema=schema)
    parts = make_partitions(df, schema["prediction_horizon_days"])
    train_x = parts.train[names].to_numpy(float)

    model = export_pipeline(pipe, n)
    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    (ARTIFACT_DIR / "model.onnx").write_bytes(model.SerializeToString())

    # --- parity: Python pipeline vs ONNX Runtime on identical float32 inputs ---------------------------------
    vectors = parity_vectors(train_x, n)
    onnx_proba, outputs, input_name = run_onnx(model, vectors)
    expected = pipe.predict_proba(vectors.astype(np.float64))[:, 1]
    max_diff = float(np.abs(onnx_proba[:, 1] - expected).max())
    if not max_diff < PARITY_TOLERANCE:
        raise SystemExit(f"ONNX parity FAILED: max |diff| = {max_diff}")

    # --- explanations reproduce the score in log-odds space ----------------------------------------------------
    z = scale.transform(log1p_features(vectors.astype(np.float64)))
    logit = clf.intercept_[0] + (z * clf.coef_[0]).sum(axis=1)
    explanation_diff = float(np.abs(1 / (1 + np.exp(-logit)) - expected).max())
    assert explanation_diff < 1e-9

    eval_path = ARTIFACT_DIR / "evaluation.json"
    evaluation = json.loads(eval_path.read_text(encoding="utf8")) if eval_path.exists() else None
    summary = None
    if evaluation:
        summary = {sp: {k: evaluation[sp][k]["recall_at_20_macro"] for k in
                        ("baseline_commits_last_90d", "logistic_regression", "random_forest")}
                   for sp in ("test", "cross_project")}
    meta = {
        "model_version": MODEL_VERSION,
        "model_type": "logistic_regression",
        "feature_schema_version": schema["schema_version"],
        "feature_names": names,
        "input": {"name": input_name, "dtype": "float32", "shape": [None, n]},
        "outputs": {"label": "label", "probabilities": "probabilities", "available": outputs},
        "positive_class_index": 1,
        "prediction_horizon_days": schema["prediction_horizon_days"],
        "labelling_rules_version": schema["labelling"]["rules_version"],
        "training_cutoff": str(parts.training_cutoff.date()),
        "selection_cutoff": str(parts.test_start.date()),
        "selection_note": "training_cutoff = last label-window end of any training row; selection_cutoff = start of the untouched test period (validation labels were used to choose C).",
        "dataset_id": json.loads((ARTIFACT_DIR.parent / "data" / "dataset_meta.json").read_text(encoding="utf8"))["dataset_id"],
        "trained_on": sorted(parts.train["repository"].unique().tolist()),
        "cross_project_holdout": parts.holdout,
        "preprocessing": {
            "transform": schema["model_input_transform"],
            "mean": [float(v) for v in scale.mean_],
            "scale": [float(v) for v in scale.scale_],
            "note": "x' = (log1p(x) - mean) / scale; both steps are INSIDE model.onnx, repeated here for exact explanations.",
        },
        "linear_model": {"coefficients": [float(v) for v in clf.coef_[0]], "intercept": float(clf.intercept_[0]),
                         "C": float(clf.C), "class_weight": "balanced"},
        "score_semantics": ("model_score is the output of a class-weighted logistic model: a RANKING signal, not a calibrated "
                            "probability of a defect. riskScore is a relative percentile rank within one analysis."),
        "drift_reference": drift_reference(train_x, names),
        "evaluation_summary_recall_at_20_macro": summary,
        "onnx_sha256": hashlib.sha256(model.SerializeToString()).hexdigest(),
        "onnx_opset": OPSET,
        "parity": {"tolerance": PARITY_TOLERANCE, "max_abs_diff": max_diff, "samples": int(len(vectors))},
        "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }
    (ARTIFACT_DIR / "metadata.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf8")
    (ARTIFACT_DIR / "parity_samples.json").write_text(json.dumps({
        "tolerance": PARITY_TOLERANCE, "feature_names": names,
        "vectors": vectors.astype(np.float64).tolist(), "expected_positive_probability": expected.tolist(),
    }) + "\n", encoding="utf8")
    print(f"model.onnx written ({len(model.SerializeToString())} bytes); outputs={outputs}; ONNX parity max|diff|={max_diff:.2e} "
          f"(tolerance {PARITY_TOLERANCE}); explanation max|diff|={explanation_diff:.1e}")


if __name__ == "__main__":
    main()
