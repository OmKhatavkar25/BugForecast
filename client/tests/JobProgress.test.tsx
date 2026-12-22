import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import JobProgress from '../src/components/JobProgress';
import type { Job } from '../src/types/api';

const job = (over: Partial<Job>): Job => ({ id: 'j1', analysisId: 'a1', type: 'repository-analysis', status: 'queued', progress: 0, currentStage: 'Waiting for a worker', error: null, attempts: 1, ...over });

describe('JobProgress', () => {
  it('renders nothing without a job', () => {
    const { container } = render(<JobProgress job={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the stage, percentage and ordered stage chips while running', () => {
    render(<JobProgress job={job({ status: 'extracting', progress: 55, currentStage: 'Extracting file metrics' })} />);
    expect(screen.getByText('55%')).toBeInTheDocument();
    expect(screen.getByText('Extracting file metrics')).toBeInTheDocument();
    expect(screen.getByText(/✓ Cloning/)).toBeInTheDocument();
    expect(screen.getByText('Predicting')).toBeInTheDocument();
  });

  it('mentions retries', () => {
    render(<JobProgress job={job({ status: 'cloning', progress: 10, attempts: 2, currentStage: 'Cloning repository' })} />);
    expect(screen.getByText(/attempt 2/i)).toBeInTheDocument();
  });

  it('shows the failure message as an alert', () => {
    render(<JobProgress job={job({ status: 'failed', error: { code: 'GIT_TIMEOUT', message: 'The clone timed out.' } })} />);
    expect(screen.getByRole('alert')).toHaveTextContent('The clone timed out.');
  });
});
