import { useEffect, useState, type JSX } from "react";
import { integrationProviderConnectionsResponseSchema, type IntegrationProviderConnection, type WorkspaceEmployeeAppGrant } from "@shiba/shared";
import { pathForView } from "../../app-navigation";
import { APP_STATE_COPY, APP_STATE_LABEL, personalAppAssignments, TEAM_GRANT_COPY, TEAM_GRANT_LABEL, type AppConnectionState } from "../../employee-app-assignments";
import type { McpPolicySnapshot } from "../../employee-mcp-assignments";
import { employeeToolPolicyHref, isPlainClick } from "../../employee-tool-policy-link";
import { revokeWorkspaceAppGrant, workspaceEmployeeAppGrants, WorkspaceIntegrationRequestError } from "../../workspace-integrations-client";

const MUTED = "text-[var(--muted-foreground-2)]";
const ACTION = "inline-flex min-h-11 items-center justify-center rounded-button border border-[var(--border-1)] bg-[var(--card)] px-4 text-xs font-medium text-[var(--fg)] hover:bg-[var(--card-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]";
const TONE: Record<AppConnectionState | "ready" | "stale", string> = {
  connected: "text-[var(--success-fg)]", ready: "text-[var(--success-fg)]", unknown: "text-[var(--muted-foreground-2)]",
  not_connected: "text-[var(--danger-fg)]", needs_reconnecting: "text-[var(--warning-fg)]", ambiguous: "text-[var(--warning-fg)]", stale: "text-[var(--warning-fg)]",
};
const PERMISSION_LABEL = { discover: "Discover actions", execute: "Execute with approval" } as const;

type Loaded<T> = { key: string; value: T } | { key: string; failed: true } | null;

function Heading({ employeeId }: { employeeId: string }): JSX.Element {
  return <div>
    <h3 id={`app-assignments-${employeeId}`} className="text-sm font-semibold text-[var(--fg)]">Apps</h3>
    <p className={`mt-1 text-xs ${MUTED}`}>A connected app is not a permission. Only a grant listed here lets this employee discover or execute that app's actions.</p>
  </div>;
}

export interface PersonalEmployeeAppsProps {
  employeeId: string;
  policy: McpPolicySnapshot;
  onOpenToolPolicy?: (employeeId: string) => void;
}

/** Personal scope: app grants already in the employee's tool policy beside the state of the owner's own connections. */
export function PersonalEmployeeApps({ employeeId, policy, onOpenToolPolicy }: PersonalEmployeeAppsProps): JSX.Element {
  const [connections, setConnections] = useState<Loaded<readonly IntegrationProviderConnection[]>>(null);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/integrations/provider/connections?includeUnavailable=1", { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("unavailable");
        const parsed = integrationProviderConnectionsResponseSchema.parse(await response.json());
        if (!controller.signal.aborted) setConnections({ key: employeeId, value: parsed.connections });
      }).catch(() => { if (!controller.signal.aborted) setConnections({ key: employeeId, failed: true }); });
    return () => controller.abort();
  }, [employeeId]);
  const current = connections?.key === employeeId ? connections : null;
  if (!current) return <section aria-labelledby={`app-assignments-${employeeId}`} className="flex flex-col gap-3"><Heading employeeId={employeeId} /><p className={`text-xs ${MUTED}`}>Loading app grants…</p></section>;
  const assignments = personalAppAssignments(policy, "value" in current ? current.value : null);
  const href = employeeToolPolicyHref(employeeId);
  return <section aria-labelledby={`app-assignments-${employeeId}`} className="flex flex-col gap-3">
    <Heading employeeId={employeeId} />
    {assignments.length === 0
      ? <p className={`text-xs ${MUTED}`}>No app grants are configured for this employee.</p>
      : <ul aria-label="App assignments" className="flex flex-col gap-2">{assignments.map((assignment) => <li key={assignment.providerKey} className="rounded-button border border-[var(--border-1)] p-3 text-xs">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="min-w-0 break-words text-sm font-medium text-[var(--fg)]">{assignment.providerKey}</p>
          <span className={`font-medium ${TONE[assignment.state]}`}>{APP_STATE_LABEL[assignment.state]}</span>
        </div>
        <p className="mt-2"><span className={MUTED}>Granted: </span>{assignment.permissions.map((permission) => PERMISSION_LABEL[permission]).join(", ")}</p>
        <p className={`mt-2 ${MUTED}`}>{APP_STATE_COPY[assignment.state]}{assignment.detail ? ` ${assignment.detail}` : ""}</p>
      </li>)}</ul>}
    <div className="flex flex-wrap gap-2">
      <a className={ACTION} href={href} onClick={onOpenToolPolicy ? (event) => { if (!isPlainClick(event)) return; event.preventDefault(); onOpenToolPolicy(employeeId); } : undefined}>Manage app grants</a>
      <a className={ACTION} href={pathForView("integrations")}>Connect apps</a>
    </div>
  </section>;
}

