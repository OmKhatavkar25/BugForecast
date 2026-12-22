import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { connectDb, disconnectDb } from '../src/config/db';
import { env } from '../src/config/env';
import { claimNextJob, processNextJob, recoverInterruptedJobs } from '../src/jobs/queue';
import { Analysis } from '../src/models/Analysis';
import { Evaluation } from '../src/models/Evaluation';
import { FilePrediction } from '../src/models/FilePrediction';
import { Job } from '../src/models/Job';
import { Repository } from '../src/models/Repository';
import type { PipelineDeps } from '../src/services/analysis/analysisPipeline';
import { buildRepo } from '../src/dev/fastImport';
import { PipelineError, unavailable } from '../src/utils/errors';
import { getModel } from '../src/services/prediction/modelRuntime';
import { FEATURE_NAMES } from '../src/services/features/schema';
import { makeScenarioRepo, WEIRD, at } from './helpers/scenario';

const REPO_URL = 'https://github.com/test/fixture';
const app = createApp();
const ALL_MODELS = [Repository, Analysis, FilePrediction, Evaluation, Job] as unknown as mongoose.Model<any>[];
let scenario: { dir: string; cleanup: () => void };
let emptyDir: string;
let mode: 'ok' | 'timeout' = 'ok';

const deps: PipelineDeps = {
  getModel,
  cloneProvider: async (repo, dest) => {
    fs.mkdirSync(dest, { recursive: true }); // the workspace exists while the job runs
    if (mode === 'timeout') throw new PipelineError('GIT_TIMEOUT', 'git clone timed out');
    fs.cpSync(repo.name === 'nosource' ? emptyDir : scenario.dir, dest, { recursive: true });
    return dest;
  },
};

async function runAll(): Promise<number> {
  let n = 0;
  while (await processNextJob(deps)) n++;
  return n;
}

async function analyse(body: Record<string, unknown>) {
  const res = await request(app).post('/api/analyses').send({ repositoryUrl: REPO_URL, ...body });
  return res;
}

beforeAll(async () => {
  await connectDb(env.MONGODB_URI);
  scenario = await makeScenarioRepo();
  emptyDir = path.join(path.dirname(scenario.dir), 'empty-src.git');
  await buildRepo(emptyDir, [{ time: at(0), authorEmail: 'a@x.io', message: 'docs only', ops: [{ op: 'M', path: 'README.md', content: '# hi\n' }] }, { time: at(300), authorEmail: 'a@x.io', message: 'more docs', ops: [{ op: 'M', path: 'README.md', content: '# hi\n\nmore\n' }] }]);
});
afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await disconnectDb();
  scenario.cleanup();
  fs.rmSync(env.WORKSPACE_DIR, { recursive: true, force: true });
});
beforeEach(async () => {
  mode = 'ok';
  await Promise.all(ALL_MODELS.map((m) => m.deleteMany({})));
});

