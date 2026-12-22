import { featureSchema } from '../features/schema';

export type RiskLevel = 'high' | 'medium' | 'low';

export const cmpPath = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Size of the "top 20%" budget: ceil(0.2 * n) (at least 1 for a non-empty set). */
export function topKCount(n: number, fraction: number = featureSchema.risk.top_k_fraction): number {
  return n === 0 ? 0 : Math.max(1, Math.ceil(fraction * n));
}

/** Deterministic ordering: score descending, ties broken by ascending path. Returns indexes (best first). */
export function orderBy<T>(items: T[], score: (t: T) => number, path: (t: T) => string): number[] {
  return items
    .map((_, i) => i)
    .sort((a, b) => score(items[b]) - score(items[a]) || cmpPath(path(items[a]), path(items[b])));
}

/** 1-based ranks, aligned with the input order. */
export function ranks<T>(items: T[], score: (t: T) => number, path: (t: T) => string): number[] {
  const order = orderBy(items, score, path);
  const out = new Array<number>(items.length);
  order.forEach((idx, pos) => (out[idx] = pos + 1));
  return out;
}

/** High = top 20 %, Medium = next 30 %, Low = remaining 50 % (of the analysis' files). */
export function riskLevelForRank(rank: number, n: number): RiskLevel {
  const high = Math.ceil(featureSchema.risk.high_fraction * n);
  const mediumEnd = Math.ceil((featureSchema.risk.high_fraction + featureSchema.risk.medium_fraction) * n);
  if (rank <= high) return 'high';
  if (rank <= mediumEnd) return 'medium';
  return 'low';
}

/** Relative percentile mapping: rank 1 -> 100, last rank -> 0 (single file -> 100). NOT a probability. */
export function riskScoreForRank(rank: number, n: number): number {
  if (n <= 1) return 100;
  return Math.round((100 * (n - rank)) / (n - 1));
}
