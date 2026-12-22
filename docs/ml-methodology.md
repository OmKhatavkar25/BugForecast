# ML methodology and measured results

Everything on this page was produced by the scripts in `ml/scripts` and can be regenerated. Numbers are copied from
`ml/artifacts/evaluation.json` and `ml/data/dataset_summary.json` (dataset id `87aef947f5b72b1d`, label rules `1.1.0`).

## Task

For a file at a snapshot commit, predict whether it will be touched by a **fix-related commit** in the following 90 days,
and rank the files of the repository by that likelihood. The ranking is the product; the score is relative.

- **Unit:** one (repository, snapshot, file) row.
- **Label:** `1` if a commit in `(snapshot, snapshot + 90d]` touches the file and its message matches the
  labelling rules (below); `0` if none does; **censored** (excluded) if the file was deleted in that window without a
  fix, because "no fix" would be a false negative.
- **Features (12, fixed order, from `shared/feature-schema.json`):** lines of code, file age, total commits,
  commits in the last 30/90 days, lines added/deleted in 90 days, code churn in 90 days, unique authors in 90 days,
  previous fix-related commits, days since last change, change-coupling count. All are computed only from history at or
  before the snapshot (tested for future leakage).
- **Snapshots:** one every 60 days per repository, needing at least 120 days of history and 5 eligible files.

## Dataset

| Repository | Rows | Role |
|---|---:|---|
| axios/axios | 3,114 | train / validation / test |
| colinhacks/zod | 1,855 | train / validation / test |
| fastify/fastify | 1,269 | train / validation / test |
| reduxjs/redux | 974 | train / validation / test |
| expressjs/express | 628 | train / validation / test |
| yargs/yargs | 1,112 | **held out entirely** (cross-project test) |
| **Total** | **8,952** | |

Repositories are pinned to a commit (see `ml/data/repositories.json`), so the dataset is reproducible, not a moving target.

Chronological partitions (no random split), with rows whose 90-day label window crosses a boundary **purged**:

| Partition | Rows | Snapshots | Positives | Positive rate | Dates |
|---|---:|---:|---:|---:|---|
| Train | 2,967 | 164 | 515 | 17.4% | 2009-10-01 → 2021-12-29 |
| Validation | 1,742 | 51 | 192 | 11.0% | 2022-05-06 → 2024-06-04 |
| Test | 2,734 | 60 | 677 | 24.8% | 2024-09-03 → 2026-08-13 |
| Cross-project (yargs) | 1,112 | 56 | 183 | 16.5% | 2015-04-14 → 2026-08-07 |

Purged rows: 178 (train) and 219 (validation). Training cutoff: 2022-03-29. Selection cutoff (the end of anything used
to choose a model): 2024-09-03.

## Models

1. **Baseline:** rank files by `commits_last_90d` (change frequency). This is the thing any model must beat.
2. **Logistic regression (deployed):** `log1p` → standard scaling (fit on the training partition only) →
   `LogisticRegression(class_weight="balanced")`. The regularisation strength was chosen on validation from
   `C ∈ {0.01, 0.1, 1, 10}`; `C = 0.1` won.
3. **Random forest (challenger):** reported, not deployed. It did not beat logistic regression on validation Recall@20%
   (0.577 vs 0.614), and a linear model gives exact explanations and a trivial ONNX graph.

The deployed model is exported to ONNX (opset 17). `skl2onnx` cannot convert `FunctionTransformer(log1p)`, so a small
`Add 1 → Log` graph is merged with the converted scaler + classifier using `onnx.compose.merge_models`. Parity between
scikit-learn and ONNX Runtime *in Node* is tested on 23 stored samples: max absolute difference **7.8e-8** (tolerance 1e-4).

## Metrics

For each snapshot the top `ceil(0.2 · n)` files form the review budget (ties broken by path so results are
deterministic). **Recall@20%** is the share of the snapshot's fixed files inside that budget; **Precision@20%** is the
share of the budget that was fixed. Both are averaged over snapshots that contain at least one positive ("macro"), which
matches how a team would use one ranking at a time. PR-AUC and ROC-AUC are pooled over rows.

## Results

All numbers are macro averages. "Test" is later in time than everything used for fitting or model choice; "cross-project"
is a repository the model never saw.

