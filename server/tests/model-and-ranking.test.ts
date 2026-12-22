import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, beforeAll } from 'vitest';
import { env } from '../src/config/env';
import { averagePrecision, rankingMetrics, rocAuc, type RankItem } from '../src/services/evaluation/metrics';
import { computeDrift } from '../src/services/evaluation/drift';
import { ranks, riskLevelForRank, riskScoreForRank, topKCount } from '../src/services/evaluation/ranking';
import { FEATURE_NAMES } from '../src/services/features/schema';
import { ModelRuntime } from '../src/services/prediction/modelRuntime';
import { classifyReplayIntegrity, resolveSnapshot } from '../src/services/analysis/snapshotResolver';
import { buildRecommendations } from '../src/services/explanation/recommendations';
import { DAY } from './helpers/scenario';

describe('ONNX inference in Node.js (parity with the Python pipeline)', () => {
  let model: ModelRuntime;
  let samples: { tolerance: number; vectors: number[][]; expected_positive_probability: number[]; feature_names: string[] };
  beforeAll(async () => {
    model = await ModelRuntime.load();
    samples = JSON.parse(fs.readFileSync(path.join(env.MODEL_DIR, 'parity_samples.json'), 'utf8'));
  });

  it('shares feature names and order with the training pipeline', () => {
    expect(model.meta.feature_names).toEqual(FEATURE_NAMES);
    expect(samples.feature_names).toEqual(FEATURE_NAMES);
  });

  it('matches Python probabilities within the documented tolerance on identical float32 inputs', async () => {
    const got = await model.predict(samples.vectors);
    expect(got).toHaveLength(samples.vectors.length);
    const maxDiff = Math.max(...got.map((p, i) => Math.abs(p - samples.expected_positive_probability[i])));
    expect(maxDiff).toBeLessThan(samples.tolerance);
  });

  it('returns an exact explanation that reproduces the model score in log-odds space', async () => {
    const probs = await model.predict(samples.vectors);
    samples.vectors.forEach((v, i) => {
      const e = model.explain(v);
      const sum = e.intercept + e.contributions.reduce((s, c) => s + c.contribution, 0);
      expect(sum).toBeCloseTo(e.logit, 10);
      const p = 1 / (1 + Math.exp(-e.logit));
      expect(Math.abs(p - probs[i])).toBeLessThan(1e-4); // ONNX computes in float32
      expect(e.contributions.map((c) => c.feature)).toEqual(FEATURE_NAMES);
    });
  });

  it.each([
    ['too few features', [1, 2, 3]],
    ['a NaN', FEATURE_NAMES.map((_, i) => (i === 2 ? NaN : 1))],
    ['an Infinity', FEATURE_NAMES.map((_, i) => (i === 0 ? Infinity : 1))],
    ['a negative value', FEATURE_NAMES.map((_, i) => (i === 4 ? -1 : 1))],
  ])('rejects %s', async (_name, vec) => {
    await expect(model.predict([vec as number[]])).rejects.toMatchObject({ code: 'INVALID_FEATURES' });
    expect(() => model.explain(vec as number[])).toThrow();
  });

  it('predicts an empty batch', async () => {
    expect(await model.predict([])).toEqual([]);
  });

  it('refuses to load when artifacts are missing', async () => {
    await expect(ModelRuntime.load(path.join(env.MODEL_DIR, 'nope'))).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE', status: 503 });
  });

  it('a file with more fix history and churn scores higher than a quiet one', async () => {
    const quiet = FEATURE_NAMES.map(() => 0);
    const busy = FEATURE_NAMES.map((n) => ({ lines_of_code: 400, file_age_days: 700, total_commits: 80, commits_last_30d: 8, commits_last_90d: 20, lines_added_90d: 500, lines_deleted_90d: 300, code_churn_90d: 800, unique_authors_90d: 5, previous_bug_fixes: 12, days_since_last_change: 2, change_coupling_count: 4 } as Record<string, number>)[n]);
    const [pq, pb] = await model.predict([quiet, busy]);
    expect(pb).toBeGreaterThan(pq);
  });
});

