# Architecture

BugForecast has four runtime parts and one offline part.

```
 Browser (React + Vite, served by nginx)
    │  /api/*  (same origin, proxied)
    ▼
 Backend API (Express, TypeScript)  ──── MongoDB ◄──── Worker (same image, `node dist/worker.js`)
    │  validates, queues, serves results                   │  claims jobs atomically
    │  loads the ONNX model for /model/info                │  git clone → mine → features → ONNX → persist
    ▼                                                      ▼
 ml/artifacts/ (model.onnx + metadata.json)        Git CLI (spawn, argument arrays, sandboxed env)

 Offline:  ml/scripts/*.py  (dataset → train → evaluate → export ONNX)   shared/feature-schema.json
```

`shared/feature-schema.json` is the single source of truth for the feature list and order, the label rules, the
sampling rules and the risk configuration. The Node extractor, the Python training pipeline and the ONNX runtime wrapper
all read it; the runtime refuses to load a model whose feature order differs from the schema.

## Request flow

1. `POST /api/analyses` validates the body with Zod, applies a strict URL allow-list (`https://github.com/<owner>/<repo>`
   or `demo://synthetic-shop`), checks the repository size through the GitHub API when it can, registers the repository
   and writes an `Analysis` plus a `Job` document. It answers immediately.
2. A worker claims the job with an atomic `findOneAndUpdate`, clones the repository (`git clone --bare`, size
   watchdog, timeout), reads the first-parent history once, builds the snapshot's file table, extracts the 12 features,
   scores the files with ONNX Runtime, and stores one `FilePrediction` per file. Progress and stage are written to the
   job so the UI can poll `GET /api/jobs/:id`.
3. `GET /api/analyses/:id/*` reads only stored data. Nothing is recomputed on read.
4. For historical analyses, `POST /api/analyses/:id/reveal` queues a second job that re-clones the repository, labels
   the *stored* predictions against the 90 days after the snapshot, and writes an `Evaluation`. Predictions are never
   modified by a reveal.

## Job queue

MongoDB is the queue (no Redis). A job moves through `queued → cloning → extracting → predicting → completed | failed`.

- **Claiming** is one atomic `findOneAndUpdate`, so two workers cannot take the same job.
- **Heartbeat and recovery:** a running job refreshes a heartbeat; on start-up and on every poll, jobs whose heartbeat is
  older than `JOB_STALE_MS` are returned to the queue (or failed once `JOB_MAX_ATTEMPTS` is exhausted).
- **Retries** are bounded and only for transient codes (`GIT_TIMEOUT`, `GIT_FAILED`, `GIT_UNAVAILABLE`, `INTERNAL`).
  Permanent errors (`UNSUPPORTED_REPOSITORY`, `EMPTY_REPOSITORY`, `INCOMPLETE_WINDOW`, …) fail immediately with a
  user-readable message.
- **Cleanup:** the workspace directory of every job is removed in a `finally` block, including after failure.
- **Deduplication:** `requestKey` (a hash of repository, mode, requested date, model, schema and horizon) is unique, and
  a partial unique index on (repository, snapshot commit, model, schema, horizon) stops two requests that resolve to the
  same commit from producing two analyses. A failed analysis with the same key is re-queued instead of duplicated.
- **Deleting a repository** flags it `deleting` first, answers `409` while jobs are active, then removes its analyses,
  predictions, evaluations and jobs, so no orphans remain.

## Data model

| Collection | Purpose |
|---|---|
| `repositories` | canonical key, source (`github`/`demo`), metadata, history summary |
| `analyses` | request, resolved snapshot commit, model/schema/label-rule versions, summary, replay integrity, status |
| `fileprediction` | per file: features, model score, rank, risk score/level, baseline rank, experimental review score, revealed outcome |
| `evaluations` | revealed metrics (model, baseline, review), candidate/censored counts, window |
| `jobs` | queue state, attempts, heartbeat, progress, error |