| Split | Model | Recall@20% | Precision@20% |
|---|---|---:|---:|
| Validation (used for model choice) | baseline | 0.481 | 0.402 |
| | logistic regression | 0.614 | 0.477 |
| | random forest | 0.577 | 0.451 |
| **Test** (later in time) | baseline | 0.435 | 0.454 |
| | **logistic regression** | **0.547** | **0.533** |
| | random forest | 0.445 | 0.462 |
| **Cross-project** (yargs) | baseline | 0.495 | 0.598 |
| | **logistic regression** | **0.598** | **0.664** |
| | random forest | 0.577 | 0.668 |

Paired bootstrap over snapshots (Recall@20%, difference from baseline, 95% interval):

| Split | Logistic regression − baseline | Random forest − baseline |
|---|---|---|
| Test (46 snapshots with positives) | **+0.112 [0.019, 0.205]** | +0.010 [−0.085, 0.107] |
| Cross-project (yargs) | **+0.104 [0.038, 0.178]** | — |

Test-set pooled metrics for logistic regression: PR-AUC 0.562 (positive rate 0.248), ROC-AUC 0.776.

### How to read this

- The model finds roughly **10 percentage points more** of the files that later receive fixes in its top 20% than simply
  sorting by recent change frequency, on both a later period and an unseen repository. The test interval excludes zero, but
  its lower end is small (+1.9 points) — the improvement is real in this sample, not large or guaranteed.
- The baseline is strong. A great deal of the signal is "files that change a lot get fixed a lot".
- The random forest is statistically indistinguishable from the baseline on the test period.
- Five training repositories and one held-out repository are a **small sample** of JavaScript/TypeScript libraries. These
  numbers do not describe applications, other languages, or teams with different commit conventions.

## Labelling rules and the v1.0.0 → v1.1.0 revision

Labels come from commit messages, which is a proxy. The rules are in `shared/feature-schema.json` and versioned.

After the first full dataset build I audited a sample of 22 commits the rules matched and 22 they did not
(`ml/artifacts/history/label_audit_label_rules_1.0.0.csv`).
About half of the *matched* commits were not source-code bug fixes (documentation or example fixes, test-only fixes,
merge commits that only mention "fix" in a branch name). The *unmatched* sample looked clean. I therefore tightened the
rules to `1.1.0` (exclusions for `fix(docs|tests|ci|build|examples|deps)`, doc/example/test prefixes and reversed
"docs-fix" phrasing), regenerated the dataset, and re-ran training, evaluation and export.

Disclosure, because it matters for how much to trust the numbers:

- The revision was motivated by reading commit messages, not by looking at model metrics.
- It happened **after the v1.0.0 test numbers had been seen once**, so the test set is not perfectly untouched by that
  one decision. Hyper-parameters were not changed afterwards.
- The v1.0.0 results are archived in `ml/artifacts/history/` for comparison. They were similar (test Recall@20%:
  baseline 0.432, logistic regression 0.541, random forest 0.465; cross-project baseline 0.496, logistic regression 0.596).
- The audit sample is small (22 + 22) and was inspected by one person. Label noise remains and is the largest known
  limitation: a "fix" may be a feature tweak, and a real bug fix may use unconventional wording.

## Reproducing

```powershell
# 1. Mine the pinned repositories with the SAME Node.js extractor the API uses (needs network, takes minutes)
cd server
npm run export:dataset

# 2. Python: validate the dataset, train on the chronological partitions, evaluate once, export
cd ..\ml
py -3.11 -m venv .venv
.venv\Scripts\pip install -r requirements.txt
.venv\Scripts\python scripts\prepare_dataset.py   # checks + prints the partitions
.venv\Scripts\python scripts\train.py             # fits on train, selects on validation, freezes the model
.venv\Scripts\python scripts\evaluate.py          # touches the test partition and the held-out repo exactly once
.venv\Scripts\python scripts\export_onnx.py       # model.onnx + metadata.json + parity_samples.json
```

`evaluate.py` is deliberately separate from `train.py`: do not change model choices after reading its output.

The exported `model.onnx`, `metadata.json` and `evaluation.json` are committed in `ml/artifacts/`, so running the
application does not require Python.
