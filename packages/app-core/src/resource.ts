import { useCallback, useEffect, useRef, useState } from "react";

export type AsyncResourceState<T> =
  | { status: "idle"; data: null; error: null }
  | { status: "loading"; data: T | null; error: null }
  | { status: "ready"; data: T; error: null }
  | { status: "error"; data: T | null; error: Error };

export function errorOf(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

/** Small DOM-free async resource primitive. IdentityKey prevents stale responses from racing a newer input. */
export function useAsyncResource<T>(
  identityKey: string | null,
  load: (signal: AbortSignal) => Promise<T>,
): [AsyncResourceState<T>, () => void] {
  const [state, setState] = useState<AsyncResourceState<T>>({
    status: "idle",
    data: null,
    error: null,
  });
  const generation = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  const start = useCallback(() => {
    if (identityKey === null) {
      setState({ status: "idle", data: null, error: null });
      return;
    }
    const current = ++generation.current;
    const controller = new AbortController();
    setState((previous) => ({ status: "loading", data: previous.data, error: null }));
    void loadRef.current(controller.signal).then(
      (data) => {
        if (generation.current === current && !controller.signal.aborted)
          setState({ status: "ready", data, error: null });
      },
      (error: unknown) => {
        if (generation.current === current && !controller.signal.aborted) {
          setState((previous) => ({ status: "error", data: previous.data, error: errorOf(error) }));
        }
      },
    );
    return controller;
  }, [identityKey]);

  useEffect(() => {
    const controller = start();
    return () => controller?.abort();
  }, [start]);

  return [state, start];
}
