import fs from 'node:fs';
import { env } from '../../config/env';

export interface FeatureDef {
  name: string;
  label: string;
  type: string;
  description: string;
}

export interface FeatureSchema {
  name: string;
  schema_version: string;
  prediction_horizon_days: number;
  windows: { short_days: number; long_days: number };
  model_input_transform: 'log1p' | 'none';
  features: FeatureDef[];
  coupling: {
    max_files_per_commit: number;
    min_co_commits_feature: number;
    min_jaccard_feature: number;
    min_co_commits_graph: number;
    max_neighbours_stored: number;
  };
  labelling: { rules_version: string; description: string; include: string[]; exclude: string[] };
  file_filter: {
    extensions: string[];
    exclude_dir_segments: string[];
    exclude_name_patterns: string[];
    max_file_bytes: number;
    max_avg_line_length: number;
  };
  snapshot_sampling: { step_days: number; min_history_days: number; min_files_per_snapshot: number };
  risk: { top_k_fraction: number; high_fraction: number; medium_fraction: number; score_mapping: string };
}

let cached: FeatureSchema | null = null;

export function loadSchema(schemaPath: string = env.SCHEMA_PATH): FeatureSchema {
  if (cached && schemaPath === env.SCHEMA_PATH) return cached;
  const parsed = JSON.parse(fs.readFileSync(schemaPath, 'utf8')) as FeatureSchema;
  if (!Array.isArray(parsed.features) || parsed.features.length === 0) {
    throw new Error('feature-schema.json has no features');
  }
  if (schemaPath === env.SCHEMA_PATH) cached = parsed;
  return parsed;
}

export const featureSchema = loadSchema();
export const FEATURE_NAMES: string[] = featureSchema.features.map((f) => f.name);
export const FEATURE_LABELS: Record<string, string> = Object.fromEntries(
  featureSchema.features.map((f) => [f.name, f.label]),
);

export type FeatureVector = Record<string, number>;

/** Convert a feature record into the strictly ordered numeric array the model expects. */
export function toOrderedVector(f: FeatureVector, names: string[] = FEATURE_NAMES): number[] {
  return names.map((n) => {
    const v = f[n];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new Error(`Feature "${n}" is missing or not a finite number`);
    }
    return v;
  });
}
