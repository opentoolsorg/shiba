import { parseScreenStreamLine, SCREEN_STREAM_LIMITS, type ScreenStreamEnd, type ScreenStreamFrame } from "@shiba/shared";
import { scopedExec } from "./exec-allowlist.js";
import type { SandboxOps } from "./runtime.js";
import { shellJoin } from "./security.js";

const STREAM_EXEC_ALLOWLIST = [["shiba-run-computer", "stream"]] as const;
export type ScreenStreamEvent = ScreenStreamFrame | ScreenStreamEnd;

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
