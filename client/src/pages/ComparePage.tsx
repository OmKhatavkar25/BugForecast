import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../services/api';
import { useAsync } from '../hooks/usePolling';
import type { Analysis, CompareResponse } from '../types/api';
import { fmtDate } from '../utils/format';
import { ErrorBanner, InfoBanner, RiskBadge, Section, Spinner, StatCard } from '../components/ui';

const label = (a: Analysis) => `${a.repository ? `${a.repository.owner}/${a.repository.name}` : a.repositoryId} · ${fmtDate(a.snapshotDate)} (${a.mode})`;

export default function ComparePage() {
  const [params, setParams] = useSearchParams();
  const base = params.get('base') ?? '';
  const other = params.get('other') ?? '';
  const list = useAsync(() => api.listAnalyses(), []);
  const [result, setResult] = useState<CompareResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const completed = (list.data ?? []).filter((a) => a.status === 'completed');

  async function run() {
    setBusy(true);
    setError(null);
    try {
      setResult(await api.compare(base, other));
    } catch (e) {
      setResult(null);
      setError(e instanceof Error ? e.message : 'Comparison failed.');
    } finally {
      setBusy(false);
    }
  }

  const set = (k: 'base' | 'other', v: string) => {
    const next = new URLSearchParams(params);
    next.set(k, v);
    setParams(next, { replace: true });
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Compare two snapshots</h1>
        <p className="mt-1 text-sm text-slate-600">See which files became riskier or safer between two analyses of the same repository.</p>
      </div>
      <Section title="Choose analyses">
        {list.loading && !list.data && <Spinner />}
        {list.error && <ErrorBanner message={list.error.message} onRetry={list.reload} />}
        <div className="grid gap-4 sm:grid-cols-2">
          {([['base', 'Earlier analysis', base], ['other', 'Later analysis', other]] as const).map(([k, title, value]) => (
            <div key={k}>
              <label htmlFor={`cmp-${k}`} className="label">{title}</label>
              <select id={`cmp-${k}`} className="input" value={value} onChange={(e) => set(k, e.target.value)}>
                <option value="">Select…</option>
                {completed.map((a) => <option key={a.id} value={a.id}>{label(a)}</option>)}
              </select>
            </div>
          ))}
        </div>
        <button className="btn btn-primary mt-4" disabled={!base || !other || base === other || busy} onClick={run}>{busy ? 'Comparing…' : 'Compare'}</button>
        {base && other && base === other && <p className="mt-2 text-sm text-amber-700">Pick two different analyses.</p>}
      </Section>

      {error && <ErrorBanner title="Cannot compare these analyses" message={error} />}
      {result && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <StatCard label="Files in both" value={result.summary.common} />
            <StatCard label="New files" value={result.summary.newFiles} />
            <StatCard label="Removed files" value={result.summary.removedFiles} />
            <StatCard label="Became high risk" value={result.summary.becameHigh} tone="high" />
            <StatCard label="Left high risk" value={result.summary.leftHigh} tone="low" />
          </div>
          <Section title="Files by change in relative risk score" subtitle={`${fmtDate(result.base.snapshotDate)} → ${fmtDate(result.other.snapshotDate)}`}>
            <InfoBanner>Scores are ranks inside each analysis, so a change reflects movement relative to the other files, not an absolute change in defect probability.</InfoBanner>
            <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-slate-50 text-left text-slate-600"><tr><th className="px-3 py-2">File</th><th className="px-3 py-2">Status</th><th className="px-3 py-2 text-right">Before</th><th className="px-3 py-2 text-right">After</th><th className="px-3 py-2 text-right">Change</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {result.items.slice(0, 100).map((i) => (
                    <tr key={i.path}>
                      <td className="max-w-[26rem] truncate px-3 py-1.5 font-mono text-xs" title={i.path}>{i.path}</td>
                      <td className="px-3 py-1.5 text-xs">{i.status === 'both' ? 'in both' : i.status === 'new' ? 'new' : 'removed'}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{i.baseScore ?? '-'} {i.baseLevel && <RiskBadge level={i.baseLevel} />}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{i.otherScore ?? '-'} {i.otherLevel && <RiskBadge level={i.otherLevel} />}</td>
                      <td className={`px-3 py-1.5 text-right tabular-nums ${i.delta === null ? '' : i.delta > 0 ? 'text-red-700' : i.delta < 0 ? 'text-emerald-700' : ''}`}>{i.delta === null ? '-' : `${i.delta > 0 ? '▲ +' : i.delta < 0 ? '▼ ' : ''}${i.delta}`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {result.items.length > 100 && <p className="mt-2 text-xs text-slate-500">Showing the 100 largest changes of {result.items.length}.</p>}
          </Section>
        </>
      )}
      {!list.loading && completed.length < 2 && <p className="text-sm text-slate-500">You need at least two completed analyses. <Link className="text-indigo-700 underline" to="/">Create one</Link>.</p>}
    </div>
  );
}
