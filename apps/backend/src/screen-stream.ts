import { parseScreenStreamLine, SCREEN_STREAM_LIMITS, type ScreenStreamEnd, type ScreenStreamFrame } from "@shiba/shared";
import { scopedExec } from "./exec-allowlist.js";
import type { SandboxOps } from "./runtime.js";
import { shellJoin } from "./security.js";

const STREAM_EXEC_ALLOWLIST = [["shiba-run-computer", "stream"]] as const;
export type ScreenStreamEvent = ScreenStreamFrame | ScreenStreamEnd;

export const MAX_SCREEN_VIEWERS = 20;
/** Unread pictures that one slow viewer may keep in memory. */
export const SCREEN_VIEWER_BACKLOG = 8;

/** One picture of one screen for all its viewers. The last viewer to leave stops it. */
export class ScreenBroadcast {
  readonly #viewers = new Set<(event: ScreenStreamEvent) => void>();
  readonly #abort = new AbortController();
  #pump?: Promise<void>;

  /** `onClosed` runs before the viewers hear the end, so a viewer who comes back starts a new picture. */
  constructor(private readonly ops: SandboxOps, private readonly onClosed: () => void) {}

  get full(): boolean {
    return this.#viewers.size >= MAX_SCREEN_VIEWERS;
  }

  /** Returns the function that leaves. */
  join(viewer: (event: ScreenStreamEvent) => void): () => void {
    this.#viewers.add(viewer);
    return () => {
      if (!this.#viewers.delete(viewer) || this.#viewers.size > 0) return;
      this.onClosed();
      this.#abort.abort();
    };
  }

  /** Starts the picture for the first viewer. Later viewers get the same promise. */
  run(): Promise<void> {
    return (this.#pump ??= streamScreenFrames(this.ops, (event) => this.#send(event), this.#abort.signal)
      .catch(() => this.#send({ type: "end", reason: "unavailable", sequence: 0 })));
  }

  #send(event: ScreenStreamEvent): void {
    if (event.type === "end") this.onClosed();
    for (const viewer of [...this.#viewers]) viewer(event);
  }
}

/** Pump the sandbox driver's bounded JSON-lines JPEG stream. Viewing is read-only and never renews control. */
export async function streamScreenFrames(
  ops: SandboxOps,
  onEvent: (event: ScreenStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  let buffered = "";
  let invalid = false;
  let ended = false;
  const line = (raw: string) => {
    const event = parseScreenStreamLine(raw);
    if (!event) invalid = true;
    else {
      if (event.type === "end") ended = true;
      onEvent(event);
    }
  };
  const result = await scopedExec(ops, shellJoin(["shiba-run-computer", "stream"]), {
    timeoutMs: SCREEN_STREAM_LIMITS.durationMs + 5_000,
    allowlist: STREAM_EXEC_ALLOWLIST,
    signal,
    activeOnly: true,
    maxOutputChars: 8_192,
    onOutput: (stream, chunk) => {
      if (stream !== "stdout" || invalid || ended) return;
      buffered += chunk;
      let index = buffered.indexOf("\n");
      while (index >= 0) {
        const current = buffered.slice(0, index).trim();
        buffered = buffered.slice(index + 1);
        if (current) line(current);
        index = buffered.indexOf("\n");
      }
    },
  });
  const tail = buffered.trim();
  if (tail && !ended) line(tail);
  if (invalid || !ended || result.exitCode !== 0) throw new Error("screen_stream_unavailable");
}
