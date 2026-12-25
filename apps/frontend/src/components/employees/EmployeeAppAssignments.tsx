import type { AppActionRule } from "@shiba/shared";
import { useEffect, useState, type JSX } from "react";
import { AppActionRules } from "../AppActionRules";
import { integrationProviderConnectionsResponseSchema, type IntegrationProviderConnection, type WorkspaceEmployeeAppGrant } from "@shiba/shared";
import { pathForView } from "../../app-navigation";
import { APP_STATE_COPY, APP_STATE_LABEL, personalAppAssignments, TEAM_GRANT_COPY, TEAM_GRANT_LABEL, type AppConnectionState } from "../../employee-app-assignments";
import type { McpPolicySnapshot } from "../../employee-mcp-assignments";
import { employeeToolPolicyHref, isPlainClick } from "../../employee-tool-policy-link";
import { teamWorkspaceHeaders, teamWorkspaceRequest } from "../../team-workspaces-client";
import { revokeWorkspaceAppGrant, workspaceEmployeeAppGrants, WorkspaceIntegrationRequestError } from "../../workspace-integrations-client";
import { RadioControl, RadioDot, RadioGroupRoot } from "../ui/Controls";

const MUTED = "text-(--muted-foreground-2)";
const ACTION = "inline-flex min-h-11 items-center justify-center rounded-full border border-(--border-1) bg-(--card) px-4 text-xs font-medium text-(--fg) hover:bg-(--card-hover) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)";
const TONE: Record<AppConnectionState | "ready" | "stale", string> = {
  connected: "text-(--success-fg)", ready: "text-(--success-fg)", unknown: "text-(--muted-foreground-2)",
  not_connected: "text-(--danger-fg)", needs_reconnecting: "text-(--warning-fg)", ambiguous: "text-(--warning-fg)", stale: "text-(--warning-fg)",
};
const PERMISSION_LABEL = { discover: "Discover actions", execute: "Run actions" } as const;

type Loaded<T> = { key: string; value: T } | { key: string; failed: true } | null;

