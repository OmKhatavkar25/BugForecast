import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RawCommit } from '../src/services/git/parser.service';
import { readHistory } from '../src/services/git/history.service';
import { createFixClassifier, fixClassifier } from '../src/services/features/fixClassifier';
import { fileFilter } from '../src/services/features/fileFilter';
import { replayHistory, type HistoryIndex } from '../src/services/features/history';
import { buildSnapshotFiles, defaultBuildLimits, selectSnapshotIndexes } from '../src/services/features/snapshotBuilder';
import { labelLineage } from '../src/services/features/labels';
import { FEATURE_NAMES, featureSchema, toOrderedVector } from '../src/services/features/schema';
import { DAY, at, makeScenarioRepo, WEIRD } from './helpers/scenario';

describe('fix-commit classifier', () => {
  const yes = ['Fix crash in parser', 'fixed null deref', 'bugfix: handle null', 'Bug fix for #12', 'Fix regression in c', 'fix(router): wrong path', 'Resolve bug in auth', 'correct error handling', 'Fixes #123'];
  const no = ['Fix typo in comment', 'fix docs', 'fix formatting', 'fix spelling mistakes', 'chore: fix lint', 'docs: fix readme', 'feat: add c', 'fixture update', 'fix(deps): update dependency foo', 'Merge pull request #5 from x/feat', 'prefix handling', 'fix CI', 'Fix the tests', 'fix typos in the README', 'fix(docs): drop the OG description', 'Merge pull request #753 from julen/doc-fix', 'doc: fix the Contributing.md link', 'Fixed mvc example due to view lookup changes', 'fix(test): flaky timer', 'docs: fix sublist indentation'];
  it.each(yes)('matches %j', (m) => expect(fixClassifier.isFix(m)).toBe(true));
  it.each(no)('does not match %j', (m) => expect(fixClassifier.isFix(m)).toBe(false));
  it('looks at the first 400 characters of the body', () => {
    expect(fixClassifier.isFix('Merge pull request #7', 'Fix the memory leak')).toBe(true);
    expect(fixClassifier.isFix('Merge pull request #7', 'x'.repeat(401) + ' fix')).toBe(false);
  });
  it('is versioned by the shared schema', () => {
    expect(createFixClassifier().rulesVersion).toBe(featureSchema.labelling.rules_version);
  });
});

describe('file eligibility', () => {
  it.each([
    ['src/a.js', true], ['lib/deep/x.ts', true], ['App.tsx', true], ['src/m.mjs', true],
    ['test/a.test.js', false], ['src/a.test.ts', false], ['node_modules/x/index.js', false], ['dist/a.js', false],
    ['src/types.d.ts', false], ['src/app.min.js', false], ['docs/x.js', false], ['README.md', false], ['package-lock.json', false],
    ['webpack.config.js', false], ['Makefile', false], ['src/Fixtures/a.js', false], ['assets/logo.png', false],
  ])('%s -> %s', (p, expected) => expect(fileFilter.isEligiblePath(p)).toBe(expected));
});

describe('feature schema', () => {
  it('has the 12 roadmap features in a fixed order', () => {
    expect(FEATURE_NAMES).toEqual([
      'lines_of_code', 'file_age_days', 'total_commits', 'commits_last_30d', 'commits_last_90d', 'lines_added_90d',
      'lines_deleted_90d', 'code_churn_90d', 'unique_authors_90d', 'previous_bug_fixes', 'days_since_last_change', 'change_coupling_count',
    ]);
  });
  it('orders and validates vectors', () => {
    const rec = Object.fromEntries(FEATURE_NAMES.map((n, i) => [n, i]));
    expect(toOrderedVector(rec)).toEqual(FEATURE_NAMES.map((_, i) => i));
    expect(() => toOrderedVector({ ...rec, lines_of_code: NaN })).toThrow();
    const missing = { ...rec } as Record<string, number>;
    delete missing.total_commits;
    expect(() => toOrderedVector(missing)).toThrow();
  });
});

