import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { env } from '../config/env';
import { enqueueJob } from '../jobs/queue';
import { Analysis } from '../models/Analysis';
import { Evaluation } from '../models/Evaluation';
import { FilePrediction } from '../models/FilePrediction';
import { Job, ACTIVE_JOB_STATES } from '../models/Job';
import { Repository } from '../models/Repository';
import { registerRepository } from '../services/analysis/repositories.service';
import { computeDrift } from '../services/evaluation/drift';
import { cmpPath, topKCount } from '../services/evaluation/ranking';
import { FEATURE_NAMES, featureSchema } from '../services/features/schema';
import { DAY } from '../services/features/history';
import type { ModelRuntime } from '../services/prediction/modelRuntime';
import { ApiError, badRequest, conflict, notFound } from '../utils/errors';
import { dto } from '../utils/serialize';
import {
  compareQuerySchema, createAnalysisSchema, escapeRegex, graphQuerySchema, listFilesQuerySchema, reportQuerySchema, toObjectId,
} from '../utils/validation';

type GetModel = () => Promise<ModelRuntime>;

const SORTS: Record<string, string> = {
  rank: 'rank', path: 'filePath', score: 'riskScore', loc: 'features.lines_of_code', churn: 'features.code_churn_90d',
  commits90: 'features.commits_last_90d', fixes: 'features.previous_bug_fixes',
};

async function loadAnalysis(idParam: unknown) {
  const id = toObjectId(String(idParam), 'analysis id');
  const analysis = await Analysis.findById(id).lean();
  if (!analysis) throw notFound('ANALYSIS_NOT_FOUND', 'Analysis not found.');
  return analysis;
}

async function requireCompleted(idParam: unknown) {
  const analysis = await loadAnalysis(idParam);
  if (analysis.status === 'duplicate' && analysis.duplicateOf) {
    throw new ApiError(409, 'DUPLICATE_ANALYSIS', 'This request resolved to a snapshot that was already analysed.', { existingAnalysisId: String(analysis.duplicateOf) });
  }
  if (analysis.status !== 'completed') throw conflict('ANALYSIS_NOT_COMPLETED', `The analysis is ${analysis.status}; results are only available once it has completed.`);
  return analysis;
}

const requestKeyOf = (parts: (string | number)[]) => crypto.createHash('sha256').update(parts.join('|')).digest('hex');

