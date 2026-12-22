import { DAY, type FileEvent, type Lineage, type Neighbour } from './history';
import { featureSchema, type FeatureVector } from './schema';

export interface ExtractionInput {
  lineage: Lineage;
  /** index of the snapshot commit; events after it are NEVER read */
  snapIdx: number;
  snapTime: number;
  loc: number;
  neighbours: Neighbour[];
}

export function pastEvents(lineage: Lineage, snapIdx: number): FileEvent[] {
  const out: FileEvent[] = [];
  for (const e of lineage.events) {
    if (e.idx > snapIdx) break; // events are stored in commit order
    out.push(e);
  }
  return out;
}

/**
 * Computes the 12 schema features from information that existed at the snapshot only.
 * Windows are measured against the snapshot commit time.
 */
export function computeFeatures(input: ExtractionInput): FeatureVector {
  const { lineage, snapIdx, snapTime, loc, neighbours } = input;
  const { short_days, long_days } = featureSchema.windows;
  const cp = featureSchema.coupling;
  const past = pastEvents(lineage, snapIdx);
  const first = past[0];
  const last = past[past.length - 1];

  let c30 = 0;
  let c90 = 0;
  let added90 = 0;
  let deleted90 = 0;
  let fixes = 0;
  const authors90 = new Set<number>();
  for (const e of past) {
    const age = snapTime - e.time;
    if (age <= short_days * DAY) c30++;
    if (age <= long_days * DAY) {
      c90++;
      added90 += e.added;
      deleted90 += e.deleted;
      authors90.add(e.author);
    }
    if (e.fix) fixes++;
  }

  const coupled = neighbours.filter(
    (n) => n.coCommits >= cp.min_co_commits_feature && n.jaccard >= cp.min_jaccard_feature,
  ).length;

  const days = (secs: number) => Math.max(0, Math.floor(secs / DAY));
  const vec: FeatureVector = {
    lines_of_code: loc,
    file_age_days: first ? days(snapTime - first.time) : 0,
    total_commits: past.length,
    commits_last_30d: c30,
    commits_last_90d: c90,
    lines_added_90d: added90,
    lines_deleted_90d: deleted90,
    code_churn_90d: added90 + deleted90,
    unique_authors_90d: authors90.size,
    previous_bug_fixes: fixes,
    days_since_last_change: last ? days(snapTime - last.time) : 0,
    change_coupling_count: coupled,
  };
  // Emit keys in schema order so downstream consumers never depend on object insertion accidents.
  const ordered: FeatureVector = {};
  for (const f of featureSchema.features) ordered[f.name] = vec[f.name];
  return ordered;
}
