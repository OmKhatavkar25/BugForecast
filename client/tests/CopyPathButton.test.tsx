import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CopyPathButton } from '../src/components/ui/CopyPathButton';

const setClipboard = (writeText: (t: string) => Promise<void>) =>
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

afterEach(() => vi.restoreAllMocks());

describe('CopyPathButton', () => {
  it('copies the path with the Clipboard API and shows confirmation', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard(writeText);
    render(<CopyPathButton path="src/auth/tokens.js" />);
    await userEvent.click(screen.getByRole('button', { name: /copy file path/i }));
    expect(writeText).toHaveBeenCalledWith('src/auth/tokens.js');
    expect(await screen.findByText('Copied!')).toBeInTheDocument();
  });

  it('falls back to execCommand when the Clipboard API fails', async () => {
    setClipboard(vi.fn().mockRejectedValue(new Error('denied')));
    const exec = vi.fn().mockReturnValue(true);
    (document as unknown as { execCommand: typeof exec }).execCommand = exec;
    render(<CopyPathButton path="a/b.js" />);
    await userEvent.click(screen.getByRole('button', { name: /copy file path/i }));
    await waitFor(() => expect(exec).toHaveBeenCalledWith('copy'));
  });
});
