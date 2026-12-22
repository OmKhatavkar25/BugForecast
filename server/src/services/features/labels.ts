import type { CommitMeta, Lineage } from './history';

export interface FixCommitRef {
  sha: string;
  time: number;
  subject: string;
}

export interface Outcome {
  /** 1 = at least one qualifying fix-related change in the window; 0 = none; null = censored */
  label: 0 | 1 | null;
  fixCommits: FixCommitRef[];
  censoredReason: 'deleted_in_window' | null;
}

/**
 * Looks at the window (snapshot, snapshot + horizon] SOLELY to build the label.
 * A file that disappears inside the window without a fix is censored (unobservable), never
 * silently labelled negative.
 */
export function labelLineage(
  lineage: Lineage,
  commits: CommitMeta[],
  snapIdx: number,
  windowEndTime: number,
): Outcome {
  const fixCommits: FixCommitRef[] = [];
  for (const e of lineage.events) {
    if (e.idx <= snapIdx) continue;
    if (e.time > windowEndTime) continue;
    if (!e.fix) continue;
    const c = commits[e.idx];
    fixCommits.push({ sha: c.sha, time: c.time, subject: c.subject });
  }
  if (fixCommits.length > 0) return { label: 1, fixCommits, censoredReason: null };

  if (lineage.deletedIdx !== null && lineage.deletedIdx > snapIdx && commits[lineage.deletedIdx].time <= windowEndTime) {
    return { label: null, fixCommits: [], censoredReason: 'deleted_in_window' };
  }
  return { label: 0, fixCommits: [], censoredReason: null };
}
