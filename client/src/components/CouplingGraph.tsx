import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import cytoscape from 'cytoscape';
import { api } from '../services/api';
import { useAsync } from '../hooks/usePolling';
import { RISK_COLORS, RISK_LABEL } from '../utils/format';
import type { GraphData } from '../types/api';
import { ErrorBanner, InfoBanner, RiskBadge, Spinner } from './ui';

export default function CouplingGraph({ analysisId }: { analysisId: string }) {
  const [minWeight, setMinWeight] = useState(0.2);
  const { data, error, loading, reload } = useAsync<GraphData>(() => api.getGraph(analysisId, 60, minWeight), [analysisId, minWeight]);
  const container = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const [selected, setSelected] = useState<GraphData['nodes'][number] | null>(null);

  useEffect(() => {
    if (!data || !container.current || data.nodes.length === 0) return;
    const cy = cytoscape({
      container: container.current,
      elements: [
        ...data.nodes.map((n) => ({ data: { id: n.id, label: n.label, color: RISK_COLORS[n.riskLevel], size: 14 + Math.min(26, Math.sqrt(n.loc) * 1.2) } })),
        ...data.edges.map((e, i) => ({ data: { id: `e${i}`, source: e.source, target: e.target, width: 1 + e.weight * 7, weight: e.weight } })),
      ],
      style: [
        { selector: 'node', style: { 'background-color': 'data(color)', width: 'data(size)', height: 'data(size)', label: 'data(label)', 'font-size': 9, color: '#334155', 'text-valign': 'bottom', 'text-margin-y': 3, 'border-width': 1.5, 'border-color': '#fff' } },
        { selector: 'edge', style: { width: 'data(width)', 'line-color': '#94a3b8', opacity: 0.55, 'curve-style': 'haystack' } },
        { selector: '.dim', style: { opacity: 0.15 } },
        { selector: '.hl', style: { opacity: 1, 'line-color': '#4f46e5' } },
        { selector: 'node:selected', style: { 'border-color': '#4f46e5', 'border-width': 3 } },
      ],
      layout: { name: 'cose', animate: false, nodeRepulsion: () => 9000, idealEdgeLength: () => 80, randomize: true },
      wheelSensitivity: 0.2,
    });
    cy.on('tap', 'node', (evt) => {
      const node = evt.target;
      const hood = node.closedNeighborhood();
      cy.elements().addClass('dim').removeClass('hl');
      hood.removeClass('dim').addClass('hl');
      setSelected(data.nodes.find((n) => n.id === node.id()) ?? null);
    });
    cy.on('tap', (evt) => {
      if (evt.target === cy) {
        cy.elements().removeClass('dim hl');
        setSelected(null);
      }
    });
    return () => cy.destroy();
  }, [data]);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-end gap-4">
        <div>
          <label htmlFor="min-weight" className="label">Minimum coupling strength: {minWeight.toFixed(2)}</label>
          <input id="min-weight" type="range" min={0.1} max={0.8} step={0.05} value={minWeight} onChange={(e) => setMinWeight(Number(e.target.value))} />
        </div>
        <div className="flex gap-3 text-xs text-slate-600" aria-label="Legend">
          {(['high', 'medium', 'low'] as const).map((k) => (
            <span key={k} className="inline-flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-full" style={{ background: RISK_COLORS[k] }} />{RISK_LABEL[k]}</span>
          ))}
          <span>Node size = lines of code · edge width = coupling</span>
        </div>
      </div>
      {error && <ErrorBanner message={error.message} onRetry={reload} />}
      {loading && !data && <Spinner label="Building graph…" />}
      {data && data.nodes.length === 0 && <InfoBanner>No file pairs reach this coupling strength. Lower the threshold to see weaker relationships.</InfoBanner>}
      {data && data.nodes.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-[1fr_16rem]">
          <div ref={container} className="h-[28rem] rounded-lg border border-slate-200 bg-white" role="img" aria-label={`Change-coupling graph with ${data.nodes.length} files and ${data.edges.length} relationships`} />
          <aside className="rounded-lg border border-slate-200 p-3 text-sm" aria-live="polite">
            {selected ? (
              <div className="space-y-2">
                <div className="break-all font-mono text-xs">{selected.label}</div>
                <RiskBadge level={selected.riskLevel} />
                <div>Risk score <strong>{selected.riskScore}</strong> · rank {selected.rank}</div>
                <button className="btn btn-secondary" onClick={() => navigate(`/analyses/${analysisId}/files/${selected.fileId}`)}>Open file details</button>
              </div>
            ) : (
              <p className="text-slate-500">Click a node to highlight its neighbours and inspect the file.</p>
            )}
          </aside>
        </div>
      )}
      {data && <p className="mt-2 text-xs text-slate-500">{data.note}</p>}
    </div>
  );
}
