/**
 * Generates fixtures/demo-shop.bundle: a deterministic SYNTHETIC repository ("synthetic-shop") with ~2.5 years of
 * history so the whole workflow (analysis, replay, reveal, graph) works offline.
 *
 * The history is generated with a seeded random generator: some files are "hot" (changed more, fixed more) and
 * module clusters change together. It is NOT real project history, so results on it must never be read as
 * evidence of model quality.
 *
 *   npm run make:demo
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildRepo, createBundle, rng, type CommitSpec } from '../dev/fastImport';

const DAY = 86_400;
const START = Date.UTC(2023, 0, 2) / 1000;
const DAYS = 900;

interface F { path: string; hot: number; module: string }

const MODULES: Record<string, string[]> = {
  auth: ['login', 'session', 'tokens', 'permissions'],
  payments: ['checkout', 'invoice', 'refunds', 'gateway'],
  orders: ['cart', 'order', 'shipping', 'tracking'],
  catalog: ['products', 'search', 'pricing', 'inventory'],
  core: ['database', 'config', 'logger', 'utils', 'cache'],
  api: ['router', 'middleware', 'validation', 'errors'],
};

function main() {
  const rand = rng(20230102);
  const pick = <T,>(arr: T[]) => arr[Math.floor(rand() * arr.length)];
  const files: F[] = [];
  for (const [mod, names] of Object.entries(MODULES)) {
    for (const n of names) {
      const hotModule = mod === 'payments' || mod === 'auth' ? 1.6 : 1;
      files.push({ path: `src/${mod}/${n}.js`, module: mod, hot: Math.max(0.15, (rand() ** 1.7) * 3 * hotModule) });
    }
  }
  const content = new Map<string, string[]>();
  let counter = 0;
  const newLine = (f: F) => `const ${f.path.split('/').pop()!.replace('.js', '')}_${counter++} = (x) => x + ${Math.floor(rand() * 1000)};`;
  const authors = ['ana@shop.example', 'ben@shop.example', 'chloe@shop.example', 'dev@shop.example', 'eli@shop.example'];
  const specs: CommitSpec[] = [];

  const write = (f: F) => content.get(f.path)!.join('\n') + '\n';
  // initial import
  const init: CommitSpec = { time: START, authorEmail: authors[0], message: 'initial import', ops: [] };
  for (const f of files) {
    const n = 25 + Math.floor(rand() * 90 * (0.5 + f.hot));
    content.set(f.path, Array.from({ length: n }, () => newLine(f)));
    init.ops.push({ op: 'M', path: f.path, content: write(f) });
  }
  init.ops.push({ op: 'M', path: 'README.md', content: '# synthetic-shop\n\nGenerated demo repository.\n' });
  specs.push(init);

  const weights = files.map((f) => f.hot);
  const total = weights.reduce((a, b) => a + b, 0);
  const pickWeighted = () => {
    let r = rand() * total;
    for (let i = 0; i < files.length; i++) {
      r -= weights[i];
      if (r <= 0) return files[i];
    }
    return files[files.length - 1];
  };

  const FEATURE_WORDS = ['retry logic', 'pagination', 'currency support', 'audit trail', 'rate limiting', 'caching', 'webhook', 'export', 'bulk update', 'filters', 'coupon', 'locale'];
  const FIX_WORDS = ['null reference', 'off-by-one error', 'race condition', 'rounding error', 'timeout handling', 'wrong status code', 'missing validation', 'stale cache entry', 'duplicate event'];
  let t = START;
  for (let d = 1; d <= DAYS; d++) {
    t = START + d * DAY;
    if (new Date(t * 1000).getUTCDay() === 0 && rand() < 0.7) continue; // quiet Sundays
    const commitsToday = rand() < 0.35 ? 0 : rand() < 0.7 ? 1 : 2;
    for (let c = 0; c < commitsToday; c++) {
      const primary = pickWeighted();
      const cluster = rand() < 0.4 ? files.filter((f) => f.module === primary.module && f !== primary) : [];
      const touched = [primary, ...(cluster.length ? [pick(cluster)] : [])];
      // hot files are fixed more often: P(fix) grows with the file's hotness
      const isFix = rand() < Math.min(0.55, 0.08 + primary.hot * 0.11);
      const time = t + Math.floor(rand() * 40_000);
      const ops: CommitSpec['ops'] = [];
      for (const f of touched) {
        const lines = content.get(f.path)!;
        const edits = isFix ? 1 + Math.floor(rand() * 4) : 2 + Math.floor(rand() * 14);
        for (let e = 0; e < edits; e++) {
          const r = rand();
          if (r < 0.45 || lines.length < 15) lines.push(newLine(f));
          else if (r < 0.85) lines[Math.floor(rand() * lines.length)] = newLine(f);
          else lines.splice(Math.floor(rand() * lines.length), 1);
        }
        ops.push({ op: 'M', path: f.path, content: write(f) });
      }
      const name = primary.path.split('/').pop()!.replace('.js', '');
      let message: string;
      if (isFix) message = pick([`Fix ${pick(FIX_WORDS)} in ${name}`, `fix(${primary.module}): ${pick(FIX_WORDS)}`, `Bugfix: ${pick(FIX_WORDS)} (${name})`]);
      else message = pick([`feat(${primary.module}): add ${pick(FEATURE_WORDS)}`, `refactor ${name}`, `chore: tidy ${name}`, `Add ${pick(FEATURE_WORDS)} to ${name}`]);
      specs.push({ time, authorEmail: pick(authors), message, ops });
    }
    // documentation noise: "Fix typo" commits touch only README.md and are NOT counted as fixes by the label rules
    if (d % 53 === 0) {
      specs.push({ time: t + 50_000, authorEmail: pick(authors), message: 'Fix typo in README', ops: [{ op: 'M', path: 'README.md', content: `# synthetic-shop\n\nGenerated demo repository. (edit ${d})\n` }] });
    }
  }
  specs.sort((a, b) => a.time - b.time);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-demo-'));
  const repoDir = path.join(tmp, 'demo.git');
  const out = path.resolve(__dirname, '../../../fixtures/demo-shop.bundle');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  buildRepo(repoDir, specs)
    .then(() => createBundle(repoDir, out))
    .then(() => {
      console.log(`wrote ${out} (${(fs.statSync(out).size / 1024).toFixed(0)} KB, ${specs.length} commits)`);
    })
    .finally(() => fs.rmSync(tmp, { recursive: true, force: true }))
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}

main();
