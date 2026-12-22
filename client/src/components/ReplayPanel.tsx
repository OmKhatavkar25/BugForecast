import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../services/api';
import { useAsync, usePolling } from '../hooks/usePolling';
import type { AnalysisDetail, EvalRow, EvaluationResponse, Job } from '../types/api';
import { fmtDate, pct } from '../utils/format';
import { MetricComparison } from './Charts';
import JobProgress from './JobProgress';
import { ErrorBanner, InfoBanner, RiskBadge, Spinner, StatCard } from './ui';

function OutcomeMark({ row }: { row: EvalRow }) {
  const s = row.outcome.status;
  if (s === 'fixed') return <span className="font-medium text-red-700" title={row.outcome.fixCommits[0]?.subject}>● fix followed</span>;
  if (s === 'censored') return <span className="text-slate-500">○ censored</span>;
  if (s === 'unmatched') return <span className="text-slate-500">– not matched</span>;
  return <span className="text-slate-500">○ no fix</span>;
}

function TopList({ title, rows, analysisId }: { title: string; rows: EvalRow[]; analysisId: string }) {
  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold text-slate-800">{title}</h3>
      <ol className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
            <span className="w-6 text-right tabular-nums text-slate-400">{r.position}</span>
            <Link to={`/analyses/${analysisId}/files/${r.id}`} className="min-w-0 flex-1 truncate font-mono text-xs text-indigo-700 hover:underline" title={r.filePath}>{r.filePath}</Link>
            <OutcomeMark row={r} />
          </li>
        ))}
        {rows.length === 0 && <li className="px-3 py-4 text-center text-slate-500">Nothing to show.</li>}
      </ol>
    </div>
  );
}

function Results({ id, evaluation }: { id: string; evaluation: EvaluationResponse }) {
  const e = evaluation.evaluation;
  const m = e.metrics;
  const better = (m.model.recallAt20 ?? 0) - (m.baseline.recallAt20 ?? 0);
  return (
    <div className="space-y-5">
      <InfoBanner tone="ok">
        Outcomes revealed for {fmtDate(e.windowStart)} → {fmtDate(e.windowEnd)}. The predictions below were stored <strong>before</strong> this reveal and were not changed by it.
      </InfoBanner>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Files that received a fix" value={`${e.actualBugFixedFiles} / ${e.candidateFiles}`} hint={`${e.censoredFiles} censored · ${e.unmatchedFiles} not matched`} />
        <StatCard label="Model Recall@20%" value={pct(m.model.recallAt20, 1)} hint={`${m.model.hits ?? 0} of ${e.actualBugFixedFiles} fixed files in the top ${e.topRankedFiles}`} />
        <StatCard label="Baseline Recall@20%" value={pct(m.baseline.recallAt20, 1)} hint="Ranking by commits in the last 90 days" />
        <StatCard label="Model Precision@20%" value={pct(m.model.precisionAt20, 1)} hint={`Baseline ${pct(m.baseline.precisionAt20, 1)}`} />
      </div>
      <InfoBanner tone={e.actualBugFixedFiles > 0 && better > 0 ? 'ok' : 'warn'}>
        {e.actualBugFixedFiles === 0
          ? 'No file received a fix-related commit in this window, so recall is undefined and nothing can be compared. Try another snapshot date.'
          : better > 0
          ? `On this snapshot the model found ${(better * 100).toFixed(1)} percentage points more fixed files in its top 20% than the change-frequency baseline.`
          : better === 0
            ? 'On this snapshot the model and the change-frequency baseline found the same share of fixed files.'
            : `On this snapshot the baseline did better than the model by ${(-better * 100).toFixed(1)} percentage points. A single snapshot is one sample; see the Model page for aggregate results.`}
      </InfoBanner>
      <MetricComparison model={m.model} baseline={m.baseline} />
      <div className="grid gap-5 lg:grid-cols-2">
        <TopList title={`Model: top ${evaluation.topK} files`} rows={evaluation.modelTop} analysisId={id} />
        <TopList title={`Baseline: top ${evaluation.topK} files`} rows={evaluation.baselineTop} analysisId={id} />
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold text-slate-800">Fixes the model ranked outside its top {evaluation.topK} (missed)</h3>
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
          {evaluation.missedFixes.slice(0, 15).map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
              <Link to={`/analyses/${id}/files/${r.id}`} className="min-w-0 flex-1 truncate font-mono text-xs text-indigo-700 hover:underline">{r.filePath}</Link>
              <RiskBadge level={r.riskLevel} />
              <span className="text-xs text-slate-500">rank {r.position}</span>
            </li>
          ))}
          {evaluation.missedFixes.length === 0 && <li className="px-3 py-4 text-center text-slate-500">No fixed file fell outside the top {evaluation.topK}.</li>}
        </ul>
      </div>
      <p className="text-xs text-slate-500">{evaluation.note}</p>
    </div>
  );
}

