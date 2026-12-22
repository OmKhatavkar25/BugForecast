import fs from 'node:fs';
import { env } from '../config/env';
import type { PipelineDeps } from '../services/analysis/analysisPipeline';
import { processNextJob, recoverInterruptedJobs, WORKER_ID } from './queue';

export interface WorkerHandle {
  stop(): Promise<void>;
}

/**
 * Single MongoDB-backed worker (MVP): polls for queued jobs, processes one at a time, recovers jobs that
 * a previous incarnation left in an active state, and re-queues jobs whose heartbeat went stale.
 */
export function startWorker(deps: PipelineDeps): WorkerHandle {
  let stopped = false;
  let current: Promise<void> = Promise.resolve();
  let timer: NodeJS.Timeout | null = null;
  let lastSweep = 0;

  fs.mkdirSync(env.WORKSPACE_DIR, { recursive: true });

  const tick = async () => {
    if (stopped) return;
    let handled = false;
    try {
      if (Date.now() - lastSweep > 30_000) {
        lastSweep = Date.now();
        const n = await recoverInterruptedJobs({ staleMs: env.JOB_STALE_MS });
        if (n) console.log(`[worker] recovered ${n} stale job(s)`);
      }
      handled = await processNextJob(deps);
    } catch (e) {
      console.error('[worker] tick failed:', e instanceof Error ? e.message : e);
    }
    if (!stopped) timer = setTimeout(() => void (current = tick()), handled ? 0 : env.JOB_POLL_MS);
  };

  void (async () => {
    try {
      const n = await recoverInterruptedJobs({ all: true });
      if (n) console.log(`[worker ${WORKER_ID}] restart recovery: ${n} interrupted job(s) re-queued or failed`);
    } catch (e) {
      console.error('[worker] boot recovery failed:', e instanceof Error ? e.message : e);
    }
    current = tick();
  })();

  return {
    async stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      await current;
    },
  };
}
