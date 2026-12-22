import type { RawCommit } from '../git/parser.service';
import type { FixClassifier } from './fixClassifier';
import type { FileFilter } from './fileFilter';
import { featureSchema } from './schema';

export const DAY = 86_400;

export interface FileEvent {
  /** index of the commit in the chronological first-parent list */
  idx: number;
  time: number;
  added: number;
  deleted: number;
  /** index into HistoryIndex.authors */
  author: number;
  fix: boolean;
}

export interface Lineage {
  id: number;
  /** path at creation (stable identity across runs of the same history) */
  originPath: string;
  events: FileEvent[];
  /** commit index at which the lineage was deleted / left the eligible set */
  deletedIdx: number | null;
}

export interface CommitMeta {
  sha: string;
  time: number;
  subject: string;
  fix: boolean;
}

export interface Neighbour {
  id: number;
  coCommits: number;
  jaccard: number;
}

export interface Capture {
  idx: number;
  pathToId: Map<string, number>;
  /** neighbours with co-commits >= min_co_commits_graph among files present at the capture, strongest first */
  neighbours: Map<number, Neighbour[]>;
}

export interface HistoryIndex {
  commits: CommitMeta[];
  lineages: Lineage[];
  authors: string[];
  captures: Map<number, Capture>;
  /** commit indexes (per lineage id) that touched each commit, used for per-commit file lists */
  commitFiles: number[][];
}

/** Tracks Jaccard change-coupling incrementally so many snapshots can share one forward pass. */
export class CouplingTracker {
  private n = new Map<number, number>();
  private pairs = new Map<number, Map<number, number>>();

  constructor(private readonly maxFiles: number) {}

  add(ids: number[]): void {
    if (ids.length === 0 || ids.length > this.maxFiles) return;
    for (const a of ids) this.n.set(a, (this.n.get(a) ?? 0) + 1);
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        this.bump(ids[i], ids[j]);
        this.bump(ids[j], ids[i]);
      }
    }
  }

  private bump(a: number, b: number): void {
    let m = this.pairs.get(a);
    if (!m) this.pairs.set(a, (m = new Map()));
    m.set(b, (m.get(b) ?? 0) + 1);
  }

  /** Coupling(A,B) = N(A∩B) / N(A∪B); connections with an empty union are omitted. */
  neighboursOf(a: number, present: Set<number>, minCo: number, pathOf: (id: number) => string): Neighbour[] {
    const m = this.pairs.get(a);
    if (!m) return [];
    const out: Neighbour[] = [];
    const na = this.n.get(a) ?? 0;
    for (const [b, co] of m) {
      if (co < minCo || !present.has(b)) continue;
      const union = na + (this.n.get(b) ?? 0) - co;
      if (union <= 0) continue;
      out.push({ id: b, coCommits: co, jaccard: co / union });
    }
    out.sort((x, y) => y.jaccard - x.jaccard || y.coCommits - x.coCommits || pathOf(x.id).localeCompare(pathOf(y.id)));
    return out;
  }
}

export interface ReplayOptions {
  filter: FileFilter;
  classifier: FixClassifier;
  /** commit indexes after which the path->lineage map and coupling neighbours are captured */
  captureAt: number[];
  maxFilesPerCommit?: number;
  minCoGraph?: number;
  maxNeighbours?: number;
}

/**
 * Single chronological pass over the first-parent history that
 *  - assigns each eligible file a rename-aware lineage,
 *  - records one event per commit and lineage,
 *  - tracks deletions (for explicit censoring),
 *  - maintains change-coupling counts and captures the state at requested snapshot commits.
 * Only commits up to a capture index are ever visible in that capture (no future information).
 */
export function replayHistory(commits: RawCommit[], opts: ReplayOptions): HistoryIndex {
  const maxFiles = opts.maxFilesPerCommit ?? featureSchema.coupling.max_files_per_commit;
  const minCoGraph = opts.minCoGraph ?? featureSchema.coupling.min_co_commits_graph;
  const maxNeighbours = opts.maxNeighbours ?? 50;
  const captureSet = new Set(opts.captureAt);

  const lineages: Lineage[] = [];
  const pathToId = new Map<string, number>();
  const authors: string[] = [];
  const authorIdx = new Map<string, number>();
  const tracker = new CouplingTracker(maxFiles);
  const metas: CommitMeta[] = [];
  const commitFiles: number[][] = [];
  const captures = new Map<number, Capture>();

  const authorOf = (key: string): number => {
    let i = authorIdx.get(key);
    if (i === undefined) {
      i = authors.length;
      authors.push(key);
      authorIdx.set(key, i);
    }
    return i;
  };
  const newLineage = (p: string): Lineage => {
    const l: Lineage = { id: lineages.length, originPath: p, events: [], deletedIdx: null };
    lineages.push(l);
    return l;
  };
  const pathOf = (id: number) => lineages[id].originPath;

  for (let idx = 0; idx < commits.length; idx++) {
    const c = commits[idx];
    const fix = opts.classifier.isFix(c.subject, c.body);
    metas.push({ sha: c.sha, time: c.time, subject: c.subject, fix });
    const author = authorOf(c.authorKey);
    const touched = new Map<number, { added: number; deleted: number }>();

    const touch = (l: Lineage, added: number, deleted: number) => {
      const prev = touched.get(l.id);
      if (prev) {
        prev.added += added;
        prev.deleted += deleted;
      } else touched.set(l.id, { added, deleted });
    };

    for (const ch of c.changes) {
      const eligibleNew = opts.filter.isEligiblePath(ch.path);
      if (ch.status === 'D') {
        const id = pathToId.get(ch.path);
        if (id !== undefined) {
          lineages[id].deletedIdx = idx;
          pathToId.delete(ch.path);
        }
      } else if (ch.status === 'R' && ch.oldPath !== undefined) {
        const oldId = pathToId.get(ch.oldPath);
        pathToId.delete(ch.oldPath);
        if (eligibleNew) {
          const l = oldId !== undefined ? lineages[oldId] : newLineage(ch.path);
          pathToId.set(ch.path, l.id);
          touch(l, ch.added, ch.deleted);
        } else if (oldId !== undefined) {
          lineages[oldId].deletedIdx = idx;
        }
      } else if (eligibleNew) {
        // A / M / T
        let id = pathToId.get(ch.path);
        if (id === undefined) {
          const l = newLineage(ch.path);
          pathToId.set(ch.path, l.id);
          id = l.id;
        }
        touch(lineages[id], ch.added, ch.deleted);
      }
    }

    const ids: number[] = [];
    for (const [id, t] of touched) {
      ids.push(id);
      lineages[id].events.push({ idx, time: c.time, added: t.added, deleted: t.deleted, author, fix });
    }
    ids.sort((a, b) => a - b);
    commitFiles.push(ids);
    tracker.add(ids);

    if (captureSet.has(idx)) {
      const present = new Set(pathToId.values());
      const snapshotMap = new Map(pathToId);
      const neighbours = new Map<number, Neighbour[]>();
      for (const id of present) {
        const ns = tracker.neighboursOf(id, present, minCoGraph, pathOf);
        if (ns.length) neighbours.set(id, ns.slice(0, maxNeighbours));
      }
      captures.set(idx, { idx, pathToId: snapshotMap, neighbours });
    }
  }

  return { commits: metas, lineages, authors, captures, commitFiles };
}

/** Index of the last commit whose timestamp is <= t, or -1. */
export function lastCommitAtOrBefore(commits: { time: number }[], t: number): number {
  let best = -1;
  for (let i = 0; i < commits.length; i++) if (commits[i].time <= t) best = i;
  return best;
}
