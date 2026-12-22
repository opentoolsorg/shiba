import { useEffect } from "react";
import { SHIBA_CHROME_EXTENSION_ID, chromeBrowserPendingResponseSchema } from "@shiba/shared";

type ChromeRuntime = {
  sendMessage?: (extensionId: string, message: unknown, callback?: (response: unknown) => void) => void;
  lastError?: unknown;
};

function chromeRuntime(): ChromeRuntime | null {
  return (globalThis as typeof globalThis & { chrome?: { runtime?: ChromeRuntime } }).chrome?.runtime ?? null;
}

function sendChromeMessage(message: unknown): Promise<{ ok?: boolean; error?: string; commandId?: string; reconnectNonce?: string; stoppedAt?: number; result?: unknown } | null> {
  const runtime = chromeRuntime();
  const sendMessage = runtime?.sendMessage;
  if (!runtime || !sendMessage) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      sendMessage(SHIBA_CHROME_EXTENSION_ID, message, (response) => {
        if (runtime.lastError) resolve(null);
        else resolve(response && typeof response === "object" ? response as { ok?: boolean; error?: string; commandId?: string; reconnectNonce?: string; stoppedAt?: number; result?: unknown } : null);
      });
    } catch { resolve(null); }
  });
}

/** Same-origin dashboard mediator. The extension receives no cookies or bearer credentials. */
export function ChromeBrowserBridge({ sessionId = "default" }: { sessionId?: string }) {
  useEffect(() => {
    const sessionQuery = sessionId === "default" ? "" : `?session=${encodeURIComponent(sessionId)}`;
    const bridgeUrl = (path: string) => `${path}${sessionQuery}`;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A read claims the waiting commands, so only a page whose extension answers may read.
    let extensionAnswers = false;
    const poll = async () => {
      let delay = 1000;
      try {
        extensionAnswers ||= (await sendChromeMessage({ version: 1, type: "shiba.connect", backendStopped: false }))?.ok === true;
        if (cancelled) return;
        if (!extensionAnswers) {
          timer = setTimeout(poll, delay);
          return;
        }
        const pending = await fetch(bridgeUrl("/api/chrome-browser/pending"), { cache: "no-store" });
        if (pending.ok) {
          const parsed = chromeBrowserPendingResponseSchema.safeParse(await pending.json().catch(() => null));
          if (parsed.success) {
            if (parsed.data.state === "stopped") await fetch(bridgeUrl("/api/chrome-browser/stop"), { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => undefined);
            const connected = await sendChromeMessage({ version: 1, type: "shiba.connect", backendStopped: parsed.data.state === "stopped" });
            extensionAnswers = connected?.ok === true;
            if (connected?.reconnectNonce) {
              const resumed = await fetch(bridgeUrl("/api/chrome-browser/start"), {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ version: 1, reconnectNonce: connected.reconnectNonce }),
              }).catch(() => null);
              if (resumed?.ok) await sendChromeMessage({ version: 1, type: "shiba.resumed", reconnectNonce: connected.reconnectNonce });
            } else if (connected?.stoppedAt) await fetch(bridgeUrl("/api/chrome-browser/stop"), { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => undefined);
            for (const command of parsed.data.commands) {
              const completed = await sendChromeMessage({ version: 1, type: "shiba.command", command });
              if (completed?.ok) delay = 300;
              if (completed?.commandId && completed.result) {
                await fetch(bridgeUrl("/api/chrome-browser/result"), {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ version: 1, commandId: completed.commandId, result: completed.result }),
                }).catch(() => undefined);
              }
            }
          }
        }
      } catch {}
      if (!cancelled) timer = setTimeout(poll, delay);
    };
    void poll();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [sessionId]);
  return null;
}
