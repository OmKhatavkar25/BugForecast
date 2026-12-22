import type { FeatureVector } from '../features/schema';

export interface RecommendationContext {
  features: FeatureVector;
  /** distribution of each feature among the files of the same analysis (for relative statements) */
  percentile: (feature: string, value: number) => number;
  riskLevel: 'high' | 'medium' | 'low';
  topPositive: { feature: string; label: string }[];
  fixCount: number;
  coupled: { path: string; weight: number; coCommits: number }[];
}

/**
 * Testing / review recommendations derived ONLY from measured information about the file.
 * No bug descriptions are invented; each line states the measurement it is based on.
 */
export function buildRecommendations(ctx: RecommendationContext): string[] {
  const f = ctx.features;
  const out: string[] = [];
  if (ctx.riskLevel === 'high') out.push('Prioritise regression testing for this file: it is in the highest-risk 20% of this analysis.');
  else if (ctx.riskLevel === 'medium') out.push('Include this file in regular regression testing: it ranks in the middle risk band of this analysis.');

  if (f.previous_bug_fixes > 0) {
    out.push(`Review the ${f.previous_bug_fixes} earlier fix-related commit${f.previous_bug_fixes === 1 ? '' : 's'} touching this file and confirm each has a regression test.`);
  }
  if (f.commits_last_30d > 0 && ctx.percentile('commits_last_30d', f.commits_last_30d) >= 75) {
    out.push(`Recent change frequency is high (${f.commits_last_30d} commit${f.commits_last_30d === 1 ? '' : 's'} in the last 30 days, top quartile of this analysis): review recent diffs and run targeted tests.`);
  }
  if (f.code_churn_90d > 0 && ctx.percentile('code_churn_90d', f.code_churn_90d) >= 75) {
    out.push(`Code churn is high (${f.code_churn_90d} lines added+deleted in 90 days, top quartile): schedule a focused code review.`);
  }
  if (f.unique_authors_90d >= 3) {
    out.push(`${f.unique_authors_90d} contributors changed this file in 90 days: coordinate review across contributors.`);
  }
  if (ctx.coupled.length > 0) {
    const top = ctx.coupled.slice(0, 3).map((c) => `${c.path} (Jaccard ${c.weight.toFixed(2)}, ${c.coCommits} shared commits)`);
    out.push(`Inspect change-coupled files when this file changes: ${top.join('; ')}.`);
  }
  if (f.lines_of_code >= 500 && ctx.percentile('lines_of_code', f.lines_of_code) >= 75) {
    out.push(`Large file (${f.lines_of_code} lines): consider adding unit tests around its public behaviour before further changes.`);
  }
  if (out.length === 0) out.push('No elevated risk signals were measured for this file.');
  return out;
}
