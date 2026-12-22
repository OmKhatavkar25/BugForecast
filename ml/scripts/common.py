"""Shared helpers for the BugForecast offline ML pipeline.

Everything that defines the model contract (feature names/order, horizon, transform) is read from
``shared/feature-schema.json`` - the same file the Node.js runtime consumes.
"""
from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
SCHEMA_PATH = ROOT / "shared" / "feature-schema.json"
DATA_DIR = ROOT / "ml" / "data"
ARTIFACT_DIR = ROOT / "ml" / "artifacts"
CACHE_DIR = ARTIFACT_DIR / ".cache"  # fitted sklearn objects (git-ignored)

MODEL_VERSION = "1.0.0"
RANDOM_STATE = 42
HOLDOUT_REPOSITORY = "yargs/yargs"  # whole repository reserved for cross-project testing
KEY_COLUMNS = ["repository", "snapshot_sha", "snapshot_date", "file_path", "origin_path"]


def load_schema(path: Path = SCHEMA_PATH) -> dict:
    with open(path, encoding="utf8") as f:
        return json.load(f)


def feature_names(schema: dict | None = None) -> list[str]:
    schema = schema or load_schema()
    return [f["name"] for f in schema["features"]]


# --------------------------------------------------------------------------- dataset


class DatasetError(ValueError):
    pass


def load_dataset(path: Path | None = None, schema: dict | None = None) -> pd.DataFrame:
    """Load and VALIDATE the Node-generated dataset: schema order, finite numbers, unique keys, binary labels."""
    schema = schema or load_schema()
    path = path or (DATA_DIR / "dataset.csv")
    df = pd.read_csv(path)
    return validate_dataset(df, schema)


def validate_dataset(df: pd.DataFrame, schema: dict) -> pd.DataFrame:
    feats = feature_names(schema)
    expected = KEY_COLUMNS + feats + ["label", "future_fix_commits"]
    if list(df.columns) != expected:
        raise DatasetError(f"Dataset columns do not match the feature schema.\nexpected: {expected}\nactual:   {list(df.columns)}")
    if df.empty:
        raise DatasetError("Dataset is empty")
    num = df[feats + ["label"]].to_numpy(dtype=float)
    if not np.isfinite(num).all():
        raise DatasetError("Dataset contains NaN or infinite values")
    if (df[feats] < 0).any().any():
        raise DatasetError("Dataset contains negative feature values")
    if not set(df["label"].unique()) <= {0, 1}:
        raise DatasetError("Labels must be binary (0/1)")
    if df.duplicated(subset=["repository", "snapshot_sha", "origin_path"]).any():
        raise DatasetError("Duplicate repository/snapshot/file identities found")
    df = df.copy()
    df["snapshot_date"] = pd.to_datetime(df["snapshot_date"], utc=True)
    return df.sort_values(["repository", "snapshot_date", "file_path"], kind="mergesort").reset_index(drop=True)


# --------------------------------------------------------------------------- partitions


@dataclass
class Partitions:
    train: pd.DataFrame
    validation: pd.DataFrame
    test: pd.DataFrame
    cross_project: pd.DataFrame
    val_start: pd.Timestamp
    test_start: pd.Timestamp
    purged_train: int
    purged_validation: int
    holdout: str | None
    horizon_days: int

    @property
    def training_cutoff(self) -> pd.Timestamp:
        """Latest label-window end of any training row (== the model has seen no outcomes after this date)."""
        return self.train["snapshot_date"].max() + pd.Timedelta(days=self.horizon_days)


def make_partitions(
    df: pd.DataFrame,
    horizon_days: int,
    holdout: str | None = HOLDOUT_REPOSITORY,
    fractions: tuple[float, float] = (0.6, 0.2),
) -> Partitions:
    """Chronological train / validation / test split over snapshot dates.

    * No random row splitting: the same file appears in many snapshots.
    * Purging: a row is only used for training (validation) when its whole label window
      ends before the validation (test) period begins.
    * ``holdout`` repository is excluded from all temporal partitions and used for cross-project testing.
    """
    cross = df[df["repository"] == holdout] if holdout else df.iloc[0:0]
    rest = df[df["repository"] != holdout] if holdout else df
    dates = np.sort(rest["snapshot_date"].dt.normalize().unique())
    if len(dates) < 6:
        raise DatasetError("Not enough distinct snapshot dates for a chronological split")
    val_start = pd.Timestamp(dates[int(len(dates) * fractions[0])])
    test_start = pd.Timestamp(dates[int(len(dates) * (fractions[0] + fractions[1]))])
    if val_start.tzinfo is None:
        val_start = val_start.tz_localize("UTC")
        test_start = test_start.tz_localize("UTC")
    h = pd.Timedelta(days=horizon_days)

    train_all = rest[rest["snapshot_date"] < val_start]
    train = train_all[train_all["snapshot_date"] + h <= val_start]
    val_all = rest[(rest["snapshot_date"] >= val_start) & (rest["snapshot_date"] < test_start)]
    val = val_all[val_all["snapshot_date"] + h <= test_start]
    test = rest[rest["snapshot_date"] >= test_start]

    p = Partitions(train.copy(), val.copy(), test.copy(), cross.copy(), val_start, test_start,
                   len(train_all) - len(train), len(val_all) - len(val), holdout, horizon_days)
    for name, part in (("train", p.train), ("validation", p.validation), ("test", p.test)):
        if part.empty or part["label"].nunique() < 2:
            raise DatasetError(f"Partition '{name}' needs both positive and negative examples")
    return p


