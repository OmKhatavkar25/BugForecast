export const fmtDate = (iso?: string | null) => (iso ? new Date(iso).toISOString().slice(0, 10) : '-');
export const pct = (v?: number | null, digits = 0) => (v === undefined || v === null ? '-' : `${(v * 100).toFixed(digits)}%`);
export const signed = (v: number, digits = 2) => `${v >= 0 ? '+' : '-'}${Math.abs(v).toFixed(digits)}`;
export const num = (v?: number | null) => (v === undefined || v === null ? '-' : v.toLocaleString('en-US'));
export const basename = (p: string) => p.split('/').pop() ?? p;

export const RISK_COLORS = { high: '#dc2626', medium: '#d97706', low: '#059669' } as const;
export const RISK_LABEL = { high: 'High', medium: 'Medium', low: 'Low' } as const;
