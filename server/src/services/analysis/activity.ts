import { DAY, type CommitMeta, type Lineage } from '../features/history';
import { pastEvents } from '../features/featureExtractor';

export interface CommitView {
  sha: string;
  date: Date;
  subject: string;
  added: number;
  deleted: number;
  fix: boolean;
}

export interface FileActivity {
  recentCommits: CommitView[];
  previousFixes: CommitView[];
  monthly: { start: string; commits: number; churn: number; fixes: number }[];
}

const view = (commits: CommitMeta[], e: { idx: number; added: number; deleted: number; fix: boolean }): CommitView => ({
  sha: commits[e.idx].sha.slice(0, 10),
  date: new Date(commits[e.idx].time * 1000),
  subject: commits[e.idx].subject.slice(0, 160),
  added: e.added,
  deleted: e.deleted,
  fix: e.fix,
});

/** Measured activity of a file before the snapshot: recent commits, earlier fix commits and 12 x 30-day buckets. */
export function buildActivity(lineage: Lineage, commits: CommitMeta[], snapIdx: number, snapTime: number): FileActivity {
  const past = pastEvents(lineage, snapIdx);
  const recent = past.filter((e) => snapTime - e.time <= 90 * DAY).slice(-8).reverse();
  const fixes = past.filter((e) => e.fix).slice(-8).reverse();
  const monthly: FileActivity['monthly'] = [];
  for (let b = 0; b < 12; b++) {
    const end = snapTime - (11 - b) * 30 * DAY;
    const start = end - 30 * DAY;
    let c = 0;
    let churn = 0;
    let f = 0;
    for (const e of past) {
      if (e.time > start && e.time <= end) {
        c++;
        churn += e.added + e.deleted;
        if (e.fix) f++;
      }
    }
    monthly.push({ start: new Date(start * 1000).toISOString().slice(0, 10), commits: c, churn, fixes: f });
  }
  return { recentCommits: recent.map((e) => view(commits, e)), previousFixes: fixes.map((e) => view(commits, e)), monthly };
}
