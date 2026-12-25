import { vi } from "vitest";

/** Replaces `AbortSignal.timeout`, so a test ends the time limit by hand and never waits. */
export function heldTimeLimit() {
  const controller = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
  return {
    timeout,
    end: () => controller.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError")),
  };
}

/** A service that stops before its headers or inside its body. Only the request's own signal ends it. */
export function stalledAnswer(init: RequestInit | undefined, part: "headers" | "body", status = 200): Promise<Response> {
  const signal = init?.signal;
  if (!signal) return Promise.reject(new Error("The request has no signal."));
  const stopped = new Promise<never>((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  if (part === "headers") return stopped;
  return Promise.resolve(new Response(new ReadableStream({ start: (stream) => { stopped.catch((error) => stream.error(error)); } }), { status }));
}
