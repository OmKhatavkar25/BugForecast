import { env } from '../../config/env';
import { PipelineError } from '../../utils/errors';
import { GIT_LOG_ARGS, parseGitLog, type RawCommit } from './parser.service';
import { assertSha, runGit } from './runGit';

export interface HistoryLimits {
  timeoutMs: number;
  maxCommits: number;
  maxLogBytes: number;
}

export const defaultHistoryLimits = (): HistoryLimits => ({
  timeoutMs: env.GIT_LOG_TIMEOUT_MS,
  maxCommits: env.MAX_COMMITS,
  maxLogBytes: env.MAX_LOG_MB * 1024 * 1024,
});

/** Returns the default-branch HEAD sha of a (bare) clone, or throws for an empty repository. */
export async function resolveHead(gitDir: string, timeoutMs = 20_000, ref = 'HEAD'): Promise<string> {
  try {
    const out = await runGit(['rev-parse', '--verify', '-q', `${ref === 'HEAD' ? 'HEAD' : assertSha(ref)}^{commit}`], {
      cwd: gitDir,
      timeoutMs,
      maxOutputBytes: 1_000,
    });
    return out.toString('utf8').trim();
  } catch {
    throw new PipelineError('EMPTY_REPOSITORY', 'The repository has no commits.');
  }
}

export async function countFirstParentCommits(gitDir: string, limits: HistoryLimits, ref = 'HEAD'): Promise<number> {
  const out = await runGit(['rev-list', '--first-parent', '--count', ref === 'HEAD' ? 'HEAD' : assertSha(ref)], {
    cwd: gitDir,
    timeoutMs: limits.timeoutMs,
    maxOutputBytes: 1_000,
  });
  return Number(out.toString('utf8').trim()) || 0;
}

export async function readDefaultBranch(gitDir: string): Promise<string | null> {
  try {
    const out = await runGit(['symbolic-ref', '--short', 'HEAD'], { cwd: gitDir, timeoutMs: 10_000, maxOutputBytes: 1_000 });
    return out.toString('utf8').trim() || null;
  } catch {
    return null;
  }
}

/**
 * Reads the complete first-parent history, oldest commit first, with each commit's diff against its
 * first parent (root commits are shown against the empty tree). Possible loss of fix messages inside
 * merged side branches is a documented limitation of first-parent analysis.
 */
export async function readHistory(
  gitDir: string,
  limits: HistoryLimits = defaultHistoryLimits(),
  /** 'HEAD' or a full commit sha (used to pin datasets to a fixed point in history) */
  ref = 'HEAD',
): Promise<RawCommit[]> {
  await resolveHead(gitDir, 20_000, ref);
  const count = await countFirstParentCommits(gitDir, limits, ref);
  if (count === 0) throw new PipelineError('EMPTY_REPOSITORY', 'The repository has no commits.');
  if (count > limits.maxCommits) {
    throw new PipelineError('HISTORY_TOO_LARGE', `The repository has ${count} commits on its first-parent history; the limit is ${limits.maxCommits}.`);
  }
  const out = await runGit([...GIT_LOG_ARGS, ref === 'HEAD' ? 'HEAD' : assertSha(ref), '--'], {
    cwd: gitDir,
    timeoutMs: limits.timeoutMs,
    maxOutputBytes: limits.maxLogBytes,
  });
  const commits = parseGitLog(out);
  if (commits.length === 0) throw new PipelineError('EMPTY_REPOSITORY', 'The repository has no readable commits.');
  return commits;
}
