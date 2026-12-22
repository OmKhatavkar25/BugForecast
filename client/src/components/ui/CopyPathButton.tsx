import { useState, useCallback } from 'react';

export function CopyPathButton({ path }: { path: string }) {
  const [copied, setCopied] = useState(false);

  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(path);
      setCopied(true);
      // reset after 2.5 s only if the mount hasn't been torn down
      setTimeout(() => setCopied(false), 2500);
    } catch (e) {
      // fallback for older browsers / environments without Clipboard API
      const textarea = document.createElement('textarea');
      textarea.value = path;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand('copy');
      } catch (_) {
        // ignore
      }
      document.body.removeChild(textarea);
    }
  }, [path]);

  return (
    <button
      onClick={copy}
      className="rounded-md bg-slate-100 px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-200 transition-colors"
      aria-label="Copy file path"
    >
      {copied ? (
        <>
          <svg
            className="h-4 w-4 text-slate-400"
            viewBox="0 0 20 20"
            fill="currentColor"
          >
            <path d="M8 16a4 4 0 100-8 4 4 0 000 8zM12 8a4 4 0 100-8 4 4 0 000 8zM16 12a4 4 0 1 0-8 0 4 4 0 0 0 8 0z" />
          </svg>
          <span className="ml-1 text-xs font-medium text-slate-400">Copied!</span>
        </>
      ) : (
        'Copy'
      )}
    </button>
  );
}
