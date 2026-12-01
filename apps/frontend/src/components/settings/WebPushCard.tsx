import { useCallback, useEffect, useState, type JSX } from "react";
import { currentWebPushSubscription, subscribeToWebPush, unsubscribeFromWebPush, WebPushError, webPushSupported } from "../../webpush";
import { Card } from "../settings-ui";

type Status = "loading" | "unsupported" | "not_configured" | "denied" | "off" | "on" | "error";

function messageFor(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Browser push subscription controls. Endpoint URLs and encryption keys never render here. */
export function WebPushCard(): JSX.Element {
  const supported = webPushSupported();
  const [status, setStatus] = useState<Status>(supported ? "loading" : "unsupported");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!webPushSupported()) {
      setStatus("unsupported");
      return;
    }
    if (Notification.permission === "denied") {
      setStatus("denied");
      return;
    }
    try {
      const subscription = await currentWebPushSubscription();
      setStatus(subscription ? "on" : "off");
    } catch {
      setStatus("off");
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const subscribe = async () => {
    setBusy(true);
    setError("");
    try {
      await subscribeToWebPush();
      setStatus("on");
    } catch (cause) {
      if (cause instanceof WebPushError && cause.code === "not_configured") setStatus("not_configured");
      else if (cause instanceof WebPushError && cause.code === "permission_denied") setStatus("denied");
      else setStatus("error");
      setError(messageFor(cause));
    } finally {
      setBusy(false);
    }
  };

  const unsubscribe = async () => {
    setBusy(true);
    setError("");
    try {
      await unsubscribeFromWebPush();
      setStatus("off");
    } catch (cause) {
      setError(messageFor(cause));
    } finally {
      setBusy(false);
    }
  };

  const copy = {
    loading: ["Checking this browser…", "Shiba is checking whether this browser can receive push notifications."],
    unsupported: ["Browser push unavailable", "This browser does not expose service-worker push notifications. You can still use the in-app inbox."],
    not_configured: ["Browser push not configured", "This deployment does not have VAPID keys configured. Ask the operator to configure Web Push."],
    denied: ["Notifications blocked", "The browser has denied notification permission. Enable notifications for this site in browser settings, then retry."],
    off: ["Browser push is off", "Receive approval and run wake-ups in this browser. Payloads are encrypted for the browser when the push service supports RFC 8291."],
    on: ["Browser push is on", "This browser is registered for encrypted approval and run wake-ups. Endpoint material and encryption keys stay hidden from the interface."],
    error: ["Browser push needs attention", "The last browser push operation did not complete."],
  }[status];

  return (
    <Card>
      <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-sm font-medium text-[var(--fg)]">{copy[0]}</p>
          <p className="mt-1 text-xs leading-relaxed text-[var(--muted-foreground-2)]">{copy[1]}</p>
          {error ? <p role="alert" className="mt-2 text-xs text-[var(--destructive)]">{error}</p> : null}
        </div>
        {status === "off" || status === "error" ? (
          <button type="button" disabled={busy} onClick={() => void subscribe()} className="min-h-11 shrink-0 rounded-lg bg-[var(--primary)] px-4 text-sm font-semibold text-[var(--primary-text)] disabled:opacity-60">
            {busy ? "Enabling…" : "Enable browser push"}
          </button>
        ) : null}
        {status === "on" ? (
          <button type="button" disabled={busy} onClick={() => void unsubscribe()} className="min-h-11 shrink-0 rounded-lg border border-[var(--border-1)] px-4 text-sm font-semibold text-[var(--fg)] disabled:opacity-60">
            {busy ? "Turning off…" : "Turn off"}
          </button>
        ) : null}
      </div>
    </Card>
  );
}
