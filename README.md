# BugForecast

**Explainable predictive software-quality intelligence.** Point BugForecast at a public JavaScript / TypeScript repository
and it ranks the files by their *relative* likelihood of receiving a bug-fix change in the next 90 days, explains every
ranking, and lets you replay history — predict at a past date, then reveal what actually happened.

> Risk scores are **relative rankings inside one analysis**, not calibrated probabilities. "Fix" means a commit message
> matched versioned labelling rules — a proxy for bug-fix activity, not a confirmed defect.

## Contents
1. [Overview](#1-overview) · 2. [Problem](#2-problem-statement) · 3. [Features](#3-core-features) · 4. [Stack](#4-technology-stack) ·
5. [Architecture](#5-architecture) · 6. [Dataset](#6-dataset-generation) · 7. [ML](#7-ml-training-and-evaluation) ·
8. [Explainability](#8-explainable-ai-approach) · 9. [Setup](#9-installation-and-setup) · 10. [Usage](#10-using-the-application) ·
11. [API](#11-api) · 12. [Screenshots / demo](#12-screenshots-and-demo-video) · 13. [Testing](#13-testing) ·
14. [Code0](#14-code0-development-experience) · 15. [Limitations](#15-known-limitations) · 16. [Future work](#16-future-enhancements)

## 1. Overview

A MERN application (React, Express, MongoDB, Node.js) with a small offline Python pipeline. Models are trained and
evaluated offline with scikit-learn, exported to **ONNX**, and served from Node.js with ONNX Runtime — there is no Python
service and no paid LLM API at runtime. A background worker mines Git history with the Git CLI, extracts 12 history-based
features per file, scores the files, and stores the results in MongoDB.

## 2. Problem statement

Teams cannot review or test everything. Defects cluster in a minority of files, and the history of a file (how often it
changes, how large it is, how many people touch it, how often it was fixed before) carries signal about where the next
fix will land. BugForecast turns that history into a ranked, explained list so limited testing and review effort can be
spent where it is most likely to matter — and measures honestly whether that ranking beats the obvious alternative
(sorting by recent change frequency).

## 3. Core features

- **Repository analysis** — enter a public GitHub URL (or use the bundled offline demo); jobs run in a background worker with
  visible progress (queued → cloning → extracting → predicting → completed).
- **Ranked files** — relative risk score 0–100, High / Medium / Low bands (top 20% / next 30% / rest), search, risk and
  directory filters, sorting and pagination.
- **Dashboard** — risk distribution, a risk treemap (area = lines of code), and CSV / Markdown / JSON reports.
- **Per-file explanation** — exact feature contributions, earlier fix-related commits, recent activity, co-changed files
  and plain-language review suggestions.
- **Historical replay** — pick a past snapshot, inspect the stored predictions, then **reveal** the real outcomes with
  model-vs-baseline Recall@20% / Precision@20%, top lists and missed fixes. An integrity banner says whether the replay is a
  fair test (held-out repository) or a training replay.
- **Change-coupling graph** — Cytoscape graph of files that change together, coloured by risk.
- **Extras** — feature-drift report (PSI against the training data), snapshot comparison, and an experimental
  coupling-adjusted "review score" evaluated next to the model.

## 4. Technology stack

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript, Vite 8, Tailwind CSS 4, Recharts, Cytoscape.js, React Router |
| Backend | Node.js 22, Express 5, TypeScript, Zod, Helmet |
| Database | MongoDB 7 with Mongoose 9 (also the job queue) |
| Mining | Git CLI via `spawn` with argument arrays |
| ML (offline) | Python 3.11, pandas, scikit-learn, skl2onnx, ONNX |
| Inference | ONNX Runtime for Node.js |
| Tests | Vitest, Supertest, React Testing Library, Pytest |
| Deployment | Docker Compose (frontend, backend, worker, MongoDB) |

## 5. Architecture

```
 Browser ──/api──► nginx ──► Backend API (Express) ──► MongoDB ◄── Worker
 (React SPA)                      │                                   │
                                  └── ONNX Runtime (model info)       └── git clone → mine → features → ONNX → store
 offline:  ml/scripts/*.py → ml/artifacts/model.onnx + metadata.json     shared/feature-schema.json (single source of truth)
```

Details — job queue, deduplication, replay integrity, security posture — are in [docs/architecture.md](docs/architecture.md).

## 6. Dataset generation

Training data is mined from six public JavaScript/TypeScript libraries (axios, zod, fastify, redux, express, and yargs as
a fully held-out repository), pinned to specific commits. Snapshots are taken every 60 days. For each file at a snapshot
the extractor computes 12 features **from history at or before the snapshot only** (rename-aware, blob-based lines of code,
Jaccard change coupling) and a label from the next 90 days. The Python pipeline consumes the CSV produced by the *same*
Node.js extractor used in production, so there is no second implementation to drift. 8,952 rows in total.
See [docs/ml-methodology.md](docs/ml-methodology.md).

## 7. ML training and evaluation

Chronological train / validation / test partitions with purging at the boundaries, plus a held-out repository. The
baseline ranks files by commits in the last 90 days. Metrics are macro-averaged Recall@20% and Precision@20% per snapshot.

| Test (later in time) | Recall@20% | Precision@20% |
|---|---:|---:|
| Change-frequency baseline | 0.435 | 0.454 |
| **Logistic regression (deployed)** | **0.547** | **0.533** |
| Random forest (challenger) | 0.445 | 0.462 |

| Unseen repository (yargs) | Recall@20% | Precision@20% |
|---|---:|---:|
| Change-frequency baseline | 0.495 | 0.598 |
| **Logistic regression** | **0.598** | **0.664** |
| Random forest | 0.577 | 0.668 |

Logistic regression beats the baseline's Recall@20% by about **+0.11** (95% bootstrap CI [0.019, 0.205] on test;
[0.038, 0.178] on yargs). The lower end of the test interval is small, the baseline is strong, and this is five training
repositories plus one held-out repository — read it as "a modest, consistent improvement in this sample", not a guarantee.
The labelling rules were revised once after an audit; that is disclosed in the methodology document.

## 8. Explainable AI approach

The deployed model is linear in log-odds, so explanations are **exact**, not approximated: for each feature,
`contribution = coefficient × (log1p-then-standardised value)`, and intercept plus contributions reproduces the model's
logit (tested to ~1e-16). The UI shows the largest positive and negative contributions per file, with the raw value, and
turns them into review suggestions. These are not SHAP values and they explain the *model*, not the code.

## 9. Installation and setup

Requirements: Node.js 22+, Git, Docker Desktop. Python 3.11 is only needed to retrain the model. The trained
`model.onnx` is committed.

### Option A — everything in Docker

```bash
docker compose up --build -d
```

Open <http://localhost:8080>. The API is on `127.0.0.1:5000`, MongoDB on `127.0.0.1:27017`. Stop with `docker compose down`.

### Option B — development

```bash
docker compose up -d mongo            # only the database
npm run install:all                   # installs server and client dependencies
npm run dev:server                    # API on :5000 with the worker embedded (EMBEDDED_WORKER=true)
npm run dev:client                    # Vite on http://localhost:5173, proxies /api to :5000
```

Copy `.env.example` to `.env` to change defaults. `GITHUB_TOKEN` is optional and only raises the GitHub API rate limit for
the pre-clone size check; it is never passed to Git.

> The Compose file binds everything to `127.0.0.1` and runs MongoDB and the API **without authentication**. It is a
> local-use setup. Do not expose it to a network without adding authentication, quotas and network isolation.

## 10. Using the application

1. On **Analyse**, enter `https://github.com/<owner>/<repo>` — or click **Use the bundled synthetic demo** for an offline
   run (`demo://synthetic-shop`, a deterministic *synthetic* history, clearly labelled as such in the UI).
2. Choose **Latest** (forward-looking prediction) or **Historical replay** with a snapshot date at least 90 days before the
   repository's latest commit.
3. Watch the job progress, then explore the **Dashboard**, open any file for its explanation, and check the **Coupling graph**
   and **Drift** tabs.
4. In **Historical replay**, inspect the predictions first, then press **Reveal actual outcomes**.
5. **Model & evaluation** shows the deployed model, its coefficients, the held-out results and the labelling rules.

## 11. API

Base path `/api`. Errors are `{ "error": { "code", "message", "details?" } }`; stack traces are never returned.

| Method & path | Purpose |
|---|---|
| `GET /health` | database + model status (503 when degraded) |
| `GET /model/info` | model metadata, coefficients, labelling rules, held-out evaluation, limitations |
| `POST /analyses` | `{ repositoryUrl, mode: "latest"\|"historical", snapshotDate?, predictionHorizonDays: 90 }` → analysis + job |
| `GET /analyses` · `GET /analyses/:id` | list; detail with job, directory summary and reveal state |
| `GET /analyses/:id/files` | `page, pageSize, q, risk, dir, sort, order` |
| `GET /analyses/:id/files/:fileId` | one file: features, exact explanation, activity, coupled files, recommendations |
| `GET /analyses/:id/treemap` · `/graph` · `/drift` | dashboard data (`graph`: `limit`, `minWeight`) |
| `GET /analyses/:id/report?format=csv\|md\|json` | downloadable report |
| `POST /analyses/:id/reveal` · `GET /analyses/:id/evaluation` | reveal outcomes (job) · revealed metrics |
| `GET /analyses/compare?base=&other=` | compare two analyses |
| `POST/GET/DELETE /repositories` | register, list, delete (409 while jobs are active) |
| `GET /jobs/:id` | job status and progress |

```bash
curl -X POST http://localhost:5000/api/analyses -H "Content-Type: application/json" \
  -d '{"repositoryUrl":"demo://synthetic-shop","mode":"historical","snapshotDate":"2024-06-01","predictionHorizonDays":90}'
```

## 12. Screenshots and demo video

**Not included yet.** No screenshots or demo video have been captured, so none are shown here rather than showing
mock-ups. To produce them: run the stack (section 9), analyse `demo://synthetic-shop` in historical mode, and capture the
dashboard, a file explanation, the coupling graph and the revealed replay into `docs/screenshots/`. Recording the demo
video and publishing the repository are left to the author.

## 13. Testing

Results from the last local run (2026-12-21); no CI is configured:

| Suite | Result |
|---|---|
| Server — Vitest + Supertest against real MongoDB | 146 passed |
| Client — Vitest + React Testing Library | 56 passed |
| ML — Pytest | 11 passed |

```bash
docker compose up -d mongo
npm run test:server && npm run test:client
npm run test:ml        # needs ml/.venv (see docs/ml-methodology.md)
```

What is covered and what is not (no browser-automation suite) is listed in [docs/testing.md](docs/testing.md).

## 14. Code0 development experience

Code0 was used for five development activities. The full report (problem, prompt, assistance, independent
verification, changes made and outcome for each) is in [docs/code0-usage-report.md](docs/code0-usage-report.md).

| # | Activity | How Code0 helped | Independent verification | Outcome |
|---|---|---|---|---|
| 1 | **Application understanding** — job queue (`server/src/jobs/queue.ts`) | Explained atomic claiming, heartbeats, bounded retries and crash recovery | Checked each claim against the code and the queue tests | Accurate; also surfaced a gap: late completion by a presumed-dead worker is not guarded by `lockedBy` |
| 2 | **Component development** — "Copy path" button | Built `CopyPathButton` (Clipboard API, fallback, confirmation) and wired it into the file page | `tsc`, client tests, production build, browser check | Worked after follow-up fixes (dead state, timer cleanup, accessibility, tests) |
| 3 | **API creation** — `GET /api/analyses/:id/summary` | Added the controller and route, reusing existing validation | Supertest: counts, ranks, 404, 400 | Passing; the 5-file cap is untested (fixture has 4 files) |
| 4 | **Debugging** — feature-schema mismatch | Diagnosed `MODEL_SCHEMA_MISMATCH` and the resulting 503s | Reproduced the 14 failures, restored the schema, 146 server tests pass | Fixed; the break was self-inflicted, so the diagnosis is not an independent test |
| 5 | **Testing** — URL validation edge cases | Compared ~40 URLs between client and server validators | Regression tests added | Client now rejects ports and doubled slashes like the server; 56 client tests pass |

## 15. Known limitations

- **Labels are a proxy.** A commit message matching "fix" is not a confirmed defect; label noise is the biggest known
  weakness. The rules were revised once after an audit (v1.0.0 → v1.1.0), disclosed in the methodology document.
- **Scores are relative**, not probabilities; they cannot be compared across analyses.
- **Small evidence base:** five training repositories and one held-out repository, all JavaScript/TypeScript libraries.
  Results may not transfer to applications, other languages, or different commit conventions. The improvement over the
  change-frequency baseline is modest.
- **Replay of training repositories before the training cutoff is not a fair test**; the UI flags it.
- **Single-branch, first-parent history**; squash and merge habits affect what a "commit" means.
- **Limits:** repositories above `MAX_REPO_MB` or `MAX_COMMITS`, and snapshots with more than `MAX_FILES_PER_SNAPSHOT`
  eligible files, are rejected with a clear message; individual oversized or binary files are skipped and counted.
- **Local-use security model** — no authentication; see section 9.
- The synthetic demo repository exists only to demonstrate the workflow offline.
- The coupling-adjusted review score is experimental and has no evidence of benefit beyond the reveal numbers per analysis.

## 16. Future enhancements

Cross-language support, authenticated multi-user deployment with quotas, calibrated probabilities, cost-aware ranking by
file criticality, issue-tracker-linked labels (SZZ-style) in place of message heuristics, incremental re-analysis on new
commits, and a CI check that comments on pull requests that touch high-risk files.

## License

MIT — see [LICENSE](LICENSE). Mined repositories keep their own licences; only derived metrics, file paths and commit subjects are stored, never their
source code.
