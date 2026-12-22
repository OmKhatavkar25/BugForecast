/**
 * Offline dataset generation. Uses EXACTLY the same Node.js feature extraction as the live API
 * (history replay + snapshot builder + labels); Python only consumes the resulting CSV.
 *
 *   npm run export:dataset -- [--repos ../ml/data/repositories.json] [--out ../ml/data] [--only owner/name]
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';
import { rng } from '../dev/fastImport';
import { fileFilter } from '../services/features/fileFilter';
import { fixClassifier } from '../services/features/fixClassifier';
import { DAY, replayHistory } from '../services/features/history';
import { labelLineage } from '../services/features/labels';
import { FEATURE_NAMES, featureSchema } from '../services/features/schema';
import { buildSnapshotFiles, defaultBuildLimits, selectSnapshotIndexes } from '../services/features/snapshotBuilder';
import { defaultHistoryLimits, readDefaultBranch, readHistory, resolveHead } from '../services/git/history.service';
import { defaultCloneProvider, removeDir } from '../services/git/repository.service';

interface RepoSpec {
  owner: string;
  name: string;
  domain?: string;
  pin_sha?: string | null;
  role?: string;
}

function arg(name: string, def: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

const csvEscape = (v: string | number) => {
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

async function main() {
  const reposFile = path.resolve(arg('repos', path.resolve(__dirname, '../../../ml/data/repositories.json')));
  const outDir = path.resolve(arg('out', path.resolve(__dirname, '../../../ml/data')));
  const only = arg('only', '');
  const cacheDir = path.join(env.WORKSPACE_DIR, 'dataset-cache');
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });

  const specs: RepoSpec[] = (JSON.parse(fs.readFileSync(reposFile, 'utf8')) as { repositories: RepoSpec[] }).repositories;
  const header = ['repository', 'snapshot_sha', 'snapshot_date', 'file_path', 'origin_path', ...FEATURE_NAMES, 'label', 'future_fix_commits'];
  const rows: string[] = [header.join(',')];
  const audit: string[] = ['repository,sha,matched_fix_rule,subject'];
  const perRepo: Record<string, unknown>[] = [];
  const totalExclusions: Record<string, number> = {};
  const horizon = featureSchema.prediction_horizon_days * DAY;

  for (const spec of specs) {
    const key = `${spec.owner}/${spec.name}`;
    if (only && only !== key) continue;
    const t0 = Date.now();
    const gitDir = path.join(cacheDir, `${spec.owner}__${spec.name}.git`);
    try {
      if (!fs.existsSync(path.join(gitDir, 'HEAD'))) {
        console.log(`[${key}] cloning...`);
        removeDir(gitDir);
        await defaultCloneProvider({ url: `https://github.com/${key}`, source: 'github', owner: spec.owner, name: spec.name }, gitDir);
      } else {
        console.log(`[${key}] using cached clone`);
      }
      const ref = spec.pin_sha ?? 'HEAD';
      const headSha = await resolveHead(gitDir, 20_000, ref);
      const limits = { ...defaultHistoryLimits(), timeoutMs: 600_000 };
      const commits = await readHistory(gitDir, limits, ref);
      const snapIdxs = selectSnapshotIndexes(commits.map((c) => ({ sha: c.sha, time: c.time, subject: c.subject, fix: false })));
      const index = replayHistory(commits, { filter: fileFilter, classifier: fixClassifier, captureAt: snapIdxs });
      const exclusions: Record<string, number> = {};
      let nRows = 0;
      let nPos = 0;
      let nSnap = 0;
      for (const idx of snapIdxs) {
        const build = await buildSnapshotFiles(gitDir, index, idx, { ...defaultBuildLimits(), timeoutMs: 300_000 });
        for (const [k, v] of Object.entries(build.exclusions)) exclusions[k] = (exclusions[k] ?? 0) + v;
        if (build.files.length < featureSchema.snapshot_sampling.min_files_per_snapshot) {
          exclusions.snapshot_too_few_files = (exclusions.snapshot_too_few_files ?? 0) + 1;
          continue;
        }
        const snap = index.commits[idx];
        const windowEnd = snap.time + horizon;
        const seen = new Set<string>();
        const snapRows: string[] = [];
        for (const f of build.files) {
          if (seen.has(f.originPath)) {
            exclusions.ambiguous_duplicate_identity = (exclusions.ambiguous_duplicate_identity ?? 0) + 1;
            continue;
          }
          seen.add(f.originPath);
          const out = labelLineage(index.lineages[f.lineageId], index.commits, idx, windowEnd);
          if (out.label === null) {
            exclusions.censored_deleted_in_window = (exclusions.censored_deleted_in_window ?? 0) + 1;
            continue;
          }
          snapRows.push(
            [
              key, snap.sha, new Date(snap.time * 1000).toISOString(), f.path, f.originPath,
              ...FEATURE_NAMES.map((n) => f.features[n]), out.label, out.fixCommits.length,
            ].map(csvEscape).join(','),
          );
          nPos += out.label;
        }
        if (snapRows.length < featureSchema.snapshot_sampling.min_files_per_snapshot) {
          exclusions.snapshot_too_few_files = (exclusions.snapshot_too_few_files ?? 0) + 1;
          continue;
        }
        rows.push(...snapRows);
        nRows += snapRows.length;
        nSnap++;
      }

      // Label audit sample (seeded) for manual inspection of matched / unmatched commits.
      const rand = rng(7);
      const matched = index.commits.filter((c) => c.fix);
      const unmatched = index.commits.filter((c) => !c.fix);
      const pick = <T,>(arr: T[], n: number) => arr.map((x) => [rand(), x] as const).sort((a, b) => a[0] - b[0]).slice(0, n).map((x) => x[1]);
      for (const c of pick(matched, 25)) audit.push([key, c.sha.slice(0, 10), 1, c.subject].map(csvEscape).join(','));
      for (const c of pick(unmatched, 25)) audit.push([key, c.sha.slice(0, 10), 0, c.subject].map(csvEscape).join(','));

      for (const [k, v] of Object.entries(exclusions)) totalExclusions[k] = (totalExclusions[k] ?? 0) + v;
      perRepo.push({
        repository: key,
        domain: spec.domain ?? null,
        role: spec.role ?? 'train',
        head_sha: headSha,
        default_branch: await readDefaultBranch(gitDir),
        first_commit: new Date(commits[0].time * 1000).toISOString(),
        last_commit: new Date(Math.max(...commits.map((c) => c.time)) * 1000).toISOString(),
        first_parent_commits: commits.length,
        fix_labelled_commits: matched.length,
        fix_commit_rate: +(matched.length / commits.length).toFixed(4),
        snapshots: nSnap,
        rows: nRows,
        positives: nPos,
        positive_rate: nRows ? +(nPos / nRows).toFixed(4) : 0,
        exclusions,
        seconds: Math.round((Date.now() - t0) / 1000),
      });
      console.log(`[${key}] commits=${commits.length} snapshots=${nSnap} rows=${nRows} positive_rate=${nRows ? (nPos / nRows).toFixed(3) : 0} (${Math.round((Date.now() - t0) / 1000)}s)`);
    } catch (e) {
      console.error(`[${key}] FAILED: ${(e as Error).message}`);
      perRepo.push({ repository: key, error: (e as Error).message });
    }
  }

  const csv = rows.join('\n') + '\n';
  const csvPath = path.join(outDir, 'dataset.csv');
  if (!only) {
    fs.writeFileSync(csvPath, csv);
    fs.writeFileSync(path.join(outDir, 'label_audit.csv'), audit.join('\n') + '\n');
  } else {
    fs.writeFileSync(path.join(outDir, `dataset.${only.replace('/', '__')}.csv`), csv);
  }
  const meta = {
    dataset_id: crypto.createHash('sha256').update(csv).digest('hex').slice(0, 16),
    created_at: new Date().toISOString(),
    feature_schema_version: featureSchema.schema_version,
    labelling_rules_version: featureSchema.labelling.rules_version,
    prediction_horizon_days: featureSchema.prediction_horizon_days,
    snapshot_sampling: featureSchema.snapshot_sampling,
    feature_names: FEATURE_NAMES,
    rows: rows.length - 1,
    exclusions_total: totalExclusions,
    repositories: perRepo,
    notes: [
      'Labels are a commit-message PROXY for bug-fix activity, not confirmed defects.',
      'Files deleted inside the label window without a fix are censored and excluded (never labelled negative).',
      'Every snapshot has a complete subsequent horizon; features use history up to the snapshot commit only.',
    ],
  };
  if (!only) fs.writeFileSync(path.join(outDir, 'dataset_meta.json'), JSON.stringify(meta, null, 2) + '\n');
  console.log(`\nWrote ${rows.length - 1} rows (dataset_id ${meta.dataset_id}).`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
