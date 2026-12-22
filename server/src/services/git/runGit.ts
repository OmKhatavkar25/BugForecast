import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PipelineError, sanitizeMessage } from '../../utils/errors';

export interface RunGitOptions {
  cwd?: string;
  timeoutMs: number;
  maxOutputBytes: number;
  input?: Buffer | string;
  /** Extra environment entries (e.g. GIT_ALLOW_PROTOCOL). Secrets must never be passed here. */
  extraEnv?: Record<string, string>;
  /** Aborting kills the process tree and rejects with `signal.reason`. */
  signal?: AbortSignal;
}

/** An empty, app-owned git config used instead of the user's global config (os.devNull is rejected on Windows). */
let emptyConfigPath: string | null = null;
function emptyGitConfig(): string {
  if (emptyConfigPath && fs.existsSync(emptyConfigPath)) return emptyConfigPath;
  const p = path.join(os.tmpdir(), 'bugforecast-empty-gitconfig');
  if (!fs.existsSync(p)) fs.writeFileSync(p, '');
  emptyConfigPath = p;
  return p;
}

/**
 * The environment handed to every git subprocess. It is an allow-list: application secrets
 * (MONGODB_URI, GITHUB_TOKEN, ...) are never inherited.
 */
export function sandboxedGitEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const e: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? '',
    LANG: 'C',
    LC_ALL: 'C',
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: 'echo',
    SSH_ASKPASS: 'echo',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: emptyGitConfig(),
    GIT_OPTIONAL_LOCKS: '0',
    GIT_NO_LAZY_FETCH: '1',
    ...extra,
  };
  // Windows needs these to locate system DLLs / temp dirs.
  for (const k of ['SystemRoot', 'SYSTEMROOT', 'windir', 'TEMP', 'TMP', 'HOME', 'USERPROFILE']) {
    if (process.env[k] && process.platform === 'win32') e[k] = process.env[k];
  }
  if (process.platform !== 'win32') e.HOME = os.tmpdir();
  return e;
}

export function killTree(child: ChildProcess): void {
  if (!child.pid) return;
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      child.kill('SIGKILL');
    }
  } catch {
    /* already gone */
  }
}

/** Never goes through a shell: arguments are passed as an array. */
export function runGit(args: string[], opts: RunGitOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, {
      cwd: opts.cwd,
      env: sandboxedGitEnv(opts.extraEnv),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: false,
    });

    const chunks: Buffer[] = [];
    let total = 0;
    let stderr = '';
    let settled = false;

    const onAbort = () => {
      killTree(child);
      const reason = opts.signal?.reason;
      finish(reason instanceof Error ? reason : new PipelineError('GIT_ABORTED', 'git was aborted'));
    };
    const finish = (err?: Error, out?: Buffer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      if (err) reject(err);
      else resolve(out as Buffer);
    };
    if (opts.signal) {
      if (opts.signal.aborted) {
        queueMicrotask(onAbort);
      } else {
        opts.signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    const timer = setTimeout(() => {
      killTree(child);
      finish(new PipelineError('GIT_TIMEOUT', `git ${args[0] === '-c' ? 'command' : args[0]} timed out after ${opts.timeoutMs} ms`));
    }, opts.timeoutMs);

    child.stdout.on('data', (d: Buffer) => {
      total += d.length;
      if (total > opts.maxOutputBytes) {
        killTree(child);
        finish(new PipelineError('GIT_OUTPUT_LIMIT', `git output exceeded the ${Math.round(opts.maxOutputBytes / 1e6)} MB limit`));
        return;
      }
      chunks.push(d);
    });
    child.stderr.on('data', (d: Buffer) => {
      if (stderr.length < 8_000) stderr += d.toString('utf8');
    });
    child.on('error', (e) => finish(new PipelineError('GIT_UNAVAILABLE', `git could not be started: ${e.message}`)));
    child.on('close', (code) => {
      if (code === 0) finish(undefined, Buffer.concat(chunks));
      else finish(new PipelineError('GIT_FAILED', sanitizeMessage(`git exited with code ${code}: ${stderr.trim()}`)));
    });

    child.stdin.on('error', () => {
      /* process may exit before consuming stdin */
    });
    if (opts.input !== undefined) child.stdin.end(opts.input);
    else child.stdin.end();
  });
}

const SHA_RE = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
export function assertSha(sha: string): string {
  if (!SHA_RE.test(sha)) throw new PipelineError('INVALID_SHA', 'Invalid commit identifier');
  return sha;
}
