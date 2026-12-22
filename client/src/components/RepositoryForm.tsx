import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiRequestError } from '../services/api';
import { DEMO_URL, validateRepositoryUrl, validateSnapshotDate } from '../utils/validation';
import { ErrorBanner } from './ui';

export default function RepositoryForm() {
  const navigate = useNavigate();
  const [url, setUrl] = useState('');
  const [mode, setMode] = useState<'latest' | 'historical'>('latest');
  const [date, setDate] = useState('');
  const [errors, setErrors] = useState<{ url?: string; date?: string }>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const today = new Date().toISOString().slice(0, 10);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const next = { url: validateRepositoryUrl(url) ?? undefined, date: mode === 'historical' ? (validateSnapshotDate(date) ?? undefined) : undefined };
    setErrors(next);
    setServerError(null);
    if (next.url || next.date) return;
    setSubmitting(true);
    try {
      const res = await api.createAnalysis({ repositoryUrl: url.trim(), mode, ...(mode === 'historical' ? { snapshotDate: date } : {}), predictionHorizonDays: 90 });
      navigate(`/analyses/${res.analysis.id}`);
    } catch (err) {
      if (err instanceof ApiRequestError && err.details?.length) setServerError(err.details.map((d) => d.message).join(' '));
      else setServerError(err instanceof Error ? err.message : 'The request failed.');
    } finally {
      setSubmitting(false);
    }
  }

  function useDemo() {
    setUrl(DEMO_URL);
    setMode('historical');
    setDate('2024-06-01');
    setErrors({});
  }

  return (
    <form onSubmit={submit} noValidate className="card space-y-5 p-6" aria-label="Analyse a repository">
      <div>
        <label htmlFor="repo-url" className="label">Public GitHub repository</label>
        <input
          id="repo-url"
          className={`input ${errors.url ? 'border-red-400' : ''}`}
          placeholder="https://github.com/expressjs/express"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          aria-invalid={Boolean(errors.url)}
          aria-describedby={errors.url ? 'repo-url-error' : undefined}
          autoComplete="off"
          spellCheck={false}
        />
        {errors.url && <p id="repo-url-error" className="mt-1 text-sm text-red-600">{errors.url}</p>}
        <p className="mt-1 text-xs text-slate-500">
          JavaScript / TypeScript projects. Public repositories only. No offline GitHub access?{' '}
          <button type="button" className="font-medium text-indigo-600 underline" onClick={useDemo}>Use the bundled synthetic demo</button>.
        </p>
      </div>

      <fieldset>
        <legend className="label">Analysis mode</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {([
            ['latest', 'Latest', 'Predict which files are likely to receive bug-fix changes in the next 90 days.'],
            ['historical', 'Historical replay', 'Rewind to a past date, predict, then reveal what actually happened.'],
          ] as const).map(([value, title, hint]) => (
            <label key={value} className={`cursor-pointer rounded-lg border p-3 ${mode === value ? 'border-indigo-500 bg-indigo-50' : 'border-slate-200 hover:bg-slate-50'}`}>
              <input type="radio" name="mode" value={value} checked={mode === value} onChange={() => setMode(value)} className="mr-2" />
              <span className="font-medium">{title}</span>
              <span className="mt-1 block text-xs text-slate-500">{hint}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {mode === 'historical' && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="snapshot-date" className="label">Snapshot date</label>
            <input id="snapshot-date" type="date" className={`input ${errors.date ? 'border-red-400' : ''}`} value={date} max={today} onChange={(e) => setDate(e.target.value)} aria-invalid={Boolean(errors.date)} aria-describedby={errors.date ? 'snapshot-date-error' : undefined} />
            {errors.date && <p id="snapshot-date-error" className="mt-1 text-sm text-red-600">{errors.date}</p>}
            <p className="mt-1 text-xs text-slate-500">Needs a complete 90-day window after the snapshot, so choose a date at least 90 days before the latest commit.</p>
          </div>
          <div>
            <label htmlFor="horizon" className="label">Prediction horizon</label>
            <input id="horizon" className="input bg-slate-100" value="90 days" readOnly />
            <p className="mt-1 text-xs text-slate-500">Fixed by the deployed model.</p>
          </div>
        </div>
      )}

      {serverError && <ErrorBanner title="The analysis could not be started" message={serverError} />}

      <button type="submit" className="btn btn-primary w-full sm:w-auto" disabled={submitting}>
        {submitting ? 'Starting…' : mode === 'historical' ? 'Start historical analysis' : 'Analyse repository'}
      </button>
    </form>
  );
}
