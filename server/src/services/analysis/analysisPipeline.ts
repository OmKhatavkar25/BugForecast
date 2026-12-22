import path from 'node:path';
import { Types } from 'mongoose';
import { env } from '../../config/env';
import { Analysis } from '../../models/Analysis';
import { Evaluation } from '../../models/Evaluation';
import { FilePrediction } from '../../models/FilePrediction';
import { Repository } from '../../models/Repository';
import type { JobDoc } from '../../models/Job';
import { PipelineError } from '../../utils/errors';
import { buildRecommendations } from '../explanation/recommendations';
import { rankingMetrics, type RankItem } from '../evaluation/metrics';
import { ranks, riskLevelForRank, riskScoreForRank, topKCount } from '../evaluation/ranking';
import { fileFilter } from '../features/fileFilter';
import { fixClassifier } from '../features/fixClassifier';
import { DAY, replayHistory } from '../features/history';
import { labelLineage } from '../features/labels';
import { featureSchema, toOrderedVector, FEATURE_NAMES } from '../features/schema';
import { buildSnapshotFiles, defaultBuildLimits } from '../features/snapshotBuilder';
import { readHistory } from '../git/history.service';
import { removeDir, type CloneProvider } from '../git/repository.service';
import type { ModelRuntime } from '../prediction/modelRuntime';
import { buildActivity } from './activity';
import { classifyReplayIntegrity, resolveSnapshot } from './snapshotResolver';

export type ActiveStatus = 'cloning' | 'extracting' | 'predicting';

export interface JobContext {
  report(status: ActiveStatus, progress: number, stage: string): Promise<void>;
}

export interface PipelineDeps {
  cloneProvider: CloneProvider;
  getModel: () => Promise<ModelRuntime>;
  workspaceDir?: string;
}

/** Thrown when the analysis/repository was deleted while the job ran; the job is dropped silently. */
export class JobCancelled extends Error {
  constructor() {
    super('cancelled');
    this.name = 'JobCancelled';
  }
}

async function assertStillWanted(analysisId: Types.ObjectId, repositoryId: Types.ObjectId): Promise<void> {
  const [a, r] = await Promise.all([
    Analysis.exists({ _id: analysisId }),
    Repository.exists({ _id: repositoryId, status: { $ne: 'deleting' } }),
  ]);
  if (!a || !r) throw new JobCancelled();
}

const percentileFn = (rows: Record<string, number>[]) => {
  const sorted: Record<string, number[]> = {};
  for (const name of FEATURE_NAMES) sorted[name] = rows.map((r) => r[name]).sort((a, b) => a - b);
  return (feature: string, value: number) => {
    const arr = sorted[feature];
    if (!arr?.length) return 0;
    let lo = 0;
    let hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid] <= value) lo = mid + 1;
      else hi = mid;
    }
    return (100 * lo) / arr.length;
  };
};

