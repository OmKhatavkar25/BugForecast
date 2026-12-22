# BugForecast — End-to-End Development Roadmap

**Project title:** BugForecast — Explainable Predictive Software Quality Intelligence Platform  
**Tagline:** Predict defects. Understand risks. Prioritize testing.  
**Objective:** Build a complete MERN application that analyses GitHub repository history, predicts which source files are likely to receive future bug fixes, explains predictions, visualizes file relationships and helps developers prioritize testing and code reviews.

Unlike Klarnova, BugForecast focuses on predictive ML and preventive software engineering, rather than autonomous remediation or multi-agent orchestration.

**Assessment:** Frigga Cloud Software Developer Intern — 72-hour MERN practical challenge.

> This is an implementation roadmap, not a tested application. No development plan can guarantee zero errors. Verify the checkpoints, dependency compatibility, data quality and measured model results during development. Example values throughout this document are illustrative.

## Table of contents

- [1. Scope](#1-finalize-project-scope)
- [2. Technology stack](#2-technology-stack)
- [3. Architecture](#3-system-architecture)
- [4. Directory structure](#4-project-directory-structure)
- [Phase 1 — Environment setup](#phase-1--environment-setup)
- [Phase 2 — Git repository mining](#phase-2--git-repository-mining)
- [Phase 3 — Dataset generation](#phase-3--dataset-generation)
- [Phase 4 — Machine learning development](#phase-4--machine-learning-development)
- [Phase 5 — MongoDB database architecture](#phase-5--mongodb-database-architecture)
- [Phase 6 — Backend API development](#phase-6--backend-api-development)
- [Phase 7 — Frontend development](#phase-7--frontend-development)
- [Phase 8 — Advanced software intelligence](#phase-8--advanced-software-intelligence)
- [Phase 9 — Testing and debugging](#phase-9--testing-and-debugging)
- [Phase 10 — Docker deployment](#phase-10--docker-deployment)
- [Phase 11 — Code0 documentation](#phase-11--code0-assessment-documentation)
- [Phase 12 — GitHub submission](#phase-12--github-submission)
- [13. Complete 72-hour schedule](#13-complete-72-hour-schedule)
- [14. Resume entry](#14-final-resume-entry)
- [15. Acceptance criteria](#15-final-project-acceptance-criteria)

---

## 1. Finalize project scope

### Mandatory MVP features

| Module | Functionality |
|---|---|
| Repository integration | Accept public GitHub repository URLs |
| Repository mining | Extract historical commits and file-level changes |
| Feature engineering | Generate numerical software engineering metrics |
| ML prediction | Rank source files by future bug-fix risk |
| Explainable AI | Explain the factors influencing individual predictions |
| Risk visualization | Display high-, medium- and low-risk files |
| Historical replay | Predict from a past snapshot and reveal subsequent outcomes |
| Model evaluation | Compare ML predictions with a change-frequency baseline |
| Testing priorities | Recommend files for prioritized testing and code review |
| Persistence | Store repositories, analyses, predictions and results in MongoDB |

### Advanced features — after completion of the MVP

- File dependency graph.
- Dependency-based risk propagation.
- Change impact analysis.
- Model drift monitoring.
- Downloadable risk reports.
- Risk comparison across historical snapshots.

**Out of scope:** Autonomous code modification, agent orchestration, automatic PR creation and RAG. These would overlap with Klarnova and add unnecessary complexity.

## 2. Technology stack

| Layer | Technology |
|---|---|
| Frontend | React.js, TypeScript, Vite |
| Styling | Tailwind CSS |
| Charts | Recharts |
| Graph visualization | Cytoscape.js |
| Backend | Node.js, Express.js, TypeScript |
| Database | MongoDB, Mongoose |
| Repository mining | Git CLI, Node.js child processes |
| Validation | Zod |
| Machine learning | Python, scikit-learn |
| Data processing | Pandas, NumPy |
| Explainability | Exact linear-model feature contributions; optional SHAP |
| Model export | skl2onnx |
| Runtime inference | ONNX Runtime for Node.js |
| Testing | Vitest, Supertest, Pytest |
| Deployment | Docker Compose |
| Required AI tool | Code0 VS Code Extension |

**Architectural decision:** Train and evaluate the model offline in Python, then perform production inference in Node.js using ONNX. The application remains MERN-based without a continuous Python service or paid LLM API.

## 3. System architecture

```mermaid
flowchart TD
    UI["React + TypeScript frontend"] <-->|REST API| API["Express backend"]
    API <--> DB[(MongoDB)]
    API --> Q["MongoDB-backed analysis jobs"]
    Q --> W["Node.js worker"]
    GH["Public GitHub repository"] --> G["Isolated Git mining engine"]
    W --> G
    G --> F["Shared feature extraction"]
    F --> D["Offline training dataset"]
    D --> P["Python train and evaluate"]
    P --> M["ONNX model + metadata"]
    F --> I["Node.js ONNX inference"]
    M --> I
    I --> E["Ranking and feature explanations"]
    E --> DB
    DB --> API
    API --> UI
```

- Frontend: repository input, dashboard, file explorer, historical replay.
- Backend: APIs, validation, analysis jobs and business logic.
- Git mining: commit extraction and feature calculation.
- Python: offline training, evaluation and export.
- Node.js: load the model, calculate predictions and explanations.
- MongoDB: persist analyses and historical evaluation results.

## 4. Project directory structure

```text
bugforecast/
├── client/
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── hooks/
│   │   ├── services/
│   │   ├── types/
│   │   └── App.tsx
│   └── package.json
├── server/
│   ├── src/
│   │   ├── config/
│   │   ├── controllers/
│   │   ├── routes/
│   │   ├── models/
│   │   ├── middleware/
│   │   ├── services/
│   │   │   ├── git/
│   │   │   ├── features/
│   │   │   ├── prediction/
│   │   │   ├── explanation/
│   │   │   └── evaluation/
│   │   ├── jobs/
│   │   ├── utils/
│   │   ├── app.ts
│   │   └── index.ts
│   ├── tests/
│   └── package.json
├── ml/
│   ├── data/
│   ├── scripts/
│   │   ├── prepare_dataset.py
│   │   ├── train.py
│   │   ├── evaluate.py
│   │   └── export_onnx.py
│   ├── artifacts/
│   │   ├── model.onnx
│   │   ├── metadata.json
│   │   └── evaluation.json
│   ├── tests/
│   └── requirements.txt
├── shared/
│   └── feature-schema.json
├── docs/
│   ├── architecture.md
│   ├── ml-methodology.md
│   ├── testing.md
│   └── code0-experience.md
├── scripts/
├── docker-compose.yml
├── .env.example
├── .gitignore
├── LICENSE
└── README.md
```

Define the input features in a shared schema consumed by both training and runtime inference. Maintain their exact order, types and version.

---

## Phase 1 — Environment setup

### Step 1: Install required tools

- Supported Node.js LTS version.
- Python 3.11.
- Git.
- Docker Desktop.
- VS Code.
- [Code0 VS Code Extension](https://marketplace.visualstudio.com/items?itemName=frigga.code0).
- MongoDB Compass (optional).

Verify installation:

```bash
node --version
npm --version
python --version
git --version
docker --version
docker compose version
```

### Step 2: Initialize the repository

```bash
mkdir bugforecast
cd bugforecast
git init
npm create vite@latest client -- --template react-ts
cd client
npm install
npm install axios recharts cytoscape react-router-dom
cd ..
```

Create the backend:

```bash
mkdir server
cd server
npm init -y
npm install express mongoose cors dotenv zod helmet onnxruntime-node
npm install -D typescript tsx vitest supertest @types/node @types/express @types/cors @types/supertest
npx tsc --init
cd ..
```

Create and activate the ML environment:

```bash
mkdir ml
cd ml
python -m venv .venv
```

Windows PowerShell:

```powershell
.\.venv\Scripts\Activate.ps1
```

Bash/macOS/Linux:

```bash
source .venv/bin/activate
```

Install dependencies:

```bash
python -m pip install numpy pandas scikit-learn onnx skl2onnx onnxruntime pytest
python -m pip freeze > requirements.txt
cd ..
```

Optional: install SHAP if using it for a separately validated explainability implementation.

Configure project scripts for development, type-checking, building and testing. Commit dependency lockfiles and the Python requirements after verifying the versions work together.

### Step 3: Configure MongoDB

Development `docker-compose.yml`:

```yaml
services:
  mongo:
    image: mongo:7.0
    restart: unless-stopped
    ports:
      - "127.0.0.1:27017:27017"
    volumes:
      - mongo_data:/data/db

volumes:
  mongo_data:
```

```bash
docker compose up -d mongo
```

Create `server/.env`:

```dotenv
PORT=5000
MONGODB_URI=mongodb://127.0.0.1:27017/bugforecast
CLIENT_URL=http://localhost:5173
```

This database configuration is for local development only. For remote hosting, use authentication, private networking and appropriate access controls.

Validation checkpoint:

- [ ] React development server starts.
- [ ] Express server starts.
- [ ] Python libraries import successfully.
- [ ] MongoDB connection works.
- [ ] Code0 is installed and functional.
- [ ] Exclude .env, node_modules, virtual environments and temporary repositories from Git.

---

## Phase 2 — Git repository mining

### Step 4: Define repository eligibility

Accept only eligible public GitHub repositories containing JavaScript or TypeScript, meaningful historical development, enough commit history and distinguishable fix-related commit messages.

Candidate training repositories:

| Repository | Domain |
|---|---|
| [Express](https://github.com/expressjs/express) | Backend JavaScript |
| [Axios](https://github.com/axios/axios) | HTTP client |
| [Redux](https://github.com/reduxjs/redux) | State management |
| [Prettier](https://github.com/prettier/prettier) | Developer tooling |
| [Zod](https://github.com/colinhacks/zod) | TypeScript validation |

Inspect history, size, license, eligibility and label frequency before selecting training repositories. These are suggestions, not verified training datasets.

### Step 5: Implement the Git mining service

```text
server/src/services/git/
├── repository.service.ts
├── history.service.ts
├── snapshot.service.ts
└── parser.service.ts
```

Workflow:

1. Validate public GitHub URL and normalize owner/repository.
2. Clone without checking out source files in a disposable workspace.
3. Extract historical commits and changed files.
4. Select historical snapshot commits.
5. Read files as they existed at each snapshot.
6. Generate structured file history.

Relevant Git commands:

```bash
git log --first-parent
git log --numstat
git ls-tree -r <commit-sha>
git show <commit-sha>:<file-path>
git diff --numstat <parent-sha> <commit-sha>
```

Replace the placeholders with validated Git references and paths supplied through argument arrays. Use a consistent first-parent history and each commit's first-parent diff. Document possible loss of fix messages inside merged branches. Carefully handle root commits, timestamps, renames and unusual filenames.

Extract commit SHA, timestamp, author identifier, commit message, changed files, lines added/deleted, file paths and rename information. Use aggregate contributor counts rather than needlessly storing personal author information.

#### Security requirements

- Strictly allowlist HTTPS public GitHub repository URLs; reject credentials, non-GitHub hosts, query strings and unexpected path forms.
- Use spawn/execFile with argument arrays, without shell interpolation.
- Disable redirects where practical, unsafe Git protocols and credential access; do not initialize submodules.
- Do not execute downloaded source, hooks or dependency scripts; do not install repository dependencies.
- Use an isolated resource-limited workspace, trusted Git configuration and restricted privileges.
- Set size, history, output and time limits. Terminate timed-out operations.
- Clean temporary repository data on success and failure.
- Never expose credentials or application secrets to the mining worker.

**Checkpoint:** Test the extractor against a small controlled Git fixture with known commits, changes, renames, unusual paths and fix messages. Verify the values before proceeding.

---

## Phase 3 — Dataset generation

### Step 6: Define the prediction task

Input: Historical file measurements at a specific snapshot commit.

Target: Whether the file receives at least one qualifying bug-fix-related change in the following **90 days**.

- Label 1: A qualifying bug-fix-related change was observed.
- Label 0: No qualifying change was observed within the complete window.

This is binary classification. A negative label is not proof that the file contained no bug; a positive label is a proxy for observed bug-fix activity, not proof of a confirmed defect.

### Step 7: Define the feature schema

| Feature | Definition |
|---|---|
| lines_of_code | Source lines at the historical snapshot |
| file_age_days | File age at the snapshot |
| total_commits | Historical commits affecting the file |
| commits_last_30d | Changes in the preceding 30 days |
| commits_last_90d | Changes in the preceding 90 days |
| lines_added_90d | Lines added in the preceding 90 days |
| lines_deleted_90d | Lines deleted in the preceding 90 days |
| code_churn_90d | Lines added plus lines deleted |
| unique_authors_90d | Number of distinct contributors |
| previous_bug_fixes | Prior qualifying fix-related changes |
| days_since_last_change | Time since most recent modification |
| change_coupling_count | Other files frequently changed alongside this file |

Only include files that exist at the snapshot. Exclude binary files, generated code, dependencies, lockfiles and unsupported file types.

Use a single Node.js implementation for both offline dataset export and live feature extraction. Python consumes the generated numerical dataset; it does not reimplement the Git logic.

### Step 8: Identify bug-fix commits

Start with conservative case-insensitive word-boundary matching:

- fix / fixed
- bugfix / bug fix
- regression
- correct error
- resolve bug

Exclude obvious unrelated cases:

- fix typo
- fix documentation
- fix formatting
- fix spelling

Manually inspect representative matched and unmatched commits. Document errors and limitations; version the labelling rules in dataset metadata. Do not claim each matching commit is a confirmed defect.

### Step 9: Generate historical snapshots

Create multiple snapshots across repositories with fixed lookback windows and a 90-day prediction horizon. Select immutable commit SHAs and consistently define the snapshot timestamp.

```text
PAST HISTORY                     SNAPSHOT               FUTURE LABEL WINDOW
<------------------------------>|<--------------------------------------->
   feature extraction                 prediction           90 days
   no future information                               outcome labels only
```

For each snapshot:

1. Identify the historical commit.
2. List eligible source files at that commit.
3. Calculate features from the snapshot and preceding history.
4. Inspect the next 90 days solely for labels.
5. Save one row per repository, snapshot and file identity.

Read lines of code from the historical version, not the latest version. Exclude snapshots without a complete future window. Track renames consistently; exclude ambiguous samples and record exclusions. Treat deletion/censoring explicitly rather than silently labelling an unobservable file negative.

Illustrative dataset:

| Repository | Snapshot | File | Commits 90d | Churn 90d | Previous fixes | Label |
|---|---|---|---:|---:|---:|---:|
| Project A | Jan 1 | auth.js | 18 | 240 | 4 | 1 |
| Project A | Jan 1 | utils.js | 2 | 15 | 0 | 0 |
| Project B | Apr 1 | api.js | 12 | 105 | 2 | 1 |
| Project B | Apr 1 | config.js | 1 | 4 | 0 | 0 |

### Step 10: Prevent data leakage

Never use future commits, future bug fixes, future source versions or target labels as model inputs.

Do not randomly split file rows, because the same file may appear multiple times across snapshots. Instead:

- Train on earlier snapshots.
- Validate on later snapshots.
- Ensure training label windows end before validation begins; also separate validation and final test periods appropriately.
- Reserve at least one entire repository for cross-project testing, if sufficient data is available.
- Fit scaling and preprocessing on training data only.
- Freeze the selected model before final test evaluation.

Validation checkpoint:

- [ ] Inputs are finite, valid and consistently ordered.
- [ ] Rows have unique repository/commit/file identifiers.
- [ ] Only past information is included in features.
- [ ] Labels have full observation windows.
- [ ] Feature schema is consistent across repositories.
- [ ] Both positive and negative examples exist in relevant partitions.

---

## Phase 4 — Machine learning development

### Step 11: Train baseline and ML models

| Approach | Purpose |
|---|---|
| Change-frequency baseline | Rank by commits_last_90d |
| Logistic Regression | Explainable supervised model |
| Random Forest | Capture nonlinear relationships |

1. Load and validate dataset.
2. Select numerical inputs and binary targets.
3. Build chronological train/validation/test partitions.
4. Fit preprocessing on training data.
5. Train Logistic Regression and Random Forest.
6. Compare on validation data.
7. Select and freeze a model.
8. Evaluate once on untouched test data.

Use Logistic Regression for the initial deployed model to simplify exact explanations and ONNX integration. Treat Random Forest as a performance challenger and disclose the tradeoff if it performs better.

### Step 12: Evaluate the models

| Metric | Purpose |
|---|---|
| Precision | Fraction of predicted positives with observed fixes |
| Recall | Fraction of observed bug-fixed files identified |
| F1 score | Precision/recall balance |
| Average precision / PR-AUC | Ranking quality for imbalanced data; distinguish the two if reporting both |
| ROC-AUC | Positive/negative discrimination |
| Recall@20% | Fraction of bug-fixed files captured in the top 20% |
| Precision@20% | Fraction of top-ranked files receiving observed fixes |

Primary metric:

`Recall@20% = bug-fixed files in top 20% / total bug-fixed files`

`Precision@20% = bug-fixed files in top 20% / number of top-ranked files`

Use ceil(0.2 × candidate count), identical candidate sets and budgets, and a deterministic tie-breaker for all methods. Report snapshots with no positive labels separately. Document macro/micro aggregation.

Illustrative comparison (NOT measured results):

| Metric | Change-frequency baseline | Logistic Regression | Random Forest |
|---|---:|---:|---:|
| Recall@20% | 38% | 54% | 61% |
| Precision@20% | 29% | 42% | 48% |

If the ML model underperforms, report that honestly and investigate. Do not repeatedly tune against the final test set.

### Step 13: Implement explainable AI

For Logistic Regression:

`z = b + sum(w_i * x_i)`

`p = 1 / (1 + exp(-z))`

Each feature contribution is `C_i = w_i * x_i`, where x_i is the preprocessed feature value.

Positive contributions increase model log-odds; negative contributions decrease them. Use the exact fitted preprocessing parameters. Label these exact linear-model contributions, not SHAP values unless separately computed and verified as SHAP.

Illustrative file explanation:

| payment.ts | Contribution |
|---|---:|
| Previous bug fixes | +0.83 |
| Recent code churn | +0.61 |
| Commit frequency | +0.43 |
| Contributor count | +0.22 |
| File age | -0.19 |

Example relative risk score: **89/100**.

Rank files within each analysis using deterministic ordering:

- High risk: Top 20%.
- Medium risk: Next 30%.
- Low risk: Remaining 50%.

Define a consistent percentile-to-score mapping and explicitly distinguish this relative rank from any calibrated probability of a defect. Recommendations: prioritize regression testing, review past fixes and inspect change-coupled files.

### Step 14: Export the model to ONNX

Export the complete selected preprocessing and classifier pipeline:

```text
ml/artifacts/
├── model.onnx
├── metadata.json
└── evaluation.json
```

Metadata:

- Model version and feature-schema version.
- Ordered input feature names.
- Input and output tensor names.
- Positive-class index.
- Training cutoff and dataset identity.
- Prediction horizon.
- Preprocessing parameters.
- Model coefficients and intercept for linear explanations.

Configure classifier conversion to produce a numerical probability tensor where supported (e.g. disable ZipMap). Verify the output structure rather than assuming it.

### Step 15: Verify Python/Node inference consistency

1. Select representative sample vectors.
2. Calculate probability using the Python pipeline.
3. Load the ONNX artifact with onnxruntime-node.
4. Pass identical ordered Float32 input tensors.
5. Compare positive-class probabilities.
6. Check agreement within a defined tolerance, e.g. 1e-4.
7. Test missing, invalid, non-finite or incorrectly shaped features.

Validation checkpoint:

- [ ] Chronological training completed.
- [ ] Baseline and ML results recorded.
- [ ] Held-out evaluation completed.
- [ ] ONNX model loads successfully.
- [ ] Python and Node predictions agree.
- [ ] Explanations reproduce the model score in log-odds space.
- [ ] Training is reproducible from documented commands.

---

## Phase 5 — MongoDB database architecture

### Step 16: Create collections

All records below are illustrative; actual IDs, dates, features and results must come from the application.

**repositories**

```json
{
  "owner": "example-owner",
  "name": "example-project",
  "url": "https://github.com/example-owner/example-project",
  "defaultBranch": "main",
  "status": "ready",
  "createdAt": "2026-12-22T10:00:00Z"
}
```

**analyses**

```json
{
  "repositoryId": "repository-object-id",
  "snapshotSha": "example-commit-sha",
  "snapshotDate": "2026-06-21",
  "predictionHorizonDays": 90,
  "modelVersion": "1.0.0",
  "featureSchemaVersion": "1.0.0",
  "status": "completed",
  "totalFiles": 150
}
```

**filePredictions**

```json
{
  "analysisId": "analysis-object-id",
  "filePath": "src/auth.ts",
  "features": {
    "lines_of_code": 240,
    "commits_last_90d": 12,
    "previous_bug_fixes": 3
  },
  "modelScore": 0.76,
  "riskScore": 89,
  "riskLevel": "high",
  "rank": 3,
  "explanations": [
    {
      "feature": "previous_bug_fixes",
      "contribution": 0.83
    }
  ]
}
```

Use the full feature schema in production.

**evaluations**

```json
{
  "analysisId": "analysis-object-id",
  "status": "revealed",
  "actualBugFixedFiles": 24,
  "topRankedFiles": 30,
  "recallAt20": 0.625,
  "baselineRecallAt20": 0.4167
}
```

**jobs**

```json
{
  "analysisId": "analysis-object-id",
  "type": "repository-analysis",
  "status": "running",
  "progress": 45,
  "currentStage": "feature-extraction",
  "error": null
}
```

Define Mongoose schemas with validation, enums and timestamps. Use actual ObjectIds and Date fields where appropriate.

### Step 17: Define indexes

- Unique index on repository owner and name (canonicalized).
- Unique analysis index on repository ID, snapshot SHA, model version and feature-schema version; include horizon/settings if configurable.
- Unique file prediction index on analysis ID and file path.
- Index on analysis ID and rank.
- Unique evaluation index on analysis ID.

Use these to prevent duplicates and make dashboard queries efficient.

---

## Phase 6 — Backend API development

### Step 18: Define REST API contracts

| Method | Endpoint | Purpose |
|---|---|---|
| GET | /api/health | Health check |
| POST | /api/repositories | Register repository |
| GET | /api/repositories | List repositories |
| GET | /api/repositories/:id | Repository details |
| POST | /api/analyses | Start analysis |
| GET | /api/analyses/:id | Analysis status and summary |
| GET | /api/analyses/:id/files | Ranked files |
| GET | /api/analyses/:id/files/:fileId | File explanation |
| GET | /api/jobs/:id | Job progress |
| POST | /api/analyses/:id/reveal | Evaluate historical outcome |
| GET | /api/analyses/:id/evaluation | Revealed results |
| GET | /api/model/info | Model metadata |
| DELETE | /api/repositories/:id | Remove associated data |

For deletion, explicitly clean up analyses, predictions, evaluations and jobs; references do not cascade automatically. Prevent deletion races with running jobs. Use pagination and filters for ranked file endpoints.

### Step 19: Implement background analysis jobs

Do not clone or mine entire repositories inside a blocking HTTP handler.

```mermaid
sequenceDiagram
    participant UI as React
    participant API as Express
    participant DB as MongoDB
    participant W as Worker
    UI->>API: Start analysis
    API->>DB: Create analysis and job
    API-->>UI: HTTP 202 + job ID
    W->>DB: Atomically claim queued job
    W->>W: Mine Git + extract features
    W->>W: ONNX inference + explanations
    W->>DB: Write predictions; mark completed
    UI->>API: Poll job status
    API-->>UI: Progress or completed result
```

Job states: queued, cloning, extracting, predicting, completed, failed.

Use a single MongoDB-backed worker for the MVP. Poll the job endpoint every 2–3 seconds while running. Use atomic job claiming, bounded retries or controlled failure, and restart recovery for interrupted jobs. Mark an analysis complete only after all required predictions are written.

### Step 20: Centralize error handling

| Error | Expected response |
|---|---|
| Invalid URL | HTTP 400 |
| Repository inaccessible | Appropriate 404/access error |
| Duplicate analysis | Return existing job/result |
| Unsupported repository | Clear validation error |
| Git timeout | Stop job and clean workspace |
| Missing ONNX artifact | HTTP 503 / analysis unavailable |
| Insufficient history | Reject replay with clear message |
| Invalid snapshot | HTTP 400 or 404 |
| MongoDB unavailable | HTTP 503 |
| Unexpected exception | HTTP 500 without stack traces or secrets |

Use Zod, Helmet, configured CORS and centralized Express error middleware. For the assessment, scope the application to local use unless you implement proper authentication, quotas and access control.

Checkpoint:

- [ ] Registration and analysis job work.
- [ ] Predictions persist.
- [ ] Duplicate requests handled.
- [ ] Invalid inputs produce clear error responses.
- [ ] Failed jobs visible to frontend.
- [ ] Completed analyses contain no partial results.

---

## Phase 7 — Frontend development

### Step 21: Create application screens

#### Screen 1: Repository integration

- Public GitHub URL input.
- Latest or historical analysis mode.
- Historical snapshot date selector.
- Input validation and progress indicator.
- Previous analysis history.

Example API request:

```json
{
  "repositoryUrl": "https://github.com/example/project",
  "mode": "historical",
  "snapshotDate": "2026-06-21",
  "predictionHorizonDays": 90
}
```

#### Screen 2: Repository risk dashboard

Illustrative dashboard summary:

| Metric | Example value |
|---|---:|
| Files analysed | 150 |
| High risk | 30 |
| Medium risk | 45 |
| Low risk | 75 |

Display a codebase treemap with directory/file-sized rectangles, risk colour, searchable and sortable ranking table, directory filters, model version, snapshot information and risk distribution.

| File | Example risk score | Priority |
|---|---:|---|
| payment.ts | 96/100 | High |
| auth.ts | 92/100 | High |
| order.ts | 89/100 | High |
| database.ts | 84/100 | High |

#### Screen 3: File intelligence

On selecting a file, show its relative risk, rank, local feature explanations, commit activity, previous bug-fix-related commits, churn, contributor counts, change-coupled neighbours and testing priorities.

Do not invent specific bug descriptions. Base recommendations on measured information.

#### Screen 4: Historical replay

Main demonstration: rewind a repository to a past date, display predictions and then reveal observed fixes.

Example only:

| File | Predicted score | Revealed activity |
|---|---:|---|
| payment.ts | 96 | Observed fix |
| auth.ts | 92 | Observed fix |
| order.ts | 89 | No observed fix |
| database.ts | 84 | Observed fix |
| utils.ts | 31 | No observed fix |

Actual replay workflow:

1. Select a snapshot with a complete subsequent 90-day window.
2. Generate predictions using only information available at the snapshot.
3. Persist predictions and ranks before evaluating outcomes.
4. Show the prediction results without future labels.
5. On Reveal, inspect qualifying commits within the subsequent window.
6. Match observed fixes to original file identities.
7. Compute model and baseline metrics.
8. Display a side-by-side comparison.

For honest replay, use a model whose training and model-selection label windows end before the replay date; hold out the replay repository for cross-project evaluation where possible. Do not present training replay as unseen prediction.

---

## Phase 8 — Advanced software intelligence

Only implement this after the prediction and reveal workflows function.

### Step 22: Create the change-coupling graph

Find files that frequently change together in historical commits. Use Jaccard similarity:

`Coupling(A,B) = N(A intersect B) / N(A union B)`

- Numerator: Commits containing both A and B.
- Denominator: Commits containing either A or B.
- If the denominator is zero, omit the connection.

Use Cytoscape.js to provide:

- Interactive file nodes and weighted edges.
- Risk colour (red/high, amber/medium, green/low).
- Neighbour highlighting.
- Click-to-inspect file details.
- Edge thickness proportional to historical coupling.

A co-change graph indicates historical relationships, not verified source-level dependencies. If time permits, build a separately labelled JavaScript/TypeScript import graph using static parsing.

### Step 23: Add dependency-aware review recommendations

An experimental review score may combine original risk and weighted neighbouring risk:

`S_i = alpha * R_i + (1-alpha) * sum(w_ij * R_j) / sum(w_ij)`

- R_i: Original normalized model risk.
- R_j: Neighbouring file risk.
- w_ij: Change-coupling weight.
- alpha: Configurable value, e.g. 0.8.
- If a file has no neighbours, retain R_i.

Keep this separate from the original model prediction. Evaluate it independently to establish whether it improves ranking.

---

## Phase 9 — Testing and debugging

### Step 24: Create automated tests

| Category | Essential tests |
|---|---|
| Git mining | Valid/invalid URL; empty repo; renames; unusual filenames; binary files; history cutoff; timeout and cleanup |
| Features | Commit counts; code churn; unique author counts; historical LOC; fix message matching; missing values; no future data |
| Machine learning | Feature order; temporal split; preprocessing leakage; ONNX parity; deterministic metrics; explanation consistency |
| API and database | Registration; analysis; job transitions; invalid requests; duplicates; prediction persistence; reveal; deletion and cleanup |
| Frontend | Form validation; loading/error states; table filtering; file-detail navigation; historical replay |

Use fixed test repositories with known history to test the dataset and pipeline without internet access. Verify actual workflows against the running application and document test commands and observed results.

### Step 25: End-to-end verification

- [ ] Register a valid repository.
- [ ] Start a historical analysis.
- [ ] Verify background job progress.
- [ ] Confirm predictions are recorded in MongoDB.
- [ ] Inspect high-risk file explanations.
- [ ] Filter and sort risk rankings.
- [ ] Reveal historical outcomes.
- [ ] Verify baseline comparison.
- [ ] Handle an invalid repository URL.
- [ ] Handle an incomplete historical window.
- [ ] Restart application during an analysis and verify recovery.
- [ ] Test clean installation using documented instructions.

Do not describe a test as passing unless it was actually run and verified.

---

## Phase 10 — Docker deployment

### Step 26: Containerize the application

| Container | Responsibility |
|---|---|
| frontend | React production application |
| backend | Express APIs and ONNX inference |
| worker | Git mining and background processing |
| mongo | Persistent database |

Use the same backend image for API and worker with different startup commands. Include the verified ONNX model and its metadata. Python is only needed to retrain the offline model.

Target command after creating Dockerfiles and the complete Compose setup:

```bash
docker compose up --build -d
```

Document the verified URLs and ports after implementation.

Deployment acceptance checks:

- [ ] MongoDB data persists across restarts.
- [ ] Model artifacts accessible inside the containers.
- [ ] Mining worker has resource and temporary-storage limits.
- [ ] Health checks function.
- [ ] Credentials and secrets are not built into images.
- [ ] Frontend resolves the API URL.
- [ ] Bundled offline demo works without external GitHub access.
- [ ] No downloaded repository code is executed.

---

## Phase 11 — Code0 assessment documentation

### Step 27: Use Code0 for five actual development activities

| Activity | Potential Code0 assistance | Independent verification |
|---|---|---|
| Git extraction | Design or review parser | Compare extracted data against a known Git history |
| Features | Implement historical metrics | Verify calculations and cutoff dates |
| API creation | Generate/refactor routes and validation | Supertest integration tests |
| ONNX integration | Assist tensor handling and debugging | Compare Python and Node predictions |
| Testing | Suggest edge cases and fixtures | Run tests and independently inspect failures |

Maintain `docs/code0-experience.md`.

Template for each actual activity:

```markdown
## Activity 1: Git history extraction

### Problem
What I needed to implement or fix.

### Code0 assistance
The actual prompt and assistance received.

### Independent verification
How I tested the suggestions.

### Changes made
What I corrected or improved myself.

### Outcome
Actual results after verification.
```

Document 3–5 specific activities as requested by Frigga. Do not fabricate extension usage, verification or results.

---

## Phase 12 — GitHub submission

### Step 28: Create a professional README

1. Project name and overview.
2. Problem statement.
3. Core features.
4. Technology stack.
5. Architecture diagram.
6. Dataset generation methodology.
7. ML training and evaluation.
8. Explainable AI approach.
9. Installation and setup.
10. Application usage.
11. API documentation.
12. Screenshots and demo video.
13. Testing instructions and actual results.
14. Code0 development experience.
15. Known limitations.
16. Future enhancements.

Bundle a small reproducible fixture or dataset so an evaluator can see the core workflow without a lengthy clone. Respect upstream repository licenses.

### Step 29: Publish a public GitHub repository

Suggested name: `bugforecast`.

Use meaningful commits:

```text
feat: implement repository registration
feat: extract historical file metrics
test: validate feature cutoff dates
feat: train defect prediction models
feat: integrate ONNX inference
feat: implement historical replay
fix: handle duplicate analysis requests
docs: document model evaluation
```

Check the repository for passwords, API keys, downloaded repository contents and unnecessarily large training artifacts before pushing. Verify that the public link, README and setup instructions work.

### Step 30: Record the final demonstration

Create a 2–3 minute demo covering:

1. Problem statement.
2. Public repository registration.
3. Historical snapshot selection.
4. Repository analysis.
5. File-level prediction dashboard.
6. Risk explanation.
7. Historical reveal.
8. Model versus baseline comparison.
9. Change-coupling graph, if implemented.
10. README and actual testing results.

Submit the public GitHub repository link and demo link to the specified Frigga submission channel.

---

## 13. Complete 72-hour schedule

Estimates assume a focused MVP, eligible repositories and a working local environment.

| Day | Hours | Work |
|---|---|---|
| Day 1 | 0–3 | Environment and architecture |
| Day 1 | 3–10 | Git mining and parser tests |
| Day 1 | 10–16 | Feature engineering and labelling |
| Day 1 | 16–22 | ML training and evaluation |
| Day 1 | 22–24 | ONNX export and parity tests |
| Day 2 | 24–29 | MongoDB and API architecture |
| Day 2 | 29–35 | Background jobs and model integration |
| Day 2 | 35–42 | React frontend and risk dashboard |
| Day 2 | 42–48 | Historical replay |
| Day 3 | 48–53 | Explainability and optional graph |
| Day 3 | 53–61 | Testing, debugging and error handling |
| Day 3 | 61–65 | Docker deployment |
| Day 3 | 65–69 | README and Code0 documentation |
| Day 3 | 69–72 | Demo and submission |

### Development priority

| Priority | Modules |
|---|---|
| P0 — Essential | Git mining, dataset, model, REST APIs, MongoDB, dashboard |
| P1 — Main differentiators | Historical replay, explainability, baseline evaluation |
| P2 — Advanced | Change-coupling graph, testing priorities |
| P3 — Optional | Risk propagation, drift monitoring, reporting |

If behind schedule, drop P3 first, then P2. Do not compromise the dataset, evaluation or testing.

## 14. Final resume entry

**BugForecast — Explainable Predictive Software Quality Intelligence Platform | MERN, scikit-learn, ONNX, Git, Docker**

Suggested bullets, to use only after completing the corresponding work:

- Developed a full-stack software quality intelligence platform that mines Git repository history and predicts file-level future bug-fix risk using supervised machine learning.
- Engineered software metrics including code churn, contributor activity, change frequency and previous defect-related changes, with temporal validation to prevent data leakage.
- Deployed an ONNX inference engine with individual risk explanations, interactive codebase visualization and historical prediction replay.
- Benchmarked defect prediction against a change-frequency baseline, achieving **[X]% Recall@20% compared with [Y]% for the baseline**.

Fill in X and Y using actual held-out results. If the baseline wins, report that honestly. Do not imply the relative risk score is a calibrated bug probability.

## 15. Final project acceptance criteria

- [ ] Submit a supported public GitHub URL.
- [ ] Extract accurate historical software metrics.
- [ ] Generate reproducible local-model predictions.
- [ ] Persist file-level predictions in MongoDB.
- [ ] Display individual risk explanations in React.
- [ ] Reveal historical outcomes without future leakage.
- [ ] Compare model against a conventional baseline.
- [ ] Pass key automated workflow tests.
- [ ] Start using independently verified setup commands.
- [ ] Provide a public repository with screenshots, demo and honest Code0 documentation.

### Known limitations

- Commit-message labels are imperfect proxies for software defects.
- First-parent analysis and rename handling may miss or exclude some changes.
- A file with no recorded fix is not necessarily defect-free.
- Results may vary between repositories and development practices.
- The MVP supports only selected source types and bounded repository sizes.
- Relative ranking scores do not guarantee future defects.
- A public multi-user deployment requires additional authentication, quotas, operational controls and security review.
- No autonomous remediation or arbitrary repository execution is included.

**The strongest contribution of BugForecast is its leakage-safe predictive methodology and honest historical validation — not the number of features.**

This roadmap is a development guide, not proof that the project has been implemented or that the model exceeds its baseline. Verify every component and retain the measured results before submission.