export function createAnalysisHandlers(getModel: GetModel) {
  return {
    /** POST /api/analyses */
    async create(req: Request, res: Response) {
      const body = createAnalysisSchema.parse(req.body);
      const model = await getModel(); // 503 MODEL_UNAVAILABLE when artifacts are missing
      if (body.predictionHorizonDays !== model.meta.prediction_horizon_days) {
        throw badRequest('UNSUPPORTED_HORIZON', `The deployed model predicts a ${model.meta.prediction_horizon_days}-day horizon only.`);
      }

      let repo;
      if (body.repositoryId) {
        repo = await Repository.findById(toObjectId(body.repositoryId, 'repositoryId'));
        if (!repo) throw notFound('REPOSITORY_NOT_FOUND', 'Repository not found.');
        if (repo.status === 'deleting') throw conflict('REPOSITORY_BEING_DELETED', 'This repository is being deleted.');
      } else {
        repo = (await registerRepository(body.repositoryUrl as string)).repository;
      }

      let snapshotDate: Date | null = null;
      if (body.mode === 'historical') {
        snapshotDate = new Date(`${body.snapshotDate}T00:00:00Z`);
        if (snapshotDate.getTime() > Date.now()) throw badRequest('INVALID_SNAPSHOT', 'The snapshot date cannot be in the future.');
        // Fast pre-check against history learned from earlier analyses of this repository.
        const first = repo.history?.firstCommitAt;
        const last = repo.history?.lastCommitAt;
        if (first && snapshotDate.getTime() < first.getTime()) {
          throw badRequest('NO_HISTORY_BEFORE_DATE', `The repository's first commit is ${first.toISOString().slice(0, 10)}; choose a later snapshot date.`);
        }
        if (last && snapshotDate.getTime() + (DAY - 1 + body.predictionHorizonDays * DAY) * 1000 > last.getTime()) {
          const lastValid = new Date(last.getTime() - body.predictionHorizonDays * DAY * 1000).toISOString().slice(0, 10);
          throw badRequest('INCOMPLETE_WINDOW', `Historical replay needs a complete ${body.predictionHorizonDays}-day window after the snapshot. The latest valid snapshot date is ${lastValid}.`);
        }
      }

      const day = new Date().toISOString().slice(0, 10);
      const requestKey = requestKeyOf([
        String(repo._id), body.mode, body.mode === 'historical' ? body.snapshotDate! : day, body.predictionHorizonDays,
        model.meta.model_version, model.meta.feature_schema_version,
      ]);

      const existing = await Analysis.findOne({ requestKey });
      if (existing && existing.status !== 'failed') {
        const job = await Job.findOne({ analysisId: existing._id, type: 'repository-analysis' }).sort({ createdAt: -1 }).lean();
        res.status(200).json({ analysis: dto(existing.toObject()), job: job ? dto(job) : null, deduplicated: true });
        return;
      }

      let analysis = existing;
      if (analysis) {
        // A failed analysis may be retried: reuse the record, start a fresh job.
        analysis.status = 'queued';
        analysis.set('error', { code: null, message: null });
        await analysis.save();
      } else {
        try {
          analysis = await Analysis.create({
            repositoryId: repo._id,
            requestKey,
            mode: body.mode,
            requestedSnapshotDate: snapshotDate,
            predictionHorizonDays: body.predictionHorizonDays,
            modelVersion: model.meta.model_version,
            featureSchemaVersion: model.meta.feature_schema_version,
            labellingRulesVersion: featureSchema.labelling.rules_version,
            reviewAlpha: env.REVIEW_ALPHA,
            status: 'queued',
          });
        } catch (e) {
          if ((e as { code?: number }).code === 11000) {
            const raced = await Analysis.findOne({ requestKey });
            if (raced) {
              const job = await Job.findOne({ analysisId: raced._id }).sort({ createdAt: -1 }).lean();
              res.status(200).json({ analysis: dto(raced.toObject()), job: job ? dto(job) : null, deduplicated: true });
              return;
            }
          }
          throw e;
        }
      }
      const job = await enqueueJob({ analysisId: analysis._id, repositoryId: repo._id, type: 'repository-analysis' });
      res.status(202).json({ analysis: dto(analysis.toObject()), job: dto(job.toObject()), deduplicated: false });
    },

    /** GET /api/analyses */
    async list(req: Request, res: Response) {
      const filter: Record<string, unknown> = {};
      if (typeof req.query.repositoryId === 'string') filter.repositoryId = toObjectId(req.query.repositoryId, 'repositoryId');
      const items = await Analysis.find(filter).sort({ createdAt: -1 }).limit(100).lean();
      const repos = await Repository.find({ _id: { $in: items.map((a) => a.repositoryId) } }, { owner: 1, name: 1, url: 1 }).lean();
      const byId = new Map(repos.map((r) => [String(r._id), r]));
      res.json({ items: items.map((a) => ({ ...dto(a), repository: byId.has(String(a.repositoryId)) ? dto(byId.get(String(a.repositoryId))!) : null })) });
    },

    /** GET /api/analyses/:id */
    async get(req: Request, res: Response) {
      const analysis = await loadAnalysis(req.params.id);
      const [repo, job, evaluation] = await Promise.all([
        Repository.findById(analysis.repositoryId).lean(),
        Job.findOne({ analysisId: analysis._id, type: 'repository-analysis' }).sort({ createdAt: -1 }).lean(),
        Evaluation.exists({ analysisId: analysis._id }),
      ]);
      let directories: { directory: string; files: number; high: number; avgRiskScore: number }[] = [];
      if (analysis.status === 'completed') {
        const agg = await FilePrediction.aggregate([
          { $match: { analysisId: analysis._id } },
          { $group: { _id: { $arrayElemAt: [{ $split: ['$filePath', '/'] }, 0] }, files: { $sum: 1 }, high: { $sum: { $cond: [{ $eq: ['$riskLevel', 'high'] }, 1, 0] } }, avg: { $avg: '$riskScore' } } },
          { $sort: { files: -1 } },
          { $limit: 40 },
        ]);
        directories = agg.map((d) => ({ directory: d._id as string, files: d.files, high: d.high, avgRiskScore: Math.round(d.avg) }));
      }
      let model = null;
      try {
        const m = await getModel();
        model = { version: m.meta.model_version, type: m.meta.model_type, trainingCutoff: m.meta.training_cutoff, selectionCutoff: m.meta.selection_cutoff, horizonDays: m.meta.prediction_horizon_days };
      } catch { /* model info is optional here */ }
      res.json({
        analysis: dto(analysis),
        repository: repo ? dto(repo) : null,
        job: job ? dto(job) : null,
        revealed: Boolean(evaluation),
        directories,
        model,
      });
    },

    /** GET /api/analyses/:id/files */
    async files(req: Request, res: Response) {
      const analysis = await requireCompleted(req.params.id);
      const q = listFilesQuerySchema.parse(req.query);
      const filter: Record<string, unknown> = { analysisId: analysis._id };
      if (q.risk) filter.riskLevel = q.risk;
      const and: Record<string, unknown>[] = [];
      if (q.q) and.push({ filePath: { $regex: escapeRegex(q.q), $options: 'i' } });
      if (q.dir) and.push({ filePath: { $regex: `^${escapeRegex(q.dir.replace(/\/+$/, ''))}/` } });
      if (and.length) filter.$and = and;
      const sortField = SORTS[q.sort];
      const dir = q.order === 'desc' ? -1 : 1;
      const [items, total, evaluation] = await Promise.all([
        FilePrediction.find(filter, { explanations: 0, activity: 0, recommendations: 0, coupledFiles: 0, logit: 0 })
          .sort({ [sortField]: dir, rank: 1 })
          .skip((q.page - 1) * q.pageSize)
          .limit(q.pageSize)
          .lean(),
        FilePrediction.countDocuments(filter),
        Evaluation.findOne({ analysisId: analysis._id }, { outcomes: 1 }).lean(),
      ]);
      const outcomes = evaluation ? new Map(evaluation.outcomes.map((o) => [o.filePath, o])) : null;
      res.json({
        items: items.map((f) => ({
          ...dto(f),
          ...(outcomes ? { outcome: outcomeView(outcomes.get(f.filePath)) } : {}),
        })),
        total, page: q.page, pageSize: q.pageSize, revealed: Boolean(outcomes),
      });
    },

    /** GET /api/analyses/:id/files/:fileId */
    async file(req: Request, res: Response) {
      const analysis = await requireCompleted(req.params.id);
      const fileId = toObjectId(String(req.params.fileId), 'file id');
      const f = await FilePrediction.findOne({ _id: fileId, analysisId: analysis._id }).lean();
      if (!f) throw notFound('FILE_NOT_FOUND', 'File prediction not found in this analysis.');
      const [evaluation, neighbours] = await Promise.all([
        Evaluation.findOne({ analysisId: analysis._id }, { outcomes: 1 }).lean(),
        FilePrediction.find({ analysisId: analysis._id, filePath: { $in: f.coupledFiles.map((c) => c.path as string) } }, { filePath: 1, riskLevel: 1, riskScore: 1, rank: 1 }).lean(),
      ]);
      const nb = new Map(neighbours.map((n) => [n.filePath, n]));
      const outcome = evaluation?.outcomes.find((o) => o.filePath === f.filePath);
      res.json({
        file: {
          ...dto(f),
          coupledFiles: f.coupledFiles.map((c) => ({ ...c, id: nb.get(c.path as string) ? String(nb.get(c.path as string)!._id) : null, riskLevel: nb.get(c.path as string)?.riskLevel ?? null, riskScore: nb.get(c.path as string)?.riskScore ?? null, rank: nb.get(c.path as string)?.rank ?? null })),
          ...(evaluation ? { outcome: outcomeView(outcome) } : {}),
        },
        totalFiles: analysis.totalFiles,
        scoreNote: 'riskScore is a relative percentile rank within this analysis; modelScore is a ranking signal, not a calibrated probability of a defect.',
        explanationNote: 'Contributions are exact linear-model terms (weight x standardised log1p feature) in log-odds space; they are not SHAP values.',
      });
    },

    /** GET /api/analyses/:id/summary - counts per risk level and the 5 highest-ranked files */
    async summary(req: Request, res: Response) {
      const analysis = await requireCompleted(req.params.id);
      const top = await FilePrediction.find({ analysisId: analysis._id }, { filePath: 1, riskScore: 1, riskLevel: 1, rank: 1 }).sort({ rank: 1 }).limit(5).lean();
      res.json({
        analysisId: String(analysis._id),
        totalFiles: analysis.totalFiles,
        counts: { high: analysis.summary?.high ?? 0, medium: analysis.summary?.medium ?? 0, low: analysis.summary?.low ?? 0 },
        topFiles: top.map((f) => ({ id: String(f._id), path: f.filePath, rank: f.rank, riskScore: f.riskScore, riskLevel: f.riskLevel })),
      });
    },

    /** GET /api/analyses/:id/treemap */
    async treemap(req: Request, res: Response) {
      const analysis = await requireCompleted(req.params.id);
      const items = await FilePrediction.find({ analysisId: analysis._id }, { filePath: 1, riskScore: 1, riskLevel: 1, rank: 1, 'features.lines_of_code': 1 }).sort({ rank: 1 }).limit(3000).lean();
      res.json({ items: items.map((f) => ({ id: String(f._id), path: f.filePath, loc: (f.features as Record<string, number>).lines_of_code, riskScore: f.riskScore, riskLevel: f.riskLevel, rank: f.rank })) });
    },

    /** GET /api/analyses/:id/graph - change-coupling graph (co-change, NOT verified source dependencies) */
    async graph(req: Request, res: Response) {
      const analysis = await requireCompleted(req.params.id);
      const q = graphQuerySchema.parse(req.query);
      const top = await FilePrediction.find({ analysisId: analysis._id }, { filePath: 1, riskLevel: 1, riskScore: 1, rank: 1, coupledFiles: 1, 'features.lines_of_code': 1 }).sort({ rank: 1 }).limit(q.limit).lean();
      const want = new Set(top.map((t) => t.filePath));
      // include strongly coupled neighbours outside the top set so relationships are not cut off
      const extra = new Set<string>();
      for (const t of top) for (const c of t.coupledFiles) if ((c.weight as number) >= q.minWeight && !want.has(c.path as string) && extra.size < 40) extra.add(c.path as string);
      const more = extra.size
        ? await FilePrediction.find({ analysisId: analysis._id, filePath: { $in: [...extra] } }, { filePath: 1, riskLevel: 1, riskScore: 1, rank: 1, coupledFiles: 1, 'features.lines_of_code': 1 }).lean()
        : [];
      const nodes = [...top, ...more];
      const paths = new Set(nodes.map((n) => n.filePath));
      const edgeMap = new Map<string, { source: string; target: string; weight: number; coCommits: number }>();
      for (const n of nodes) {
        for (const c of n.coupledFiles) {
          const other = c.path as string;
          if (!paths.has(other) || (c.weight as number) < q.minWeight) continue;
          const [a, b] = n.filePath < other ? [n.filePath, other] : [other, n.filePath];
          const key = `${a}\u0000${b}`;
          if (!edgeMap.has(key)) edgeMap.set(key, { source: a, target: b, weight: c.weight as number, coCommits: c.coCommits as number });
        }
      }
      res.json({
        nodes: nodes.map((n) => ({ id: n.filePath, fileId: String(n._id), label: n.filePath.split('/').pop(), riskLevel: n.riskLevel, riskScore: n.riskScore, rank: n.rank, loc: (n.features as Record<string, number>).lines_of_code })),
        edges: [...edgeMap.values()],
        note: 'A co-change graph shows files that historically change together (Jaccard similarity). It is not a verified source-level dependency graph.',
      });
    },

    /** GET /api/analyses/:id/drift */
    async drift(req: Request, res: Response) {
      const analysis = await requireCompleted(req.params.id);
      const model = await getModel();
      const rows = await FilePrediction.find({ analysisId: analysis._id }, { features: 1 }).lean();
      res.json(computeDrift(rows.map((r) => r.features as Record<string, number>), model.meta));
    },

    /** GET /api/analyses/compare?base=&other= - risk comparison across historical snapshots */
    async compare(req: Request, res: Response) {
      const q = compareQuerySchema.parse(req.query);
      const [a, b] = await Promise.all([requireCompleted(q.base), requireCompleted(q.other)]);
      if (String(a.repositoryId) !== String(b.repositoryId)) throw badRequest('DIFFERENT_REPOSITORIES', 'Only snapshots of the same repository can be compared.');
      const [fa, fb] = await Promise.all([
        FilePrediction.find({ analysisId: a._id }, { filePath: 1, originPath: 1, riskScore: 1, riskLevel: 1, rank: 1 }).lean(),
        FilePrediction.find({ analysisId: b._id }, { filePath: 1, originPath: 1, riskScore: 1, riskLevel: 1, rank: 1 }).lean(),
      ]);
      const mapB = new Map(fb.map((f) => [f.originPath, f]));
      const seen = new Set<string>();
      const rows: Record<string, unknown>[] = [];
      for (const f of fa) {
        const o = mapB.get(f.originPath);
        seen.add(f.originPath);
        rows.push({ path: o?.filePath ?? f.filePath, status: o ? 'both' : 'removed', baseScore: f.riskScore, otherScore: o?.riskScore ?? null, baseLevel: f.riskLevel, otherLevel: o?.riskLevel ?? null, delta: o ? o.riskScore - f.riskScore : null });
      }
      for (const f of fb) if (!seen.has(f.originPath)) rows.push({ path: f.filePath, status: 'new', baseScore: null, otherScore: f.riskScore, baseLevel: null, otherLevel: f.riskLevel, delta: null });
      const delta = (r: Record<string, unknown>) => Math.abs((r.delta as number | null) ?? (r.status === 'new' ? (r.otherScore as number) : (r.baseScore as number)));
      rows.sort((x, y) => delta(y) - delta(x) || cmpPath(String(x.path), String(y.path)));
      res.json({
        base: { id: String(a._id), snapshotDate: a.snapshotDate }, other: { id: String(b._id), snapshotDate: b.snapshotDate },
        summary: {
          common: rows.filter((r) => r.status === 'both').length,
          newFiles: rows.filter((r) => r.status === 'new').length,
          removedFiles: rows.filter((r) => r.status === 'removed').length,
          becameHigh: rows.filter((r) => r.status === 'both' && r.baseLevel !== 'high' && r.otherLevel === 'high').length,
          leftHigh: rows.filter((r) => r.status === 'both' && r.baseLevel === 'high' && r.otherLevel !== 'high').length,
        },
        items: rows.slice(0, 100),
      });
    },

    /** GET /api/analyses/:id/report?format=csv|md|json - downloadable risk report */
    async report(req: Request, res: Response) {
      const analysis = await requireCompleted(req.params.id);
      const { format } = reportQuerySchema.parse(req.query);
      const [repo, files, evaluation] = await Promise.all([
        Repository.findById(analysis.repositoryId).lean(),
        FilePrediction.find({ analysisId: analysis._id }, { explanations: 0, activity: 0, coupledFiles: 0 }).sort({ rank: 1 }).lean(),
        Evaluation.findOne({ analysisId: analysis._id }).lean(),
      ]);
      const outcomes = evaluation ? new Map(evaluation.outcomes.map((o) => [o.filePath, o])) : null;
      const name = `${repo?.owner}-${repo?.name}-${analysis.snapshotDate?.toISOString().slice(0, 10)}-risk-report`;
      if (format === 'json') {
        res.setHeader('Content-Disposition', `attachment; filename="${name}.json"`);
        res.json({ analysis: dto(analysis), repository: repo ? dto(repo) : null, files: files.map(dto), evaluation: evaluation ? dto(evaluation) : null });
        return;
      }
      if (format === 'md') {
        const lines = [
          `# BugForecast risk report - ${repo?.owner}/${repo?.name}`, '',
          `- Snapshot: \`${analysis.snapshotSha?.slice(0, 10)}\` (${analysis.snapshotDate?.toISOString().slice(0, 10)})`,
          `- Model ${analysis.modelVersion}, feature schema ${analysis.featureSchemaVersion}, ${analysis.predictionHorizonDays}-day horizon`,
          `- Files analysed: ${analysis.totalFiles} (high ${analysis.summary?.high}, medium ${analysis.summary?.medium}, low ${analysis.summary?.low})`, '',
          '> Risk scores are RELATIVE percentile ranks within this analysis, not calibrated defect probabilities. Fix-related commits are a commit-message proxy for bugs.', '',
          '## Top 25 files to test and review first', '', '| # | File | Risk | Level | Fix commits before | Commits (90d) | Churn (90d) |', '|---:|---|---:|---|---:|---:|---:|',
          ...files.slice(0, 25).map((f) => { const x = f.features as Record<string, number>; return `| ${f.rank} | \`${f.filePath}\` | ${f.riskScore} | ${f.riskLevel} | ${x.previous_bug_fixes} | ${x.commits_last_90d} | ${x.code_churn_90d} |`; }),
        ];
        res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${name}.md"`);
        res.send(lines.join('\n') + '\n');
        return;
      }
      const header = ['rank', 'file', 'risk_score', 'risk_level', 'model_score', 'review_rank', ...FEATURE_NAMES, ...(outcomes ? ['observed_fix'] : [])];
      const esc = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      const rows = files.map((f) => {
        const x = f.features as Record<string, number>;
        const o = outcomes?.get(f.filePath);
        return [f.rank, f.filePath, f.riskScore, f.riskLevel, f.modelScore.toFixed(4), f.reviewRank ?? '', ...FEATURE_NAMES.map((n) => x[n]), ...(outcomes ? [o ? (o.label === 1 ? 'yes' : o.label === 0 ? 'no' : 'censored') : 'unmatched'] : [])].map(esc).join(',');
      });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
      res.send([header.join(','), ...rows].join('\n') + '\n');
    },

    /** POST /api/analyses/:id/reveal */
    async reveal(req: Request, res: Response) {
      const analysis = await requireCompleted(req.params.id);
      if (!analysis.windowComplete) {
        throw badRequest('INCOMPLETE_WINDOW', `The ${analysis.predictionHorizonDays}-day window after this snapshot is not complete, so outcomes cannot be revealed. Use a historical snapshot at least ${analysis.predictionHorizonDays} days before the latest commit.`);
      }
      const existing = await Evaluation.findOne({ analysisId: analysis._id }).lean();
      if (existing) {
        res.status(200).json({ alreadyRevealed: true, evaluation: dto(existing) });
        return;
      }
      const running = await Job.findOne({ analysisId: analysis._id, type: 'reveal', status: { $in: ['queued', ...ACTIVE_JOB_STATES] } }).lean();
      if (running) {
        res.status(202).json({ alreadyRevealed: false, job: dto(running) });
        return;
      }
      const job = await enqueueJob({ analysisId: analysis._id, repositoryId: analysis.repositoryId, type: 'reveal' });
      res.status(202).json({ alreadyRevealed: false, job: dto(job.toObject()) });
    },

    /** GET /api/analyses/:id/evaluation */
    async evaluation(req: Request, res: Response) {
      const analysis = await requireCompleted(req.params.id);
      const ev = await Evaluation.findOne({ analysisId: analysis._id }).lean();
      if (!ev) throw notFound('EVALUATION_NOT_REVEALED', 'The historical outcomes have not been revealed for this analysis yet.');
      const preds = await FilePrediction.find({ analysisId: analysis._id }, { explanations: 0, activity: 0, coupledFiles: 0, recommendations: 0 }).lean();
      const outcome = new Map(ev.outcomes.map((o) => [o.filePath, o]));
      const cand = preds.filter((p) => { const o = outcome.get(p.filePath); return o && o.label !== -1; });
      const k = topKCount(cand.length);
      const view = (p: (typeof preds)[number], pos: number) => ({ id: String(p._id), filePath: p.filePath, position: pos + 1, riskScore: p.riskScore, riskLevel: p.riskLevel, commits90: (p.features as Record<string, number>).commits_last_90d, outcome: outcomeView(outcome.get(p.filePath)) });
      const byModel = [...cand].sort((a, b) => b.modelScore - a.modelScore || cmpPath(a.filePath, b.filePath));
      const byBase = [...cand].sort((a, b) => (b.features as Record<string, number>).commits_last_90d - (a.features as Record<string, number>).commits_last_90d || cmpPath(a.filePath, b.filePath));
      const modelTop = byModel.slice(0, k);
      const modelTopSet = new Set(modelTop.map((p) => p.filePath));
      res.json({
        evaluation: { ...dto({ ...ev, outcomes: undefined }) },
        topK: k,
        modelTop: modelTop.map(view),
        baselineTop: byBase.slice(0, k).map(view),
        missedFixes: byModel.filter((p) => !modelTopSet.has(p.filePath) && outcome.get(p.filePath)?.label === 1).slice(0, 25).map((p) => view(p, byModel.indexOf(p))),
        note: 'Fix-related commits are a commit-message proxy for bug fixes. A file with no observed fix is not necessarily defect-free.',
      });
    },
  };
}

function outcomeView(o: { label?: number | null; fixCommits?: unknown[]; censoredReason?: string | null } | undefined) {
  if (!o) return { status: 'unmatched', fixCommits: [] };
  const status = o.label === 1 ? 'fixed' : o.label === 0 ? 'no-fix' : 'censored';
  return { status, fixCommits: o.fixCommits ?? [], censoredReason: o.censoredReason ?? null };
}
