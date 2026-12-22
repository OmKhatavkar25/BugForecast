import fs from 'node:fs';
import path from 'node:path';
import * as ort from 'onnxruntime-node';
import { env } from '../../config/env';
import { ApiError, unavailable } from '../../utils/errors';
import { FEATURE_LABELS, FEATURE_NAMES, featureSchema, type FeatureVector } from '../features/schema';

export interface ModelMetadata {
  model_version: string;
  model_type: string;
  feature_schema_version: string;
  feature_names: string[];
  input: { name: string; dtype: string; shape: (number | null)[] };
  outputs: { label: string; probabilities: string };
  positive_class_index: number;
  prediction_horizon_days: number;
  labelling_rules_version: string;
  training_cutoff: string;
  selection_cutoff: string;
  dataset_id: string;
  trained_on: string[];
  cross_project_holdout: string | null;
  preprocessing: { transform: 'log1p'; mean: number[]; scale: number[] };
  linear_model: { coefficients: number[]; intercept: number; C: number; class_weight: string };
  score_semantics: string;
  drift_reference: Record<string, { edges: number[]; expected: number[]; mean: number; std: number }>;
  evaluation_summary_recall_at_20_macro: unknown;
  onnx_sha256: string;
  parity: { tolerance: number; max_abs_diff: number; samples: number };
  created_at: string;
}

export interface Contribution {
  feature: string;
  label: string;
  value: number;
  contribution: number;
}

export interface Explanation {
  intercept: number;
  logit: number;
  contributions: Contribution[];
}

/** Validates one vector: right length, finite, non-negative. Throws with a clear message otherwise. */
export function assertValidVector(v: number[], width: number): void {
  if (!Array.isArray(v) || v.length !== width) {
    throw new ApiError(400, 'INVALID_FEATURES', `Expected ${width} features, received ${Array.isArray(v) ? v.length : 'none'}.`);
  }
  for (let i = 0; i < v.length; i++) {
    if (typeof v[i] !== 'number' || !Number.isFinite(v[i]) || v[i] < 0) {
      throw new ApiError(400, 'INVALID_FEATURES', `Feature #${i} is missing, not finite or negative.`);
    }
  }
}

export class ModelRuntime {
  private constructor(
    public readonly meta: ModelMetadata,
    private readonly session: ort.InferenceSession,
  ) {}

  static async load(dir: string = env.MODEL_DIR): Promise<ModelRuntime> {
    const metaPath = path.join(dir, 'metadata.json');
    const modelPath = path.join(dir, 'model.onnx');
    if (!fs.existsSync(metaPath) || !fs.existsSync(modelPath)) {
      throw unavailable('MODEL_UNAVAILABLE', 'The prediction model (ml/artifacts/model.onnx and metadata.json) is not available. Train and export it first.');
    }
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as ModelMetadata;
    // The runtime must agree with the shared feature schema on version, order and names.
    if (meta.feature_schema_version !== featureSchema.schema_version) {
      throw unavailable('MODEL_SCHEMA_MISMATCH', `Model feature-schema version ${meta.feature_schema_version} != application schema ${featureSchema.schema_version}.`);
    }
    if (meta.feature_names.length !== FEATURE_NAMES.length || meta.feature_names.some((n, i) => n !== FEATURE_NAMES[i])) {
      throw unavailable('MODEL_SCHEMA_MISMATCH', 'Model feature order does not match shared/feature-schema.json.');
    }
    const session = await ort.InferenceSession.create(modelPath);
    if (!session.inputNames.includes(meta.input.name) || !session.outputNames.includes(meta.outputs.probabilities)) {
      throw unavailable('MODEL_SCHEMA_MISMATCH', 'ONNX tensor names do not match metadata.json.');
    }
    return new ModelRuntime(meta, session);
  }

  get width(): number {
    return this.meta.feature_names.length;
  }

  /** Positive-class probabilities for ordered feature vectors (the model's RANKING score). */
  async predict(vectors: number[][]): Promise<number[]> {
    if (vectors.length === 0) return [];
    const d = this.width;
    const flat = new Float32Array(vectors.length * d);
    vectors.forEach((v, r) => {
      assertValidVector(v, d);
      flat.set(v, r * d);
    });
    const tensor = new ort.Tensor('float32', flat, [vectors.length, d]);
    const out = await this.session.run({ [this.meta.input.name]: tensor });
    const probs = out[this.meta.outputs.probabilities];
    const data = probs.data as Float32Array;
    if (!probs.dims || probs.dims.length !== 2 || probs.dims[0] !== vectors.length || data.length !== vectors.length * probs.dims[1]) {
      throw new ApiError(500, 'MODEL_OUTPUT', 'Unexpected ONNX output shape.');
    }
    const width = probs.dims[1];
    const pos = this.meta.positive_class_index;
    const result: number[] = [];
    for (let i = 0; i < vectors.length; i++) result.push(data[i * width + pos]);
    return result;
  }

  /**
   * EXACT linear-model contributions in log-odds space: C_i = w_i * x'_i with x' = (log1p(x) - mean) / scale,
   * and logit = intercept + sum(C_i). These are not SHAP values.
   */
  explain(vector: number[]): Explanation {
    assertValidVector(vector, this.width);
    const { mean, scale } = this.meta.preprocessing;
    const w = this.meta.linear_model.coefficients;
    const contributions: Contribution[] = this.meta.feature_names.map((name, i) => {
      const xPrime = (Math.log1p(vector[i]) - mean[i]) / scale[i];
      return { feature: name, label: FEATURE_LABELS[name] ?? name, value: vector[i], contribution: w[i] * xPrime };
    });
    const intercept = this.meta.linear_model.intercept;
    return { intercept, logit: intercept + contributions.reduce((s, c) => s + c.contribution, 0), contributions };
  }

  explainRecord(f: FeatureVector): Explanation {
    return this.explain(this.meta.feature_names.map((n) => f[n]));
  }
}

let cached: Promise<ModelRuntime> | null = null;
/** Lazily loads (and caches) the model; a failed load is NOT cached so it can recover once artifacts exist. */
export function getModel(): Promise<ModelRuntime> {
  if (!cached) {
    cached = ModelRuntime.load().catch((e) => {
      cached = null;
      throw e;
    });
  }
  return cached;
}
export function resetModelCache(): void {
  cached = null;
}
