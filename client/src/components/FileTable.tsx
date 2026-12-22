import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import type { DirectorySummary, FilesPage, FilesQuery, RiskLevel } from '../types/api';
import { useAsync } from '../hooks/usePolling';
import { num } from '../utils/format';
import { ErrorBanner, RiskBadge, Spinner } from './ui';

type Sort = NonNullable<FilesQuery['sort']>;

const COLUMNS: { key: Sort; label: string; align?: 'right' }[] = [
  { key: 'rank', label: '#' },
  { key: 'path', label: 'File' },
  { key: 'score', label: 'Risk score', align: 'right' },
  { key: 'loc', label: 'Lines', align: 'right' },
  { key: 'commits90', label: 'Commits 90d', align: 'right' },
  { key: 'fixes', label: 'Past fixes', align: 'right' },
];

const OUTCOME_LABEL: Record<string, string> = {
  fixed: 'Fix followed',
  'no-fix': 'No fix',
  censored: 'Censored',
  unmatched: 'Not matched',
};

export default function FileTable({ analysisId, directories, revealed }: { analysisId: string; directories: DirectorySummary[]; revealed: boolean }) {
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [risk, setRisk] = useState<RiskLevel | ''>('');
  const [dir, setDir] = useState('');
  const [sort, setSort] = useState<Sort>('rank');
  const [order, setOrder] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const pageSize = 25;

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search), 250);
    return () => clearTimeout(t);
  }, [search]);
  useEffect(() => setPage(1), [debounced, risk, dir, sort, order]);

  const { data, error, loading, reload } = useAsync<FilesPage>(
    () => api.getFiles(analysisId, { page, pageSize, q: debounced, risk, dir, sort, order }),
    [analysisId, page, debounced, risk, dir, sort, order, revealed],
  );

  function toggleSort(key: Sort) {
    if (key === sort) setOrder(order === 'asc' ? 'desc' : 'asc');
    else {
      setSort(key);
      setOrder(key === 'rank' || key === 'path' ? 'asc' : 'desc');
    }
  }

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const showOutcome = Boolean(data?.revealed);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <div className="min-w-[14rem] flex-1">
          <label htmlFor="file-search" className="label">Search files</label>
          <input id="file-search" className="input" placeholder="e.g. lib/router" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div>
          <label htmlFor="risk-filter" className="label">Risk level</label>
          <select id="risk-filter" className="input" value={risk} onChange={(e) => setRisk(e.target.value as RiskLevel | '')}>
            <option value="">All</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
        </div>
        <div>
          <label htmlFor="dir-filter" className="label">Directory</label>
          <select id="dir-filter" className="input max-w-[16rem]" value={dir} onChange={(e) => setDir(e.target.value)}>
            <option value="">All directories</option>
            {directories.map((d) => (
              <option key={d.directory} value={d.directory}>{d.directory || '(root)'} ({d.files})</option>
            ))}
          </select>
        </div>
      </div>

      {error && <ErrorBanner message={error.message} onRetry={reload} />}

      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50">
            <tr>
              {COLUMNS.map((c) => (
                <th key={c.key} scope="col" aria-sort={sort === c.key ? (order === 'asc' ? 'ascending' : 'descending') : 'none'} className={`px-3 py-2 font-medium text-slate-600 ${c.align === 'right' ? 'text-right' : 'text-left'}`}>
                  <button type="button" className="inline-flex items-center gap-1 hover:text-indigo-700" onClick={() => toggleSort(c.key)}>
                    {c.label}
                    <span aria-hidden className="text-xs text-slate-400">{sort === c.key ? (order === 'asc' ? '▲' : '▼') : ''}</span>
                  </button>
                </th>
              ))}
              <th scope="col" className="px-3 py-2 text-left font-medium text-slate-600">Level</th>
              {showOutcome && <th scope="col" className="px-3 py-2 text-left font-medium text-slate-600">Outcome</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {data?.items.map((f) => (
              <tr key={f.id} className="hover:bg-slate-50">
                <td className="px-3 py-2 tabular-nums text-slate-500">{f.rank}</td>
                <td className="max-w-[28rem] truncate px-3 py-2 font-mono text-xs" title={f.filePath}>
                  <Link className="text-indigo-700 hover:underline" to={`/analyses/${analysisId}/files/${f.id}`}>{f.filePath}</Link>
                </td>
                <td className="px-3 py-2 text-right tabular-nums font-medium">{f.riskScore}</td>
                <td className="px-3 py-2 text-right tabular-nums">{num(f.features.lines_of_code)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{num(f.features.commits_last_90d)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{num(f.features.previous_bug_fixes)}</td>
                <td className="px-3 py-2"><RiskBadge level={f.riskLevel} /></td>
                {showOutcome && <td className="px-3 py-2 text-xs">{f.outcome ? OUTCOME_LABEL[f.outcome.status] : '-'}</td>}
              </tr>
            ))}
            {!loading && data && data.items.length === 0 && (
              <tr><td colSpan={showOutcome ? 8 : 7} className="px-3 py-8 text-center text-slate-500">No files match these filters.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {loading && !data && <Spinner label="Loading files…" />}

      <div className="mt-3 flex items-center justify-between text-sm text-slate-600">
        <span>{data ? `${num(data.total)} files` : ''}</span>
        <div className="flex items-center gap-2">
          <button className="btn btn-secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
          <span aria-live="polite">Page {page} of {pages}</span>
          <button className="btn btn-secondary" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next</button>
        </div>
      </div>
    </div>
  );
}
