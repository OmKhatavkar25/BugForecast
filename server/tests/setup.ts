import os from 'node:os';
import path from 'node:path';

// Runs before any test module (and therefore before config/env.ts is evaluated).
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = process.env.MONGODB_URI_TEST ?? 'mongodb://127.0.0.1:27017/bugforecast_test';
process.env.SKIP_GITHUB_API = 'true';
process.env.EMBEDDED_WORKER = 'false';
process.env.WORKSPACE_DIR = path.join(os.tmpdir(), `bugforecast-test-ws-${process.pid}`);
process.env.JOB_MAX_ATTEMPTS = '2';
