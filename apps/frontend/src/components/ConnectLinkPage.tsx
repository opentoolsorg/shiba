import { useCallback, useEffect, useRef, useState } from "react";
import {
  connectLinkCompleteResponseSchema,
  connectLinkRedeemResponseSchema,
  type ConnectLinkRedeemResponse,
  type ConnectLinkResumeState,
} from "@shiba/shared";
import { integrationOAuthTarget, ownedAppConnections } from "../integration-oauth";

const buttonClass = "min-h-11 rounded border border-(--border-1) px-3 py-1 text-sm disabled:opacity-50";

type LinkState =
  | { status: "loading" }
  | { status: "signed_out" }
  | { status: "unusable"; message: string }
  | { status: "ready"; link: ConnectLinkRedeemResponse };

/**
 * One redeem per token per page load. A link is single-use, so a second
 * redeem (React's development double effect, or a re-render) would read as
 * "already used"; share the first request instead.
 */
const redeemed = new Map<string, Promise<LinkState>>();

async function redeem(token: string): Promise<LinkState> {
  const response = await fetch("/api/connect-links/redeem", {
    method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });
  if (response.status === 401) return { status: "signed_out" };
  const body: unknown = await response.json().catch(() => null);
  if (response.status === 410) return { status: "unusable", message: "This link was already used or has expired. Ask again in the chat for a new one." };
  if (!response.ok) return { status: "unusable", message: "This link is not valid for the account you are signed in with." };
  const parsed = connectLinkRedeemResponseSchema.safeParse(body);
  return parsed.success
    ? { status: "ready", link: parsed.data }
    : { status: "unusable", message: "The link response could not be verified. Nothing was connected." };
}

function resumeText(state: ConnectLinkResumeState, appLabel: string): string {
  if (state === "awaiting_approval") return `${appLabel} is connected. The paused request is waiting for approval again before it runs.`;
  if (state === "needs_grant") return `${appLabel} is connected, but the employee is not yet allowed to use it. Allow it under What it may do, then ask again in the chat.`;
  if (state === "completed") return `${appLabel} is connected and the paused request finished.`;
  if (state === "unknown") return `${appLabel} is connected. The paused request may have gone through. Check ${appLabel} before you ask for it again.`;
  if (state === "failed") return `${appLabel} is connected, but the paused request could not be queued again. Ask again in the chat.`;
  return `${appLabel} is connected. You can go back to the chat.`;
}