export default function ReplayPanel({ detail, onRevealed }: { detail: AnalysisDetail; onRevealed: () => void }) {
  const { analysis } = detail;
  const [revealJob, setRevealJob] = useState<Job | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(detail.revealed);

  const evalState = useAsync<EvaluationResponse | null>(() => (revealed ? api.getEvaluation(analysis.id) : Promise.resolve(null)), [revealed, analysis.id]);

  const polling = usePolling(() => api.getJob(revealJob!.id), {
    enabled: Boolean(revealJob && revealJob.status !== 'completed' && revealJob.status !== 'failed' && !revealed),
    done: (j) => j.status === 'completed' || j.status === 'failed',
  });
  const liveJob = polling.data ?? revealJob;
  const jobDone = liveJob?.status === 'completed';
  useEffect(() => {
    if (jobDone && !revealed) {
      setRevealed(true);
      onRevealed();
    }
  }, [jobDone, revealed, onRevealed]);

  async function reveal() {
    setStarting(true);
    setError(null);
    try {
      const res = await api.reveal(analysis.id);
      if (res.alreadyRevealed) {
        setRevealed(true);
        onRevealed();
      } else if (res.job) setRevealJob(res.job);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setStarting(false);
    }
  }

  if (analysis.mode !== 'historical') {
    return <InfoBanner>Historical replay is available for analyses created in <strong>Historical replay</strong> mode, where the 90 days after the snapshot already exist in the repository history.</InfoBanner>;
  }

  const integrity = analysis.replayIntegrity;
  const running = liveJob && liveJob.status !== 'completed' && liveJob.status !== 'failed';

  return (
    <div className="space-y-4">
      {integrity && (
        <div role="note" className={`rounded-lg border p-3 text-sm ${integrity.trustworthy ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-amber-300 bg-amber-50 text-amber-900'}`}>
          <div className="font-medium">{integrity.trustworthy ? 'Replay integrity: clean test' : 'Replay integrity: interpret with caution'}</div>
          <div className="mt-1">{integrity.note}</div>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Snapshot" value={fmtDate(analysis.snapshotDate)} hint={analysis.snapshotSha?.slice(0, 10)} />
        <StatCard label="Prediction window" value={`${analysis.predictionHorizonDays} days`} hint={analysis.windowComplete ? 'Complete window available' : 'Window incomplete'} />
        <StatCard label="Files ranked" value={analysis.totalFiles} />
      </div>

      {!revealed && !running && (
        <div className="card border-dashed p-6 text-center">
          <p className="font-medium text-slate-800">Actual outcomes are hidden.</p>
          <p className="mt-1 text-sm text-slate-500">Inspect the predictions first (Dashboard tab), then reveal which files really received fixes in the following {analysis.predictionHorizonDays} days.</p>
          <button className="btn btn-primary mt-4" onClick={reveal} disabled={starting}>{starting ? 'Starting…' : 'Reveal actual outcomes'}</button>
        </div>
      )}
      {error && <ErrorBanner message={error} />}
      {running && <JobProgress job={liveJob} title="Revealing outcomes" />}
      {liveJob?.status === 'failed' && !revealed && <JobProgress job={liveJob} />}
      {revealed && evalState.loading && !evalState.data && <Spinner label="Loading evaluation…" />}
      {evalState.error && <ErrorBanner message={evalState.error.message} onRetry={evalState.reload} />}
      {revealed && evalState.data && <Results id={analysis.id} evaluation={evalState.data} />}
    </div>
  );
}
