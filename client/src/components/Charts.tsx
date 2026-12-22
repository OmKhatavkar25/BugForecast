import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, ResponsiveContainer, Tooltip, Treemap, XAxis, YAxis } from 'recharts';
import type { Contribution, FileDetail, MetricBlock, RiskLevel, TreemapItem } from '../types/api';
import { RISK_COLORS, RISK_LABEL, basename } from '../utils/format';

const GRID = '#e2e8f0';
const AXIS = { fontSize: 12, fill: '#64748b' };
const INCREASES = '#c2410c'; // pushes the file's risk up
const DECREASES = '#2563eb'; // pushes it down

export function RiskDistribution({ summary }: { summary: { high: number; medium: number; low: number } }) {
  const data = (['high', 'medium', 'low'] as RiskLevel[]).map((k) => ({ level: RISK_LABEL[k], key: k, files: summary[k] }));
  return (
    <div role="img" aria-label={`Files by risk level: ${data.map((d) => `${d.level} ${d.files}`).join(', ')}`} className="h-56">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="level" tick={AXIS} axisLine={false} tickLine={false} />
          <YAxis allowDecimals={false} tick={AXIS} axisLine={false} tickLine={false} />
          <Tooltip cursor={{ fill: '#f1f5f9' }} formatter={(v) => [v as number, 'Files']} />
          <Bar dataKey="files" maxBarSize={56} radius={[4, 4, 0, 0]}>
            {data.map((d) => <Cell key={d.key} fill={RISK_COLORS[d.key]} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

type TreemapNode = { name: string; size: number; id: string; riskLevel: RiskLevel; riskScore: number; rank: number };

export function RiskTreemap({ items, analysisId, limit = 120 }: { items: TreemapItem[]; analysisId: string; limit?: number }) {
  const navigate = useNavigate();
  const { data, byName } = useMemo(() => {
    const top = [...items].sort((a, b) => b.loc - a.loc).slice(0, limit);
    const nodes: TreemapNode[] = top.map((i) => ({ name: i.path, size: Math.max(i.loc, 1), id: i.id, riskLevel: i.riskLevel, riskScore: i.riskScore, rank: i.rank }));
    return { data: nodes, byName: new Map(nodes.map((n) => [n.name, n])) };
  }, [items, limit]);

  const Cellx = (p: any) => {
    const { x, y, width, height, name } = p;
    const node = byName.get(name);
    if (!node || width <= 0 || height <= 0) return <g />;
    const label = width > 60 && height > 22;
    return (
      <g onClick={() => navigate(`/analyses/${analysisId}/files/${node.id}`)} style={{ cursor: 'pointer' }}>
        <rect x={x} y={y} width={width} height={height} fill={RISK_COLORS[node.riskLevel]} fillOpacity={node.riskLevel === 'low' ? 0.55 : node.riskLevel === 'medium' ? 0.75 : 0.92} stroke="#fff" strokeWidth={2} rx={3} />
        {label && <text x={x + 6} y={y + 15} fontSize={11} fill="#fff" style={{ pointerEvents: 'none' }}>{basename(name).slice(0, Math.floor(width / 7))}</text>}
      </g>
    );
  };

  return (
    <div>
      <div role="img" aria-label="Treemap of files: area is lines of code, colour is risk level" className="h-80">
        <ResponsiveContainer width="100%" height="100%">
          <Treemap data={data} dataKey="size" content={<Cellx />} isAnimationActive={false}>
            <Tooltip
              content={({ payload }) => {
                const n = payload?.[0]?.payload as TreemapNode | undefined;
                const node = n ? byName.get(n.name) : undefined;
                if (!node) return null;
                return (
                  <div className="rounded-md border border-slate-200 bg-white p-2 text-xs shadow">
                    <div className="font-mono">{node.name}</div>
                    <div>{RISK_LABEL[node.riskLevel]} risk · score {node.riskScore} · rank {node.rank} · {node.size.toLocaleString()} lines</div>
                  </div>
                );
              }}
            />
          </Treemap>
        </ResponsiveContainer>
      </div>
      <p className="mt-2 text-xs text-slate-500">Area = lines of code (largest {Math.min(limit, items.length)} of {items.length} files). Colour and opacity = risk level. Click a tile to open the file.</p>
    </div>
  );
}

export function ExplanationChart({ contributions }: { contributions: Contribution[] }) {
  const data = [...contributions].sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution)).slice(0, 8).map((c) => ({ ...c, name: c.label }));
  return (
    <div>
      <div role="img" aria-label="Feature contributions to this file's risk, in log-odds" style={{ height: 40 + data.length * 30 }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 8 }}>
            <CartesianGrid horizontal={false} stroke={GRID} />
            <XAxis type="number" tick={AXIS} axisLine={false} tickLine={false} />
            <YAxis type="category" dataKey="name" width={170} tick={AXIS} axisLine={false} tickLine={false} />
            <Tooltip
              cursor={{ fill: '#f1f5f9' }}
              formatter={(v, _n, item) => [`${(v as number) >= 0 ? '+' : ''}${(v as number).toFixed(3)} (value ${item.payload.value})`, 'Contribution']}
            />
            <Bar dataKey="contribution" maxBarSize={18} radius={4}>
              {data.map((d) => <Cell key={d.feature} fill={d.contribution >= 0 ? INCREASES : DECREASES} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-2 flex flex-wrap gap-4 text-xs text-slate-600">
        <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm" style={{ background: INCREASES }} />raises the risk score</span>
        <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm" style={{ background: DECREASES }} />lowers the risk score</span>
        <span>Contributions are exact log-odds terms of the linear model (coefficient × scaled value), not SHAP estimates.</span>
      </p>
    </div>
  );
}

export function ActivityChart({ monthly }: { monthly: FileDetail['activity']['monthly'] }) {
  const data = monthly.map((m) => ({ ...m, month: m.start.slice(0, 7) }));
  if (data.length === 0) return <p className="text-sm text-slate-500">No activity recorded in the last 12 months.</p>;
  return (
    <div role="img" aria-label="Monthly commit and fix activity for this file" className="h-56">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="month" tick={AXIS} axisLine={false} tickLine={false} />
          <YAxis allowDecimals={false} tick={AXIS} axisLine={false} tickLine={false} />
          <Tooltip />
          <Legend iconType="plainline" />
          <Line type="monotone" dataKey="commits" name="Commits" stroke="#4f46e5" strokeWidth={2} dot={{ r: 3 }} />
          <Line type="monotone" dataKey="fixes" name="Fix-related commits" stroke="#c2410c" strokeWidth={2} strokeDasharray="5 3" dot={{ r: 3 }} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function MetricComparison({ model, baseline, label = 'Model' }: { model: MetricBlock; baseline: MetricBlock; label?: string }) {
  const data = [
    { metric: 'Recall@20%', [label]: model.recallAt20 ?? 0, Baseline: baseline.recallAt20 ?? 0 },
    { metric: 'Precision@20%', [label]: model.precisionAt20 ?? 0, Baseline: baseline.precisionAt20 ?? 0 },
  ];
  return (
    <div role="img" aria-label="Recall and precision at the top 20 percent, model versus baseline" className="h-56">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="metric" tick={AXIS} axisLine={false} tickLine={false} />
          <YAxis domain={[0, 1]} tickFormatter={(v) => `${Math.round(v * 100)}%`} tick={AXIS} axisLine={false} tickLine={false} />
          <Tooltip formatter={(v) => `${((v as number) * 100).toFixed(1)}%`} />
          <Legend />
          <Bar dataKey={label} fill="#4f46e5" maxBarSize={36} radius={[4, 4, 0, 0]} />
          <Bar dataKey="Baseline" fill="#94a3b8" maxBarSize={36} radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function EvaluationBars({ rows }: { rows: { name: string; recall: number; precision: number }[] }) {
  return (
    <div role="img" aria-label="Held-out recall and precision at the top 20 percent for each model" className="h-64">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="name" tick={AXIS} axisLine={false} tickLine={false} />
          <YAxis domain={[0, 1]} tickFormatter={(v) => `${Math.round(v * 100)}%`} tick={AXIS} axisLine={false} tickLine={false} />
          <Tooltip formatter={(v) => `${((v as number) * 100).toFixed(1)}%`} />
          <Legend />
          <Bar dataKey="recall" name="Recall@20%" fill="#4f46e5" maxBarSize={32} radius={[4, 4, 0, 0]} />
          <Bar dataKey="precision" name="Precision@20%" fill="#0e7490" maxBarSize={32} radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
