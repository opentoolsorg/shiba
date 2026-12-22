import { type JSX, useCallback, useEffect, useRef, useState } from "react";
import { teamWorkspaceHeaders, teamWorkspaceRequest } from "../../team-workspaces-client";
import { QUIET_BUTTON } from "../ui/button-classes";

interface RuntimeApproval {
  approvalId: string;
  employeeId: string;
  actorId: string;
  executionContextId?: string;
  /** Set on an MCP request. Its own server decides it, in Tool policy. */
  employeeContext?: unknown;
  action: string;
  payload: Record<string, unknown>;
  expiresAt: number;
}

function requestTitle({ action, payload }: RuntimeApproval): string {
  const target = payload.target as { name?: string } | undefined;
  if (action === "delegate_agent") return `Ask ${target?.name ?? "another employee"}`;
  if (action === "integrations.execute") return String(payload.toolSlug);
  if (payload.kind === "custom_api_request") return `${String(payload.apiName)}: ${action.replace(/_/g, " ")}`;
  return action.replace(/[_.]/g, " ");
}

/** The exact request, without the parts that only the server uses. */
function requestDetails({ action, payload }: RuntimeApproval): unknown {
  if (action === "delegate_agent") return { task: payload.task, context: payload.context, permissions: payload.permissions };
  return payload.kind === "custom_api_request" ? payload.request : payload;
}

/** This employee's requests that wait for a decision. The server alone decides who sees and answers each one. */
export function RuntimeApprovals({ agentId, name, workspaceId, revision, executionIds }: {
  agentId: string;
  name: string;
  workspaceId?: string;
  /** Changes when a turn ended, so the list is read again. */
  revision: string;
  /** The turns of the open conversation. A request from another chat continues there. */
  executionIds: readonly string[];
}): JSX.Element {
  const [approvals, setApprovals] = useState<RuntimeApproval[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const noticeRef = useRef<HTMLParagraphElement | null>(null);
  const reading = useRef(0);

  const refresh = useCallback(async () => {
    const read = ++reading.current;
    const body = await teamWorkspaceRequest<{ approvals?: RuntimeApproval[] }>("/api/employee-tools/approvals", { headers: teamWorkspaceHeaders(workspaceId) }).catch(() => null);
    if (read !== reading.current) return;
    setApprovals((body?.approvals ?? []).filter((item) => item.employeeId === agentId && !item.employeeContext && item.expiresAt > Date.now()));
  }, [agentId, workspaceId]);
  useEffect(() => {
    setNotice("");
    void refresh();
    return () => { reading.current += 1; };
  }, [refresh, revision]);

  // The pressed button goes away, so the keyboard and the screen reader move to the result.
  useEffect(() => { if (notice) noticeRef.current?.focus(); }, [notice]);

  const decide = async (approval: RuntimeApproval, approved: boolean) => {
    setBusy(true);
    setNotice("");
    try {
      await teamWorkspaceRequest(`/api/employee-tools/approvals/${encodeURIComponent(approval.approvalId)}`, {
        method: "POST", headers: teamWorkspaceHeaders(workspaceId), body: JSON.stringify({ employeeId: approval.employeeId, approved }),
      });
      const context = approval.executionContextId ?? "";
      const here = executionIds.includes(context) || Boolean(workspaceId && context.startsWith("delegation:u_"));
      const before = new Date(approval.expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      setNotice(!approved ? `Declined. ${name} will not do this.`
        : `Approved. Nothing ran yet. ${here ? "Send" : "In the chat that asked for it, send"} "Go on" before ${before}, and ${name} does this once.`);
    } catch {
      setNotice(`Your decision was not saved. The request may be too old. Ask ${name} again.`);
    } finally {
      await refresh();
      setBusy(false);
    }
  };

  return (
    <div className="shrink-0">
      <p role="status" className="sr-only">{approvals.length ? `${name} needs your approval.` : ""}</p>
      {approvals.length ? (
        <section aria-label="Waiting for your approval" className="mt-2 flex max-h-60 flex-col gap-3 overflow-y-auto rounded-(--radius-panel) border border-[color-mix(in_oklch,var(--warning)_40%,transparent)] bg-(--warning-subtle) px-3 py-2 text-[13px] leading-5 text-(--fg)">
          {approvals.map((approval) => {
            const title = requestTitle(approval);
            return (
              <div key={approval.approvalId} className="min-w-0">
                <p className="wrap-anywhere"><span className="font-medium">{name} needs your approval: {title}</span> <span className="text-(--muted-foreground-1)">Asked by {approval.actorId}.</span></p>
                <pre role="region" tabIndex={0} aria-label={`Exact request: ${title}`} className="mt-1 max-h-28 overflow-auto whitespace-pre-wrap wrap-anywhere rounded bg-(--panel) p-2 font-mono text-[12px]">{JSON.stringify(requestDetails(approval), null, 2)}</pre>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" disabled={busy} aria-label={`Approve: ${title}`} onClick={() => void decide(approval, true)} className="inline-flex min-h-11 items-center rounded-full bg-(--primary) px-4 font-medium text-(--primary-text) hover:opacity-90 disabled:opacity-50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)">Approve</button>
                  <button type="button" disabled={busy} aria-label={`Decline: ${title}`} onClick={() => void decide(approval, false)} className={`${QUIET_BUTTON} min-h-11 border border-(--border-1) bg-(--panel) disabled:opacity-50`}>Decline</button>
                </div>
              </div>
            );
          })}
        </section>
      ) : null}
      {notice ? <p ref={noticeRef} tabIndex={-1} className="mt-2 rounded-(--radius-panel) bg-(--surface-subtle) px-3 py-2 text-[13px] leading-5 text-(--fg) focus:outline-hidden">{notice}</p> : null}
    </div>
  );
}