describe('health, validation and error handling', () => {
  it('reports health', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', database: 'up', model: 'loaded' });
  });

  it.each([
    ['', 'INVALID_URL'], ['http://github.com/a/b', 'INVALID_URL'], ['https://evil.example/a/b', 'INVALID_URL'],
    ['https://user:pw@github.com/a/b', 'INVALID_URL'], ['https://github.com/a/b?x=1', 'INVALID_URL'], ['https://github.com/a', 'INVALID_URL'],
  ])('rejects the repository URL %j with HTTP 400', async (url, code) => {
    const res = await request(app).post('/api/repositories').send({ repositoryUrl: url });
    expect(res.status).toBe(400);
    expect(res.body.error.code === code || res.body.error.code === 'VALIDATION_ERROR').toBe(true);
    expect(JSON.stringify(res.body)).not.toMatch(/stack|at .*\.ts/);
  });

  it('rejects malformed JSON, bad identifiers and unknown ids', async () => {
    const bad = await request(app).post('/api/repositories').set('Content-Type', 'application/json').send('{"repositoryUrl":');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVALID_JSON');
    expect((await request(app).get('/api/analyses/not-an-id')).status).toBe(400);
    expect((await request(app).get(`/api/analyses/${new mongoose.Types.ObjectId()}`)).status).toBe(404);
    expect((await request(app).get(`/api/jobs/${new mongoose.Types.ObjectId()}`)).status).toBe(404);
    expect((await request(app).get('/api/nope')).status).toBe(404);
  });

  it('validates the analysis request body', async () => {
    const noDate = await analyse({ mode: 'historical' });
    expect(noDate.status).toBe(400);
    expect(noDate.body.error.details[0].path).toBe('snapshotDate');
    expect((await analyse({ mode: 'historical', snapshotDate: '2024-13-45' })).status).toBe(400);
    expect((await analyse({ mode: 'historical', snapshotDate: '2999-01-01' })).status).toBe(400);
    expect((await analyse({ mode: 'latest', snapshotDate: '2024-03-01' })).status).toBe(400);
    expect((await analyse({ predictionHorizonDays: 30 })).body.error.code).toBe('UNSUPPORTED_HORIZON');
    expect((await request(app).post('/api/analyses').send({ mode: 'latest' })).status).toBe(400);
  });

  it('answers 503 when the model artifact is missing', async () => {
    const noModel = createApp({ getModel: () => Promise.reject(unavailable('MODEL_UNAVAILABLE', 'missing')) });
    const res = await request(noModel).post('/api/analyses').send({ repositoryUrl: REPO_URL });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('MODEL_UNAVAILABLE');
    expect((await request(noModel).get('/api/model/info')).status).toBe(503);
  });

  it('answers 500 without stack traces or secrets for unexpected errors', async () => {
    const boom = createApp({ getModel: () => Promise.reject(new Error('secret mongodb://user:pass@host/db exploded')) });
    const res = await request(boom).get('/api/model/info');
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(res.body)).not.toMatch(/pass|secret|\.ts|stack/);
  });
});

describe('repository registration', () => {
  it('registers a repository once and returns the existing record afterwards', async () => {
    const a = await request(app).post('/api/repositories').send({ repositoryUrl: REPO_URL });
    expect(a.status).toBe(201);
    const b = await request(app).post('/api/repositories').send({ repositoryUrl: 'https://github.com/TEST/Fixture.git' });
    expect(b.status).toBe(200);
    expect(b.body.repository.id).toBe(a.body.repository.id);
    expect(await Repository.countDocuments()).toBe(1);
    expect((await request(app).get('/api/repositories')).body.items).toHaveLength(1);
  });
  it('registers the bundled offline demo repository', async () => {
    const r = await request(app).post('/api/repositories').send({ repositoryUrl: 'demo://synthetic-shop' });
    expect(r.status).toBe(201);
    expect(r.body.repository.description).toMatch(/SYNTHETIC/);
  });
});

