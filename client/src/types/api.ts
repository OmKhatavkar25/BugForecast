export type RiskLevel = 'high' | 'medium' | 'low';
export type JobStatus = 'queued' | 'cloning' | 'extracting' | 'predicting' | 'completed' | 'failed';
export type AnalysisStatus = 'queued' | 'running' | 'completed' | 'failed' | 'duplicate';

export interface ApiErrorBody {
  error: { code: string; message: string; details?: { path: string; message: string }[] };
}

export interface Repository {
  id: string;
  owner: string;
  name: string;
  url: string;
  source: 'github' | 'demo';
  status: 'registered' | 'ready' | 'deleting';
  description?: string | null;
  language?: string | null;
  license?: string | null;
  defaultBranch?: string | null;
  history?: { firstCommitAt?: string | null; lastCommitAt?: string | null; commitCount?: number | null; eligibleFileCount?: number | null };
}

export interface Integrity {
  kind: string;
  note: string;
  trustworthy: boolean;
}

export interface Analysis {
  id: string;
  repositoryId: string;
  mode: 'latest' | 'historical';
  status: AnalysisStatus;
  snapshotSha?: string;
  snapshotDate?: string;
  snapshotSubject?: string;
  requestedSnapshotDate?: string | null;
  headDate?: string | null;
  predictionHorizonDays: number;
  modelVersion: string;
  featureSchemaVersion: string;
  labellingRulesVersion?: string;
  windowComplete: boolean;
  totalFiles: number;
  summary: { high: number; medium: number; low: number };
  exclusions?: Record<string, number>;
  replayIntegrity?: Integrity;
  duplicateOf?: string | null;
  error?: { code: string | null; message: string | null };
  createdAt: string;
  repository?: Pick<Repository, 'id' | 'owner' | 'name' | 'url'> | null;
}

export interface Job {
  id: string;
  analysisId: string;
  type: 'repository-analysis' | 'reveal';
  status: JobStatus;
  progress: number;
  currentStage: string;
  error: { code: string; message: string } | null;
  attempts: number;
}

export interface DirectorySummary {
  directory: string;
  files: number;
  high: number;
  avgRiskScore: number;
}

export interface AnalysisDetail {
  analysis: Analysis;
  repository: Repository | null;
  job: Job | null;
  revealed: boolean;
  directories: DirectorySummary[];
  model: { version: string; type: string; trainingCutoff: string; selectionCutoff: string; horizonDays: number } | null;
}

export type Features = Record<string, number>;

export interface Outcome {
  status: 'fixed' | 'no-fix' | 'censored' | 'unmatched';
  fixCommits: { sha: string; date: string; subject: string }[];
  censoredReason?: string | null;
}

export interface FileRow {
  id: string;
  filePath: string;
  directory: string;
  riskScore: number;
  riskLevel: RiskLevel;
  rank: number;
  baselineRank: number;
  modelScore: number;
  features: Features;
  reviewScore?: number | null;
  reviewRank?: number | null;
  outcome?: Outcome;
}

export interface FilesPage {
  items: FileRow[];
  total: number;
  page: number;
  pageSize: number;
  revealed: boolean;
}

export interface FilesQuery {
  page?: number;
  pageSize?: number;
  q?: string;
  risk?: RiskLevel | '';
  dir?: string;
  sort?: 'rank' | 'path' | 'score' | 'loc' | 'churn' | 'commits90' | 'fixes';
  order?: 'asc' | 'desc';
}

export interface Contribution {
  feature: string;
  label: string;
  value: number;
  contribution: number;
}

export interface CommitView {
  sha: string;
  date: string;
  subject: string;
  added: number;
  deleted: number;
  fix: boolean;
}

export interface FileDetail extends FileRow {
  logit: number;
  explanations: Contribution[];
  recommendations: string[];
  coupledFiles: { path: string; weight: number; coCommits: number; id: string | null; riskLevel: RiskLevel | null; riskScore: number | null; rank: number | null }[];
  activity: { recentCommits: CommitView[]; previousFixes: CommitView[]; monthly: { start: string; commits: number; churn: number; fixes: number }[] };
}