function Heading({ employeeId }: { employeeId: string }): JSX.Element {
  return <div>
    <h3 id={`app-assignments-${employeeId}`} className="text-sm font-semibold text-(--fg)">Apps</h3>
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
      : <ul aria-label="App assignments" className="flex flex-col gap-2">{assignments.map((assignment) => <li key={assignment.providerKey} className="rounded-button border border-(--border-1) p-3 text-xs">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="min-w-0 wrap-break-word text-sm font-medium text-(--fg)">{assignment.providerKey}</p>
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
      : <ul aria-label="Shared app grants" className="flex flex-col gap-2">{current.value.grants.map((grant) => <li key={grant.id} className="rounded-button border border-(--border-1) p-3 text-xs">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="min-w-0 wrap-break-word text-sm font-medium text-(--fg)">{grant.providerKey}</p>
          <span className={`font-medium ${TONE[grant.status === "ready" ? "ready" : grant.status === "connection_unavailable" ? "needs_reconnecting" : "stale"]}`}>{TEAM_GRANT_LABEL[grant.status]}</span>
        </div>
        <p className="mt-2"><span className={MUTED}>Granted to you: </span>{grant.permissions.length ? grant.permissions.map((permission) => PERMISSION_LABEL[permission]).join(", ") : "No permission"}</p>
        <p className={`mt-2 ${MUTED}`}>{TEAM_GRANT_COPY[grant.status]}</p>
        {current.value.canRevoke ? confirming === grant.id
          ? <div role="group" aria-label={`Confirm revoking ${grant.providerKey}`} className="mt-3 flex flex-col gap-2">
            <p className="text-(--fg)">Revoke your {grant.providerKey} grant for this employee? It stops working immediately. Other members' grants are not changed.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={ACTION} disabled={revoking} onClick={() => void revoke(grant)}>{revoking ? "Revoking…" : "Confirm revoke"}</button>
              <button type="button" className={ACTION} disabled={revoking} onClick={() => setConfirming(null)}>Cancel</button>
            </div>
          </div>
          : <div className="mt-3"><button type="button" className={ACTION} aria-label={`Revoke ${grant.providerKey} grant`} onClick={() => setConfirming(grant.id)}>Revoke</button></div> : null}
      </li>)}</ul>}
    {notice?.key === key ? <p role={notice.tone === "err" ? "alert" : "status"} className={`text-xs ${notice.tone === "err" ? "text-(--danger-fg)" : MUTED}`}>{notice.text}</p> : null}
    {current && "value" in current && current.value.truncated ? <p className={`text-xs ${MUTED}`}>Only the first {current.value.grants.length} grants are shown. Open shared accounts to see the rest.</p> : null}
    <div><a className={ACTION} href={pathForView("integrations")}>Open shared accounts</a></div>
  </section>;
}

const APP_ACTIONS = "mcp:shiba:integrations.execute";
type AppLevel = "ask" | "auto" | "off";
const APP_LEVELS: Record<AppLevel, { label: string; detail: string }> = {
  ask: { label: "Ask", detail: "Each action waits for approval. For a shared team account, an owner or admin approves it on the Apps page. For a person's own account, that person approves it in Needs you." },
  auto: { label: "Auto", detail: "Actions run at once, also with shared team accounts. The kinds that you choose below still wait for approval." },
  off: { label: "Off", detail: "This employee cannot use connected apps." },
};

type AppActionsAnswer = Pick<McpPolicySnapshot, "levels" | "appRules">;
interface AppActions { level: AppLevel; rules: readonly AppActionRule[] }

/** The saved level, or an error. A guess here could hide that actions run without approval. */
function appActionsFrom({ levels, appRules }: AppActionsAnswer): AppActions {
  const level = levels?.find((item) => item.capabilityId === APP_ACTIONS)?.level;
  if (level !== "ask" && level !== "auto" && level !== "off") throw new Error("The app action level is missing.");
  return { level, rules: appRules ?? [] };
}

export interface TeamEmployeeAppLevelProps extends TeamEmployeeAppsProps {
  /** Without it the level is only shown. The Worker checks manage access again. */
  canManage: boolean;
}

/** Team scope: if the employee asks before it acts in a connected app. The Apps and Slack rows share it. */
export function TeamEmployeeAppLevel({ employeeId, workspaceId, canManage }: TeamEmployeeAppLevelProps): JSX.Element {
  const key = `${workspaceId}:${employeeId}`;
  const endpoint = `/api/employee-tools/${encodeURIComponent(employeeId)}`;
  const [loaded, setLoaded] = useState<Loaded<AppActions>>(null);
  const [change, setChange] = useState<{ key: string; state: "saving" | "saved" | "failed" } | null>(null);
  const [reload, setReload] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `reload` reads the saved level again.
  useEffect(() => {
    const controller = new AbortController();
    void teamWorkspaceRequest<AppActionsAnswer>(`${endpoint}/policy`, { headers: teamWorkspaceHeaders(workspaceId), signal: controller.signal })
      .then((body) => { if (!controller.signal.aborted) setLoaded({ key, value: appActionsFrom(body) }); })
      .catch(() => { if (!controller.signal.aborted) setLoaded({ key, failed: true }); });
    return () => controller.abort();
  }, [endpoint, workspaceId, key, reload]);
  const current = loaded?.key === key ? loaded : null;
  const status = change?.key === key ? change.state : null;
  const save = async (level: AppLevel) => {
    if (status === "saving") return;
    setChange({ key, state: "saving" });
    try {
      const body = await teamWorkspaceRequest<AppActionsAnswer>(`${endpoint}/levels`, {
        method: "PUT", headers: teamWorkspaceHeaders(workspaceId), body: JSON.stringify({ capabilityId: APP_ACTIONS, level }),
      });
      setLoaded({ key, value: appActionsFrom(body) });
      setChange({ key, state: "saved" });
    } catch {
      setChange({ key, state: "failed" });
      // The answer can get lost after the save, or another person changed the level. Show what is saved now.
      setReload((count) => count + 1);
    }
  };
  const heading = `app-actions-${employeeId}`;
  return <section aria-labelledby={heading} className="flex flex-col gap-3">
    <div>
      <h3 id={heading} className="text-sm font-semibold text-(--fg)">App actions</h3>
      <p className={`mt-1 text-xs ${MUTED}`}>What happens when this employee uses a connected app, here and in Slack.</p>
    </div>
    {!current ? <p className={`text-xs ${MUTED}`}>Loading the app action level…</p>
      : "failed" in current ? <div className="flex flex-col items-start gap-2">
        <p className="text-xs text-(--danger-fg)">The app action level is not available. Actions can run without approval.</p>
        <button type="button" className={ACTION} onClick={() => { setLoaded(null); setReload((count) => count + 1); }}>Try again</button>
      </div>
      : canManage ? <RadioGroupRoot aria-labelledby={heading} aria-busy={status === "saving"} value={current.value.level} onValueChange={(next) => { if (next) void save(next as AppLevel); }} className="flex-col">
        {(Object.keys(APP_LEVELS) as AppLevel[]).map((level) => <RadioControl key={level} value={level}
          className="min-h-11 w-full gap-3 rounded-button border border-(--border-1) p-3 text-left text-xs hover:bg-(--card-hover)">
          <span className="grid size-4 shrink-0 place-items-center rounded-full border border-(--input-border)"><RadioDot /></span>
          <span className="min-w-0 flex-1"><span className="font-medium text-(--fg)">{APP_LEVELS[level].label}</span><span className={`mt-0.5 block ${MUTED}`}>{APP_LEVELS[level].detail}</span></span>
        </RadioControl>)}
      </RadioGroupRoot>
      : <div className="text-xs">
        <p><span className="font-medium text-(--fg)">{APP_LEVELS[current.value.level].label}.</span> {APP_LEVELS[current.value.level].detail}</p>
        <p className={`mt-2 ${MUTED}`}>Only a person who can manage this employee can change this.</p>
      </div>}
    {current && "value" in current && current.value.level === "auto" && current.value.rules.length ? <AppActionRules employeeId={employeeId} workspaceId={workspaceId}
      rules={current.value.rules} canManage={canManage} onChange={(rules) => setLoaded({ key, value: { level: "auto", rules } })} /> : null}
    {status === "failed" ? <p role="alert" className="text-xs text-(--danger-fg)">The change was not confirmed. Check the level and try again.</p>
      : status ? <p role="status" className={`text-xs ${MUTED}`}>{status === "saving" ? "Saving…" : "Saved."}</p> : null}
  </section>;
}
