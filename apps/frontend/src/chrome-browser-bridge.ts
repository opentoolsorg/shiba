import { useEffect } from "react";
import { SHIBA_CHROME_EXTENSION_ID, chromeBrowserPendingResponseSchema } from "@shiba/shared";

type ChromeRuntime = {
  sendMessage?: (extensionId: string, message: unknown, callback?: (response: unknown) => void) => void;
  lastError?: unknown;
};

function chromeRuntime(): ChromeRuntime | null {
  return (globalThis as typeof globalThis & { chrome?: { runtime?: ChromeRuntime } }).chrome?.runtime ?? null;
}

function sendChromeMessage(message: unknown): Promise<{ ok?: boolean; error?: string } | null> {
  const runtime = chromeRuntime();
  const sendMessage = runtime?.sendMessage;
  if (!runtime || !sendMessage) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      sendMessage(SHIBA_CHROME_EXTENSION_ID, message, (response) => {
        if (runtime.lastError) resolve(null);
        else resolve(response && typeof response === "object" ? response as { ok?: boolean; error?: string } : null);
      });
    } catch { resolve(null); }
  });
}

/** Same-origin dashboard mediator. The extension receives no cookies or bearer credentials. */
export function ChromeBrowserBridge() {
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      let delay = 1000;
      try {
        const pending = await fetch("/api/chrome-browser/pending", { cache: "no-store" });
        if (pending.ok) {
          const parsed = chromeBrowserPendingResponseSchema.safeParse(await pending.json().catch(() => null));
          if (parsed.success) {
            if (parsed.data.state === "stopped") await fetch("/api/chrome-browser/stop", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => undefined);
            await sendChromeMessage({ version: 1, type: "shiba.connect" });
            for (const command of parsed.data.commands) {
              const accepted = await sendChromeMessage({ version: 1, type: "shiba.command", command });
              if (accepted?.ok) delay = 300;
            }
          }
        }
      } catch {}
      if (!cancelled) timer = setTimeout(poll, delay);
    };
    void poll();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, []);
  return null;
}
