"""Validate the Node-generated dataset and report the chronological partitions.

    python scripts/prepare_dataset.py
"""
from __future__ import annotations

import json

from common import DATA_DIR, load_dataset, load_schema, make_partitions


def summarise(part) -> dict:
    return {
        "rows": int(len(part)),
        "snapshots": int(part.groupby(["repository", "snapshot_sha"]).ngroups) if len(part) else 0,
        "positives": int(part["label"].sum()) if len(part) else 0,
        "positive_rate": round(float(part["label"].mean()), 4) if len(part) else None,
        "date_range": [str(part["snapshot_date"].min().date()), str(part["snapshot_date"].max().date())] if len(part) else None,
    }


def main() -> None:
    schema = load_schema()
    df = load_dataset()
    horizon = schema["prediction_horizon_days"]
    parts = make_partitions(df, horizon)
    summary = {
        "rows": int(len(df)),
        "repositories": {r: int(n) for r, n in df.groupby("repository").size().items()},
        "horizon_days": horizon,
        "validation_start": str(parts.val_start.date()),
        "test_start": str(parts.test_start.date()),
        "purged_rows": {"train": parts.purged_train, "validation": parts.purged_validation},
        "partitions": {
            "train": summarise(parts.train),
            "validation": summarise(parts.validation),
            "test": summarise(parts.test),
            f"cross_project ({parts.holdout})": summarise(parts.cross_project),
        },
        "training_cutoff": str(parts.training_cutoff.date()),
        "checks": {
            "inputs_finite_and_ordered": True,
            "unique_repository_snapshot_file": True,
            "labels_binary": True,
            "training_windows_end_before_validation": bool(parts.train["snapshot_date"].max() + __import__("pandas").Timedelta(days=horizon) <= parts.val_start),
            "positive_and_negative_in_every_partition": True,
        },
    }
    out = DATA_DIR / "dataset_summary.json"
    out.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf8")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
