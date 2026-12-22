import { Link, useParams } from 'react-router-dom';
import { api } from '../services/api';
import { useAsync } from '../hooks/usePolling';
import type { CommitView } from '../types/api';
import { fmtDate, num } from '../utils/format';
import { ActivityChart, ExplanationChart } from '../components/Charts';
import { ErrorBanner, InfoBanner, RiskBadge, Section, Spinner, StatCard } from '../components/ui';
import { CopyPathButton } from '../components/ui/CopyPathButton';

function CommitList({ commits, empty }: { commits: CommitView[]; empty: string }) {
  if (commits.length === 0) return <p className="text-sm text-slate-500">{empty}</p>;
  return (
    <ul className="divide-y divide-slate-100 text-sm">
      {commits.map((c) => (
        <li key={c.sha} className="flex items-start justify-between gap-3 py-2">
          <div className="min-w-0">
            <div className="truncate" title={c.subject}>{c.subject}</div>
            <div className="text-xs text-slate-500"><span className="font-mono">{c.sha.slice(0, 8)}</span> · {fmtDate(c.date)}</div>
          </div>
          <div className="whitespace-nowrap text-xs tabular-nums"><span className="text-emerald-700">+{c.added}</span> <span className="text-red-700">-{c.deleted}</span></div>
        </li>
      ))}
    </ul>
  );
}

export default function FilePage() {
  const { id = '', fileId = '' } = useParams();
  const { data, error, loading, reload } = useAsync(() => api.getFile(id, fileId), [id, fileId]);

  if (loading && !data) return <Spinner />;
  if (error && !data) return <ErrorBanner title="Could not load this file" message={error.message} onRetry={reload} />;
  if (!data) return null;
  const { file, totalFiles } = data;
  const f = file.features;

  return (
    <div className="space-y-5">
      <Link to={`/analyses/${id}`} className="text-sm text-indigo-700 hover:underline">← Back to analysis</Link>
      <div>
        <div className="flex items-center gap-2">
          <h1 className="break-all font-mono text-xl font-semibold">{file.filePath}</h1>
          <CopyPathButton path={file.filePath} />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <RiskBadge level={file.riskLevel} />
          <span className="text-sm text-slate-600">Rank {file.rank} of {totalFiles} · baseline (commits in last 90d) rank {file.baselineRank}</span>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard label="Relative risk score" value={file.riskScore} hint="0-100 rank-based, not a probability" tone={file.riskLevel} />
        <StatCard label="Lines of code" value={num(f.lines_of_code)} />
        <StatCard label="Commits (90d)" value={num(f.commits_last_90d)} hint={`${num(f.total_commits)} total`} />
        <StatCard label="Authors (90d)" value={num(f.unique_authors_90d)} />
        <StatCard label="Previous fixes" value={num(f.previous_bug_fixes)} hint={`Last change ${num(f.days_since_last_change)} days before snapshot`} />
      </div>

      {file.outcome && (
        <InfoBanner tone={file.outcome.status === 'fixed' ? 'warn' : 'info'}>
          <strong>Revealed outcome:</strong>{' '}
          {file.outcome.status === 'fixed' && `${file.outcome.fixCommits.length} fix-related commit(s) followed, first: “${file.outcome.fixCommits[0]?.subject}” (${fmtDate(file.outcome.fixCommits[0]?.date)}).`}
          {file.outcome.status === 'no-fix' && 'No fix-related commit touched this file in the prediction window.'}
          {file.outcome.status === 'censored' && `Excluded from scoring: ${file.outcome.censoredReason ?? 'the file was removed before the window ended.'}`}
          {file.outcome.status === 'unmatched' && 'This file could not be matched to the history in the window.'}
        </InfoBanner>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Why this ranking?" subtitle="What moved the model's score for this file">
          <ExplanationChart contributions={file.explanations} />
          <p className="mt-2 text-xs text-slate-500">{data.explanationNote}</p>
        </Section>
        <Section title="Suggested review focus" subtitle="Derived from the same features, not from the code itself">
          <ul className="list-disc space-y-2 pl-5 text-sm text-slate-700">
            {file.recommendations.map((r) => <li key={r}>{r}</li>)}
          </ul>
        </Section>
      </div>

      <Section title="Activity in the last 12 months">
        <ActivityChart monthly={file.activity.monthly} />
      </Section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Previous fix-related commits">
          <CommitList commits={file.activity.previousFixes} empty="No earlier fix-related commits matched the labelling rules." />
        </Section>
        <Section title="Recent commits">
          <CommitList commits={file.activity.recentCommits} empty="No commits in the last 90 days." />
        </Section>
      </div>

      <Section title="Frequently co-changed files" subtitle="Change coupling (Jaccard) from the history before the snapshot">
        {file.coupledFiles.length === 0 ? (
          <p className="text-sm text-slate-500">No files exceed the coupling thresholds.</p>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm">
            {file.coupledFiles.map((c) => (
              <li key={c.path} className="flex items-center justify-between gap-3 py-2">
                {c.id ? <Link className="min-w-0 truncate font-mono text-xs text-indigo-700 hover:underline" to={`/analyses/${id}/files/${c.id}`}>{c.path}</Link> : <span className="min-w-0 truncate font-mono text-xs">{c.path}</span>}
                <span className="flex items-center gap-3 whitespace-nowrap text-xs text-slate-500">
                  {c.riskLevel && <RiskBadge level={c.riskLevel} />}
                  <span>strength {c.weight.toFixed(2)} · {c.coCommits} shared commits</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <p className="text-xs text-slate-500">{data.scoreNote}</p>
    </div>
  );
}
