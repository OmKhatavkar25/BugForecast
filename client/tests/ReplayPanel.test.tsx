import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ReplayPanel from '../src/components/ReplayPanel';
import { api } from '../src/services/api';
import type { AnalysisDetail, EvaluationResponse } from '../src/types/api';

vi.mock('../src/services/api', async (orig) => {
  const actual = await orig<typeof import('../src/services/api')>();
  return { ...actual, api: { ...actual.api, reveal: vi.fn(), getEvaluation: vi.fn(), getJob: vi.fn() } };
});
// Recharts needs layout in the browser; the chart itself is not under test here.
vi.mock('../src/components/Charts', () => ({ MetricComparison: () => <div data-testid="metric-chart" /> }));

const reveal = vi.mocked(api.reveal);
const getEvaluation = vi.mocked(api.getEvaluation);

const detail = (over: Partial<AnalysisDetail['analysis']> = {}, revealed = false): AnalysisDetail => ({
  analysis: {
    id: 'a1', repositoryId: 'r1', mode: 'historical', status: 'completed', snapshotSha: 'abcdef1234567890', snapshotDate: '2024-01-01T00:00:00Z', predictionHorizonDays: 90,
    modelVersion: '1.0.0', featureSchemaVersion: '1.0.0', windowComplete: true, totalFiles: 40, summary: { high: 8, medium: 12, low: 20 }, createdAt: '2025-01-01T00:00:00Z',
    replayIntegrity: { kind: 'held-out-repository', note: 'This repository was never used for training or model selection.', trustworthy: true }, ...over,
  },
  repository: null, job: null, revealed, directories: [], model: null,
});

const evaluation: EvaluationResponse = {
  evaluation: {
    id: 'e1', status: 'revealed', windowStart: '2024-01-01T00:00:00Z', windowEnd: '2024-03-31T00:00:00Z', candidateFiles: 40, censoredFiles: 1, unmatchedFiles: 0, actualBugFixedFiles: 10, topRankedFiles: 8,
    metrics: { model: { recallAt20: 0.6, precisionAt20: 0.75, hits: 6 }, baseline: { recallAt20: 0.4, precisionAt20: 0.5, hits: 4 }, review: {} },
  },
  topK: 8,
  modelTop: [{ id: 'f1', filePath: 'src/hot.js', position: 1, riskScore: 100, riskLevel: 'high', commits90: 9, outcome: { status: 'fixed', fixCommits: [{ sha: 'a', date: '2024-02-01T00:00:00Z', subject: 'fix crash' }] } }],
  baselineTop: [{ id: 'f2', filePath: 'src/busy.js', position: 1, riskScore: 90, riskLevel: 'high', commits90: 12, outcome: { status: 'no-fix', fixCommits: [] } }],
  missedFixes: [{ id: 'f3', filePath: 'src/quiet.js', position: 30, riskScore: 20, riskLevel: 'low', commits90: 0, outcome: { status: 'fixed', fixCommits: [] } }],
  note: 'Outcomes are proxies derived from commit messages.',
};

beforeEach(() => {
  reveal.mockReset();
  getEvaluation.mockReset();
});

const renderPanel = (d: AnalysisDetail, onRevealed = vi.fn()) => render(<MemoryRouter><ReplayPanel detail={d} onRevealed={onRevealed} /></MemoryRouter>);

describe('ReplayPanel', () => {
  it('hides outcomes until the user reveals them and does not fetch the evaluation early', () => {
    renderPanel(detail());
    expect(screen.getByText(/actual outcomes are hidden/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /reveal actual outcomes/i })).toBeEnabled();
    expect(screen.queryByText(/recall@20/i)).not.toBeInTheDocument();
    expect(getEvaluation).not.toHaveBeenCalled();
  });

  it('shows the integrity banner, including a warning for non-held-out repositories', () => {
    renderPanel(detail({ replayIntegrity: { kind: 'in-training-data', note: 'This repository was part of the training data.', trustworthy: false } }));
    expect(screen.getByRole('note')).toHaveTextContent(/interpret with caution/i);
    expect(screen.getByRole('note')).toHaveTextContent(/part of the training data/i);
  });

  it('reveals the evaluation and tells the parent', async () => {
    reveal.mockResolvedValue({ alreadyRevealed: true, evaluation: evaluation.evaluation });
    getEvaluation.mockResolvedValue(evaluation);
    const onRevealed = vi.fn();
    renderPanel(detail(), onRevealed);
    await userEvent.click(screen.getByRole('button', { name: /reveal actual outcomes/i }));
    expect(await screen.findByText(/predictions below were stored/i)).toBeInTheDocument();
    expect(screen.getByText('60.0%')).toBeInTheDocument();
    expect(screen.getByText('40.0%')).toBeInTheDocument();
    expect(screen.getByText('src/hot.js')).toBeInTheDocument();
    expect(screen.getByText('src/quiet.js')).toBeInTheDocument();
    expect(screen.getByText(/20.0 percentage points more/i)).toBeInTheDocument();
    expect(onRevealed).toHaveBeenCalled();
  });

  it('loads the evaluation straight away for an analysis that is already revealed', async () => {
    getEvaluation.mockResolvedValue(evaluation);
    renderPanel(detail({}, true));
    expect(await screen.findByText('src/busy.js')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /reveal actual outcomes/i })).not.toBeInTheDocument();
  });

  it('is honest when the baseline wins', async () => {
    const worse = structuredClone(evaluation);
    worse.evaluation.metrics.model.recallAt20 = 0.3;
    getEvaluation.mockResolvedValue(worse);
    renderPanel(detail({}, true));
    expect(await screen.findByText(/baseline did better than the model/i)).toBeInTheDocument();
  });

  it('shows the reveal error instead of failing silently', async () => {
    reveal.mockRejectedValue(new Error('This analysis has no complete 90-day window.'));
    renderPanel(detail());
    await userEvent.click(screen.getByRole('button', { name: /reveal actual outcomes/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/no complete 90-day window/i));
  });

  it('explains that latest analyses have no replay', () => {
    renderPanel(detail({ mode: 'latest', windowComplete: false }));
    expect(screen.getByText(/available for analyses created in/i)).toBeInTheDocument();
  });
});

describe('ReplayPanel with no fixes in the window', () => {
  it('says recall is undefined instead of claiming a tie', async () => {
    const none = structuredClone(evaluation);
    none.evaluation.actualBugFixedFiles = 0;
    none.evaluation.metrics = { model: { precisionAt20: 0, hits: 0 }, baseline: { precisionAt20: 0, hits: 0 }, review: {} };
    getEvaluation.mockResolvedValue(none);
    renderPanel(detail({}, true));
    expect(await screen.findByText(/recall is undefined/i)).toBeInTheDocument();
    expect(screen.queryByText(/same share of fixed files/i)).not.toBeInTheDocument();
  });
});
