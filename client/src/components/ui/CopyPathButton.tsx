import { useCallback, useEffect, useRef, useState } from 'react';

/** Last-resort copy for browsers/contexts without the async Clipboard API (e.g. non-secure origins). */
function legacyCopy(text: string): boolean {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}

export function CopyPathButton({ path }: { path: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []); // no state update after unmount

  const copy = useCallback(async () => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(path);
      ok = true;
    } catch {
      ok = legacyCopy(path);
    }
    setState(ok ? 'copied' : 'failed');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('idle'), 2500);
  }, [path]);

  return (
    <>
      <button
        type="button"
        onClick={copy}
        className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-3 py-1.5 text-sm text-slate-600 transition-colors hover:bg-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
        aria-label="Copy file path"
      >
        {state === 'copied' ? (
          <>
            <svg className="h-4 w-4 text-emerald-600" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 10.5l4 4 8-9" />
            </svg>
            <span className="text-xs font-medium text-emerald-700">Copied!</span>
          </>
        ) : (
          'Copy'
        )}
      </button>
      {/* announced by screen readers; the visible label alone is not reliably read out */}
      <span role="status" aria-live="polite" className="sr-only">
        {state === 'copied' ? 'File path copied to clipboard' : state === 'failed' ? 'Could not copy the file path' : ''}
      </span>
    </>
  );
}
