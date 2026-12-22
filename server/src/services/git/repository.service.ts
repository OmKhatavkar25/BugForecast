import fs from 'node:fs';
import path from 'node:path';
import { env } from '../../config/env';
import { ApiError, PipelineError, badRequest } from '../../utils/errors';
import { runGit } from './runGit';

export const DEMO_URL = 'demo://synthetic-shop';

export interface ParsedRepoUrl {
  owner: string;
  name: string;
  url: string;
  source: 'github' | 'demo';
  /** lower-cased "owner/name" used for the unique index */
  canonicalKey: string;
}

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * Strict allow-list for repository URLs: https://github.com/<owner>/<repo>[.git][/]
 * Rejects credentials, ports, query strings, fragments, other hosts/protocols and extra path segments.
 */
export function parseRepositoryUrl(input: string, opts: { allowDemo?: boolean } = {}): ParsedRepoUrl {
  const raw = (input ?? '').trim();
  if (!raw) throw badRequest('INVALID_URL', 'A repository URL is required.');
  if (raw.length > 200) throw badRequest('INVALID_URL', 'The repository URL is too long.');

  const allowDemo = opts.allowDemo ?? env.ENABLE_DEMO;
  if (raw === DEMO_URL) {
    if (!allowDemo) throw badRequest('DEMO_DISABLED', 'The bundled demo repository is disabled.');
    return { owner: 'demo', name: 'synthetic-shop', url: DEMO_URL, source: 'demo', canonicalKey: 'demo/synthetic-shop' };
  }

  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw badRequest('INVALID_URL', 'That is not a valid URL. Use the form https://github.com/<owner>/<repository>.');
  }
  if (u.protocol !== 'https:') throw badRequest('INVALID_URL', 'Only https:// GitHub URLs are accepted.');
  if (u.hostname.toLowerCase() !== 'github.com') throw badRequest('INVALID_URL', 'Only github.com repositories are supported.');
  if (u.username || u.password) throw badRequest('INVALID_URL', 'URLs containing credentials are rejected.');
  if (u.port) throw badRequest('INVALID_URL', 'Custom ports are not allowed.');
  if (u.search || u.hash) throw badRequest('INVALID_URL', 'Query strings and fragments are not allowed.');

  const segments = u.pathname.split('/').filter((s, i, arr) => !(s === '' && i === arr.length - 1 && i > 0));
  // pathname starts with "/", so segments[0] === ''
  const parts = segments.slice(1);
  if (parts.length !== 2) throw badRequest('INVALID_URL', 'Expected https://github.com/<owner>/<repository> with nothing after the repository name.');

  const owner = parts[0];
  let name = parts[1];
  if (name.toLowerCase().endsWith('.git')) name = name.slice(0, -4);
  if (!OWNER_RE.test(owner) || !NAME_RE.test(name) || name === '.' || name === '..') {
    throw badRequest('INVALID_URL', 'The owner or repository name contains unsupported characters.');
  }
  return {
    owner,
    name,
    url: `https://github.com/${owner}/${name}`,
    source: 'github',
    canonicalKey: `${owner.toLowerCase()}/${name.toLowerCase()}`,
  };
}

export interface GithubRepoMeta {
  defaultBranch: string | null;
  description: string | null;
  language: string | null;
  license: string | null;
  sizeKb: number | null;
  stars: number | null;
  archived: boolean;
  isPrivate: boolean;
}

/**
 * Optional pre-check against the GitHub REST API. Runs in the API process (never in the mining
 * worker); the token, if configured, is only used here. Returns null when the API is unreachable
 * or rate-limited so that registration can still proceed offline.
 */