export interface TreemapItem {
  id: string;
  path: string;
  loc: number;
  riskScore: number;
  riskLevel: RiskLevel;
  rank: number;
}

export interface GraphData {
  nodes: { id: string; fileId: string; label: string; riskLevel: RiskLevel; riskScore: number; rank: number; loc: number }[];
  edges: { source: string; target: string; weight: number; coCommits: number }[];
  note: string;
}

export interface MetricBlock {
  recallAt20?: number;
  precisionAt20?: number;
  f1At20?: number;
  hits?: number;
  prAuc?: number;
  rocAuc?: number;
}

export interface EvaluationSummary {
  id: string;
  status: 'revealed';
  windowStart: string;
  windowEnd: string;
  candidateFiles: number;
  censoredFiles: number;
  unmatchedFiles: number;
  actualBugFixedFiles: number;
  topRankedFiles: number;
  recallAt20?: number;
  precisionAt20?: number;
  baselineRecallAt20?: number;
  baselinePrecisionAt20?: number;
  metrics: { model: MetricBlock; baseline: MetricBlock; review: MetricBlock };
  integrity?: Integrity;
}

export interface EvalRow {
  id: string;
  filePath: string;
  position: number;
  riskScore: number;
  riskLevel: RiskLevel;
  commits90: number;
  outcome: Outcome;
}

export interface EvaluationResponse {
  evaluation: EvaluationSummary;
  topK: number;
  modelTop: EvalRow[];
  baselineTop: EvalRow[];
  missedFixes: EvalRow[];
  note: string;
}

export interface RevealResponse {
  alreadyRevealed: boolean;
  evaluation?: EvaluationSummary;
  job?: Job;
}

export interface CreateAnalysisBody {
  repositoryUrl: string;
  mode: 'latest' | 'historical';
  snapshotDate?: string;
  predictionHorizonDays: number;
}

export interface CreateAnalysisResponse {
  analysis: Analysis;
  job: Job | null;
  deduplicated: boolean;
}

export interface DriftReport {
  overall: 'stable' | 'moderate' | 'significant';
  maxPsi: number;
  features: { feature: string; psi: number; status: string; meanNow: number; meanTraining: number }[];
  note: string;
}

export interface CompareResponse {
  base: { id: string; snapshotDate: string };
  other: { id: string; snapshotDate: string };
  summary: { common: number; newFiles: number; removedFiles: number; becameHigh: number; leftHigh: number };
  items: { path: string; status: 'both' | 'new' | 'removed'; baseScore: number | null; otherScore: number | null; baseLevel: RiskLevel | null; otherLevel: RiskLevel | null; delta: number | null }[];
}

export interface ModelInfo {
  model: Record<string, any> & { model_version: string; training_cutoff: string; selection_cutoff: string; trained_on: string[]; cross_project_holdout: string | null; coefficients: Record<string, number>; intercept: number };
  features: { name: string; label: string; description: string }[];
  labelling: { rules_version: string; description: string; include: string[]; exclude: string[] };
  risk: { score_mapping: string };
  evaluation: null | {
    test: SplitEval;
    cross_project: SplitEval & { repository: string };
    validation: Record<string, any>;
    partitions: Record<string, any>;
  };
  limitations: string[];
}

export interface SplitEval {
  rows: number;
  positives: number;
  base_rate: number;
  baseline_commits_last_90d: EvalMetrics;
  logistic_regression: EvalMetrics;
  random_forest: EvalMetrics;
  bootstrap_recall_at_20_macro: Record<string, { mean_difference: number | null; ci95: [number, number] | null; snapshots: number }>;
}

export interface EvalMetrics {
  recall_at_20_macro: number;
  precision_at_20_macro: number;
  f1_at_20_macro: number;
  pr_auc_average_precision: number;
  roc_auc: number;
  snapshots_with_positives: number;
  snapshots_without_positives: number;
}