describe('ranking, risk bands and score mapping', () => {
  it('uses ceil(0.2 n) budgets', () => {
    expect([1, 5, 7, 10, 150].map((n) => topKCount(n))).toEqual([1, 1, 2, 2, 30]);
    expect(topKCount(0)).toBe(0);
  });
  it('splits 150 files into 30 high / 45 medium / 75 low', () => {
    const counts = { high: 0, medium: 0, low: 0 };
    for (let r = 1; r <= 150; r++) counts[riskLevelForRank(r, 150)]++;
    expect(counts).toEqual({ high: 30, medium: 45, low: 75 });
  });
  it('maps ranks to a 0-100 relative score', () => {
    expect(riskScoreForRank(1, 150)).toBe(100);
    expect(riskScoreForRank(150, 150)).toBe(0);
    expect(riskScoreForRank(1, 1)).toBe(100);
    expect(riskScoreForRank(76, 151)).toBe(50);
  });
  it('breaks ties deterministically by path, regardless of input order', () => {
    const items = [{ p: 'b.js', s: 1 }, { p: 'a.js', s: 1 }, { p: 'c.js', s: 2 }];
    expect(ranks(items, (i) => i.s, (i) => i.p)).toEqual([3, 2, 1]);
    expect(ranks([...items].reverse(), (i) => i.s, (i) => i.p)).toEqual([1, 2, 3]);
  });
});

describe('Recall@20% / Precision@20% and AUC metrics', () => {
  const mk = (rows: [string, number, 0 | 1][]): RankItem[] => rows.map(([path, score, label]) => ({ path, score, label }));
  it('computes recall and precision with a ceil(0.2 n) budget', () => {
    const items = mk([['a', 0.9, 1], ['b', 0.8, 0], ['c', 0.7, 1], ['d', 0.6, 0], ['e', 0.5, 0], ['f', 0.4, 0], ['g', 0.3, 1], ['h', 0.2, 0], ['i', 0.1, 0], ['j', 0, 0]]);
    const m = rankingMetrics(items);
    expect(m).toMatchObject({ candidates: 10, positives: 3, topK: 2, hits: 1 });
    expect(m.recallAt20).toBeCloseTo(1 / 3);
    expect(m.precisionAt20).toBeCloseTo(1 / 2);
  });
  it('is invariant to input order and resolves ties by path', () => {
    const rows: [string, number, 0 | 1][] = [['z', 1, 1], ['a', 1, 0], ['m', 1, 0], ['q', 1, 1], ['b', 1, 0]];
    const a = rankingMetrics(mk(rows));
    const b = rankingMetrics(mk([...rows].reverse()));
    expect(a).toEqual(b);
    expect(a.hits).toBe(0); // top-1 by path is 'a' (a non-fix)
  });
  it('reports null recall when there are no positives', () => {
    expect(rankingMetrics(mk([['a', 1, 0], ['b', 0.5, 0]])).recallAt20).toBeNull();
  });
  it('matches known ROC-AUC and average-precision values', () => {
    const items = mk([['a', 0.9, 1], ['b', 0.8, 1], ['c', 0.7, 0], ['d', 0.6, 1], ['e', 0.5, 0]]);
    expect(rocAuc(items)).toBeCloseTo(5 / 6, 10);
    expect(averagePrecision(items)).toBeCloseTo((1 + 1 + 0.75) / 3, 10);
    expect(rocAuc(mk([['a', 1, 1], ['b', 1, 0]]))).toBe(0.5); // tie -> 0.5
  });
});

