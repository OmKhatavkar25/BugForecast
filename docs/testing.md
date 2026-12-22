# Testing

All three suites were run locally on 2026-12-21 (Windows 11, Node 22.14, Python 3.11, MongoDB 7 in Docker). The counts
below are what those runs reported. They are not a claim about any other environment or a CI service — no CI is set up.

| Suite | Command | Result |
|---|---|---|
| Server (Vitest + Supertest, real MongoDB) | `cd server && npm test` | 4 files, **146 passed** |
| Client (Vitest + React Testing Library) | `cd client && npm test` | 6 files, **56 passed** |
| ML (Pytest) | `ml\.venv\Scripts\python -m pytest ml/tests -q` | **11 passed** |
| Type checks | `npm run typecheck` (server and client) | clean |
| Production builds | `npm run build` (server `tsc`, client `vite build`) | succeed |

Server tests need MongoDB. `docker compose up -d mongo` starts one on `127.0.0.1:27017`; tests use the separate database
`bugforecast_test` (override with `MONGODB_URI_TEST`) and never touch the application database.

## What the server tests cover

- **Git mining (`git-mining.test.ts`, 33):** URL allow-list (accepted and rejected forms), secrets never reach the git
  environment, timeouts and abort kill the process, the log parser on a real repository with a rename, a deletion, a merge,
  a binary file and an unusual path, history limits, and a regression test that the bundled demo repository clones to a
  resolvable `HEAD`.
- **Features (`features.test.ts`, 61):** fix classifier, file filter, feature order against the schema, *hand-calculated*
  feature values for a known file at a known day, rename lineages, historical lines of code, no future leakage, labels
  (including a censored deleted file), complete-window snapshots, and a Jaccard coupling value of 0.6.
- **Model and ranking (`model-and-ranking.test.ts`, 24):** ONNX Runtime in Node reproduces the stored scikit-learn
  probabilities within 1e-4, explanations reproduce the logit, invalid vectors are rejected, rank → band boundaries,
  Recall/Precision/PR-AUC/ROC-AUC on small hand-checked cases, snapshot resolution and replay-integrity classes, PSI
  drift, recommendations.
- **API and jobs (`api.test.ts`, 28):** the whole workflow against a real database — create → queue → job → stored
  predictions → files (filter, sort, pagination) → explanation → treemap/graph/drift/report → reveal → evaluation, with
  predictions unchanged by the reveal. Also duplicates, incomplete windows, retry with bounded attempts, snapshot
  de-duplication, compare, git-timeout retries with workspace cleanup, unsupported repositories, restart recovery of a
  stale job, concurrent claim (one winner), repository deletion with a 409 guard and no orphans, model-unavailable 503,
  a 500 that never leaks a stack, and a database outage that returns 503.

## Client tests

URL and date validation, `RepositoryForm` (invalid URL, missing date, latest and historical submission payloads, server
error display, demo shortcut), `FileTable` (rows, risk and directory filters, debounced search, sort toggling,
pagination, empty and error states), `ReplayPanel` (outcomes hidden until revealed, integrity banner, reveal flow,
already-revealed, baseline-wins and no-fixes wording, reveal error), and `JobProgress` (stages, retries, failure).

## End-to-end checks done by hand

These were run once against the real stack and are **not** automated:

- Dev servers (`tsx` API with embedded worker + Vite) with the synthetic demo: historical analysis → dashboard, risk
  distribution, treemap, file page with explanation, coupling graph, reveal and side-by-side evaluation.
- A real public repository analysed over the network: `sindresorhus/p-limit` (latest, 5 files) and `yargs/yargs`
  (historical, held-out, 34 files; the 90-day window it selected happened to contain no fix commits, and the UI says so).
- `docker compose up --build -d`: all four services reached healthy; a fresh demo analysis ran in the **worker
  container** under its read-only root filesystem and dropped capabilities; the nginx proxy served the SPA, its history
  fallback and the CSV report.

An end-to-end run found one real defect that the unit tests had missed — cloning the demo bundle left `HEAD` on a
non-existent branch ("The repository has no commits"). It is fixed and now has a regression test.

## Not done

- No browser-automation suite (Playwright/Cypress); the UI is covered by component tests plus the manual run above.
- No load, soak or concurrency testing beyond the two-claimants test.
- No test of repositories larger than a few thousand commits other than the six dataset repositories, which were mined
  successfully.
- Screenshots in `docs/screenshots/` have not been captured (see the README).
