import path from 'node:path';
import os from 'node:os';
import dotenv from 'dotenv';
import { z } from 'zod';

// Load server/.env first, then a repo-root .env (first value wins; real env vars always win).
dotenv.config({ path: path.resolve(__dirname, '../../.env'), quiet: true } as dotenv.DotenvConfigOptions);
dotenv.config({ path: path.resolve(__dirname, '../../../.env'), quiet: true } as dotenv.DotenvConfigOptions);

const bool = (def: boolean) =>
  z
    .enum(['true', 'false', '1', '0'])
    .default(def ? 'true' : 'false')
    .transform((v) => v === 'true' || v === '1');

const num = (def: number) => z.coerce.number().finite().default(def);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: num(5000),
  MONGODB_URI: z.string().min(1).default('mongodb://127.0.0.1:27017/bugforecast'),
  CLIENT_URL: z.string().min(1).default('http://localhost:5173'),
  EMBEDDED_WORKER: bool(true),

  // Files
  WORKSPACE_DIR: z.string().default(path.join(os.tmpdir(), 'bugforecast-workspaces')),
  MODEL_DIR: z.string().default(path.resolve(__dirname, '../../../ml/artifacts')),
  SCHEMA_PATH: z.string().default(path.resolve(__dirname, '../../../shared/feature-schema.json')),
  DEMO_BUNDLE_PATH: z.string().default(path.resolve(__dirname, '../../../fixtures/demo-shop.bundle')),
  ENABLE_DEMO: bool(true),

  // GitHub (used ONLY by the API process for a metadata pre-check; never passed to git subprocesses)
  GITHUB_TOKEN: z.string().optional(),
  SKIP_GITHUB_API: bool(false),

  // Mining limits
  GIT_CLONE_TIMEOUT_MS: num(180_000),
  GIT_LOG_TIMEOUT_MS: num(120_000),
  MAX_REPO_MB: num(300),
  MAX_COMMITS: num(60_000),
  MAX_LOG_MB: num(256),
  MAX_FILES_PER_SNAPSHOT: num(4_000),
  MAX_SNAPSHOT_MB: num(120),

  // Jobs
  JOB_POLL_MS: num(1_000),
  JOB_STALE_MS: num(120_000),
  JOB_MAX_ATTEMPTS: num(3),

  // Model / ranking
  REVIEW_ALPHA: num(0.8),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${msg}`);
  }
  return parsed.data;
}

export const env: Env = loadEnv();
