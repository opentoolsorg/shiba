import { useCallback, useEffect, useRef, useState } from "react";
import { integrationOAuthTarget, ownedAppConnections } from "../integration-oauth";
import { employeeToolPolicyHref } from "../employee-tool-policy-link";

const buttonClass = "min-h-11 rounded border border-(--border-1) px-3 py-1 text-sm disabled:opacity-50";

type ResumeOutcome =
  | { status: "pending_connection"; resourceId?: string }
  | { status: "awaiting_approval"; approvalId?: string }
  | { status: "completed"; replayed?: boolean }
  | { status: "unknown" }
  | { status: "not_pending"; pauseStatus: string }
  | { status: "failed"; code: string };

function outcomeText(outcome: ResumeOutcome): string {
  if (outcome.status === "pending_connection") return "The app account or the employee's permission for it is not ready yet. Finish both, then resume again.";
  if (outcome.status === "awaiting_approval") return "Run resumed. The exact action is waiting for human approval before it runs.";
  if (outcome.status === "completed") return outcome.replayed ? "Run resumed. The earlier result was already recorded, so nothing ran twice." : "Run resumed and the call completed.";
  if (outcome.status === "unknown") return "The call may have gone through. Check the app before you ask for it again.";
  if (outcome.status === "not_pending") return `This call is already ${outcome.pauseStatus.replaceAll("_", " ")}.`;
  return "The run could not resume. Review the app account and employee permissions, then start the task again.";
}

interface ConnectAppCardProps {
  runId: string;
  sessionId?: string;
  blockId: string;
  employeeId: string;
  providerKey: string;
  prompt: string;
  actionLabel: string;
  connectLabel: string;
  resumeLabel: string;
  cancelled?: boolean;
}

/** A paused run waiting on an app account. Connect first; resuming asks the Worker again. */
export function ConnectAppCard(props: ConnectAppCardProps) {
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [outcome, setOutcome] = useState<ResumeOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(false);
  const popup = useRef<Window | null>(null);
  const controller = useRef(new AbortController());

  const readAccounts = useCallback(async () => {
    if (!alive.current) return;
    try {
      const connections = await ownedAppConnections(controller.current.signal);
      if (!alive.current) return;
      setConnected(connections.some((connection) => connection.providerKey === props.providerKey && connection.executionReady === true));
      setError(null);
    } catch (caught) {
      if (alive.current) setError(caught instanceof Error ? caught.message : "App accounts are unavailable.");
    }
  }, [props.providerKey]);

  useEffect(() => {
    alive.current = true;
    const abort = new AbortController();
    controller.current = abort;
    void readAccounts();
    const onFocus = () => {
      if (popup.current?.closed !== false) { popup.current = null; setConnecting(false); }
      void readAccounts();
    };
    const timer = window.setInterval(() => {
      if (popup.current?.closed) { popup.current = null; setConnecting(false); }
      if (popup.current || !alive.current) return;
      void readAccounts();
    }, 5_000);
    window.addEventListener("focus", onFocus);
    return () => {
      alive.current = false;
      abort.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      popup.current?.close();
      popup.current = null;
    };
  }, [readAccounts]);

  const connect = async () => {
    if (connecting || resuming) return;
    setError(null);
    const opened = window.open("about:blank", "_blank", "width=520,height=720");
    if (!opened) { setError("Allow a new sign-in window for Shiba, then try again."); return; }
    try { opened.opener = null; if (opened.opener !== null) throw new Error("isolation_unavailable"); }
    catch { opened.close(); setError("The sign-in window could not be isolated. No account was connected."); return; }
    setConnecting(true);
    try {
      const response = await fetch("/api/integrations/provider/connect", {
        method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerKey: props.providerKey }),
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

  const resume = async () => {
    if (resuming || connecting) return;
    setResuming(true);
    setError(null);
    try {
      const query = props.sessionId ? `?session=${encodeURIComponent(props.sessionId)}` : "";
      const response = await fetch(`/api/runs/${encodeURIComponent(props.runId)}/ui-blocks/${encodeURIComponent(props.blockId)}/answer${query}`, {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blockId: props.blockId, confirmed: true }),
      });
      const body = await response.json().catch(() => null) as { error?: string; resourceId?: string; resume?: ResumeOutcome } | null;
      if (response.status === 409 && body?.error === "app_connection_missing") {
        setConnected(false);
        setOutcome({ status: "pending_connection", ...(body.resourceId ? { resourceId: body.resourceId } : {}) });
        return;
      }
      if (!response.ok || !body?.resume) throw new Error(body?.error ?? `Resume failed (${response.status}).`);
      setOutcome(body.resume);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The run could not resume.");
    } finally { setResuming(false); }
  };

  return (
    <section aria-label="Connect an app to resume" className="my-3 rounded border border-(--border-1) bg-(--panel) p-4 text-(--fg)">
      <h3 className="font-semibold">Connect {props.providerKey} to continue</h3>
      <p className="mb-3 mt-1 whitespace-pre-wrap text-sm">{props.prompt}</p>
      <p className="mb-3 text-xs">Paused action: {props.actionLabel}</p>
      <fieldset disabled={props.cancelled || Boolean(outcome) || resuming} className="flex flex-wrap gap-2">
        <button className={buttonClass} type="button" disabled={connecting} onClick={() => void connect()}>
          {connecting ? "Waiting for sign-in…" : props.connectLabel}
        </button>
        <button className={buttonClass} type="button" disabled={!connected || resuming} onClick={() => void resume()}>
          {resuming ? "Resuming…" : props.resumeLabel}
        </button>
      </fieldset>
      {!connected && !outcome ? <p className="mt-2 text-xs">Connect the account to enable resuming.</p> : null}
      <p className="mt-2 text-xs"><a className="underline" href={employeeToolPolicyHref(props.employeeId)} target="_blank" rel="noopener noreferrer">Review this employee's app grants in Tool policy</a> (opens in a new tab; this run stays paused here).</p>
      {error ? <p role="alert" className="mt-2 text-sm text-(--destructive)">{error}</p> : null}
      {outcome ? <p role="status" className="mt-3 whitespace-pre-wrap text-sm">{outcomeText(outcome)}</p> : props.cancelled ? <p role="status">Question cancelled.</p> : null}
    </section>
  );
}
