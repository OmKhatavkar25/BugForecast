import type { Job } from '../types/api';
import { ErrorBanner } from './ui';

const STAGES: { key: Job['status'][]; label: string }[] = [
  { key: ['queued'], label: 'Queued' },
  { key: ['cloning'], label: 'Cloning' },
  { key: ['extracting'], label: 'Extracting metrics' },
  { key: ['predicting'], label: 'Predicting' },
  { key: ['completed'], label: 'Done' },
];

export default function JobProgress({ job, title = 'Analysis in progress' }: { job: Job | null; title?: string }) {
  if (!job) return null;
  if (job.status === 'failed') {
    return <ErrorBanner title="The job failed" message={job.error?.message ?? 'Unknown error.'} />;
  }
  const current = STAGES.findIndex((s) => s.key.includes(job.status));
  return (
    <div className="card p-6" role="status" aria-live="polite" aria-label="Job progress">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold">{title}</h2>
        <span className="text-sm text-slate-500">{job.progress}%</span>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100">
        <div className="h-full rounded-full bg-indigo-600 transition-all duration-500" style={{ width: `${Math.max(job.progress, 3)}%` }} />
      </div>
      <p className="mt-3 text-sm text-slate-600">{job.currentStage}{job.attempts > 1 ? ` (attempt ${job.attempts})` : ''}</p>
      <ol className="mt-4 flex flex-wrap gap-2 text-xs">
        {STAGES.map((s, i) => (
          <li key={s.label} className={`rounded-full px-3 py-1 ${i < current ? 'bg-emerald-50 text-emerald-700' : i === current ? 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200' : 'bg-slate-100 text-slate-500'}`}>
            {i < current ? '✓ ' : ''}{s.label}
          </li>
        ))}
      </ol>
    </div>
  );
}