describe('historical analysis, persistence and replay reveal', () => {
  it('runs the full workflow: queue -> background job -> persisted predictions -> reveal -> evaluation', async () => {
    // 1. start a historical analysis (HTTP 202 + job id)
    const start = await analyse({ mode: 'historical', snapshotDate: '2024-03-01' }); // day 60 of the fixture
    expect(start.status).toBe(202);
    const jobId = start.body.job.id as string;
    const analysisId = start.body.analysis.id as string;
    expect((await request(app).get(`/api/jobs/${jobId}`)).body.job).toMatchObject({ status: 'queued', progress: 0 });

    // 2. duplicate request returns the SAME analysis/job instead of creating another
    const dup = await analyse({ mode: 'historical', snapshotDate: '2024-03-01' });
    expect(dup.status).toBe(200);
    expect(dup.body).toMatchObject({ deduplicated: true });
    expect(dup.body.analysis.id).toBe(analysisId);
    expect(await Analysis.countDocuments()).toBe(1);
    expect(await Job.countDocuments()).toBe(1);

    // 3. results are not exposed before the analysis completes (no partial results)
    expect((await request(app).get(`/api/analyses/${analysisId}/files`)).status).toBe(409);

    // 4. the worker claims the job and completes it
    expect(await runAll()).toBe(1);
    const job = (await request(app).get(`/api/jobs/${jobId}`)).body.job;
    expect(job).toMatchObject({ status: 'completed', progress: 100, error: null });
    const detail = (await request(app).get(`/api/analyses/${analysisId}`)).body;
    expect(detail.analysis).toMatchObject({ status: 'completed', mode: 'historical', predictionHorizonDays: 90, windowComplete: true, totalFiles: 4 });
    expect(detail.analysis.snapshotSha).toMatch(/^[0-9a-f]{40}$/);
    expect(detail.analysis.snapshotDate).toBe('2024-03-01T00:00:00.000Z');
    expect(detail.analysis.summary.high + detail.analysis.summary.medium + detail.analysis.summary.low).toBe(4);
    expect(detail.analysis.replayIntegrity.kind).toBe('unseen-repository');
    expect(detail.revealed).toBe(false);
    expect(detail.model.version).toBeTruthy();
    expect(detail.repository).toMatchObject({ status: 'ready', owner: 'test', name: 'fixture' });
    expect(detail.analysis.exclusions).toBeTruthy();

    // 5. predictions persisted in MongoDB with the full feature schema and explanations
    expect(await FilePrediction.countDocuments({ analysisId })).toBe(4);
    const list = (await request(app).get(`/api/analyses/${analysisId}/files`)).body;
    expect(list.total).toBe(4);
    expect(list.revealed).toBe(false);
    expect(list.items.map((f: any) => f.rank)).toEqual([1, 2, 3, 4]);
    expect(list.items[0].riskScore).toBe(100);
    expect(list.items[3].riskScore).toBe(0);
    expect(list.items.map((f: any) => f.filePath).sort()).toEqual(['src/a.js', 'src/bb.js', 'src/c.js', WEIRD].sort());
    expect(list.items[0].outcome).toBeUndefined(); // no future information before the reveal
    expect(Object.keys(list.items[0].features)).toEqual(FEATURE_NAMES);

    // 6. filtering, searching, sorting, pagination
    const high = (await request(app).get(`/api/analyses/${analysisId}/files?risk=high`)).body;
    expect(high.items.every((f: any) => f.riskLevel === 'high')).toBe(true);
    expect((await request(app).get(`/api/analyses/${analysisId}/files?q=BB`)).body.total).toBe(1);
    expect((await request(app).get(`/api/analyses/${analysisId}/files?dir=src`)).body.total).toBe(4);
    expect((await request(app).get(`/api/analyses/${analysisId}/files?dir=nope`)).body.total).toBe(0);
    const bySize = (await request(app).get(`/api/analyses/${analysisId}/files?sort=loc&order=desc`)).body.items;
    expect(bySize.map((f: any) => f.features.lines_of_code)).toEqual([...bySize.map((f: any) => f.features.lines_of_code)].sort((a: number, b: number) => b - a));
    const page2 = (await request(app).get(`/api/analyses/${analysisId}/files?page=2&pageSize=3`)).body;
    expect(page2.items).toHaveLength(1);
    expect((await request(app).get(`/api/analyses/${analysisId}/files?pageSize=999`)).status).toBe(400);

    // 7. explanation for one file: exact linear contributions reproduce the logit
    const fileId = list.items.find((f: any) => f.filePath === 'src/a.js').id;
    const file = (await request(app).get(`/api/analyses/${analysisId}/files/${fileId}`)).body.file;
    expect(file.features).toMatchObject({ lines_of_code: 14, total_commits: 4, previous_bug_fixes: 2, change_coupling_count: 1 });
    expect(file.explanations).toHaveLength(12);
    const model = await getModel();
    const sum = model.meta.linear_model.intercept + file.explanations.reduce((s: number, c: any) => s + c.contribution, 0);
    expect(sum).toBeCloseTo(file.logit, 8);
    expect(file.recommendations.length).toBeGreaterThan(0);
    expect(file.coupledFiles.map((c: any) => c.path)).toContain('src/bb.js');
    expect(file.activity.previousFixes.map((c: any) => c.subject)).toEqual(['bugfix: handle null', 'Fix crash in a']);
    expect(file.activity.monthly).toHaveLength(12);
    expect((await request(app).get(`/api/analyses/${new mongoose.Types.ObjectId()}/files/${fileId}`)).status).toBe(404);

    // 8. summary, treemap, graph, drift, report
    const summaryRes = await request(app).get(`/api/analyses/${analysisId}/summary`);
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.body.counts).toEqual({ high: detail.analysis.summary.high, medium: detail.analysis.summary.medium, low: detail.analysis.summary.low });
    expect(summaryRes.body.totalFiles).toBe(4);
    expect(summaryRes.body.topFiles).toHaveLength(4); // fixture has fewer than 5 files
    expect(summaryRes.body.topFiles.map((f: any) => f.rank)).toEqual([1, 2, 3, 4]);
    expect((await request(app).get(`/api/analyses/${new mongoose.Types.ObjectId()}/summary`)).status).toBe(404);
    expect((await request(app).get('/api/analyses/not-an-id/summary')).status).toBe(400);
    expect((await request(app).get(`/api/analyses/${analysisId}/treemap`)).body.items).toHaveLength(4);
    const graph = (await request(app).get(`/api/analyses/${analysisId}/graph?minWeight=0.1`)).body;
    expect(graph.nodes).toHaveLength(4);
    expect(graph.edges.find((e: any) => [e.source, e.target].sort().join() === 'src/a.js,src/bb.js').weight).toBeCloseTo(0.6, 2);
    expect((await request(app).get(`/api/analyses/${analysisId}/drift`)).body.features).toHaveLength(12);
    const csv = await request(app).get(`/api/analyses/${analysisId}/report?format=csv`);
    expect(csv.headers['content-disposition']).toMatch(/attachment/);
    expect(csv.text.split('\n')[0]).toContain('risk_score');
    expect(csv.text.trim().split('\n')).toHaveLength(5);
    expect((await request(app).get(`/api/analyses/${analysisId}/report?format=md`)).text).toMatch(/BugForecast risk report/);

    // 9. evaluation is not available before the reveal
    expect((await request(app).get(`/api/analyses/${analysisId}/evaluation`)).status).toBe(404);

    // 10. reveal: a job re-inspects the 90-day window AFTER the snapshot
    const before = (await FilePrediction.find({ analysisId }).sort({ rank: 1 }).lean()).map((f) => [f.filePath, f.rank, f.modelScore]);
    const reveal = await request(app).post(`/api/analyses/${analysisId}/reveal`);
    expect(reveal.status).toBe(202);
    expect((await request(app).post(`/api/analyses/${analysisId}/reveal`)).body.job.id).toBe(reveal.body.job.id); // no second job
    expect(await runAll()).toBe(1);
    const ev = await request(app).get(`/api/analyses/${analysisId}/evaluation`);
    expect(ev.status).toBe(200);
    const e = ev.body.evaluation;
    // c.js: fix on day 70 -> positive; weird-named file deleted without a fix -> censored (not negative)
    expect(e).toMatchObject({ status: 'revealed', candidateFiles: 3, censoredFiles: 1, unmatchedFiles: 0, actualBugFixedFiles: 1, topRankedFiles: 1 });
    expect(e.recallAt20 === 0 || e.recallAt20 === 1).toBe(true);
    expect(e.baselineRecallAt20 === 0 || e.baselineRecallAt20 === 1).toBe(true);
    expect(e.metrics.model.hits + 0).toBe(e.recallAt20 === 1 ? 1 : 0);
    expect(ev.body.modelTop).toHaveLength(1);
    expect(ev.body.baselineTop).toHaveLength(1);
    const all = [...ev.body.modelTop, ...ev.body.missedFixes];
    expect(all.find((x: any) => x.filePath === 'src/c.js').outcome.status).toBe('fixed');
    const fixed = all.find((x: any) => x.filePath === 'src/c.js').outcome.fixCommits;
    expect(fixed[0].subject).toBe('Fix regression in c');

    // predictions and ranks were persisted BEFORE the outcome was inspected and are unchanged by it
    const after = (await FilePrediction.find({ analysisId }).sort({ rank: 1 }).lean()).map((f) => [f.filePath, f.rank, f.modelScore]);
    expect(after).toEqual(before);

    const revealedList = (await request(app).get(`/api/analyses/${analysisId}/files`)).body;
    expect(revealedList.revealed).toBe(true);
    const outcomes = Object.fromEntries(revealedList.items.map((f: any) => [f.filePath, f.outcome.status]));
    expect(outcomes).toMatchObject({ 'src/c.js': 'fixed', 'src/a.js': 'no-fix', 'src/bb.js': 'no-fix', [WEIRD]: 'censored' });
    expect((await request(app).post(`/api/analyses/${analysisId}/reveal`)).body.alreadyRevealed).toBe(true);
    expect((await request(app).get(`/api/analyses/${analysisId}`)).body.revealed).toBe(true);
    expect(await Evaluation.countDocuments({ analysisId })).toBe(1);
  });

  it('refuses a reveal when the 90-day window is incomplete', async () => {
    const start = await analyse({ mode: 'latest' });
    expect(start.status).toBe(202);
    await runAll();
    const id = start.body.analysis.id;
    expect((await request(app).get(`/api/analyses/${id}`)).body.analysis.windowComplete).toBe(false);
    const res = await request(app).post(`/api/analyses/${id}/reveal`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INCOMPLETE_WINDOW');
  });

  it('rejects an incomplete historical window up-front once the repository history is known, and via the job before that', async () => {
    // history unknown yet -> accepted, the job fails with a clear, visible error and no partial results
    const first = await analyse({ mode: 'historical', snapshotDate: '2025-01-20' }); // day 385: 385 + 90 days is beyond the history -> incomplete
    expect(first.status).toBe(202);
    await runAll();
    const job = (await request(app).get(`/api/jobs/${first.body.job.id}`)).body.job;
    expect(job.status).toBe('failed');
    expect(job.error.code).toBe('INCOMPLETE_WINDOW');
    expect(job.error.message).toMatch(/latest valid snapshot date/);
    const failed = (await request(app).get(`/api/analyses/${first.body.analysis.id}`)).body.analysis;
    expect(failed.status).toBe('failed');
    expect(await FilePrediction.countDocuments({ analysisId: first.body.analysis.id })).toBe(0);
    expect((await request(app).get(`/api/analyses/${first.body.analysis.id}/files`)).status).toBe(409);

    // a successful analysis teaches the API the history range -> immediate HTTP 400 afterwards
    await analyse({ mode: 'historical', snapshotDate: '2024-03-01' });
    await runAll();
    const early = await analyse({ mode: 'historical', snapshotDate: '2025-01-21' });
    expect(early.status).toBe(400);
    expect(early.body.error.code).toBe('INCOMPLETE_WINDOW');
    const tooOld = await analyse({ mode: 'historical', snapshotDate: '2023-06-01' });
    expect(tooOld.status).toBe(400);
    expect(tooOld.body.error.code).toBe('NO_HISTORY_BEFORE_DATE');
  });

  it('retries a failed analysis by reusing the record and creating a fresh job', async () => {
    const a = await analyse({ mode: 'historical', snapshotDate: '2025-01-20' });
    await runAll();
    const again = await analyse({ mode: 'historical', snapshotDate: '2025-01-20' });
    expect(again.status).toBe(202);
    expect(again.body.analysis.id).toBe(a.body.analysis.id);
    expect(again.body.job.id).not.toBe(a.body.job.id);
    expect(await Analysis.countDocuments()).toBe(1);
  });

  it('collapses two dates that resolve to the same snapshot commit onto one analysis', async () => {
    const a = await analyse({ mode: 'historical', snapshotDate: '2024-03-02' }); // no commits between day 60 and 70
    const b = await analyse({ mode: 'historical', snapshotDate: '2024-03-05' });
    expect(a.body.analysis.id).not.toBe(b.body.analysis.id);
    await runAll();
    const first = (await request(app).get(`/api/analyses/${a.body.analysis.id}`)).body.analysis;
    const second = (await request(app).get(`/api/analyses/${b.body.analysis.id}`)).body.analysis;
    expect(first.status).toBe('completed');
    expect(second.status).toBe('duplicate');
    expect(second.duplicateOf).toBe(first.id);
    expect(await FilePrediction.countDocuments({ analysisId: b.body.analysis.id })).toBe(0);
    expect((await request(app).get(`/api/analyses/${b.body.analysis.id}/files`)).body.error.code).toBe('DUPLICATE_ANALYSIS');
  });

  it('compares risk across two snapshots of the same repository', async () => {
    const a = await analyse({ mode: 'historical', snapshotDate: '2024-03-01' });
    const b = await analyse({ mode: 'historical', snapshotDate: '2024-04-20' }); // day ~110
    await runAll();
    const res = await request(app).get(`/api/analyses/compare?base=${a.body.analysis.id}&other=${b.body.analysis.id}`);
    expect(res.status).toBe(200);
    expect(res.body.summary.common).toBeGreaterThan(0);
    expect(res.body.items.some((i: any) => i.status === 'removed' && i.path === WEIRD)).toBe(true);
    expect(res.body.items.some((i: any) => i.status === 'new' && i.path === 'src/d.js')).toBe(true);
    expect((await request(app).get(`/api/analyses/compare?base=${a.body.analysis.id}`)).status).toBe(400);
  });
});