describe('history replay, features and labels on a controlled repository', () => {
  let repo: { dir: string; cleanup: () => void };
  let commits: RawCommit[];
  let index: HistoryIndex;
  const SNAP = 6; // 'chore: bump' at day 60

  beforeAll(async () => {
    repo = await makeScenarioRepo();
    commits = await readHistory(repo.dir);
    index = replayHistory(commits, { filter: fileFilter, classifier: fixClassifier, captureAt: [SNAP, 11] });
  });
  afterAll(() => repo.cleanup());

  it('flags exactly the genuine fix commits (typo / chore / branch-only fixes are not counted)', () => {
    const fixes = index.commits.filter((c) => c.fix).map((c) => c.subject);
    expect(fixes).toEqual(['Fix crash in a', 'bugfix: handle null', 'Fix regression in c', 'Fix d off-by-one']);
  });

  it('tracks a rename as one lineage with a stable origin path', () => {
    const l = index.lineages.find((x) => x.originPath === 'src/b.js')!;
    expect(l).toBeDefined();
    const capture = index.captures.get(SNAP)!;
    expect(capture.pathToId.get('src/bb.js')).toBe(l.id);
    expect(capture.pathToId.has('src/b.js')).toBe(false);
  });

  it('computes the documented features for src/a.js at the day-60 snapshot', async () => {
    const snap = await buildSnapshotFiles(repo.dir, index, SNAP, defaultBuildLimits());
    expect(snap.files.map((f) => f.path)).toEqual(['src/a.js', 'src/bb.js', 'src/c.js', WEIRD]);
    const a = snap.files.find((f) => f.path === 'src/a.js')!.features;
    expect(a).toEqual({
      lines_of_code: 14, file_age_days: 60, total_commits: 4, commits_last_30d: 1, commits_last_90d: 4,
      lines_added_90d: 16, lines_deleted_90d: 2, code_churn_90d: 18, unique_authors_90d: 2, previous_bug_fixes: 2,
      days_since_last_change: 10, change_coupling_count: 1,
    });
  });

  it('computes features for the renamed file using its pre-rename history', async () => {
    const snap = await buildSnapshotFiles(repo.dir, index, SNAP, defaultBuildLimits());
    const bb = snap.files.find((f) => f.path === 'src/bb.js')!;
    expect(bb.originPath).toBe('src/b.js');
    expect(bb.features).toMatchObject({ total_commits: 4, previous_bug_fixes: 2, lines_of_code: 8, file_age_days: 60 });
  });

  it('reads lines of code from the historical blob, not the latest one', async () => {
    const snap = await buildSnapshotFiles(repo.dir, index, SNAP, defaultBuildLimits());
    expect(snap.files.find((f) => f.path === 'src/c.js')!.features.lines_of_code).toBe(22); // later versions have 24
    expect(snap.files.find((f) => f.path === WEIRD)!.features.lines_of_code).toBe(3);
  });

  it('excludes ignored directories, docs and binary files and records why', async () => {
    const snap = await buildSnapshotFiles(repo.dir, index, SNAP, defaultBuildLimits());
    const names = snap.files.map((f) => f.path);
    expect(names).not.toContain('test/a.test.js');
    expect(names).not.toContain('docs/readme.md');
    expect(names).not.toContain('assets/logo.png');
  });

  it('uses no information from after the snapshot (identical features whether or not the future exists)', async () => {
    const truncated = replayHistory(commits.slice(0, SNAP + 1), { filter: fileFilter, classifier: fixClassifier, captureAt: [SNAP] });
    const full = await buildSnapshotFiles(repo.dir, index, SNAP, defaultBuildLimits());
    const cut = await buildSnapshotFiles(repo.dir, truncated, SNAP, defaultBuildLimits());
    expect(cut.files.map((f) => [f.path, f.features])).toEqual(full.files.map((f) => [f.path, f.features]));
  });

  it('labels the next 90 days: fix => 1, no fix => 0, deleted without a fix => censored', async () => {
    const snap = await buildSnapshotFiles(repo.dir, index, SNAP, defaultBuildLimits());
    const end = commits[SNAP].time + 90 * DAY;
    const out = Object.fromEntries(
      snap.files.map((f) => [f.path, labelLineage(index.lineages[f.lineageId], index.commits, SNAP, end)]),
    );
    expect(out['src/c.js'].label).toBe(1);
    expect(out['src/c.js'].fixCommits.map((c) => c.subject)).toEqual(['Fix regression in c']);
    expect(out['src/a.js'].label).toBe(0);
    expect(out['src/bb.js'].label).toBe(0);
    expect(out[WEIRD]).toMatchObject({ label: null, censoredReason: 'deleted_in_window' });
  });

  it('does not count a fix that falls outside the window', () => {
    const lineage = index.lineages.find((l) => l.originPath === 'src/c.js')!;
    expect(labelLineage(lineage, index.commits, SNAP, commits[SNAP].time + 5 * DAY).label).toBe(0); // fix is on day 70
    expect(labelLineage(lineage, index.commits, SNAP, commits[SNAP].time + 10 * DAY).label).toBe(1);
  });

  it('only creates snapshots that have a complete 90-day label window', () => {
    const idxs = selectSnapshotIndexes(index.commits);
    expect(idxs.length).toBeGreaterThan(0);
    const head = Math.max(...index.commits.map((c) => c.time));
    for (const i of idxs) {
      expect(index.commits[i].time + featureSchema.prediction_horizon_days * DAY).toBeLessThanOrEqual(head);
      expect(index.commits[i].time - index.commits[0].time).toBeGreaterThanOrEqual(featureSchema.snapshot_sampling.min_history_days * DAY - 30 * DAY);
    }
    expect(new Set(idxs).size).toBe(idxs.length);
    expect(index.commits[idxs[idxs.length - 1]].time).toBeLessThanOrEqual(at(400) - 90 * DAY);
  });

  it('reports change coupling as Jaccard similarity', () => {
    const capture = index.captures.get(SNAP)!;
    const aId = capture.pathToId.get('src/a.js')!;
    const bbId = capture.pathToId.get('src/bb.js')!;
    const n = capture.neighbours.get(aId)!.find((x) => x.id === bbId)!;
    // a & bb co-change in commits 1, 3, 6; N(a)=4, N(bb)=4 -> 3 / (4 + 4 - 3)
    expect(n.coCommits).toBe(3);
    expect(n.jaccard).toBeCloseTo(3 / 5, 10);
    // commits that touch more than max_files_per_commit files are ignored
    const big = Array.from({ length: 40 }, (_, i) => ({ status: 'M' as const, path: `src/f${i}.js`, added: 1, deleted: 0, binary: false }));
    const base = commits[0];
    const mass: RawCommit[] = [0, 1, 2].map((k) => ({ ...base, sha: String(k).repeat(40), time: base.time + k, changes: big }));
    const r = replayHistory(mass, { filter: fileFilter, classifier: fixClassifier, captureAt: [2] });
    expect(r.captures.get(2)!.neighbours.size).toBe(0);
  });
});