describe('snapshot resolution, honest replay and drift', () => {
  const commits = [0, 40, 80, 120, 400].map((d) => ({ time: 1_700_000_000 + d * DAY }));
  const day = (d: number) => new Date((1_700_000_000 + d * DAY) * 1000);
  it('latest mode uses the last commit and has no complete window', () => {
    const r = resolveSnapshot(commits, { mode: 'latest', horizonDays: 90 });
    expect(r.idx).toBe(4);
    expect(r.windowComplete).toBe(false);
  });
  it('historical mode picks the last commit on or before the end of the day', () => {
    expect(resolveSnapshot(commits, { mode: 'historical', date: day(85), horizonDays: 90 }).idx).toBe(2);
  });
  it('rejects a snapshot before the first commit, with too little history, or without a full window', () => {
    expect(() => resolveSnapshot(commits, { mode: 'historical', date: day(-5), horizonDays: 90 })).toThrow(/no commits on or before/);
    expect(() => resolveSnapshot(commits, { mode: 'historical', date: day(1), horizonDays: 90 })).toThrow(/at least 30/);
    expect(() => resolveSnapshot(commits, { mode: 'historical', date: day(405), horizonDays: 90 })).toThrow(/complete 90-day window/);
    expect(resolveSnapshot(commits, { mode: 'historical', date: day(300), horizonDays: 90 }).idx).toBe(3); // resolves to the day-120 commit, whose window is complete
  });
  const meta = { trained_on: ['axios/axios', 'expressjs/express'], cross_project_holdout: 'yargs/yargs', training_cutoff: '2022-03-29', selection_cutoff: '2024-09-03' };
  const ts = (iso: string) => Date.parse(iso) / 1000;
  it('discloses whether a replay is an unseen prediction', () => {
    expect(classifyReplayIntegrity(meta, 'yargs/yargs', ts('2019-01-01'))).toMatchObject({ kind: 'held-out-repository', trustworthy: true });
    expect(classifyReplayIntegrity(meta, 'someone/else', ts('2020-01-01'))).toMatchObject({ kind: 'unseen-repository', trustworthy: true });
    expect(classifyReplayIntegrity(meta, 'axios/axios', ts('2025-01-01'))).toMatchObject({ kind: 'after-selection-cutoff', trustworthy: true });
    expect(classifyReplayIntegrity(meta, 'axios/axios', ts('2023-01-01'))).toMatchObject({ kind: 'used-for-model-selection', trustworthy: false });
    expect(classifyReplayIntegrity(meta, 'axios/axios', ts('2019-06-01'))).toMatchObject({ kind: 'in-training-data', trustworthy: false });
  });
  it('flags distribution drift with PSI', () => {
    const ref = { edges: [1, 2, 3], expected: [0.25, 0.25, 0.25, 0.25], mean: 2, std: 1 };
    const meta2 = { feature_names: ['x'], drift_reference: { x: ref } };
    const same = computeDrift([{ x: 1 }, { x: 2 }, { x: 3 }, { x: 4 }], meta2);
    expect(same.overall).toBe('stable');
    const shifted = computeDrift(Array.from({ length: 40 }, () => ({ x: 10 })), meta2);
    expect(shifted.overall).toBe('significant');
  });
  it('recommendations quote only measured facts', () => {
    const f = Object.fromEntries(FEATURE_NAMES.map((n) => [n, 0])) as Record<string, number>;
    Object.assign(f, { previous_bug_fixes: 3, commits_last_30d: 6, code_churn_90d: 400, unique_authors_90d: 4 });
    const recs = buildRecommendations({ features: f, percentile: () => 90, riskLevel: 'high', topPositive: [], fixCount: 3, coupled: [{ path: 'src/b.js', weight: 0.5, coCommits: 7 }] });
    expect(recs.join(' ')).toMatch(/3 earlier fix-related commits/);
    expect(recs.join(' ')).toMatch(/src\/b\.js \(Jaccard 0\.50, 7 shared commits\)/);
    expect(recs.join(' ')).not.toMatch(/bug in|crash|vulnerab/i);
  });
});
