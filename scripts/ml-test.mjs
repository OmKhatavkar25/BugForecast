// Runs the Pytest suite with the project's virtual environment on any OS:  npm run test:ml
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const candidates = [join(root, 'ml', '.venv', 'Scripts', 'python.exe'), join(root, 'ml', '.venv', 'bin', 'python')];
const python = candidates.find(existsSync) ?? 'python';
const res = spawnSync(python, ['-m', 'pytest', join(root, 'ml', 'tests'), '-q'], { stdio: 'inherit' });
process.exit(res.status ?? 1);
