import os from 'node:os';
import type { Types } from 'mongoose';
import { env } from '../config/env';
import { Analysis } from '../models/Analysis';
import { Job, ACTIVE_JOB_STATES, type JobDoc } from '../models/Job';
import { JobCancelled, runAnalysisJob, runRevealJob, type ActiveStatus, type PipelineDeps } from '../services/analysis/analysisPipeline';
import { PipelineError, sanitizeMessage } from '../utils/errors';

export const WORKER_ID = `${os.hostname()}-${process.pid}`;

/** Errors worth retrying (network / process hiccups); everything else is a deterministic failure. */
const TRANSIENT_CODES = new Set(['GIT_TIMEOUT', 'GIT_FAILED', 'GIT_UNAVAILABLE', 'INTERNAL']);

export async function enqueueJob(args: { analysisId: Types.ObjectId; repositoryId: Types.ObjectId; type: 'repository-analysis' | 'reveal' }) {
  return Job.create({ ...args, status: 'queued', progress: 0, currentStage: 'queued', maxAttempts: env.JOB_MAX_ATTEMPTS });
}

/** Atomically claims the oldest queued job (safe even with several workers). */
export async function claimNextJob(workerId: string = WORKER_ID): Promise<JobDoc | null> {
  const now = new Date();
  return Job.findOneAndUpdate(
    { status: 'queued' },
    {
      $set: { status: 'cloning', currentStage: 'Starting', progress: 2, lockedBy: workerId, heartbeatAt: now, startedAt: now, error: null },
      $inc: { attempts: 1 },
    },
    { sort: { createdAt: 1 }, returnDocument: 'after' },
  ).lean<JobDoc>();
}

export async function reportProgress(jobId: Types.ObjectId, workerId: string, status: ActiveStatus, progress: number, stage: string): Promise<void> {
  await Job.updateOne({ _id: jobId, lockedBy: workerId }, { $set: { status, progress, currentStage: stage, heartbeatAt: new Date() } });
}

/**
 * Restart recovery. Jobs left in an active state by a crashed/restarted worker go back to the queue
 * (bounded by maxAttempts) or fail with a clear error. `all: true` is used at worker boot (single-worker MVP).
 */
export async function recoverInterruptedJobs(opts: { all?: boolean; staleMs?: number } = {}): Promise<number> {
  const filter: Record<string, unknown> = { status: { $in: ACTIVE_JOB_STATES } };
  if (!opts.all) filter.heartbeatAt = { $lt: new Date(Date.now() - (opts.staleMs ?? env.JOB_STALE_MS)) };
  const stuck = await Job.find(filter).lean<JobDoc[]>();
  for (const j of stuck) {
    if (j.attempts < j.maxAttempts) {
      await Job.updateOne({ _id: j._id, status: j.status }, { $set: { status: 'queued', progress: 0, currentStage: 'Re-queued after interruption', lockedBy: null, heartbeatAt: null } });
    } else {
      await failJob(j, 'WORKER_INTERRUPTED', 'The worker was interrupted too many times while processing this job.');
    }
  }
  return stuck.length;
}

async function failJob(job: Pick<JobDoc, '_id' | 'analysisId' | 'type'>, code: string, message: string): Promise<void> {
  const error = { code, message: sanitizeMessage(message) };
  await Job.updateOne({ _id: job._id }, { $set: { status: 'failed', error, finishedAt: new Date(), currentStage: 'Failed', lockedBy: null } });
  if (job.type === 'repository-analysis') {
    // A failed analysis keeps NO partial results visible: it is marked failed and never "completed".
    await Analysis.updateOne({ _id: job.analysisId, status: { $ne: 'completed' } }, { $set: { status: 'failed', error } });
  }
}

/** Claims and processes one job. Resolves true when a job was handled. */
export async function processNextJob(deps: PipelineDeps, workerId: string = WORKER_ID): Promise<boolean> {
  const job = await claimNextJob(workerId);
  if (!job) return false;

  const heartbeat = setInterval(() => {
    Job.updateOne({ _id: job._id, lockedBy: workerId }, { $set: { heartbeatAt: new Date() } }).catch(() => undefined);
  }, 10_000);
  heartbeat.unref();

  try {
    if (job.type === 'repository-analysis') {
      await Analysis.updateOne({ _id: job.analysisId, status: { $in: ['queued', 'failed'] } }, { $set: { status: 'running', error: { code: null, message: null } } });
    }
    const ctx = { report: (s: ActiveStatus, p: number, stage: string) => reportProgress(job._id, workerId, s, p, stage) };
    if (job.type === 'repository-analysis') await runAnalysisJob(job, deps, ctx);
    else await runRevealJob(job, deps, ctx);
    await Job.updateOne({ _id: job._id }, { $set: { status: 'completed', progress: 100, currentStage: 'Completed', finishedAt: new Date(), lockedBy: null, error: null } });
  } catch (e) {
    if (e instanceof JobCancelled) {
      await Job.deleteOne({ _id: job._id }); // analysis/repository was removed while running
      return true;
    }
    const code = e instanceof PipelineError ? e.code : 'INTERNAL';
    const message = e instanceof PipelineError ? e.message : 'The analysis failed unexpectedly. Check the server logs.';
    if (!(e instanceof PipelineError)) console.error(`[worker] job ${job._id} crashed:`, e);
    if (TRANSIENT_CODES.has(code) && job.attempts < job.maxAttempts) {
      await Job.updateOne({ _id: job._id }, { $set: { status: 'queued', progress: 0, currentStage: `Retrying after ${code}`, lockedBy: null, heartbeatAt: null } });
    } else {
      await failJob(job, code, message);
    }
  } finally {
    clearInterval(heartbeat);
  }
  return true;
}
