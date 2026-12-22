import { cmpPath, topKCount } from './ranking';

export interface RankItem {
  path: string;
  score: number;
  label: 0 | 1;
}

export interface RankingMetrics {
  candidates: number;
  positives: number;
  topK: number;
  hits: number;
  recallAt20: number | null;
  precisionAt20: number | null;
  f1At20: number | null;
  rocAuc: number | null;
  prAuc: number | null;
}

/**
 * Recall@20% / Precision@20% with budget ceil(0.2 * n), deterministic ties (score desc, path asc).
 * ROC-AUC uses average ranks for tied scores; PR-AUC is average precision (as scikit-learn defines it).
 */
export function rankingMetrics(items: RankItem[], kFraction = 0.2): RankingMetrics {
  const n = items.length;
  const positives = items.reduce((s, i) => s + i.label, 0);
  const k = topKCount(n, kFraction);
  const sorted = [...items].sort((a, b) => b.score - a.score || cmpPath(a.path, b.path));
  const hits = sorted.slice(0, k).reduce((s, i) => s + i.label, 0);
  const recall = positives > 0 ? hits / positives : null;
  const precision = k > 0 ? hits / k : null;
  const f1 = recall !== null && precision !== null && recall + precision > 0 ? (2 * recall * precision) / (recall + precision) : recall === null ? null : 0;
  return {
    candidates: n,
    positives,
    topK: k,
    hits,
    recallAt20: recall,
    precisionAt20: precision,
    f1At20: f1,
    rocAuc: rocAuc(items),
    prAuc: averagePrecision(items),
  };
}

export function rocAuc(items: RankItem[]): number | null {
  const pos = items.filter((i) => i.label === 1).length;
  const neg = items.length - pos;
  if (pos === 0 || neg === 0) return null;
  const sorted = [...items].sort((a, b) => a.score - b.score);
  let rankSum = 0;
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j < sorted.length && sorted[j].score === sorted[i].score) j++;
    const avgRank = (i + 1 + j) / 2; // average of ranks i+1..j
    for (let t = i; t < j; t++) if (sorted[t].label === 1) rankSum += avgRank;
    i = j;
  }
  return (rankSum - (pos * (pos + 1)) / 2) / (pos * neg);
}

export function averagePrecision(items: RankItem[]): number | null {
  const pos = items.filter((i) => i.label === 1).length;
  if (pos === 0) return null;
  const sorted = [...items].sort((a, b) => b.score - a.score);
  let tp = 0;
  let seen = 0;
  let prevRecall = 0;
  let ap = 0;
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j < sorted.length && sorted[j].score === sorted[i].score) {
      tp += sorted[j].label;
      seen++;
      j++;
    }
    const recall = tp / pos;
    ap += (recall - prevRecall) * (tp / seen);
    prevRecall = recall;
    i = j;
  }
  return ap;
}
