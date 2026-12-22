import { api } from '../services/api';
import { useAsync } from '../hooks/usePolling';
import type { SplitEval } from '../types/api';
import { pct } from '../utils/format';
import { EvaluationBars } from '../components/Charts';
import { ErrorBanner, InfoBanner, Section, Spinner } from '../components/ui';

function rowsOf(s: SplitEval) {
  return [
    { name: 'Change frequency baseline', recall: s.baseline_commits_last_90d.recall_at_20_macro, precision: s.baseline_commits_last_90d.precision_at_20_macro },
    { name: 'Logistic regression (deployed)', recall: s.logistic_regression.recall_at_20_macro, precision: s.logistic_regression.precision_at_20_macro },
    { name: 'Random forest (challenger)', recall: s.random_forest.recall_at_20_macro, precision: s.random_forest.precision_at_20_macro },
  ];
}

function Split({ title, subtitle, s }: { title: string; subtitle: string; s: SplitEval }) {
  const boot = s.bootstrap_recall_at_20_macro?.logistic_regression_minus_baseline;
  return (
    <Section title={title} subtitle={subtitle}>
      <EvaluationBars rows={rowsOf(s)} />
      <div className="mt-3 overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="text-left text-slate-600"><tr><th className="py-1 pr-4">Model</th><th className="px-3 text-right">Recall@20%</th><th className="px-3 text-right">Precision@20%</th><th className="px-3 text-right">PR-AUC</th><th className="px-3 text-right">ROC-AUC</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {([['Baseline', s.baseline_commits_last_90d], ['Logistic regression', s.logistic_regression], ['Random forest', s.random_forest]] as const).map(([n, m]) => (
              <tr key={n}><td className="py-1 pr-4">{n}</td><td className="px-3 text-right tabular-nums">{pct(m.recall_at_20_macro, 1)}</td><td className="px-3 text-right tabular-nums">{pct(m.precision_at_20_macro, 1)}</td><td className="px-3 text-right tabular-nums">{m.pr_auc_average_precision.toFixed(3)}</td><td className="px-3 text-right tabular-nums">{m.roc_auc.toFixed(3)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-slate-500">
        {s.rows.toLocaleString()} file-snapshots, {s.positives.toLocaleString()} positives (base rate {pct(s.base_rate, 1)}). Recall and precision are averaged over snapshots that contain at least one positive.
        {boot?.ci95 && ` Logistic regression minus baseline Recall@20: ${boot.mean_difference! >= 0 ? '+' : ''}${(boot.mean_difference! * 100).toFixed(1)} pts, 95% bootstrap CI [${(boot.ci95[0] * 100).toFixed(1)}, ${(boot.ci95[1] * 100).toFixed(1)}] over ${boot.snapshots} snapshots.`}
      </p>
    </Section>
  );
}

export default function ModelPage() {
  const { data, error, loading, reload } = useAsync(() => api.getModelInfo(), []);
  if (loading && !data) return <Spinner />;
  if (error && !data) return <ErrorBanner title="Could not load model information" message={error.message} onRetry={reload} />;
  if (!data) return null;
  const { model, evaluation } = data;
  const coefs = Object.entries(model.coefficients).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  const max = Math.max(...coefs.map(([, v]) => Math.abs(v)), 1e-9);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Model &amp; evaluation</h1>
        <p className="mt-1 text-sm text-slate-600">What the deployed model is, how it was trained, and how it performed on data it never saw during development.</p>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Deployed model">
          <dl className="grid grid-cols-[10rem_1fr] gap-y-1 text-sm">
            <dt className="text-slate-500">Version</dt><dd>{model.model_version}</dd>
            <dt className="text-slate-500">Type</dt><dd>Logistic regression on log1p + standardised features (ONNX)</dd>
            <dt className="text-slate-500">Training cutoff</dt><dd>{model.training_cutoff}</dd>
            <dt className="text-slate-500">Selection cutoff</dt><dd>{model.selection_cutoff}</dd>
            <dt className="text-slate-500">Trained on</dt><dd>{model.trained_on.join(', ')}</dd>
            <dt className="text-slate-500">Held-out project</dt><dd>{model.cross_project_holdout ?? 'none'}</dd>
          </dl>
          <p className="mt-3 text-xs text-slate-500">{data.risk.score_mapping}</p>
        </Section>
        <Section title="Standardised coefficients" subtitle="Positive values raise the score; the model is exactly additive in log-odds">
          <ul className="space-y-1 text-sm">
            {coefs.map(([name, v]) => (
              <li key={name} className="grid grid-cols-[11rem_1fr_3.5rem] items-center gap-2">
                <span className="truncate text-slate-700" title={name}>{data.features.find((f) => f.name === name)?.label ?? name}</span>
                <span className="h-2 rounded bg-slate-100"><span className={`block h-2 rounded ${v >= 0 ? 'bg-orange-700' : 'bg-blue-600'}`} style={{ width: `${(Math.abs(v) / max) * 100}%` }} /></span>
                <span className="text-right tabular-nums text-xs text-slate-600">{v >= 0 ? '+' : ''}{v.toFixed(2)}</span>
              </li>
            ))}
          </ul>
        </Section>
      </div>

      {evaluation ? (
        <>
          <Split title="Held-out test (later in time, same projects)" subtitle="Snapshots after the selection cutoff, never used for fitting or model choice" s={evaluation.test} />
          <Split title={`Unseen project: ${evaluation.cross_project.repository}`} subtitle="A repository excluded from every training and selection step" s={evaluation.cross_project} />
        </>
      ) : (
        <InfoBanner tone="warn">No evaluation file was found next to the model. Run the ML pipeline to generate one.</InfoBanner>
      )}

      <Section title="Features">
        <ul className="grid gap-2 text-sm sm:grid-cols-2">
          {data.features.map((f) => <li key={f.name}><strong>{f.label}</strong><span className="block text-xs text-slate-500">{f.description}</span></li>)}
        </ul>
      </Section>

      <Section title="What counts as a bug-fix commit" subtitle={`Labelling rules v${data.labelling.rules_version}`}>
        <p className="text-sm text-slate-700">{data.labelling.description}</p>
        <div className="mt-3 grid gap-4 text-xs sm:grid-cols-2">
          <div><div className="mb-1 font-semibold text-slate-700">Included when the message matches</div><ul className="space-y-1 font-mono text-slate-600">{data.labelling.include.map((p) => <li key={p} className="break-all">{p}</li>)}</ul></div>
          <div><div className="mb-1 font-semibold text-slate-700">Excluded when it matches</div><ul className="space-y-1 font-mono text-slate-600">{data.labelling.exclude.map((p) => <li key={p} className="break-all">{p}</li>)}</ul></div>
        </div>
      </Section>

      <Section title="Limitations">
        <ul className="list-disc space-y-2 pl-5 text-sm text-slate-700">
          {data.limitations.map((l) => <li key={l}>{l}</li>)}
        </ul>
      </Section>
    </div>
  );
}
