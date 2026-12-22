import { PipelineError } from '../../utils/errors';
import { DAY } from '../features/history';

export const MIN_LIVE_HISTORY_DAYS = 30;

export interface SnapshotChoice {
  idx: number;
  snapshotTime: number;
  headTime: number;
  firstTime: number;
  /** the full prediction horizon after the snapshot has elapsed within the available history */
  windowComplete: boolean;
}

/**
 * Chooses the snapshot commit.
 *  - latest:     the last first-parent commit (no outcome window exists yet)
 *  - historical: the last commit on or before the END of the requested UTC day; the whole
 *                subsequent horizon must already be inside the repository history.
 */
export function resolveSnapshot(
  commits: { time: number }[],
  opts: { mode: 'latest' | 'historical'; date?: Date | null; horizonDays: number },
): SnapshotChoice {
  if (commits.length === 0) throw new PipelineError('EMPTY_REPOSITORY', 'The repository has no commits.');
  const times = commits.map((c) => c.time);
  const firstTime = Math.min(...times);
  const headTime = Math.max(...times);

  let idx = commits.length - 1;
  if (opts.mode === 'historical') {
    if (!opts.date) throw new PipelineError('INVALID_SNAPSHOT', 'A snapshot date is required for historical analysis.');
    const cutoff = Math.floor(opts.date.getTime() / 1000) + DAY - 1; // end of that UTC day
    if (cutoff + opts.horizonDays * DAY > headTime) {
      const lastValid = new Date((headTime - opts.horizonDays * DAY) * 1000).toISOString().slice(0, 10);
      throw new PipelineError('INCOMPLETE_WINDOW', `Historical replay needs a complete ${opts.horizonDays}-day window after the snapshot date. The latest valid snapshot date for this repository is ${lastValid}.`);
    }
    idx = -1;
    for (let i = 0; i < commits.length; i++) if (commits[i].time <= cutoff) idx = i;
    if (idx < 0) {
      throw new PipelineError('NO_HISTORY_BEFORE_DATE', `The repository has no commits on or before ${opts.date.toISOString().slice(0, 10)} (first commit: ${new Date(firstTime * 1000).toISOString().slice(0, 10)}).`);
    }
  }
  const snapshotTime = commits[idx].time;
  if (snapshotTime - firstTime < MIN_LIVE_HISTORY_DAYS * DAY && commits.length > 1 && opts.mode === 'historical') {
    throw new PipelineError('INSUFFICIENT_HISTORY', `Only ${Math.floor((snapshotTime - firstTime) / DAY)} days of history exist before that snapshot; at least ${MIN_LIVE_HISTORY_DAYS} are required.`);
  }
  const windowComplete = snapshotTime + opts.horizonDays * DAY <= headTime;
  if (opts.mode === 'historical' && !windowComplete) {
    const lastValid = new Date((headTime - opts.horizonDays * DAY) * 1000).toISOString().slice(0, 10);
    throw new PipelineError('INCOMPLETE_WINDOW', `Historical replay needs a complete ${opts.horizonDays}-day window after the snapshot. The latest valid snapshot date for this repository is ${lastValid}.`);
  }
  return { idx, snapshotTime, headTime, firstTime, windowComplete };
}

export interface Integrity {
  kind: 'held-out-repository' | 'unseen-repository' | 'after-selection-cutoff' | 'used-for-model-selection' | 'in-training-data';
  trustworthy: boolean;
  note: string;
}

/**
 * Honest-replay disclosure. A replay is only an unseen prediction when the model could not have been
 * trained or selected on outcomes from the replayed period (or from that repository at all).
 */
export function classifyReplayIntegrity(
  meta: { trained_on: string[]; cross_project_holdout: string | null; training_cutoff: string; selection_cutoff: string },
  repoKey: string,
  snapshotTime: number,
): Integrity {
  const snap = new Date(snapshotTime * 1000).toISOString().slice(0, 10);
  if (meta.cross_project_holdout && meta.cross_project_holdout.toLowerCase() === repoKey) {
    return { kind: 'held-out-repository', trustworthy: true, note: `${repoKey} was held out from model training and selection entirely: this is a true cross-project prediction.` };
  }
  if (!meta.trained_on.map((r) => r.toLowerCase()).includes(repoKey)) {
    return { kind: 'unseen-repository', trustworthy: true, note: `${repoKey} was not part of the training data: this is a cross-project prediction.` };
  }
  if (snap >= meta.selection_cutoff) {
    return { kind: 'after-selection-cutoff', trustworthy: true, note: `The model's training and selection labels end before ${meta.selection_cutoff}; this snapshot (${snap}) is later, so outcomes were unseen.` };
  }
  if (snap >= meta.training_cutoff) {
    return { kind: 'used-for-model-selection', trustworthy: false, note: `${repoKey} outcomes between ${meta.training_cutoff} and ${meta.selection_cutoff} were used to choose model hyper-parameters. Treat this replay as optimistic, not as an unseen prediction.` };
  }
  return { kind: 'in-training-data', trustworthy: false, note: `${repoKey} before ${meta.training_cutoff} was part of the training data. This is a training replay, NOT an unseen prediction: use it to explore the workflow, not to judge accuracy.` };
}