Indexes follow the roadmap: unique `requestKey`, `(repository, snapshotSha, model, schema, horizon)` partial unique,
`(analysis, filePath)` unique on predictions, `(analysis, rank)`, `(analysis, riskLevel)`, and job `(status, createdAt)`.

## Mining pipeline

- History is read once with `git log --first-parent --diff-merges=first-parent --root -M --raw --numstat -z --reverse`
  and a structured `\x01 sha \0 parents \0 time \0 email \0 subject \0 body \x02` format. Nothing is parsed from
  free text; paths with spaces, quotes or non-ASCII characters are handled because `-z` is used throughout.
- A rename-aware replay (`replayHistory`) tracks each file as a lineage (so a renamed file keeps its age, commits and
  fixes) and tracks deletion. A file deleted inside the label window without a fix is **censored**, not labelled 0.
- Coupling is incremental Jaccard similarity over commits, ignoring commits that touch more than 30 files.
- Lines of code are read from the historical blobs at the snapshot (`ls-tree -r -l -z` + a single `cat-file --batch`),
  never from the working tree. Binary and oversized blobs are skipped and counted in `exclusions`.
- Authors are hashed (SHA-1 of the e-mail, 12 hex characters) before anything is stored.

All Git calls go through `runGit`, which uses `spawn` with argument arrays (no shell), an allow-listed environment
(`GITHUB_TOKEN`, `MONGODB_URI` and every other secret are never passed), `GIT_TERMINAL_PROMPT=0`, a temporary empty
global config, a timeout, an output cap, and a process-tree kill on timeout or abort. Commit ids are validated as full
hex before use.

## Scoring and explanation

- `modelScore` is the logistic-regression probability **on the training distribution**; it is not shown as a probability.
- `riskScore = round(100 × (n − rank) / (n − 1))` — a relative rank inside one analysis. Bands: top 20% *high*, next 30%
  *medium*, remainder *low*.
- Because the deployed model is linear in log-odds, the explanation is exact: for each feature
  `contribution_i = w_i · x'_i` (`x'` = log1p then standardised), and `intercept + Σ contribution_i` reproduces the
  model's logit to ~1e-16 (tested). These are not SHAP values.
- The **experimental review score** blends a file's score with the weighted mean of its coupled neighbours
  (`S = α·R + (1−α)·Σ w_ij R_j / Σ w_ij`, α = 0.8). It is reported next to the model, never instead of it, and is
  evaluated like the others on reveal.

## Replay integrity

Every historical analysis is classified so the UI can say how trustworthy the replay is:

| Class | Meaning |
|---|---|
| `held-out-repository` | the repository was held out of training and selection entirely (yargs) — trustworthy |
| `unseen-repository` | the repository is not one of the training repositories — trustworthy cross-project prediction |
| `after-selection-cutoff` | a training repository, but the snapshot is on/after the selection cutoff (2024-09-03), so those outcomes were never seen — trustworthy |
| `used-for-model-selection` | a training repository, snapshot between the training cutoff (2022-03-29) and the selection cutoff — outcomes influenced hyper-parameter choice, so **optimistic** |
| `in-training-data` | a training repository, snapshot before the training cutoff — a training replay, **not** an unseen prediction |

The UI shows a green "clean test" banner for the first three and an amber "interpret with caution" banner for the last two.

## Security posture (local deployment)

- URL allow-list; no credentials, ports, query strings or non-GitHub hosts.
- Helmet, CORS limited to `CLIENT_URL`, a 50 kB JSON body limit, and a centralised error handler that never returns stacks.
- Git: no shell, allow-listed env, timeouts, size watchdog, process-tree kill.
- Docker: non-root user, `read_only` root filesystem, `cap_drop: ALL`, `no-new-privileges`, worker CPU/memory/PID
  limits and a size-limited tmpfs workspace.
- **Not production-ready as shipped:** MongoDB and the API run without authentication on `127.0.0.1`. A hosted
  deployment needs authentication, per-user quotas, network isolation for the worker and a rate-limited queue.
