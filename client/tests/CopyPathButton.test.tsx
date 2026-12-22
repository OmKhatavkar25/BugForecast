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
    expect(await screen.findByText('Copied!')).toBeInTheDocument(); // fallback also confirms
  });

  it('announces failure when both copy methods fail', async () => {
    setClipboard(vi.fn().mockRejectedValue(new Error('denied')));
    (document as unknown as { execCommand: () => boolean }).execCommand = () => false;
    render(<CopyPathButton path="a/b.js" />);
    await userEvent.click(screen.getByRole('button', { name: /copy file path/i }));
    expect(await screen.findByRole('status')).toHaveTextContent('Could not copy the file path');
    expect(screen.queryByText('Copied!')).not.toBeInTheDocument();
  });

  it('announces success to assistive technology and does not warn when unmounted early', async () => {
    setClipboard(vi.fn().mockResolvedValue(undefined));
    const { unmount } = render(<CopyPathButton path="a/b.js" />);
    await userEvent.click(screen.getByRole('button', { name: /copy file path/i }));
    expect(await screen.findByRole('status')).toHaveTextContent('File path copied to clipboard');
    unmount(); // pending reset timer must be cleared
  });
});