export interface TeamEmployeeAppsProps {
  employeeId: string;
  workspaceId: string;
}

/** Team scope: the shared-account grants the viewing member holds for this employee. Other members' grants are never listed here. */
export function TeamEmployeeApps({ employeeId, workspaceId }: TeamEmployeeAppsProps): JSX.Element {
  const key = `${workspaceId}:${employeeId}`;
  const [loaded, setLoaded] = useState<Loaded<{ grants: readonly WorkspaceEmployeeAppGrant[]; truncated: boolean; canRevoke: boolean }>>(null);
  const [reload, setReload] = useState(0);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [notice, setNotice] = useState<{ key: string; tone: "info" | "err"; text: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void workspaceEmployeeAppGrants(workspaceId, employeeId, controller.signal)
      .then((body) => { if (!controller.signal.aborted) setLoaded({ key, value: { grants: body.grants, truncated: body.truncated, canRevoke: body.canRevoke } }); })
      .catch(() => { if (!controller.signal.aborted) setLoaded({ key, failed: true }); });
    return () => controller.abort();
  }, [employeeId, workspaceId, key, reload]);
  const current = loaded?.key === key ? loaded : null;
  const revoke = async (grant: WorkspaceEmployeeAppGrant) => {
    if (revoking) return;
    setRevoking(true);
    try {
      await revokeWorkspaceAppGrant(workspaceId, grant);
      setNotice({ key, tone: "info", text: `Revoked ${grant.providerKey} access for this employee. It cannot use that account until a manager grants it again.` });
    } catch (cause) {
      const conflict = cause instanceof WorkspaceIntegrationRequestError && cause.status === 409;
      setNotice({ key, tone: "err", text: conflict ? "This grant changed since the list loaded, so nothing was revoked. The list was refreshed; review it and try again." : cause instanceof Error ? cause.message : "The grant could not be revoked." });
    } finally { setConfirming(null); setRevoking(false); setReload((count) => count + 1); }
  };
  return <section aria-labelledby={`app-assignments-${employeeId}`} className="flex flex-col gap-3">
    <Heading employeeId={employeeId} />
    {!current ? <p className={`text-xs ${MUTED}`}>Loading shared app grants…</p>
      : "failed" in current ? <p className={`text-xs ${MUTED}`}>Shared app grants are unavailable; no access is implied.</p>
      : current.value.grants.length === 0 ? <p className={`text-xs ${MUTED}`}>No shared app account is granted to you for this employee.</p>
      : <ul aria-label="Shared app grants" className="flex flex-col gap-2">{current.value.grants.map((grant) => <li key={grant.id} className="rounded-button border border-[var(--border-1)] p-3 text-xs">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="min-w-0 break-words text-sm font-medium text-[var(--fg)]">{grant.providerKey}</p>
          <span className={`font-medium ${TONE[grant.status === "ready" ? "ready" : grant.status === "connection_unavailable" ? "needs_reconnecting" : "stale"]}`}>{TEAM_GRANT_LABEL[grant.status]}</span>
        </div>
        <p className="mt-2"><span className={MUTED}>Granted to you: </span>{grant.permissions.length ? grant.permissions.map((permission) => PERMISSION_LABEL[permission]).join(", ") : "No permission"}</p>
        <p className={`mt-2 ${MUTED}`}>{TEAM_GRANT_COPY[grant.status]}</p>
        {current.value.canRevoke ? confirming === grant.id
          ? <div role="group" aria-label={`Confirm revoking ${grant.providerKey}`} className="mt-3 flex flex-col gap-2">
            <p className="text-[var(--fg)]">Revoke your {grant.providerKey} grant for this employee? It stops working immediately. Other members' grants are not changed.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={ACTION} disabled={revoking} onClick={() => void revoke(grant)}>{revoking ? "Revoking…" : "Confirm revoke"}</button>
              <button type="button" className={ACTION} disabled={revoking} onClick={() => setConfirming(null)}>Cancel</button>
            </div>
          </div>
          : <div className="mt-3"><button type="button" className={ACTION} aria-label={`Revoke ${grant.providerKey} grant`} onClick={() => setConfirming(grant.id)}>Revoke</button></div> : null}
      </li>)}</ul>}
    {notice?.key === key ? <p role={notice.tone === "err" ? "alert" : "status"} className={`text-xs ${notice.tone === "err" ? "text-[var(--danger-fg)]" : MUTED}`}>{notice.text}</p> : null}
    {current && "value" in current && current.value.truncated ? <p className={`text-xs ${MUTED}`}>Only the first {current.value.grants.length} grants are shown. Open shared accounts to see the rest.</p> : null}
    <div><a className={ACTION} href={pathForView("integrations")}>Open shared accounts</a></div>
  </section>;
}
