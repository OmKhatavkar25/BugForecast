import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { env } from './config/env';
import { errorHandler, notFoundHandler, requireDatabase } from './middleware/errorHandler';
import { createApiRouter } from './routes';
import { getModel, type ModelRuntime } from './services/prediction/modelRuntime';

export interface AppOptions {
  getModel?: () => Promise<ModelRuntime>;
}

export function createApp(opts: AppOptions = {}): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(
    cors({
      origin: env.CLIENT_URL.split(',').map((s) => s.trim()),
      methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: '50kb' }));
  app.use('/api', requireDatabase, createApiRouter(opts.getModel ?? getModel));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
