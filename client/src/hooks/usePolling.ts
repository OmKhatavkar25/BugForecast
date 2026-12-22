import { useCallback, useEffect, useRef, useState } from 'react';

export interface AsyncState<T> {
  data: T | null;
  error: Error | null;
  loading: boolean;
  reload: () => void;
}

/** Runs `fn` on mount and whenever `deps` change; ignores results from superseded calls. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): AsyncState<T> {
  const [state, setState] = useState<{ data: T | null; error: Error | null; loading: boolean }>({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    fnRef.current().then(
      (data) => live && setState({ data, error: null, loading: false }),
      (error) => live && setState((s) => ({ data: s.data, error: error as Error, loading: false })),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  return { ...state, reload: useCallback(() => setTick((t) => t + 1), []) };
}

/**
 * Polls `fn` every `intervalMs` (2-3 s for job progress) until `done(result)` is true or `enabled` is false.
 */
export function usePolling<T>(fn: () => Promise<T>, opts: { intervalMs?: number; enabled: boolean; done: (v: T) => boolean }): { data: T | null; error: Error | null } {
  const { intervalMs = 2500, enabled, done } = opts;
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const fnRef = useRef(fn);
  const doneRef = useRef(done);
  fnRef.current = fn;
  doneRef.current = done;

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const v = await fnRef.current();
        if (!live) return;
        setData(v);
        setError(null);
        if (doneRef.current(v)) return;
      } catch (e) {
        if (!live) return;
        setError(e as Error);
      }
      timer = setTimeout(tick, intervalMs);
    };
    void tick();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [enabled, intervalMs]);

  return { data, error };
}