describe('failure handling, cleanup, recovery and deletion', () => {
  it('stops a timed-out Git operation, retries a bounded number of times, fails visibly and cleans the workspace', async () => {
    mode = 'timeout';
    const start = await analyse({ mode: 'latest' });
    const handled = await runAll();
    expect(handled).toBe(env.JOB_MAX_ATTEMPTS);
    const job = (await request(app).get(`/api/jobs/${start.body.job.id}`)).body.job;
    expect(job).toMatchObject({ status: 'failed', attempts: env.JOB_MAX_ATTEMPTS });
    expect(job.error.code).toBe('GIT_TIMEOUT');
    expect((await request(app).get(`/api/analyses/${start.body.analysis.id}`)).body.analysis.status).toBe('failed');
    const left = fs.existsSync(env.WORKSPACE_DIR) ? fs.readdirSync(env.WORKSPACE_DIR) : [];
    expect(left).toEqual([]); // temporary repository data is removed on failure
  });

  it('marks a repository without eligible JS/TS sources as unsupported', async () => {
    const r = await request(app).post('/api/analyses').send({ repositoryUrl: 'https://github.com/test/nosource', mode: 'latest' });
    await runAll();
    const job = (await request(app).get(`/api/jobs/${r.body.job.id}`)).body.job;
    expect(job.status).toBe('failed');
    expect(job.error.code).toBe('UNSUPPORTED_REPOSITORY');
    expect(await FilePrediction.countDocuments()).toBe(0);
  });

  it('recovers jobs interrupted by a restart, with a bounded number of attempts', async () => {
    const repo = await Repository.create({ owner: 'o', name: 'n', canonicalKey: 'o/n', url: 'https://github.com/o/n', source: 'github' });
    const analysis = await Analysis.create({ repositoryId: repo._id, requestKey: 'k1', mode: 'latest', predictionHorizonDays: 90, modelVersion: '1', featureSchemaVersion: '1', status: 'running' });
    const fresh = await Job.create({ analysisId: analysis._id, repositoryId: repo._id, type: 'repository-analysis', status: 'extracting', attempts: 1, maxAttempts: 3, lockedBy: 'old-worker', heartbeatAt: new Date() });
    const exhausted = await Job.create({ analysisId: analysis._id, repositoryId: repo._id, type: 'repository-analysis', status: 'predicting', attempts: 3, maxAttempts: 3, lockedBy: 'old-worker', heartbeatAt: new Date() });
    expect(await recoverInterruptedJobs({ all: true })).toBe(2);
    expect((await Job.findById(fresh._id).lean())!.status).toBe('queued');
    const dead = await Job.findById(exhausted._id).lean();
    expect(dead!.status).toBe('failed');
    expect(dead!.error!.code).toBe('WORKER_INTERRUPTED');
    expect((await Analysis.findById(analysis._id).lean())!.status).toBe('failed');
  });

  it('only recovers jobs whose heartbeat is stale when running periodically', async () => {
    const repo = await Repository.create({ owner: 'o', name: 'n2', canonicalKey: 'o/n2', url: 'https://github.com/o/n2', source: 'github' });
    const analysis = await Analysis.create({ repositoryId: repo._id, requestKey: 'k2', mode: 'latest', predictionHorizonDays: 90, modelVersion: '1', featureSchemaVersion: '1' });
    await Job.create({ analysisId: analysis._id, repositoryId: repo._id, type: 'repository-analysis', status: 'cloning', attempts: 1, heartbeatAt: new Date() });
    expect(await recoverInterruptedJobs({ staleMs: 60_000 })).toBe(0);
  });

  it('claims each queued job exactly once, even when claimed concurrently', async () => {
    const repo = await Repository.create({ owner: 'o', name: 'n3', canonicalKey: 'o/n3', url: 'https://github.com/o/n3', source: 'github' });
    const analysis = await Analysis.create({ repositoryId: repo._id, requestKey: 'k3', mode: 'latest', predictionHorizonDays: 90, modelVersion: '1', featureSchemaVersion: '1' });
    await Job.create({ analysisId: analysis._id, repositoryId: repo._id, type: 'repository-analysis', status: 'queued' });
    const claims = await Promise.all([claimNextJob('w1'), claimNextJob('w2'), claimNextJob('w3')]);
    expect(claims.filter(Boolean)).toHaveLength(1);
  });

  it('deletes a repository with all associated data, refuses while a job is running and leaves no orphans', async () => {
    const start = await analyse({ mode: 'historical', snapshotDate: '2024-03-01' });
    await runAll();
    await request(app).post(`/api/analyses/${start.body.analysis.id}/reveal`);
    await runAll();
    const repoId = start.body.analysis.repositoryId;
    expect(await FilePrediction.countDocuments()).toBeGreaterThan(0);
    expect(await Evaluation.countDocuments()).toBe(1);

    // a running job blocks deletion (409) and the repository is usable again afterwards
    const running = await Job.create({ analysisId: start.body.analysis.id, repositoryId: repoId, type: 'reveal', status: 'extracting', attempts: 1 });
    const blocked = await request(app).delete(`/api/repositories/${repoId}`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('JOB_RUNNING');
    expect((await Repository.findById(repoId).lean())!.status).toBe('ready');
    await Job.deleteOne({ _id: running._id });

    const res = await request(app).delete(`/api/repositories/${repoId}`);
    expect(res.status).toBe(200);
    expect(res.body.removed).toMatchObject({ analyses: 1 });
    expect(await Promise.all(ALL_MODELS.map((m) => m.countDocuments()))).toEqual([0, 0, 0, 0, 0]);
    expect((await request(app).delete(`/api/repositories/${repoId}`)).status).toBe(404);
  });

  it('drops a queued job silently when its repository is deleted before the worker starts', async () => {
    const start = await analyse({ mode: 'latest' });
    await request(app).delete(`/api/repositories/${start.body.analysis.repositoryId}`);
    expect(await runAll()).toBe(0);
    expect(await Job.countDocuments()).toBe(0);
  });

  it('serves model information including the honest held-out evaluation', async () => {
    const res = await request(app).get('/api/model/info');
    expect(res.status).toBe(200);
    expect(res.body.model.feature_names).toEqual(FEATURE_NAMES);
    expect(res.body.features).toHaveLength(12);
    expect(res.body.evaluation.test.baseline_commits_last_90d).toBeTruthy();
    expect(res.body.model.drift_reference).toBeUndefined();
  });
});

describe('database outage', () => {
  it('answers 503 for API routes while MongoDB is unavailable', async () => {
    await mongoose.disconnect();
    const res = await request(app).get('/api/repositories');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('DATABASE_UNAVAILABLE');
    expect((await request(app).get('/api/health')).status).toBe(503);
    await connectDb(env.MONGODB_URI);
  });
});