/** Mine -> features -> ONNX inference -> explanations -> ranking -> persist (atomic from the user's view). */
export async function runAnalysisJob(job: JobDoc, deps: PipelineDeps, ctx: JobContext): Promise<void> {
  const analysis = await Analysis.findById(job.analysisId);
  const repo = await Repository.findById(job.repositoryId);
  if (!analysis || !repo || repo.status === 'deleting') throw new JobCancelled();
  const model = await deps.getModel().catch((e) => {
    throw new PipelineError('MODEL_UNAVAILABLE', e instanceof Error ? e.message : 'Model unavailable');
  });

  const workDir = path.join(deps.workspaceDir ?? env.WORKSPACE_DIR, String(job._id));
  try {
    await ctx.report('cloning', 5, 'Cloning repository (bare, no checkout)');
    const gitDir = await deps.cloneProvider(
      { url: repo.url, source: repo.source as 'github' | 'demo', owner: repo.owner, name: repo.name },
      path.join(workDir, 'repo.git'),
    );

    await ctx.report('extracting', 25, 'Reading first-parent history');
    const commits = await readHistory(gitDir);
    const horizon = analysis.predictionHorizonDays;
    const choice = resolveSnapshot(commits, {
      mode: analysis.mode as 'latest' | 'historical',
      date: analysis.requestedSnapshotDate,
      horizonDays: horizon,
    });
    const snapCommit = commits[choice.idx];

    // Duplicate snapshot (e.g. two dates resolving to the same commit): point at the existing result.
    const existing = await Analysis.findOne({
      _id: { $ne: analysis._id },
      repositoryId: repo._id,
      snapshotSha: snapCommit.sha,
      modelVersion: analysis.modelVersion,
      featureSchemaVersion: analysis.featureSchemaVersion,
      predictionHorizonDays: horizon,
      status: 'completed',
    });
    if (existing) {
      await Analysis.updateOne({ _id: analysis._id }, { $set: { status: 'duplicate', duplicateOf: existing._id, completedAt: new Date() } });
      return;
    }

    await ctx.report('extracting', 40, 'Extracting historical file metrics');
    const index = replayHistory(commits, { filter: fileFilter, classifier: fixClassifier, captureAt: [choice.idx] });
    const build = await buildSnapshotFiles(gitDir, index, choice.idx, defaultBuildLimits());
    if (build.files.length === 0) {
      throw new PipelineError('UNSUPPORTED_REPOSITORY', 'No eligible JavaScript/TypeScript source files exist at this snapshot (after excluding tests, docs, dependencies, generated and binary files).');
    }
    const eligibleFileCount = build.files.length;

    await ctx.report('predicting', 65, 'ONNX inference and explanations');
    const files = build.files;
    const vectors = files.map((f) => toOrderedVector(f.features));
    const probs = await model.predict(vectors);
    const n = files.length;
    const order = files.map((_, i) => i);
    const modelRank = ranks(order, (i) => probs[i], (i) => files[i].path);
    const baselineRank = ranks(order, (i) => files[i].features.commits_last_90d, (i) => files[i].path);
    const riskScores = modelRank.map((r) => riskScoreForRank(r, n));
    const idToIndex = new Map(files.map((f, i) => [f.lineageId, i]));
    const idToPath = new Map<number, string>();
    for (const [p, id] of build.capture.pathToId) idToPath.set(id, p);

    // Experimental dependency-aware review score (separate from the model prediction).
    const alpha = env.REVIEW_ALPHA;
    const review = files.map((f, i) => {
      const own = riskScores[i] / 100;
      let wSum = 0;
      let acc = 0;
      for (const nb of f.neighbours) {
        const j = idToIndex.get(nb.id);
        if (j === undefined) continue;
        wSum += nb.jaccard;
        acc += nb.jaccard * (riskScores[j] / 100);
      }
      return wSum > 0 ? alpha * own + (1 - alpha) * (acc / wSum) : own;
    });
    const reviewRank = ranks(order, (i) => review[i], (i) => files[i].path);
    const pct = percentileFn(files.map((f) => f.features));

    const docs = order.map((i) => {
      const f = files[i];
      const exp = model.explainRecord(f.features);
      const sortedContribs = [...exp.contributions].sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
      const level = riskLevelForRank(modelRank[i], n);
      const coupled = f.neighbours
        .filter((nb) => idToIndex.has(nb.id)) // only files that are part of this analysis
        .map((nb) => ({ path: idToPath.get(nb.id) ?? index.lineages[nb.id].originPath, weight: Math.round(nb.jaccard * 1000) / 1000, coCommits: nb.coCommits }))
        .slice(0, featureSchema.coupling.max_neighbours_stored);
      const act = buildActivity(index.lineages[f.lineageId], index.commits, choice.idx, choice.snapshotTime);
      const slash = f.path.lastIndexOf('/');
      return {
        analysisId: analysis._id,
        filePath: f.path,
        originPath: f.originPath,
        directory: slash >= 0 ? f.path.slice(0, slash) : '.',
        features: f.features,
        modelScore: probs[i],
        logit: exp.logit,
        riskScore: riskScores[i],
        riskLevel: level,
        rank: modelRank[i],
        baselineRank: baselineRank[i],
        explanations: sortedContribs,
        recommendations: buildRecommendations({
          features: f.features,
          percentile: pct,
          riskLevel: level,
          topPositive: sortedContribs.filter((c) => c.contribution > 0).slice(0, 3),
          fixCount: f.features.previous_bug_fixes,
          coupled,
        }),
        coupledFiles: coupled,
        reviewScore: Math.round(review[i] * 1000) / 1000,
        reviewRank: reviewRank[i],
        activity: act,
      };
    });

    await assertStillWanted(analysis._id, repo._id);
    await FilePrediction.deleteMany({ analysisId: analysis._id }); // idempotent on retry
    for (let s = 0; s < docs.length; s += 500) {
      await FilePrediction.insertMany(docs.slice(s, s + 500), { ordered: true });
    }
    await assertStillWanted(analysis._id, repo._id);

    const summary = { high: 0, medium: 0, low: 0 };
    for (const d of docs) summary[d.riskLevel as 'high' | 'medium' | 'low']++;
    const integrity = classifyReplayIntegrity(model.meta, `${repo.owner}/${repo.name}`.toLowerCase(), choice.snapshotTime);

    // The analysis is marked complete only after ALL predictions were written.
    try {
      await Analysis.updateOne(
        { _id: analysis._id },
        {
          $set: {
            status: 'completed',
            snapshotSha: snapCommit.sha,
            snapshotDate: new Date(choice.snapshotTime * 1000),
            snapshotSubject: snapCommit.subject.slice(0, 200),
            headDate: new Date(choice.headTime * 1000),
            windowComplete: choice.windowComplete,
            labellingRulesVersion: fixClassifier.rulesVersion,
            reviewAlpha: alpha,
            totalFiles: n,
            exclusions: build.exclusions,
            summary,
            replayIntegrity: integrity,
            error: { code: null, message: null },
            completedAt: new Date(),
          },
        },
      );
    } catch (e) {
      if ((e as { code?: number }).code === 11000) {
        await FilePrediction.deleteMany({ analysisId: analysis._id });
        const dup = await Analysis.findOne({ repositoryId: repo._id, snapshotSha: snapCommit.sha, modelVersion: analysis.modelVersion });
        await Analysis.updateOne({ _id: analysis._id }, { $set: { status: 'duplicate', duplicateOf: dup?._id ?? null, completedAt: new Date() } });
        return;
      }
      throw e;
    }

    await Repository.updateOne(
      { _id: repo._id, status: { $ne: 'deleting' } },
      {
        $set: {
          status: 'ready',
          'history.firstCommitAt': new Date(choice.firstTime * 1000),
          'history.lastCommitAt': new Date(choice.headTime * 1000),
          'history.commitCount': commits.length,
          'history.eligibleFileCount': eligibleFileCount,
        },
      },
    );
  } finally {
    removeDir(workDir); // temporary repository data never outlives the job (success or failure)
  }
}

