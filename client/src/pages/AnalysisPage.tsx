import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../services/api';
import { useAsync, usePolling } from '../hooks/usePolling';
import type { AnalysisDetail } from '../types/api';
import { fmtDate, num } from '../utils/format';
import { RiskDistribution, RiskTreemap } from '../components/Charts';
import CouplingGraph from '../components/CouplingGraph';
import FileTable from '../components/FileTable';
import JobProgress from '../components/JobProgress';
import ReplayPanel from '../components/ReplayPanel';
import { ErrorBanner, InfoBanner, Section, Spinner, StatCard } from '../components/ui';

type Tab = 'dashboard' | 'replay' | 'graph' | 'drift';

function DriftTab({ id }: { id: string }) {
  const { data, error, loading, reload } = useAsync(() => api.getDrift(id), [id]);
  if (loading && !data) return <Spinner />;
  if (error) return <ErrorBanner message={error.message} onRetry={reload} />;
  if (!data) return null;
  return (
    <div className="space-y-4">
      <InfoBanner tone={data.overall === 'stable' ? 'ok' : 'warn'}>
        Overall drift versus the training data: <strong>{data.overall}</strong> (max PSI {data.maxPsi.toFixed(2)}). {data.note}
      </InfoBanner>
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50 text-left text-slate-600">
            <tr><th className="px-3 py-2">Feature</th><th className="px-3 py-2 text-right">PSI</th><th className="px-3 py-2">Status</th><th className="px-3 py-2 text-right">Mean now</th><th className="px-3 py-2 text-right">Mean in training</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.features.map((f) => (
              <tr key={f.feature}>
                <td className="px-3 py-2">{f.feature}</td>
                <td className="px-3 py-2 text-right tabular-nums">{f.psi.toFixed(3)}</td>
                <td className="px-3 py-2">{f.status === 'stable' ? '✓ stable' : f.status === 'moderate' ? '◆ moderate' : '▲ significant'}</td>
                <td className="px-3 py-2 text-right tabular-nums">{f.meanNow.toFixed(1)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{f.meanTraining.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Dashboard({ detail }: { detail: AnalysisDetail }) {
  const { analysis } = detail;
  const treemap = useAsync(() => api.getTreemap(analysis.id), [analysis.id]);
  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard label="Files analysed" value={num(analysis.totalFiles)} />
        <StatCard label="High risk" value={analysis.summary.high} tone="high" hint="Top 20% by rank" />
        <StatCard label="Medium risk" value={analysis.summary.medium} tone="medium" hint="Next 30%" />
        <StatCard label="Low risk" value={analysis.summary.low} tone="low" hint="Remaining 50%" />
        <StatCard label="Snapshot" value={fmtDate(analysis.snapshotDate)} hint={analysis.snapshotSha ? `${analysis.snapshotSha.slice(0, 10)} · ${analysis.mode}` : analysis.mode} />
      </div>
      {!analysis.windowComplete && analysis.mode === 'latest' && (
        <InfoBanner>This is a forward-looking prediction: the next 90 days have not happened yet, so there are no outcomes to reveal.</InfoBanner>
      )}
      <div className="grid gap-6 lg:grid-cols-[1fr_2fr]">
        <Section title="Risk distribution" subtitle="Files by relative risk band">
          <RiskDistribution summary={analysis.summary} />
        </Section>
        <Section title="Risk treemap" subtitle="Large, red tiles are the files most worth a test-effort review">
          {treemap.loading && !treemap.data && <Spinner />}
          {treemap.error && <ErrorBanner message={treemap.error.message} onRetry={treemap.reload} />}
          {treemap.data && <RiskTreemap items={treemap.data} analysisId={analysis.id} />}
        </Section>
      </div>
      <Section title="Ranked files" subtitle="Sorted by relative risk. Click a file for its explanation.">
        <FileTable analysisId={analysis.id} directories={detail.directories} revealed={detail.revealed} />
      </Section>
    </div>
  );
}

export default function AnalysisPage() {
  const { id = '' } = useParams();
  const [tab, setTab] = useState<Tab>('dashboard');
  const { data, error, loading, reload } = useAsync<AnalysisDetail>(() => api.getAnalysis(id), [id]);

  const running = data?.analysis.status === 'queued' || data?.analysis.status === 'running';
  const polled = usePolling(() => api.getAnalysis(id), {
    enabled: Boolean(running),
    done: (d) => d.analysis.status !== 'queued' && d.analysis.status !== 'running',
  });
  // While the job runs the polled copy is shown; afterwards the page reloads its own copy once.
  const detail = running && polled.data ? polled.data : data;
  const polledStatus = polled.data?.analysis.status;
  useEffect(() => {
    if (polledStatus && polledStatus !== 'queued' && polledStatus !== 'running') reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [polledStatus]);

  if (loading && !detail) return <Spinner label="Loading analysis…" />;
  if (error && !detail) return <ErrorBanner title="Could not load this analysis" message={error.message} onRetry={reload} />;
  if (!detail) return null;

  const { analysis, repository } = detail;
  const name = repository ? `${repository.owner}/${repository.name}` : 'Repository';
  const isDemo = repository?.source === 'demo';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link to="/" className="text-sm text-indigo-700 hover:underline">← New analysis</Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">{name}</h1>
          <p className="text-sm text-slate-500">
            {analysis.mode === 'historical' ? 'Historical replay' : 'Latest snapshot'} · model {analysis.modelVersion} · schema {analysis.featureSchemaVersion} · {analysis.predictionHorizonDays}-day horizon
          </p>
        </div>
        {analysis.status === 'completed' && (
          <div className="flex gap-2" aria-label="Download report">
            {(['csv', 'md', 'json'] as const).map((f) => (
              <a key={f} className="btn btn-secondary" href={api.reportUrl(analysis.id, f)} download>{f.toUpperCase()}</a>
            ))}
          </div>
        )}
      </div>

      {isDemo && <InfoBanner tone="warn"><strong>Synthetic demo repository.</strong> This history was generated by a script for offline demonstration. Its results say nothing about real projects.</InfoBanner>}
      {analysis.status === 'duplicate' && analysis.duplicateOf && <InfoBanner>This request duplicates an existing analysis. <Link className="font-medium underline" to={`/analyses/${analysis.duplicateOf}`}>Open the original</Link>.</InfoBanner>}
      {(analysis.status === 'queued' || analysis.status === 'running') && <JobProgress job={detail.job} />}
      {analysis.status === 'failed' && <ErrorBanner title="The analysis failed" message={analysis.error?.message ?? detail.job?.error?.message ?? 'Unknown error.'} />}
      {polled.error && running && <ErrorBanner title="Lost contact with the server" message={polled.error.message} />}

      {analysis.status === 'completed' && (
        <>
          <div role="tablist" aria-label="Analysis views" className="flex gap-1 border-b border-slate-200">
            {([['dashboard', 'Dashboard'], ['replay', analysis.mode === 'historical' ? 'Historical replay' : 'Replay'], ['graph', 'Coupling graph'], ['drift', 'Drift']] as const).map(([key, label]) => (
              <button key={key} role="tab" aria-selected={tab === key} className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === key ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`} onClick={() => setTab(key)}>
                {label}
              </button>
            ))}
          </div>
          <div role="tabpanel">
            {tab === 'dashboard' && <Dashboard detail={detail} />}
            {tab === 'replay' && <ReplayPanel detail={detail} onRevealed={reload} />}
            {tab === 'graph' && <Section title="Change-coupling graph" subtitle="Files that tend to change in the same commits"><CouplingGraph analysisId={analysis.id} /></Section>}
            {tab === 'drift' && <Section title="Feature drift" subtitle="How far this repository's feature distribution is from the training data (PSI)"><DriftTab id={analysis.id} /></Section>}
          </div>
        </>
      )}
    </div>
  );
}
