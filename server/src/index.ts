import { createApp } from './app';
import { connectDb, disconnectDb } from './config/db';
import { env } from './config/env';
import { startWorker, type WorkerHandle } from './jobs/worker';
import { defaultCloneProvider } from './services/git/repository.service';
import { getModel } from './services/prediction/modelRuntime';

async function main() {
  await connectDb(env.MONGODB_URI);
  // Warm the model; the API still starts (503 on analysis routes) when artifacts are missing.
  getModel().then((m) => console.log(`[api] model ${m.meta.model_version} loaded`)).catch((e) => console.warn(`[api] model not loaded: ${e.message}`));

  let worker: WorkerHandle | null = null;
  if (env.EMBEDDED_WORKER) worker = startWorker({ cloneProvider: defaultCloneProvider, getModel });

  const server = createApp().listen(env.PORT, () => {
    console.log(`[api] listening on http://localhost:${env.PORT}  (embedded worker: ${env.EMBEDDED_WORKER})`);
  });

  const shutdown = async (sig: string) => {
    console.log(`[api] ${sig}: shutting down`);
    server.close();
    await worker?.stop();
    await disconnectDb();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((e) => {
  console.error('[api] failed to start:', e instanceof Error ? e.message : e);
  process.exit(1);
});
