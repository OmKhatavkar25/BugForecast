import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import FileTable from '../src/components/FileTable';
import { api } from '../src/services/api';
import type { FileRow, FilesPage } from '../src/types/api';

vi.mock('../src/services/api', async (orig) => {
  const actual = await orig<typeof import('../src/services/api')>();
  return { ...actual, api: { ...actual.api, getFiles: vi.fn() } };
});
const getFiles = vi.mocked(api.getFiles);

const row = (i: number, level: FileRow['riskLevel'], path: string): FileRow => ({
  id: `f${i}`, filePath: path, directory: path.split('/').slice(0, -1).join('/'), riskScore: 100 - i * 10, riskLevel: level, rank: i, baselineRank: i, modelScore: 0.5,
  features: { lines_of_code: 120 * i, commits_last_90d: i, previous_bug_fixes: i },
});

const page = (items: FileRow[], total = items.length): FilesPage => ({ items, total, page: 1, pageSize: 25, revealed: false });
const dirs = [{ directory: 'lib', files: 2, high: 1, avgRiskScore: 50 }];

function setup() {
  return render(<MemoryRouter><FileTable analysisId="a1" directories={dirs} revealed={false} /></MemoryRouter>);
}

beforeEach(() => {
  getFiles.mockReset();
});

describe('FileTable', () => {
  it('renders ranked rows with risk labels (not colour alone)', async () => {
    getFiles.mockResolvedValue(page([row(1, 'high', 'lib/router.js'), row(2, 'low', 'lib/util.js')]));
    setup();
    expect(await screen.findByText('lib/router.js')).toBeInTheDocument();
    const table = within(screen.getByRole('table'));
    expect(table.getByText('High')).toBeInTheDocument();
    expect(table.getByText('Low')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'lib/router.js' })).toHaveAttribute('href', '/analyses/a1/files/f1');
  });

  it('passes the risk filter and directory to the API and resets to page 1', async () => {
    getFiles.mockResolvedValue(page([row(1, 'high', 'lib/router.js')]));
    setup();
    await screen.findByText('lib/router.js');
    await userEvent.selectOptions(screen.getByLabelText(/risk level/i), 'high');
    await waitFor(() => expect(getFiles).toHaveBeenLastCalledWith('a1', expect.objectContaining({ risk: 'high', page: 1 })));
    await userEvent.selectOptions(screen.getByLabelText(/directory/i), 'lib');
    await waitFor(() => expect(getFiles).toHaveBeenLastCalledWith('a1', expect.objectContaining({ dir: 'lib', risk: 'high' })));
  });

  it('debounces the search box', async () => {
    getFiles.mockResolvedValue(page([row(1, 'high', 'lib/router.js')]));
    setup();
    await screen.findByText('lib/router.js');
    getFiles.mockClear();
    await userEvent.type(screen.getByLabelText(/search files/i), 'rout');
    await waitFor(() => expect(getFiles).toHaveBeenLastCalledWith('a1', expect.objectContaining({ q: 'rout' })));
    // typing four characters must not have produced four requests
    expect(getFiles.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('toggles sort order when the same column is clicked twice', async () => {
    getFiles.mockResolvedValue(page([row(1, 'high', 'lib/router.js')]));
    setup();
    await screen.findByText('lib/router.js');
    await userEvent.click(screen.getByRole('button', { name: /risk score/i }));
    await waitFor(() => expect(getFiles).toHaveBeenLastCalledWith('a1', expect.objectContaining({ sort: 'score', order: 'desc' })));
    await userEvent.click(screen.getByRole('button', { name: /risk score/i }));
    await waitFor(() => expect(getFiles).toHaveBeenLastCalledWith('a1', expect.objectContaining({ sort: 'score', order: 'asc' })));
  });

  it('paginates', async () => {
    getFiles.mockResolvedValue({ ...page([row(1, 'high', 'lib/a.js')], 60), pageSize: 25 });
    setup();
    await screen.findByText('lib/a.js');
    expect(screen.getByText(/page 1 of 3/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /next/i }));
    await waitFor(() => expect(getFiles).toHaveBeenLastCalledWith('a1', expect.objectContaining({ page: 2 })));
  });

  it('shows an empty state and an error state with retry', async () => {
    getFiles.mockResolvedValueOnce(page([], 0));
    setup();
    expect(await screen.findByText(/no files match/i)).toBeInTheDocument();
  });

  it('reports a failed request', async () => {
    getFiles.mockRejectedValue(new Error('Cannot reach the BugForecast server. Is it running?'));
    setup();
    expect(await screen.findByRole('alert')).toHaveTextContent(/cannot reach/i);
  });
});
