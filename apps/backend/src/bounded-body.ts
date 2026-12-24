/** Bounds the wait even when a dependency ignores the abort signal. Callers never retry the uncertain effect. */
export function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  const reason = () => signal.reason ?? new Error("read_gate_aborted");
  if (signal.aborted) return Promise.reject(reason());
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(reason());
    signal.addEventListener("abort", stop, { once: true });
    void work.then(
      (value) => {
        signal.removeEventListener("abort", stop);
        if (signal.aborted) stop();
        else resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", stop);
        reject(error);
      },
    );
  });
}

/** Reads a whole body, or fails with `read_gate_body_limit` as soon as it is larger than `limit` bytes. */
export async function boundedBody(body: ReadableStream<Uint8Array> | null, limit: number, signal?: AbortSignal): Promise<Uint8Array> {
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  let used = 0;
  try {
    for (;;) {
      signal?.throwIfAborted();
      const next = reader.read();
      const row = await (signal ? abortable(next, signal) : next);
      if (row.done) break;
      used += row.value.length;
      if (used > limit) throw new Error("read_gate_body_limit");
      parts.push(row.value);
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
  const out = new Uint8Array(used);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
