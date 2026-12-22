import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readHistory, defaultHistoryLimits } from '../src/services/git/history.service';
import { parseRepositoryUrl, DEMO_URL } from '../src/services/git/repository.service';
import { runGit, assertSha, sandboxedGitEnv } from '../src/services/git/runGit';
import { parseGitLog, type RawCommit } from '../src/services/git/parser.service';
import { listTree, readBlobStats } from '../src/services/git/snapshot.service';
import { makeScenarioRepo, WEIRD } from './helpers/scenario';

describe('repository URL validation', () => {
  const ok = (u: string) => parseRepositoryUrl(u, { allowDemo: true });
  it('accepts and canonicalises public GitHub URLs', () => {
    expect(ok('https://github.com/expressjs/express')).toMatchObject({ owner: 'expressjs', name: 'express', canonicalKey: 'expressjs/express' });
    expect(ok('https://github.com/Axios/Axios.git/').canonicalKey).toBe('axios/axios');
    expect(ok(DEMO_URL).source).toBe('demo');
  });
  it.each([
    '', 'not a url', 'http://github.com/a/b', 'https://gitlab.com/a/b', 'https://user:pw@github.com/a/b',
    'https://github.com:8443/a/b', 'https://github.com/a/b?x=1', 'https://github.com/a/b#frag', 'https://github.com/a',
    'https://github.com/a/b/tree/main', 'git@github.com:a/b.git', 'file:///etc/passwd', 'https://github.com/a/..',
    'https://github.com.evil.com/a/b', 'ssh://github.com/a/b', 'https://github.com/-bad/repo', 'https://github.com/a/b c',
  ])('rejects %j', (u) => {
    expect(() => ok(u)).toThrow();
  });
  it('rejects the demo URL when the demo is disabled', () => {
    expect(() => parseRepositoryUrl(DEMO_URL, { allowDemo: false })).toThrow(/disabled/);
  });
});

describe('git runner safety', () => {
  it('only accepts full hexadecimal commit ids', () => {
    expect(() => assertSha('--upload-pack=evil')).toThrow();
    expect(() => assertSha('HEAD')).toThrow();
    expect(assertSha('a'.repeat(40))).toBeTruthy();
  });
  it('does not leak application secrets into the git environment', () => {
    process.env.GITHUB_TOKEN = 'ghp_secretsecretsecretsecretsecret123456';
    process.env.MONGODB_URI = 'mongodb://user:pw@host/db';
    const e = sandboxedGitEnv();
    expect(JSON.stringify(e)).not.toContain('ghp_');
    expect(e.MONGODB_URI).toBeUndefined();
    expect(e.GITHUB_TOKEN).toBeUndefined();
    expect(e.GIT_TERMINAL_PROMPT).toBe('0');
  });
  it('terminates commands that exceed the time limit', async () => {
    const start = Date.now();
    // a git alias that sleeps for 30 s stands in for a hung clone
    await expect(
      runGit(['-c', 'alias.slow=!node -e "setTimeout(()=>{},30000)"', 'slow'], { timeoutMs: 600, maxOutputBytes: 100 }),
    ).rejects.toMatchObject({ code: 'GIT_TIMEOUT' });
    expect(Date.now() - start).toBeLessThan(15_000);
  });
  it('aborts through an AbortSignal and rejects with the supplied reason', async () => {
    const ac = new AbortController();
    const p = runGit(['-c', 'alias.slow=!node -e "setTimeout(()=>{},30000)"', 'slow'], { timeoutMs: 20_000, maxOutputBytes: 100, signal: ac.signal });
    setTimeout(() => ac.abort(new Error('stop')), 300);
    await expect(p).rejects.toThrow('stop');
  });
});