export async function fetchGithubMeta(owner: string, name: string): Promise<GithubRepoMeta | null> {
  if (env.SKIP_GITHUB_API) return null;
  const headers: Record<string, string> = { 'User-Agent': 'bugforecast', Accept: 'application/vnd.github+json' };
  if (env.GITHUB_TOKEN) headers.Authorization = `Bearer ${env.GITHUB_TOKEN}`;
  let res: Response;
  try {
    res = await fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`, {
      headers,
      signal: AbortSignal.timeout(8_000),
      redirect: 'error',
    });
  } catch {
    return null;
  }
  if (res.status === 404) throw new ApiError(404, 'REPOSITORY_NOT_FOUND', 'The repository was not found or is not public.');
  if (res.status === 403 || res.status === 429 || !res.ok) return null;
  const j = (await res.json()) as Record<string, any>;
  return {
    defaultBranch: typeof j.default_branch === 'string' ? j.default_branch : null,
    description: typeof j.description === 'string' ? j.description.slice(0, 300) : null,
    language: typeof j.language === 'string' ? j.language : null,
    license: j.license && typeof j.license.spdx_id === 'string' ? j.license.spdx_id : null,
    sizeKb: typeof j.size === 'number' ? j.size : null,
    stars: typeof j.stargazers_count === 'number' ? j.stargazers_count : null,
    archived: Boolean(j.archived),
    isPrivate: Boolean(j.private),
  };
}

/** Total size of a directory tree (bytes). Used to enforce the clone size limit. */
export function dirSizeBytes(dir: string): number {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop() as string;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else {
        try {
          total += fs.statSync(p).size;
        } catch {
          /* removed while scanning */
        }
      }
    }
  }
  return total;
}

export interface CloneProvider {
  /** Clone (or materialise) the repository as a bare repository at `destDir` and return its path. */
  (repo: { url: string; source: 'github' | 'demo'; owner: string; name: string }, destDir: string): Promise<string>;
}

const SAFE_CLONE_CONFIG = [
  '-c', 'protocol.allow=never',
  '-c', 'protocol.https.allow=always',
  '-c', 'http.followRedirects=false',
  '-c', 'core.fsmonitor=false',
  '-c', 'core.symlinks=false',
  '-c', 'transfer.fsckObjects=false',
  '-c', 'submodule.recurse=false',
];

/**
 * Default production clone provider.
 *  - github: bare, single-branch, no tags, no checkout, no submodules, HTTPS only, no redirects.
 *  - demo:   clones the bundled, deterministic synthetic repository (works fully offline).
 * A watchdog kills the clone when the workspace grows beyond MAX_REPO_MB.
 */
export const defaultCloneProvider: CloneProvider = async (repo, destDir) => {
  fs.mkdirSync(path.dirname(destDir), { recursive: true });
  const maxBytes = env.MAX_REPO_MB * 1024 * 1024;

  if (repo.source === 'demo') {
    if (!fs.existsSync(env.DEMO_BUNDLE_PATH)) {
      throw new PipelineError('DEMO_UNAVAILABLE', 'The bundled demo repository file is missing.');
    }
    await runGit(['clone', '--bare', '--quiet', '--branch', 'main', env.DEMO_BUNDLE_PATH, destDir], {
      timeoutMs: env.GIT_CLONE_TIMEOUT_MS,
      maxOutputBytes: 1_000_000,
    });
    return destDir;
  }

  // Watchdog: abort (and kill the git process tree) as soon as the workspace outgrows the limit.
  const controller = new AbortController();
  const watchdog = setInterval(() => {
    try {
      if (dirSizeBytes(destDir) > maxBytes) {
        controller.abort(new PipelineError('REPO_TOO_LARGE', `The repository is larger than the ${env.MAX_REPO_MB} MB limit.`));
      }
    } catch {
      /* ignore */
    }
  }, 2_000);

  try {
    await runGit(
      [
        ...SAFE_CLONE_CONFIG,
        'clone', '--bare', '--no-tags', '--single-branch', '--quiet', '--no-recurse-submodules',
        '--', repo.url, destDir,
      ],
      {
        timeoutMs: env.GIT_CLONE_TIMEOUT_MS,
        maxOutputBytes: 1_000_000,
        extraEnv: { GIT_ALLOW_PROTOCOL: 'https' },
        signal: controller.signal,
      },
    );
  } catch (e) {
    if (e instanceof PipelineError && e.code === 'GIT_FAILED') {
      throw new PipelineError('REPO_INACCESSIBLE', 'The repository could not be cloned. It may be private, renamed, moved or unavailable.');
    }
    throw e;
  } finally {
    clearInterval(watchdog);
  }
  if (dirSizeBytes(destDir) > maxBytes) {
    throw new PipelineError('REPO_TOO_LARGE', `The repository is larger than the ${env.MAX_REPO_MB} MB limit.`);
  }
  return destDir;
};

export function removeDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    /* best effort; the job runner also sweeps the workspace root */
  }
}
