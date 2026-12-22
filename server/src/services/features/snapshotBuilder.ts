import { env } from '../../config/env';
import { PipelineError } from '../../utils/errors';
import { listTree, readBlobStats } from '../git/snapshot.service';
import { computeFeatures } from './featureExtractor';
import { fileFilter as defaultFilter, type FileFilter } from './fileFilter';
import { DAY, lastCommitAtOrBefore, type Capture, type CommitMeta, type HistoryIndex, type Neighbour } from './history';
import { featureSchema, type FeatureVector } from './schema';

export interface SnapshotFile {
  path: string;
  originPath: string;
  lineageId: number;
  features: FeatureVector;
  neighbours: Neighbour[];
}

export interface SnapshotBuild {
  files: SnapshotFile[];
  exclusions: Record<string, number>;
  capture: Capture;
}

export interface BuildLimits {
  timeoutMs: number;
  maxBlobBytes: number;
  maxFiles: number;
}

export const defaultBuildLimits = (): BuildLimits => ({
  timeoutMs: env.GIT_LOG_TIMEOUT_MS,
  maxBlobBytes: env.MAX_SNAPSHOT_MB * 1024 * 1024,
  maxFiles: env.MAX_FILES_PER_SNAPSHOT,
});

/**
 * Lists the eligible files that existed at the snapshot commit, reads their historical content for
 * the line count and calculates features from past history only. Excluded files are counted by
 * reason (binary, generated, minified, too large, no lineage...).
 */
export async function buildSnapshotFiles(
  gitDir: string,
  index: HistoryIndex,
  snapIdx: number,
  limits: BuildLimits = defaultBuildLimits(),
  filter: FileFilter = defaultFilter,
): Promise<SnapshotBuild> {
  const capture = index.captures.get(snapIdx);
  if (!capture) throw new PipelineError('INTERNAL', 'Snapshot state was not captured.');
  const snapCommit = index.commits[snapIdx];
  const exclusions: Record<string, number> = {};
  const exclude = (reason: string) => {
    exclusions[reason] = (exclusions[reason] ?? 0) + 1;
  };

  const tree = await listTree(gitDir, snapCommit.sha, { timeoutMs: limits.timeoutMs, maxBytes: limits.maxBlobBytes });
  const candidates = tree.files.filter((f) => filter.isEligiblePath(f.path));
  if (candidates.length > limits.maxFiles) {
    throw new PipelineError('TOO_MANY_FILES', `The snapshot contains ${candidates.length} eligible source files; the limit is ${limits.maxFiles}.`);
  }
  const readable = candidates.filter((f) => {
    if (f.size > filter.maxFileBytes) {
      exclude('too_large');
      return false;
    }
    return true;
  });
  const stats = await readBlobStats(
    gitDir,
    readable.map((f) => f.blobSha),
    { timeoutMs: limits.timeoutMs, maxBytes: limits.maxBlobBytes },
  );

  const files: SnapshotFile[] = [];
  for (const f of readable.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    const st = stats.get(f.blobSha);
    if (!st) {
      exclude('unreadable');
      continue;
    }
    if (st.binary) {
      exclude('binary');
      continue;
    }
    if (st.generated) {
      exclude('generated');
      continue;
    }
    if (st.minified || (st.lines > 0 && st.size / st.lines > filter.maxAvgLineLength && st.size > 5_000)) {
      exclude('minified');
      continue;
    }
    if (st.lines === 0) {
      exclude('empty');
      continue;
    }
    const lineageId = capture.pathToId.get(f.path);
    if (lineageId === undefined) {
      exclude('no_lineage');
      continue;
    }
    const lineage = index.lineages[lineageId];
    const neighbours = capture.neighbours.get(lineageId) ?? [];
    if (!lineage.events.some((e) => e.idx <= snapIdx)) {
      exclude('no_history');
      continue;
    }
    files.push({
      path: f.path,
      originPath: lineage.originPath,
      lineageId,
      features: computeFeatures({ lineage, snapIdx, snapTime: snapCommit.time, loc: st.lines, neighbours }),
      neighbours,
    });
  }
  return { files, exclusions, capture };
}

/**
 * Snapshots for offline dataset generation: every `step_days` after `min_history_days`, each with a
 * COMPLETE subsequent horizon (snapshots without a full label window are never produced).
 */
export function selectSnapshotIndexes(commits: CommitMeta[]): number[] {
  if (commits.length === 0) return [];
  const { step_days, min_history_days } = featureSchema.snapshot_sampling;
  const horizon = featureSchema.prediction_horizon_days * DAY;
  const first = Math.min(...commits.map((c) => c.time));
  const head = Math.max(...commits.map((c) => c.time));
  const out: number[] = [];
  for (let t = first + min_history_days * DAY; t + horizon <= head; t += step_days * DAY) {
    const idx = lastCommitAtOrBefore(commits, t);
    if (idx >= 0 && out[out.length - 1] !== idx) out.push(idx);
  }
  return out;
}