/** Dashboard landing for a Connect link posted in chat. Connecting runs nothing. */
export function ConnectLinkPage({ token }: { token: string }) {
  const [state, setState] = useState<LinkState>({ status: "loading" });
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const popup = useRef<Window | null>(null);
  const providerKey = state.status === "ready" ? state.link.providerKey : null;

  useEffect(() => {
    let alive = true;
    let pending = redeemed.get(token);
    if (!pending) {
      pending = redeem(token).catch(() => ({ status: "unusable", message: "The link could not be checked. Try again from the chat." }) as const);
      redeemed.set(token, pending);
    }
    void pending.then((next) => {
      if (!alive) return;
      setState(next);
      // Keep the token while signed out so a reload after signing in still works.
      if (next.status !== "signed_out") window.history.replaceState(null, "", window.location.pathname);
    });
    return () => { alive = false; };
  }, [token]);

  const readAccounts = useCallback(async () => {
    if (!providerKey) return;
    try {
      const connections = await ownedAppConnections();
      setConnected(connections.some((connection) => connection.providerKey === providerKey && connection.executionReady === true));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "App accounts are unavailable.");
    }
  }, [providerKey]);

  useEffect(() => {
    if (!providerKey || done) return;
    void readAccounts();
    const timer = window.setInterval(() => {
      if (popup.current?.closed) { popup.current = null; setConnecting(false); }
      if (!popup.current) void readAccounts();
    }, 5_000);
    const onFocus = () => void readAccounts();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [providerKey, done, readAccounts]);

  const connect = async () => {
    if (!providerKey || connecting) return;
    setError(null);
    const opened = window.open("about:blank", "_blank", "width=520,height=720");
    if (!opened) { setError("Allow a new sign-in window for Shiba, then try again."); return; }
    try { opened.opener = null; if (opened.opener !== null) throw new Error("isolation_unavailable"); }
    catch { opened.close(); setError("The sign-in window could not be isolated. No account was connected."); return; }
    setConnecting(true);
    try {
      const response = await fetch("/api/integrations/provider/connect", {
        method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerKey }),
      });
      const body = await response.json().catch(() => null) as { redirectUrl?: string; error?: string } | null;
      if (!response.ok || typeof body?.redirectUrl !== "string") throw new Error(body?.error ?? `App sign-in is unavailable (${response.status}).`);
      opened.location.replace(integrationOAuthTarget(body.redirectUrl));
      popup.current = opened;
    } catch (caught) {
      opened.close();
      setConnecting(false);
      setError(caught instanceof Error ? caught.message : "App sign-in is unavailable.");
    }
  };

  const finish = async () => {
    if (state.status !== "ready" || finishing) return;
    setFinishing(true);
    setError(null);
    try {
      const response = await fetch(`/api/connect-links/${encodeURIComponent(state.link.linkId)}/complete`, {
        method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json" }, body: "{}",
      });
      const body: unknown = await response.json().catch(() => null);
      if (response.status === 409 && body && typeof body === "object" && "error" in body && body.error === "app_connection_missing") {
        setConnected(false);
        setError(`${state.link.appLabel} is not connected yet. Connect it first.`);
        return;
      }
      const parsed = connectLinkCompleteResponseSchema.safeParse(body);
      if (!response.ok || !parsed.success) throw new Error(`This link can no longer finish (${response.status}). Ask again in the chat.`);
      setDone(resumeText(parsed.data.resume, state.link.appLabel) + (parsed.data.notified ? " The chat was told." : ""));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "This link could not finish.");
    } finally { setFinishing(false); }
  };

  return (
    <main className="grid min-h-dvh place-items-center bg-(--bg) px-4 text-(--fg)">
      <section aria-label="Connect an app from chat" className="w-full max-w-md rounded border border-(--border-1) bg-(--panel) p-5">
        {state.status === "loading" ? <p role="status" className="text-sm">Checking the link…</p> : null}
        {state.status === "signed_out" ? (
          <p className="text-sm">Sign in to Shiba in this browser, then reload this page. <a className="underline" href="/app/">Sign in</a></p>
        ) : null}
        {state.status === "unusable" ? <p role="alert" className="text-sm">{state.message}</p> : null}
        {state.status === "ready" ? (
          <>
            <h1 className="text-lg font-semibold">Connect {state.link.appLabel}</h1>
            <p className="mb-3 mt-1 text-sm">
              Connecting signs in to your own {state.link.appLabel} account. It runs nothing; {state.link.hasPausedCall ? "the paused request asks for approval again." : "the chat is told when you finish."}
            </p>
            <div className="flex flex-wrap gap-2">
              <button className={buttonClass} type="button" disabled={connecting || connected || Boolean(done)} onClick={() => void connect()}>
                {connected ? `${state.link.appLabel} connected` : connecting ? "Waiting for sign-in…" : `Connect ${state.link.appLabel}`}
              </button>
              <button className={buttonClass} type="button" disabled={!connected || finishing || Boolean(done)} onClick={() => void finish()}>
                {finishing ? "Finishing…" : "Finish and tell the chat"}
              </button>
            </div>
            {done ? <p role="status" className="mt-3 text-sm">{done}</p> : null}
          </>
        ) : null}
        {error ? <p role="alert" className="mt-2 text-sm text-(--destructive)">{error}</p> : null}
      </section>
    </main>
  );
}
