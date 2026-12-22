/** Stand-alone analysis worker (used by the `worker` container; same image as the API). */
import { connectDb, disconnectDb } from './config/db';
import { env } from './config/env';
import { startWorker } from './jobs/worker';
import { defaultCloneProvider } from './services/git/repository.service';
import { getModel } from './services/prediction/modelRuntime';

async function main() {
  await connectDb(env.MONGODB_URI);
  const handle = startWorker({ cloneProvider: defaultCloneProvider, getModel });
  console.log('[worker] started; polling MongoDB for jobs');
  const shutdown = async (sig: string) => {
    console.log(`[worker] ${sig}: stopping after the current job`);
    await handle.stop();
    await disconnectDb();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((e) => {
  console.error('[worker] failed to start:', e instanceof Error ? e.message : e);
  process.exit(1);
});