/** Historical replay reveal: inspect the window AFTER the stored snapshot and score the stored ranking. */
export async function runRevealJob(job: JobDoc, deps: PipelineDeps, ctx: JobContext): Promise<void> {
  const analysis = await Analysis.findById(job.analysisId);
  const repo = await Repository.findById(job.repositoryId);
  if (!analysis || !repo || repo.status === 'deleting') throw new JobCancelled();
  if (analysis.status !== 'completed' || !analysis.snapshotSha) throw new PipelineError('ANALYSIS_NOT_COMPLETE', 'The analysis has not completed.');

  const workDir = path.join(deps.workspaceDir ?? env.WORKSPACE_DIR, String(job._id));
  try {
    // Predictions and ranks are read from MongoDB: they were persisted BEFORE any outcome is inspected.
    const preds = await FilePrediction.find({ analysisId: analysis._id }).lean();
    if (preds.length === 0) throw new PipelineError('NO_PREDICTIONS', 'This analysis has no stored predictions.');

    await ctx.report('cloning', 10, 'Cloning repository to inspect the outcome window');
    const gitDir = await deps.cloneProvider(
      { url: repo.url, source: repo.source as 'github' | 'demo', owner: repo.owner, name: repo.name },
      path.join(workDir, 'repo.git'),
    );
    await ctx.report('extracting', 40, 'Reading history after the snapshot');
    const commits = await readHistory(gitDir);
    const snapIdx = commits.findIndex((c) => c.sha === analysis.snapshotSha);
    if (snapIdx < 0) throw new PipelineError('SNAPSHOT_NOT_FOUND', 'The snapshot commit is no longer on the first-parent history (the repository history was rewritten).');
    const horizon = analysis.predictionHorizonDays;
    const snapTime = commits[snapIdx].time;
    const headTime = Math.max(...commits.map((c) => c.time));
    const windowEnd = snapTime + horizon * DAY;
    if (windowEnd > headTime) {
      throw new PipelineError('INCOMPLETE_WINDOW', `The ${horizon}-day outcome window is not complete yet (it ends ${new Date(windowEnd * 1000).toISOString().slice(0, 10)}).`);
    }

    const index = replayHistory(commits, { filter: fileFilter, classifier: fixClassifier, captureAt: [snapIdx] });
    const capture = index.captures.get(snapIdx)!;

    await ctx.report('predicting', 70, 'Matching observed fixes to the original file identities');
    type Row = { path: string; label: 0 | 1 | null; fix: { sha: string; date: Date; subject: string }[]; censored: string | null };
    const rows = new Map<string, Row>();
    let unmatched = 0;
    for (const p of preds) {
      const id = capture.pathToId.get(p.filePath);
      const lineage = id === undefined ? undefined : index.lineages[id];
      if (!lineage || lineage.originPath !== p.originPath) {
        unmatched++;
        continue;
      }
      const out = labelLineage(lineage, index.commits, snapIdx, windowEnd);
      rows.set(p.filePath, {
        path: p.filePath,
        label: out.label,
        fix: out.fixCommits.slice(0, 8).map((c) => ({ sha: c.sha.slice(0, 10), date: new Date(c.time * 1000), subject: c.subject.slice(0, 160) })),
        censored: out.censoredReason,
      });
    }

    // Identical candidate set + budget + deterministic tie-breaker for every ranker.
    const candidates = preds.filter((p) => rows.get(p.filePath)?.label !== null && rows.has(p.filePath));
    const censored = preds.filter((p) => rows.get(p.filePath)?.label === null).length;
    const labelOf = (p: (typeof preds)[number]) => rows.get(p.filePath)!.label as 0 | 1;
    const mk = (score: (p: (typeof preds)[number]) => number): RankItem[] => candidates.map((p) => ({ path: p.filePath, score: score(p), label: labelOf(p) }));
    const modelM = rankingMetrics(mk((p) => p.modelScore));
    const baseM = rankingMetrics(mk((p) => (p.features as Record<string, number>).commits_last_90d));
    const reviewM = rankingMetrics(mk((p) => p.reviewScore ?? 0));
    if (candidates.length === 0) throw new PipelineError('NO_CANDIDATES', 'No stored file could be matched to the repository history.');

    await assertStillWanted(analysis._id, repo._id);
    const block = (m: ReturnType<typeof rankingMetrics>) => ({
      recallAt20: m.recallAt20 ?? undefined, precisionAt20: m.precisionAt20 ?? undefined, f1At20: m.f1At20 ?? undefined,
      hits: m.hits, prAuc: m.prAuc ?? undefined, rocAuc: m.rocAuc ?? undefined,
    });
    const doc = {
      analysisId: analysis._id,
      status: 'revealed' as const,
      revealedAt: new Date(),
      windowStart: new Date(snapTime * 1000),
      windowEnd: new Date(windowEnd * 1000),
      candidateFiles: candidates.length,
      censoredFiles: censored,
      unmatchedFiles: unmatched,
      actualBugFixedFiles: modelM.positives,
      topRankedFiles: topKCount(candidates.length),
      recallAt20: modelM.recallAt20 ?? undefined,
      precisionAt20: modelM.precisionAt20 ?? undefined,
      baselineRecallAt20: baseM.recallAt20 ?? undefined,
      baselinePrecisionAt20: baseM.precisionAt20 ?? undefined,
      metrics: { model: block(modelM), baseline: block(baseM), review: block(reviewM) },
      outcomes: [...rows.values()].map((r) => ({ filePath: r.path, label: r.label ?? -1, fixCommits: r.fix, censoredReason: r.censored })),
      integrity: analysis.replayIntegrity ?? undefined,
    };
    await Evaluation.findOneAndUpdate({ analysisId: analysis._id }, { $set: doc }, { upsert: true, returnDocument: 'after' });
  } finally {
    removeDir(workDir);
  }
}
