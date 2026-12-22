import { Link } from 'react-router-dom';
import RepositoryForm from '../components/RepositoryForm';
import { ErrorBanner, InfoBanner, RiskBadge, Spinner } from '../components/ui';
import { api } from '../services/api';
import { useAsync } from '../hooks/usePolling';
import { fmtDate } from '../utils/format';

export default function HomePage() {
  const { data, error, loading, reload } = useAsync(() => api.listAnalyses(), []);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div className="space-y-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Which files will need bug fixes next?</h1>
          <p className="mt-1 text-sm text-slate-600">
            BugForecast ranks the files of a JavaScript / TypeScript repository by their <em>relative</em> likelihood of receiving a bug-fix change in the next 90 days, explains each ranking, and lets you replay history to check the predictions against what actually happened.
          </p>
        </div>
        <RepositoryForm />
        <InfoBanner>
          Scores rank files <strong>within one analysis</strong>. They are not probabilities of a bug, and &ldquo;fix&rdquo; means a commit message matched the labelling rules.
        </InfoBanner>
      </div>

      <section className="card p-5" aria-labelledby="history-title">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="history-title" className="text-base font-semibold">Analysis history</h2>
          <button className="btn btn-secondary" onClick={reload}>Refresh</button>
        </div>
        {loading && !data && <Spinner />}
        {error && <ErrorBanner message={error.message} onRetry={reload} />}
        {data && data.length === 0 && <p className="py-6 text-center text-sm text-slate-500">No analyses yet. Start one on the left.</p>}
        <ul className="divide-y divide-slate-100">
          {data?.map((a) => (
            <li key={a.id}>
              <Link to={`/analyses/${a.id}`} className="flex flex-wrap items-center justify-between gap-2 px-1 py-3 hover:bg-slate-50">
                <div className="min-w-0">
                  <div className="truncate font-medium text-slate-900">{a.repository ? `${a.repository.owner}/${a.repository.name}` : a.repositoryId}</div>
                  <div className="text-xs text-slate-500">
                    {a.mode === 'historical' ? 'Historical replay' : 'Latest'} · snapshot {fmtDate(a.snapshotDate ?? a.requestedSnapshotDate)} · created {fmtDate(a.createdAt)}
                  </div>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  {a.status === 'completed' ? (
                    <>
                      <span className="text-slate-500">{a.totalFiles} files</span>
                      <RiskBadge level="high" />
                      <span>{a.summary.high}</span>
                    </>
                  ) : (
                    <span className={`rounded-full px-2 py-0.5 ${a.status === 'failed' ? 'bg-red-50 text-red-700' : 'bg-slate-100 text-slate-600'}`}>{a.status}</span>
                  )}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
