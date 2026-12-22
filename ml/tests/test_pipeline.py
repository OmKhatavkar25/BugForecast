"""Tests for the offline ML pipeline: feature order, temporal split, preprocessing leakage, ONNX parity,
deterministic metrics and explanation consistency. Run: python -m pytest tests -q (from ml/)."""
from __future__ import annotations

import json
import math

import numpy as np
import pandas as pd
import pytest
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import FunctionTransformer, StandardScaler

import common
from common import (
    DatasetError, KEY_COLUMNS, baseline_scores, feature_names, linear_contributions, load_schema, log1p_features,
    make_partitions, topk_metrics, validate_dataset,
)
from export_onnx import export_pipeline, run_onnx

SCHEMA = load_schema()
FEATS = feature_names(SCHEMA)


def synthetic(n_snapshots=40, files=12, seed=0, repos=("a/a", "b/b", "yargs/yargs")) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    rows = []
    for ri, r in enumerate(repos):
        for s in range(n_snapshots):
            date = pd.Timestamp("2020-01-01", tz="UTC") + pd.Timedelta(days=45 * s)
            for f in range(files):
                feats = {n: int(rng.integers(0, 50)) for n in FEATS}
                p = 1 / (1 + math.exp(-(feats["commits_last_90d"] - 25) / 8))
                rows.append({
                    "repository": r, "snapshot_sha": f"{ri:04d}{s:04d}".ljust(40, "a"), "snapshot_date": date.isoformat(),
                    "file_path": f"src/f{f}.js", "origin_path": f"src/f{f}.js", **feats,
                    "label": int(rng.random() < p), "future_fix_commits": 0,
                })
    df = pd.DataFrame(rows)
    return validate_dataset(df, SCHEMA)


def test_schema_declares_the_twelve_features_in_a_fixed_order():
    assert FEATS == [
        "lines_of_code", "file_age_days", "total_commits", "commits_last_30d", "commits_last_90d", "lines_added_90d",
        "lines_deleted_90d", "code_churn_90d", "unique_authors_90d", "previous_bug_fixes", "days_since_last_change",
        "change_coupling_count",
    ]


def test_dataset_validation_rejects_bad_input():
    df = synthetic(8, 6)
    bad = df.copy()
    bad.loc[0, "lines_of_code"] = float("nan")
    with pytest.raises(DatasetError):
        validate_dataset(bad.assign(snapshot_date=bad["snapshot_date"].astype(str)), SCHEMA)
    reordered = df[KEY_COLUMNS + FEATS[::-1] + ["label", "future_fix_commits"]]
    with pytest.raises(DatasetError, match="columns"):
        validate_dataset(reordered, SCHEMA)
    dup = pd.concat([df, df.iloc[:1]])
    with pytest.raises(DatasetError, match="Duplicate"):
        validate_dataset(dup.assign(snapshot_date=dup["snapshot_date"].astype(str)), SCHEMA)


def test_temporal_split_is_chronological_purged_and_holds_out_a_repository():
    df = synthetic()
    p = make_partitions(df, 90, holdout="yargs/yargs")
    assert set(p.cross_project["repository"]) == {"yargs/yargs"}
    for part in (p.train, p.validation, p.test):
        assert "yargs/yargs" not in set(part["repository"])
    h = pd.Timedelta(days=90)
    assert p.train["snapshot_date"].max() + h <= p.val_start          # training label windows end before validation
    assert p.validation["snapshot_date"].min() >= p.val_start
    assert p.validation["snapshot_date"].max() + h <= p.test_start    # validation windows end before the test period
    assert p.test["snapshot_date"].min() >= p.test_start
    assert p.purged_train > 0 and p.purged_validation > 0
    assert p.training_cutoff <= p.val_start
    # no identity appears in two partitions
    ids = lambda d: set(zip(d["repository"], d["snapshot_sha"], d["origin_path"]))  # noqa: E731
    assert not (ids(p.train) & ids(p.validation)) and not (ids(p.validation) & ids(p.test))


def test_preprocessing_is_fitted_on_training_data_only():
    df = synthetic()
    p = make_partitions(df, 90)
    pipe = Pipeline([("log1p", FunctionTransformer(log1p_features)), ("scale", StandardScaler()),
                     ("clf", LogisticRegression(max_iter=500))])
    pipe.fit(p.train[FEATS].to_numpy(float), p.train["label"])
    expected_mean = log1p_features(p.train[FEATS].to_numpy(float)).mean(axis=0)
    np.testing.assert_allclose(pipe.named_steps["scale"].mean_, expected_mean)
    all_mean = log1p_features(df[FEATS].to_numpy(float)).mean(axis=0)
    assert not np.allclose(pipe.named_steps["scale"].mean_, all_mean)  # would be equal if val/test leaked in


