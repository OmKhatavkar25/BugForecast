import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildRepo, lines, type CommitSpec } from '../../src/dev/fastImport';

export const T0 = 1_704_067_200; // 2024-01-01T00:00:00Z
export const DAY = 86_400;
export const at = (days: number) => T0 + days * DAY;
export const WEIRD = 'src/we ird é.js';

/**
 * A small controlled history with KNOWN values:
 *  - a rename (b.js -> bb.js), a deleted file with an unusual name, a binary file, ignored dirs,
 *  - fix commits, an excluded "Fix typo" commit, a conventional-commit "chore",
 *  - a merge commit whose branch commit message ("Fix bug in branch") is NOT visible to first-parent analysis.
 */
export function scenarioSpecs(): CommitSpec[] {
  const a10 = lines(10, 'a');
  const a13 = a10 + lines(3, 'extra');
  // commit 3: replace first 2 lines (+2 -2)
  const a13b = ['const changed0 = 0;', 'const changed1 = 1;', ...a13.split('\n').slice(2)].join('\n');
  const a14 = a13b.replace(/\n$/, '') + '\nconst more = 1;\n';
  const b5 = lines(5, 'b');
  const b6 = b5 + 'const bfix = 1;\n';
  const bb8 = b6 + 'const h1 = 1;\nconst h2 = 2;\n'; // commit 6: +2
  const c20 = lines(20, 'c');
  const c21 = c20 + 'const typo = 1;\n';
  const c22 = c21 + 'const chore = 1;\n';
  const c23 = c22 + 'const regression = 1;\n';
  const c24 = c23 + 'const merged = 1;\n';
  return [
    {
      time: at(0), authorEmail: 'alice@example.com', message: 'initial import',
      ops: [
        { op: 'M', path: 'src/a.js', content: a10 },
        { op: 'M', path: 'src/b.js', content: b5 },
        { op: 'M', path: WEIRD, content: lines(3, 'w') },
        { op: 'M', path: 'test/a.test.js', content: lines(4, 't') },
        { op: 'M', path: 'docs/readme.md', content: '# readme\n' },
        { op: 'M', path: 'assets/logo.png', content: 'PNG\u0000\u0001\u0002binary' },
      ],
    },
    { time: at(10), authorEmail: 'bob@example.com', message: 'feat: add c', ops: [{ op: 'M', path: 'src/c.js', content: c20 }, { op: 'M', path: 'src/a.js', content: a13 }] },
    { time: at(20), authorEmail: 'alice@example.com', message: 'Fix crash in a', ops: [{ op: 'M', path: 'src/a.js', content: a13b }, { op: 'M', path: 'src/b.js', content: b6 }] },
    { time: at(30), authorEmail: 'bob@example.com', message: 'rename b to bb', ops: [{ op: 'R', from: 'src/b.js', to: 'src/bb.js' }] },
    { time: at(40), authorEmail: 'carol@example.com', message: 'Fix typo in comment', ops: [{ op: 'M', path: 'src/c.js', content: c21 }] },
    { time: at(50), authorEmail: 'alice@example.com', message: 'bugfix: handle null', ops: [{ op: 'M', path: 'src/bb.js', content: bb8 }, { op: 'M', path: 'src/a.js', content: a14 }] },
    { time: at(60), authorEmail: 'bob@example.com', message: 'chore: bump', ops: [{ op: 'M', path: 'src/c.js', content: c22 }] },
    { time: at(70), authorEmail: 'alice@example.com', message: 'Fix regression in c', ops: [{ op: 'M', path: 'src/c.js', content: c23 }, { op: 'D', path: WEIRD }] },
    { time: at(80), authorEmail: 'bob@example.com', message: 'feat: more', ops: [{ op: 'M', path: 'src/d.js', content: lines(8, 'd') }] },
    { time: at(100), authorEmail: 'alice@example.com', message: 'Fix d off-by-one', ops: [{ op: 'M', path: 'src/d.js', content: lines(8, 'd') + 'const fixed = 1;\n' }] },
    // a side branch whose "Fix" message is invisible to first-parent history
    { name: 'feat1', branch: 'feat', from: 'main', time: at(110), authorEmail: 'dave@example.com', message: 'Fix bug in branch', ops: [{ op: 'M', path: 'src/c.js', content: c24 }] },
    { time: at(120), authorEmail: 'bob@example.com', message: 'Merge pull request #5 from x/feat\n\nAdd feature X', mergeParents: ['feat1'], ops: [{ op: 'M', path: 'src/c.js', content: c24 }] },
    { time: at(400), authorEmail: 'bob@example.com', message: 'feat: late change', ops: [{ op: 'M', path: 'src/a.js', content: a14 + 'const late = 1;\n' }] },
  ];
}

export async function makeScenarioRepo(): Promise<{ dir: string; cleanup: () => void }> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-scn-'));
  const dir = path.join(root, 'repo.git');
  await buildRepo(dir, scenarioSpecs());
  return { dir, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}