describe('parser against a real git fixture', () => {
  let repo: { dir: string; cleanup: () => void };
  let commits: RawCommit[];
  beforeAll(async () => {
    repo = await makeScenarioRepo();
    commits = await readHistory(repo.dir);
  });
  afterAll(() => repo.cleanup());

  it('returns the first-parent history oldest-first (the side-branch commit is not listed)', () => {
    expect(commits.map((c) => c.subject)).toEqual([
      'initial import', 'feat: add c', 'Fix crash in a', 'rename b to bb', 'Fix typo in comment', 'bugfix: handle null',
      'chore: bump', 'Fix regression in c', 'feat: more', 'Fix d off-by-one', 'Merge pull request #5 from x/feat', 'feat: late change',
    ]);
    expect(commits[0].parents).toEqual([]);
    expect(commits[10].parents).toHaveLength(2);
    expect(commits[10].body).toBe('Add feature X');
  });

  it('parses additions, numstat, a pure rename and a deletion with an unusual path', () => {
    const first = commits[0];
    const paths = first.changes.map((c) => c.path).sort();
    expect(paths).toContain(WEIRD);
    const a = first.changes.find((c) => c.path === 'src/a.js')!;
    expect(a).toMatchObject({ status: 'A', added: 10, deleted: 0 });
    expect(first.changes.find((c) => c.path === 'assets/logo.png')).toMatchObject({ binary: true, added: 0, deleted: 0 });

    const fixA = commits[2].changes.find((c) => c.path === 'src/a.js')!;
    expect(fixA).toMatchObject({ status: 'M', added: 2, deleted: 2 });

    const ren = commits[3].changes[0];
    expect(ren).toMatchObject({ status: 'R', oldPath: 'src/b.js', path: 'src/bb.js', added: 0, deleted: 0 });

    const del = commits[7].changes.find((c) => c.status === 'D')!;
    expect(del.path).toBe(WEIRD);
  });

  it('attributes the merged branch diff to the merge commit using the first-parent diff', () => {
    expect(commits[10].changes.map((c) => c.path)).toEqual(['src/c.js']);
  });

  it('hashes authors instead of keeping e-mail addresses', () => {
    for (const c of commits) expect(c.authorKey).toMatch(/^[0-9a-f]{12}$/);
    expect(commits[0].authorKey).toBe(commits[2].authorKey); // alice twice
    expect(commits[0].authorKey).not.toBe(commits[1].authorKey);
  });

  it('lists historical tree entries and reads historical blob line counts', async () => {
    const tree = await listTree(repo.dir, commits[0].sha, { timeoutMs: 10_000, maxBytes: 1e6 });
    const names = tree.files.map((f) => f.path);
    expect(names).toContain(WEIRD);
    const stats = await readBlobStats(repo.dir, tree.files.map((f) => f.blobSha), { timeoutMs: 10_000, maxBytes: 1e6 });
    const aBlob = tree.files.find((f) => f.path === 'src/a.js')!;
    expect(stats.get(aBlob.blobSha)).toMatchObject({ lines: 10, binary: false });
    const png = tree.files.find((f) => f.path === 'assets/logo.png')!;
    expect(stats.get(png.blobSha)!.binary).toBe(true);
  });

  it('rejects a repository with no commits', async () => {
    const empty = await import('node:fs').then((fs) => fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'bf-empty-')));
    await runGit(['init', '--bare', '-q', empty], { timeoutMs: 10_000, maxOutputBytes: 1000 });
    await expect(readHistory(empty)).rejects.toMatchObject({ code: 'EMPTY_REPOSITORY' });
    (await import('node:fs')).rmSync(empty, { recursive: true, force: true });
  });

  it('enforces the commit-count limit', async () => {
    await expect(readHistory(repo.dir, { ...defaultHistoryLimits(), maxCommits: 3 })).rejects.toMatchObject({ code: 'HISTORY_TOO_LARGE' });
  });

  it('enforces the output-size limit', async () => {
    await expect(readHistory(repo.dir, { ...defaultHistoryLimits(), maxLogBytes: 200 })).rejects.toMatchObject({ code: 'GIT_OUTPUT_LIMIT' });
  });
});

describe('parseGitLog edge cases', () => {
  it('returns nothing for empty input', () => {
    expect(parseGitLog('')).toEqual([]);
  });
});

describe('bundled demo repository', () => {
  it('clones to a repository whose HEAD resolves, with the expected synthetic history', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const { defaultCloneProvider } = await import('../src/services/git/repository.service');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-demo-'));
    try {
      const dest = path.join(dir, 'repo.git');
      await defaultCloneProvider(parseRepositoryUrl(DEMO_URL, { allowDemo: true }), dest);
      const commits = await readHistory(dest);
      // Regression: a bare clone of a bundle without a HEAD ref used to point at a non-existent branch ("no commits").
      expect(commits.length).toBeGreaterThan(500);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