def test_topk_metrics_use_ceil_budget_and_deterministic_tie_breaking():
    df = pd.DataFrame({
        "repository": "r", "snapshot_sha": "s" * 40, "file_path": [f"f{i}.js" for i in range(7)],
        "label": [1, 0, 0, 1, 0, 0, 0],
    })
    tied = np.ones(7)
    m1 = topk_metrics(df, tied)
    m2 = topk_metrics(df.sample(frac=1, random_state=3), tied.copy()[:7])  # shuffled row order, identical scores
    assert m1["recall_at_20_macro"] == m2["recall_at_20_macro"]
    # ceil(0.2 * 7) = 2 -> ties resolved by path: f0, f1 -> one hit out of two positives
    assert m1["recall_at_20_macro"] == 0.5 and m1["precision_at_20_macro"] == 0.5
    better = topk_metrics(df, np.array([9, 0, 0, 8, 0, 0, 0.0]))
    assert better["recall_at_20_macro"] == 1.0 and better["precision_at_20_macro"] == 1.0


def test_snapshots_without_positives_are_reported_separately():
    df = pd.DataFrame({
        "repository": "r", "snapshot_sha": ["a" * 40] * 5 + ["b" * 40] * 5, "file_path": [f"f{i}.js" for i in range(10)],
        "label": [1, 0, 0, 0, 0] + [0] * 5,
    })
    m = topk_metrics(df, np.arange(10, 0, -1, dtype=float))
    assert m["snapshots"] == 2 and m["snapshots_without_positives"] == 1 and m["snapshots_with_positives"] == 1


def test_baseline_ranks_by_commits_last_90d():
    df = synthetic(2, 5)
    np.testing.assert_array_equal(baseline_scores(df), df["commits_last_90d"].to_numpy(float))


def _fit_pipeline(df):
    pipe = Pipeline([("log1p", FunctionTransformer(log1p_features)), ("scale", StandardScaler()),
                     ("clf", LogisticRegression(C=0.5, class_weight="balanced", max_iter=2000))])
    return pipe.fit(df[FEATS].to_numpy(float), df["label"])


def test_onnx_pipeline_matches_python_probabilities():
    df = synthetic(20, 8)
    pipe = _fit_pipeline(df)
    model = export_pipeline(pipe, len(FEATS))
    x = np.vstack([df[FEATS].to_numpy(float)[:50], np.zeros((1, len(FEATS))), np.full((1, len(FEATS)), 5000.0)]).astype(np.float32)
    proba, outputs, _ = run_onnx(model, x)
    assert outputs == ["label", "probabilities"]           # ZipMap disabled -> numeric tensor
    assert proba.shape == (len(x), 2) and proba.dtype == np.float32
    np.testing.assert_allclose(proba[:, 1], pipe.predict_proba(x.astype(np.float64))[:, 1], atol=1e-4)


def test_explanations_reproduce_the_model_score_in_log_odds_space():
    df = synthetic(20, 8)
    pipe = _fit_pipeline(df)
    scale, clf = pipe.named_steps["scale"], pipe.named_steps["clf"]
    x = df[FEATS].to_numpy(float)[:25]
    z = scale.transform(log1p_features(x))
    for xi, row in zip(z, x):
        contrib, logit = linear_contributions(xi, clf.coef_[0], clf.intercept_[0])
        assert logit == pytest.approx(clf.decision_function(scale.transform(log1p_features(row[None, :])))[0])
        assert common.sigmoid(logit) == pytest.approx(pipe.predict_proba(row[None, :])[0, 1])
        assert contrib.sum() + clf.intercept_[0] == pytest.approx(logit)


def test_training_is_deterministic():
    df = synthetic(20, 8)
    a, b = _fit_pipeline(df), _fit_pipeline(df)
    np.testing.assert_array_equal(a.named_steps["clf"].coef_, b.named_steps["clf"].coef_)


def test_exported_artifacts_are_consistent_when_present():
    meta_path = common.ARTIFACT_DIR / "metadata.json"
    if not meta_path.exists():
        pytest.skip("run train.py / export_onnx.py first")
    meta = json.loads(meta_path.read_text(encoding="utf8"))
    assert meta["feature_names"] == FEATS
    assert meta["feature_schema_version"] == SCHEMA["schema_version"]
    assert meta["positive_class_index"] == 1 and meta["outputs"]["probabilities"] == "probabilities"
    assert len(meta["preprocessing"]["mean"]) == len(FEATS) == len(meta["linear_model"]["coefficients"])
    assert meta["parity"]["max_abs_diff"] < meta["parity"]["tolerance"]
    import onnxruntime as ort
    sess = ort.InferenceSession(str(common.ARTIFACT_DIR / "model.onnx"), providers=["CPUExecutionProvider"])
    samples = json.loads((common.ARTIFACT_DIR / "parity_samples.json").read_text(encoding="utf8"))
    x = np.array(samples["vectors"], dtype=np.float32)
    got = sess.run(None, {meta["input"]["name"]: x})[1][:, 1]
    np.testing.assert_allclose(got, samples["expected_positive_probability"], atol=samples["tolerance"])
