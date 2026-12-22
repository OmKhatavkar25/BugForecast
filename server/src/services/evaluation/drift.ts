import type { ModelMetadata } from '../prediction/modelRuntime';

export interface DriftFeature {
  feature: string;
  psi: number;
  status: 'stable' | 'moderate' | 'significant';
  meanNow: number;
  meanTraining: number;
}

export interface DriftReport {
  overall: 'stable' | 'moderate' | 'significant';
  maxPsi: number;
  features: DriftFeature[];
  note: string;
}

const EPS = 1e-4;
const statusOf = (psi: number): DriftFeature['status'] => (psi < 0.1 ? 'stable' : psi < 0.25 ? 'moderate' : 'significant');

/**
 * Population Stability Index of each feature against the training distribution (decile bins stored in
 * metadata.json). Rule of thumb: < 0.1 stable, 0.1-0.25 moderate, > 0.25 significant shift.
 */
export function computeDrift(rows: Record<string, number>[], meta: Pick<ModelMetadata, 'feature_names' | 'drift_reference'>): DriftReport {
  const features: DriftFeature[] = [];
  for (const name of meta.feature_names) {
    const ref = meta.drift_reference[name];
    if (!ref || rows.length === 0) continue;
    const counts = new Array(ref.edges.length + 1).fill(0);
    let sum = 0;
    for (const r of rows) {
      const x = r[name];
      sum += x;
      let b = 0;
      while (b < ref.edges.length && ref.edges[b] < x) b++; // number of edges strictly below x
      counts[b]++;
    }
    let psi = 0;
    for (let i = 0; i < counts.length; i++) {
      const actual = Math.max(counts[i] / rows.length, EPS);
      const expected = Math.max(ref.expected[i] ?? 0, EPS);
      psi += (actual - expected) * Math.log(actual / expected);
    }
    features.push({ feature: name, psi: Math.round(psi * 1000) / 1000, status: statusOf(psi), meanNow: sum / rows.length, meanTraining: ref.mean });
  }
  const maxPsi = features.reduce((m, f) => Math.max(m, f.psi), 0);
  return {
    overall: statusOf(maxPsi),
    maxPsi,
    features,
    note: 'PSI of the analysed files against the training distribution. A shift does not mean the model is wrong, but its ranking quality on this repository is less certain.',
  };
}