# --------------------------------------------------------------------------- preprocessing


def log1p_features(x: np.ndarray) -> np.ndarray:
    """Model-input transform declared in the schema (counts/sizes are heavy tailed)."""
    return np.log1p(np.asarray(x, dtype=np.float64))


# --------------------------------------------------------------------------- ranking metrics


def _order(scores: np.ndarray, paths: np.ndarray) -> np.ndarray:
    """Descending score; ties broken deterministically by ascending file path."""
    # np.lexsort sorts by last key first
    return np.lexsort((paths, -scores))


def topk_metrics(df: pd.DataFrame, score: np.ndarray | pd.Series, k_fraction: float = 0.2) -> dict:
    """Recall@k% / Precision@k% per snapshot (ranking only within the snapshot), with ceil(k * n) budgets.

    * macro: mean over snapshots that contain at least one positive file
    * micro: pooled hits / pooled positives (or budgets)
    * snapshots without positives are reported separately and excluded from recall/precision
    """
    work = df[["repository", "snapshot_sha", "file_path", "label"]].copy()
    work["score"] = np.asarray(score, dtype=float)
    per: list[tuple[str, int, int, int, int]] = []  # (key, n, k, positives, hits)
    for key, g in work.groupby(["repository", "snapshot_sha"], sort=True):
        n = len(g)
        k = max(1, math.ceil(k_fraction * n))
        order = _order(g["score"].to_numpy(), g["file_path"].to_numpy())
        top = g["label"].to_numpy()[order][:k]
        per.append((f"{key[0]}@{key[1][:8]}", n, k, int(g["label"].sum()), int(top.sum())))
    with_pos = [p for p in per if p[3] > 0]
    if not with_pos:
        raise DatasetError("No snapshot contains a positive example")
    rec = np.array([p[4] / p[3] for p in with_pos])
    prec = np.array([p[4] / p[2] for p in with_pos])
    f1 = np.array([0 if (r + q) == 0 else 2 * r * q / (r + q) for r, q in zip(rec, prec)])
    hits = sum(p[4] for p in with_pos)
    pos = sum(p[3] for p in with_pos)
    kk = sum(p[2] for p in with_pos)
    micro_r = hits / pos
    micro_p = hits / kk
    return {
        "k_fraction": k_fraction,
        "snapshots": len(per),
        "snapshots_with_positives": len(with_pos),
        "snapshots_without_positives": len(per) - len(with_pos),
        "recall_at_20_macro": float(rec.mean()),
        "precision_at_20_macro": float(prec.mean()),
        "f1_at_20_macro": float(f1.mean()),
        "recall_at_20_micro": float(micro_r),
        "precision_at_20_micro": float(micro_p),
        "f1_at_20_micro": float(0 if micro_r + micro_p == 0 else 2 * micro_r * micro_p / (micro_r + micro_p)),
        "per_snapshot_recall": [float(x) for x in rec],
        "per_snapshot_keys": [p[0] for p in with_pos],
    }


def rank_auc_metrics(y: np.ndarray, score: np.ndarray) -> dict:
    from sklearn.metrics import average_precision_score, roc_auc_score

    y = np.asarray(y)
    if len(np.unique(y)) < 2:
        return {"roc_auc": None, "pr_auc_average_precision": None}
    return {
        "roc_auc": float(roc_auc_score(y, score)),
        "pr_auc_average_precision": float(average_precision_score(y, score)),
        "base_rate": float(y.mean()),
    }


def evaluate_scores(df: pd.DataFrame, score: np.ndarray) -> dict:
    out = topk_metrics(df, score)
    out.update(rank_auc_metrics(df["label"].to_numpy(), np.asarray(score, dtype=float)))
    out["rows"] = int(len(df))
    out["positives"] = int(df["label"].sum())
    return out


def baseline_scores(df: pd.DataFrame) -> np.ndarray:
    """Change-frequency baseline: rank by commits_last_90d."""
    return df["commits_last_90d"].to_numpy(dtype=float)


def bootstrap_difference(per_a: list[float], keys_a: list[str], per_b: list[float], keys_b: list[str],
                         n: int = 2000, seed: int = RANDOM_STATE) -> dict:
    """Snapshot-level bootstrap of mean(per_a) - mean(per_b) for matched snapshots."""
    b = dict(zip(keys_b, per_b))
    pairs = [(a, b[k]) for k, a in zip(keys_a, per_a) if k in b]
    if len(pairs) < 2:
        return {"mean_difference": None, "ci95": None, "snapshots": len(pairs)}
    arr = np.array(pairs)
    diffs = arr[:, 0] - arr[:, 1]
    rng = np.random.default_rng(seed)
    means = [rng.choice(diffs, size=len(diffs), replace=True).mean() for _ in range(n)]
    lo, hi = np.percentile(means, [2.5, 97.5])
    return {"mean_difference": float(diffs.mean()), "ci95": [float(lo), float(hi)], "snapshots": len(pairs)}


# --------------------------------------------------------------------------- explanations


def linear_contributions(x_log_scaled: np.ndarray, coef: np.ndarray, intercept: float) -> tuple[np.ndarray, float]:
    """Exact contributions C_i = w_i * x_i of a logistic model in log-odds space; returns (C, logit)."""
    c = x_log_scaled * coef
    return c, float(intercept + c.sum())


def sigmoid(z: np.ndarray | float):
    return 1.0 / (1.0 + np.exp(-np.asarray(z, dtype=float)))
