import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import RepositoryForm from '../src/components/RepositoryForm';
import { api, ApiRequestError } from '../src/services/api';

vi.mock('../src/services/api', async (orig) => {
  const actual = await orig<typeof import('../src/services/api')>();
  return { ...actual, api: { ...actual.api, createAnalysis: vi.fn() } };
});

const create = vi.mocked(api.createAnalysis);

function setup() {
  return render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<RepositoryForm />} />
        <Route path="/analyses/:id" element={<div>analysis page</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  create.mockReset();
});

describe('RepositoryForm', () => {
  it('shows a validation error and does not call the API for an invalid URL', async () => {
    setup();
    await userEvent.type(screen.getByLabelText(/public github repository/i), 'https://gitlab.com/a/b');
    await userEvent.click(screen.getByRole('button', { name: /analyse repository/i }));
    expect(await screen.findByText(/only github\.com repositories/i)).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it('requires a date in historical mode', async () => {
    setup();
    await userEvent.type(screen.getByLabelText(/public github repository/i), 'https://github.com/expressjs/express');
    await userEvent.click(screen.getByLabelText(/historical replay/i));
    await userEvent.click(screen.getByRole('button', { name: /start historical analysis/i }));
    expect(await screen.findByText(/choose a snapshot date/i)).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it('submits a latest analysis with the fixed 90-day horizon and navigates to it', async () => {
    create.mockResolvedValue({ analysis: { id: 'a1' } as never, job: null, deduplicated: false });
    setup();
    await userEvent.type(screen.getByLabelText(/public github repository/i), 'https://github.com/expressjs/express');
    await userEvent.click(screen.getByRole('button', { name: /analyse repository/i }));
    await waitFor(() => expect(screen.getByText('analysis page')).toBeInTheDocument());
    expect(create).toHaveBeenCalledWith({ repositoryUrl: 'https://github.com/expressjs/express', mode: 'latest', predictionHorizonDays: 90 });
  });

  it('submits a historical analysis with its date', async () => {
    create.mockResolvedValue({ analysis: { id: 'a2' } as never, job: null, deduplicated: false });
    setup();
    await userEvent.type(screen.getByLabelText(/public github repository/i), 'https://github.com/expressjs/express');
    await userEvent.click(screen.getByLabelText(/historical replay/i));
    fireEvent.change(screen.getByLabelText(/snapshot date/i), { target: { value: '2023-03-01' } });
    await userEvent.click(screen.getByRole('button', { name: /start historical analysis/i }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create).toHaveBeenCalledWith({ repositoryUrl: 'https://github.com/expressjs/express', mode: 'historical', snapshotDate: '2023-03-01', predictionHorizonDays: 90 });
  });

  it('shows the server error message when the request is rejected', async () => {
    create.mockRejectedValue(new ApiRequestError('The repository history is too short.', 'INCOMPLETE_WINDOW', 422));
    setup();
    await userEvent.type(screen.getByLabelText(/public github repository/i), 'https://github.com/expressjs/express');
    await userEvent.click(screen.getByRole('button', { name: /analyse repository/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/history is too short/i);
  });

  it('fills the form from the bundled demo shortcut', async () => {
    setup();
    await userEvent.click(screen.getByRole('button', { name: /bundled synthetic demo/i }));
    expect(screen.getByLabelText(/public github repository/i)).toHaveValue('demo://synthetic-shop');
    expect(screen.getByLabelText(/snapshot date/i)).toHaveValue('2024-06-01');
  });
});
