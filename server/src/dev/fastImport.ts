import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { sandboxedGitEnv } from '../services/git/runGit';

export type Op =
  | { op: 'M'; path: string; content: string }
  | { op: 'D'; path: string }
  | { op: 'R'; from: string; to: string; content?: string };

export interface CommitSpec {
  /** Optional symbolic name so later commits can merge it. */
  name?: string;
  /** committer/author time (epoch seconds, UTC) */
  time: number;
  authorEmail: string;
  message: string;
  ops: Op[];
  /** names of additional (non-first) parents */
  mergeParents?: string[];
  /** branch to commit on (default "main"); a commit lists the previous commit on the SAME branch as its first parent */
  branch?: string;
  /** start this branch from the tip of another branch (only for the first commit on a new branch) */
  from?: string;
}

const q = (p: string) => {
  // C-style quoting accepted by fast-import for unusual paths
  if (/^[A-Za-z0-9._/-]+$/.test(p)) return p;
  return '"' + p.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n') + '"';
};

/** Builds a bare git repository from a declarative history, deterministically and without a working tree. */
export async function buildRepo(dir: string, specs: CommitSpec[]): Promise<void> {
  fs.mkdirSync(dir, { recursive: true });
  await run(['init', '--bare', '-q', '-b', 'main', dir], undefined);

  const lines: string[] = [];
  const marks = new Map<string, number>();
  let mark = 0;
  const last = new Map<string, number>(); // branch -> mark
  for (const c of specs) {
    const branch = c.branch ?? 'main';
    const m = ++mark;
    if (c.name) marks.set(c.name, m);
    const msg = Buffer.from(c.message, 'utf8');
    lines.push(`commit refs/heads/${branch}`);
    lines.push(`mark :${m}`);
    lines.push(`author A <${c.authorEmail}> ${c.time} +0000`);
    lines.push(`committer A <${c.authorEmail}> ${c.time} +0000`);
    lines.push(`data ${msg.length}`);
    lines.push(c.message);
    const prev = last.get(branch);
    if (prev !== undefined) lines.push(`from :${prev}`);
    else if (c.from && last.has(c.from)) lines.push(`from :${last.get(c.from)}`);
    for (const mp of c.mergeParents ?? []) {
      const pm = marks.get(mp);
      if (pm === undefined) throw new Error(`unknown merge parent ${mp}`);
      lines.push(`merge :${pm}`);
    }
    for (const op of c.ops) {
      if (op.op === 'M') {
        const data = Buffer.from(op.content, 'utf8');
        lines.push(`M 100644 inline ${q(op.path)}`);
        lines.push(`data ${data.length}`);
        lines.push(op.content);
      } else if (op.op === 'D') {
        lines.push(`D ${q(op.path)}`);
      } else {
        lines.push(`R ${q(op.from)} ${q(op.to)}`);
        if (op.content !== undefined) {
          const data = Buffer.from(op.content, 'utf8');
          lines.push(`M 100644 inline ${q(op.to)}`);
          lines.push(`data ${data.length}`);
          lines.push(op.content);
        }
      }
    }
    lines.push('');
    last.set(branch, m);
  }
  lines.push('done', '');
  await run(['fast-import', '--quiet', '--done'], dir, lines.join('\n'));
  await run(['symbolic-ref', 'HEAD', 'refs/heads/main'], dir);
}

export async function createBundle(repoDir: string, bundlePath: string): Promise<void> {
  await run(['bundle', 'create', bundlePath, 'main'], repoDir);
}

function run(args: string[], cwd: string | undefined, input?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, { cwd, env: sandboxedGitEnv(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let err = '';
    child.stderr.on('data', (d) => (err += d.toString()));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`git ${args[0]} failed (${code}): ${err}`))));
    child.stdin.on('error', () => undefined);
    child.stdin.end(input ?? '');
  });
}

/** Deterministic PRNG (mulberry32) so generated histories are reproducible. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const lines = (n: number, tag = 'x') => Array.from({ length: n }, (_, i) => `const ${tag}${i} = ${i};`).join('\n') + '\n';
