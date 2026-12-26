import { shiba } from "../shiba-client.js";
import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from "react";
import { useSetupStatus } from "../live-status";
import { ToolSetupList } from "./SetupCards";
import { PageHeader, SkeletonLines, StatusNotice } from "./surface";
import type { AgentPrincipal } from "../types";
import { EmployeeBrowserProfiles } from "./EmployeeBrowserProfiles";
import { AppActionRules } from "./AppActionRules";
import { importantActionCopy, EMPLOYEE_TOOL_NAMES, integrationProviderConnectionsResponseSchema, type EmployeeToolName, type AppActionRule, type ImportantActionReason, type IntegrationProviderConnection } from "@shiba/shared";
import { RadioControl, RadioGroupRoot } from "./ui/Controls";
import { useRouter } from "@tanstack/react-router";
import { readEmployeeToolPolicyRequest, withToolPolicyEmployee, type EmployeeToolPolicyRequest } from "../employee-tool-policy-link";
import { fieldClass, viewButtonClass } from "./ui/button-classes";

type Capability = EmployeeToolName;
type Role = "owner" | "admin" | "operator" | "member" | "viewer";
interface Employee { id: string; slug: string; version: number; config: { name: string } }
interface Grant { subjectType: string; subjectId: string; capabilityId: string; resourceId: string; lifecycle: string }
interface ExternalCapability { capabilityId: string; tool: string; label: string; schemaVersion: string; resourceArguments: string[]; effect: "read" | "approval_required" }
type Level = "ask" | "auto" | "off";
type DelegationTool = "delegate_agent";
interface ToolLevel { capabilityId: string; tool: Capability | DelegationTool; level: Level; allowedLevels: Level[]; defaultLevel: Level; recentApprovals: number; suggestStanding: boolean }
interface LevelReceipt { id: string; capabilityId: string; level: Level; previousLevel: Level; createdAt: number; undoExpiresAt: number; undoToken: string }
interface Policy { employeeVersion: number; toolScopes: string[]; grants: Grant[]; externalCapabilities?: ExternalCapability[]; externalResourceArguments?: Record<string, string>; levels?: ToolLevel[]; appRules?: AppActionRule[] }
interface Approval { approvalId: string; employeeId: string; employeeVersion: number; actorId: string; executionContextId?: string; employeeContext?: { employeeId: string; employeeVersion: number; executionContextId: string; resourceIds: string[] }; action: string; resourceId?: string; payload: Record<string, unknown>; importantReason?: ImportantActionReason; status: string; createdAt: number; expiresAt: number; decidedBy?: string; decidedAt?: number; levelAtDecision?: Level; levelAtExecution?: Level }
const LEVEL_LABELS: Record<Level, string> = { ask: "Ask", auto: "Auto", off: "Off" };
const LEVEL_HINTS: Record<Level, string> = { ask: "Every call waits for a person to approve the exact payload.", auto: "Runs without a per-call card. Approvals behind the tool itself still apply.", off: "Never runs and is hidden from the employee." };
const DELEGATION_TOOL: DelegationTool = "delegate_agent";
const DELEGATION_LABEL = "Ask other employees";
const DELEGATION_HINTS: Record<Level, string> = {
  ask: "Each request waits for you to approve the exact colleague, version, task and context.",
  auto: "Colleagues are asked without a per-request card. They only get what this employee already has, never more.",
  off: "This employee cannot ask other employees. Both delegation tools are removed from its turns.",
};
interface GmailCandidate { messageId: string; threadId: string; from: string; subject: string; date: string }
interface EmployeeActor extends AgentPrincipal { source?: "web-session" }

interface CapabilityEntry { id: Capability; group: "discover" | "execute"; label: string; scope: string; description: string; resource: string; workspaceScoped?: true }
const CAPABILITIES: CapabilityEntry[] = [
  { id: "notes_list", group: "discover", workspaceScoped: true, label: "List workspace notes", scope: "knowledge:read", description: "List notes the selected actor can read in this workspace. Another member's personal note is never listed, including in a shared room. The exact grant resource is workspace.", resource: "Notes scope" },
  { id: "notes_read", group: "discover", workspaceScoped: true, label: "Read workspace notes", scope: "knowledge:read", description: "Read the markdown and current version of an exact note ID the selected actor can already read. Personal notes stay creator-only. The exact grant resource is workspace.", resource: "Notes scope" },
  { id: "notes_write", group: "execute", workspaceScoped: true, label: "Edit workspace notes", scope: "knowledge:write", description: "Replace one note's markdown with the version it read. A stale version returns a version conflict and writes nothing. Requires exact-payload approval.", resource: "Notes scope" },
  { id: "tasks_list", group: "discover", workspaceScoped: true, label: "List workspace tasks", scope: "tasks:read", description: "List the shared task board of the team workspace. Requires an active membership for the selected actor. The exact grant resource is workspace.", resource: "Task board" },
  { id: "tasks_create", group: "execute", workspaceScoped: true, label: "Create workspace tasks", scope: "tasks:write", description: "Create a task on the team workspace's shared board. Assigning an owner records the owner only and starts no run. Requires exact-payload approval.", resource: "Task board" },
  { id: "tasks_update", group: "execute", workspaceScoped: true, label: "Update workspace tasks", scope: "tasks:write", description: "Update one task on the team workspace's shared board. A reviewed task's reviewer and closure stay with its reviewer or an admin. Requires exact-payload approval.", resource: "Task board" },
  { id: "tasks_comment", group: "execute", workspaceScoped: true, label: "Comment on workspace tasks", scope: "tasks:write", description: "Add a comment to one task on the team workspace's shared board. A comment notifies nobody into a run. Requires exact-payload approval.", resource: "Task board" },
  { id: "publish_page", group: "execute", workspaceScoped: true, label: "Save hosted page previews", scope: "knowledge:write", description: "Save a small static page, dashboard or report as a private preview version for workspace members. Never makes it public; a public link needs a workspace owner or admin to approve the exact version. Requires exact-payload approval.", resource: "Pages" },
  { id: "integrations.search_actions", group: "discover", label: "Discover actions in selected apps", scope: "integrations:read", description: "Discover registered actions for a selected, owned provider connection. This grants no action execution.", resource: "Connected app" },
  { id: "integrations.execute", group: "execute", label: "Run actions in selected apps", scope: "integrations:execute", description: "Read and change data in the selected apps. Auto runs actions at once, except the kinds that you choose to approve first. Ask waits for a person to approve the exact action. The backend binds the grant to its connection and provider policy.", resource: "Connected app" },
  { id: "browser_open", group: "execute", label: "Open employee browser profile", scope: "api:read", description: "Open pages using this employee's encrypted exact-origin browser profile. The grant resource is the employee ID.", resource: "Employee ID" },
  { id: "browser_read", group: "execute", label: "Read employee browser pages", scope: "api:read", description: "Read redacted page text from the employee browser profile.", resource: "Employee ID" },
  { id: "browser_snapshot", group: "execute", label: "Snapshot employee browser pages", scope: "api:read", description: "Refresh redacted semantic element references for the employee browser profile.", resource: "Employee ID" },
  { id: "browser_screenshot", group: "execute", label: "Save employee browser pictures", scope: "api:read", description: "Save a picture of the open page to Outputs. Disabled after a saved sign-in.", resource: "Employee ID" },
  { id: "browser_click", group: "execute", label: "Click employee browser pages", scope: "sandbox:exec", description: "Click one element on the open page. An approval covers that exact element, also a submit button.", resource: "Employee ID" },
  { id: "browser_type", group: "execute", label: "Type in employee browser pages", scope: "sandbox:exec", description: "Type into approved non-credential browser fields. Credential use stays in saved sign-in or human takeover.", resource: "Employee ID" },
  { id: "browser_run_steps", group: "execute", label: "Run employee browser steps", scope: "sandbox:exec", description: "Run a bounded approved batch of declarative browser actions. Disabled after saved sign-in.", resource: "Employee ID" },
  { id: "browser_close", group: "execute", label: "Close employee browser", scope: "api:write", description: "Close the employee's browser so that another conversation can use it. Saved sign-ins stay.", resource: "Employee ID" },
  { id: "gmail_read", group: "discover", label: "Read selected Gmail messages", scope: "gmail:read", description: "Read only message IDs selected here from your connected Gmail account. This does not grant mailbox search to the employee.", resource: "Selected Gmail message" },
  { id: "run_status", group: "discover", label: "Read run status", scope: "runs:read", description: "Read status for an explicitly granted run ID.", resource: "Run ID" },
  { id: "knowledge_search", group: "discover", workspaceScoped: true, label: "Search workspace knowledge", scope: "knowledge:read", description: "Search uploaded files and notes visible to the selected actor. Personal sources remain owner-only; the exact grant resource is workspace.", resource: "Knowledge scope" },
  { id: "knowledge_read", group: "discover", label: "Read selected knowledge sources", scope: "knowledge:read", description: "Read bounded text from exact file or note IDs returned by knowledge search.", resource: "File/note ID" },
  { id: "queue_run", group: "execute", label: "Queue a coding run", scope: "sandbox:exec", description: "Create a Shiba coding run for an explicitly granted repository URL. Requires exact-payload approval.", resource: "Repository URL" },
  { id: "send_email", group: "execute", label: "Send email", scope: "email:send", description: "Send using an explicitly granted mailbox. Requires exact-payload approval.", resource: "Mailbox ID" },
];
const ROLES: Role[] = ["owner", "admin", "operator", "member", "viewer"];
const FIELD = fieldClass;
const BUTTON = viewButtonClass;

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status})`);
  return body;
}

/** `initialEmployeeId` opens the policy for one bot, so a bot panel can hand off its Tools row; a `?employee=` link carries the same request when no prop is given. */
export function EmployeeToolPolicyView({ initialEmployeeId }: { initialEmployeeId?: string | null } = {}): JSX.Element {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [principals, setPrincipals] = useState<EmployeeActor[]>([]);
  const [employeeId, setEmployeeId] = useState("");
  const [requestUnavailable, setRequestUnavailable] = useState(false);
  const router = useRouter({ warn: false });
  const showInUrl = useCallback((id: string, mode: "push" | "replace") => {
    const target = withToolPolicyEmployee(window.location, id);
    if (target === `${window.location.pathname}${window.location.search}${window.location.hash}`) return;
    if (router) router.history[mode](target);
    else window.history[mode === "push" ? "pushState" : "replaceState"](window.history.state, "", target);
  }, [router]);
  const [actorId, setActorId] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [selected, setSelected] = useState<Capability[]>([]);
  const [resources, setResources] = useState(() => Object.fromEntries(EMPLOYEE_TOOL_NAMES.map((name) => [name, ""])) as Record<Capability, string>);
  const [appConnections, setAppConnections] = useState<IntegrationProviderConnection[]>([]);
  const [appConnectionsError, setAppConnectionsError] = useState<string | null>(null);
  const [appConnectionsLoading, setAppConnectionsLoading] = useState(true);
  const [externalCapabilities, setExternalCapabilities] = useState<ExternalCapability[]>([]);
  const [selectedExternal, setSelectedExternal] = useState<string[]>([]);
  const [externalResources, setExternalResources] = useState<Record<string, string>>({});
  const [externalArguments, setExternalArguments] = useState<Record<string, string>>({});
  const [gmailQuery, setGmailQuery] = useState("");
  const [gmailCandidates, setGmailCandidates] = useState<GmailCandidate[]>([]);
  const [gmailSearching, setGmailSearching] = useState(false);
  const setupStatus = useSetupStatus().state;
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [history, setHistory] = useState<Approval[]>([]);
  const [historyError, setHistoryError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [undoReceipt, setUndoReceipt] = useState<LevelReceipt | null>(null);
  const activeEmployees = useMemo(() => employees, [employees]);
  const selectableAppConnections = useMemo(() => appConnections.filter((connection) => connection.executionReady === true && appConnections.filter((other) => other.providerKey === connection.providerKey).length === 1), [appConnections]);

  const refreshApprovals = useCallback(async () => {
    const body = await readJson<{ approvals?: Approval[] }>(await fetch("/api/employee-tools/approvals", { credentials: "same-origin" }));
    setApprovals(Array.isArray(body.approvals) ? body.approvals : []);
    try {
      const past = await readJson<{ approvals?: Approval[] }>(await fetch("/api/employee-tools/approvals?view=history", { credentials: "same-origin" }));
      setHistory(Array.isArray(past.approvals) ? past.approvals : []);
      setHistoryError(false);
    } catch {
      setHistory([]);
      setHistoryError(true);
    }
  }, []);

  const refreshPolicy = useCallback(async (id: string, preferredActor?: string) => {
    const next = await readJson<Policy>(await fetch(`/api/employee-tools/${encodeURIComponent(id)}/policy`, { credentials: "same-origin" }));
    setPolicy(next);
    const active = next.grants.filter((grant) => grant.lifecycle === "active");
    const actorGrant = active.find((grant) => grant.subjectType === "actor" && (!preferredActor || grant.subjectId === preferredActor));
    const roleGrant = active.find((grant) => grant.subjectType === "role");
    const actor = preferredActor ?? actorGrant?.subjectId ?? "";
    setActorId(actor);
    if (roleGrant?.subjectId && ROLES.includes(roleGrant.subjectId as Role)) setRole(roleGrant.subjectId as Role);
    const caps = CAPABILITIES.filter((cap) => next.toolScopes.includes(`mcp:shiba:${cap.id}`) && active.some((grant) => grant.capabilityId === `mcp:shiba:${cap.id}`));
    setSelected(caps.map((cap) => cap.id));
    const effectiveActor = preferredActor ?? actorGrant?.subjectId;
    const configured = Object.fromEntries(CAPABILITIES.map((cap) => [cap.id, active
      .filter((grant) => grant.capabilityId === `mcp:shiba:${cap.id}` && (grant.subjectType === "workspace" || grant.subjectType === "role" || grant.subjectType === "actor" && grant.subjectId === effectiveActor))
      .map((grant) => grant.resourceId)])) as Record<Capability, string[]>;
    setResources(Object.fromEntries(CAPABILITIES.map((cap) => [cap.id, [...new Set(configured[cap.id])].join("\n")])) as Record<Capability, string>);
    const external = next.externalCapabilities ?? [];
    const selectedIds = next.toolScopes.filter((id) => id.startsWith("mcp:shiba:ext_"));
    setExternalCapabilities(external);
    setSelectedExternal(selectedIds);
    setExternalResources(Object.fromEntries(selectedIds.map((id) => [id, [...new Set(active.filter((grant) => grant.capabilityId === id &&
      (grant.subjectType === "workspace" || grant.subjectType === "actor" && grant.subjectId === effectiveActor)).map((grant) => grant.resourceId))].join("\n")])));
    setExternalArguments({ ...Object.fromEntries(external.map((item) => [item.capabilityId, item.resourceArguments[0] ?? ""])), ...next.externalResourceArguments });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/integrations/provider/connections?includeUnavailable=1", { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then((response) => readJson<unknown>(response))
      .then((body) => {
        const parsed = integrationProviderConnectionsResponseSchema.parse(body);
        if (!controller.signal.aborted) setAppConnections(parsed.connections);
      })
      .catch(() => { if (!controller.signal.aborted) setAppConnectionsError("Owned app connections are unavailable. Refresh after connecting an app; new app grants cannot be saved."); })
      .finally(() => { if (!controller.signal.aborted) setAppConnectionsLoading(false); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true); setError(null);
      try {
        const [employeeResponse, principalResponse, identityResponse] = await Promise.all([
          shiba.employees.list(),
          fetch("/api/agents", { credentials: "same-origin" }),
          fetch("/api/whoami", { credentials: "same-origin" }),
        ]);
        const [employeeBody, principalBody, identityBody] = await Promise.all([
          Promise.resolve(employeeResponse as { agents?: Employee[] }), readJson<{ principals?: AgentPrincipal[] }>(principalResponse),
          readJson<{ agent?: string }>(identityResponse),
        ]);
        if (cancelled) return;
        const listed = Array.isArray(employeeBody.agents) ? employeeBody.agents : [];
        const registered: EmployeeActor[] = Array.isArray(principalBody.principals) ? principalBody.principals : [];
        const currentIdentity = identityBody.agent?.trim();
        if (currentIdentity && !registered.some((item) => item.principal === currentIdentity)) {
          registered.unshift({ principal: currentIdentity, scopes: [], created: Date.now(), live: true, source: "web-session" });
        }
        setEmployees(listed); setPrincipals(registered);
        // A named bot wins over the first row, but only when it is still in the directory; an unavailable one selects no one.
        const asked: EmployeeToolPolicyRequest = initialEmployeeId ? { kind: "employee", id: initialEmployeeId } : readEmployeeToolPolicyRequest(window.location.search);
        const requested = asked.kind === "employee" && listed.some((item) => item.id === asked.id) ? asked.id : "";
        setRequestUnavailable(asked.kind !== "none" && !requested);
        const firstEmployee = requested || (asked.kind === "none" ? listed[0]?.id ?? "" : "");
        const firstActor = currentIdentity ?? registered.find((item) => item.live)?.principal ?? registered[0]?.principal ?? "";
        setEmployeeId(firstEmployee); setActorId(firstActor);
        if (firstEmployee) showInUrl(firstEmployee, "replace");
        await Promise.all([firstEmployee ? refreshPolicy(firstEmployee, firstActor) : Promise.resolve(), refreshApprovals()]);
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
      } finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [initialEmployeeId, refreshApprovals, refreshPolicy, showInUrl]);

  const selectEmployee = async (id: string, preferredActor: string) => {
    setEmployeeId(id); setPolicy(null); setError(null); setNotice(null); setUndoReceipt(null);
    if (!id) return;
    try { await refreshPolicy(id, preferredActor); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  const chooseEmployee = async (id: string) => {
    if (id) showInUrl(id, "push");
    await selectEmployee(id, actorId);
  };
  const ruleRevision = useRef(0);
  const shown = useRef({ employeeId, employees, actorId, selectEmployee });
  shown.current = { employeeId, employees, actorId, selectEmployee };
  useEffect(() => {
    const follow = () => {
      const current = shown.current;
      const asked = readEmployeeToolPolicyRequest(window.location.search);
      if (asked.kind === "employee" && asked.id !== current.employeeId && current.employees.some((item) => item.id === asked.id)) void current.selectEmployee(asked.id, current.actorId);
    };
    window.addEventListener("popstate", follow);
    return () => window.removeEventListener("popstate", follow);
  }, []);

  const chooseActor = async (id: string) => {
    setActorId(id); setError(null); setNotice(null);
    if (!employeeId) return;
    try { await refreshPolicy(employeeId, id); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };

  const save = async () => {
    if (!employeeId || !actorId || !policy || busy) return;
    if ((selected.length || selectedExternal.length) && !principals.some((principal) => principal.principal === actorId && (principal.live || principal.source === "web-session"))) {
      setError("Choose the current web identity or an active MCP principal before granting tools. Inactive principals can still be selected to revoke existing grants.");
      return;
    }
    const resourcesByCapability: Record<string, string[]> = {};
    for (const id of selected) {
      const values = CAPABILITIES.find((capability) => capability.id === id)?.workspaceScoped ? ["workspace"] : resources[id].split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
      if (!values.length) { setError(`Add at least one exact resource for ${id.replaceAll("_", " ")}.`); return; }
      if (id.startsWith("integrations.") && (appConnectionsLoading || appConnectionsError || values.some((value) => !selectableAppConnections.some((connection) => connection.providerKey === value)))) {
        setError("A selected app connection is unavailable. Reconnect it or remove its grant before saving. No catalog-only app can be granted."); return;
      }
      resourcesByCapability[`mcp:shiba:${id}`] = values;
    }
    for (const id of selectedExternal) {
      const capability = externalCapabilities.find((item) => item.capabilityId === id);
      if (!capability?.resourceArguments.includes(externalArguments[id] ?? "")) {
        setError("A selected MCP tool is unavailable or changed. Review it in MCP Servers, or remove its employee grant."); return;
      }
      const values = (externalResources[id] ?? "").split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
      if (!values.length) { setError(`Add exact resource values for ${capability.label}.`); return; }
      resourcesByCapability[id] = values;
    }
    setBusy(true); setError(null); setNotice(null);
    try {
      await readJson(await fetch(`/api/employee-tools/${encodeURIComponent(employeeId)}/policy`, {
        method: "PUT", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedVersion: policy.employeeVersion, actorId, role, resourcesByCapability,
          ...(selected.some((id) => id.startsWith("integrations.")) ? { integrationConnectionIds: Object.fromEntries(selectableAppConnections.filter((connection) => selected.some((id) => id.startsWith("integrations.") && resourcesByCapability[`mcp:shiba:${id}`]?.includes(connection.providerKey))).map((connection) => [connection.providerKey, connection.id])) } : {}),
          ...(selectedExternal.length ? { externalResourceArguments: Object.fromEntries(selectedExternal.map((id) => [id, externalArguments[id]])),
            externalSchemaVersions: Object.fromEntries(selectedExternal.map((id) => [id, externalCapabilities.find((item) => item.capabilityId === id)?.schemaVersion])) } : {}) }),
      }));
      await refreshPolicy(employeeId, actorId);
      setNotice(selected.length || selectedExternal.length ? "Policy saved. Grants are bound to this employee version, actor, role and listed resources." : "All tool grants revoked for this employee version.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };

  const searchGmail = async () => {
    if (!gmailQuery.trim() || gmailSearching) return;
    setGmailSearching(true); setError(null);
    try {
      const body = await readJson<{ results?: GmailCandidate[] }>(await fetch(`/api/connections/gmail/resources?q=${encodeURIComponent(gmailQuery)}&limit=25`, { credentials: "same-origin", cache: "no-store" }));
      setGmailCandidates(Array.isArray(body.results) ? body.results : []);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setGmailSearching(false); }
  };
  const selectedGmailIds = resources.gmail_read.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
  const toggleGmailId = (id: string, checked: boolean) => setResources((current) => {
    const values = current.gmail_read.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
    const next = checked ? [...new Set([...values, id])] : values.filter((value) => value !== id);
    return { ...current, gmail_read: next.join("\n") };
  });

  const changeLevel = async (capability: Capability | DelegationTool, level: Level) => {
    if (!employeeId || busy) return;
    const revision = ruleRevision.current;
    setBusy(true); setError(null); setNotice(null);
    try {
      const body = await readJson<{ levels?: ToolLevel[]; appRules?: AppActionRule[]; receipt?: LevelReceipt }>(await fetch(`/api/employee-tools/${encodeURIComponent(employeeId)}/levels`, {
        method: "PUT", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ capabilityId: `mcp:shiba:${capability}`, level }),
      }));
      setPolicy((current) => current && shown.current.employeeId === employeeId ? { ...current, levels: body.levels ?? current.levels, appRules: revision === ruleRevision.current ? body.appRules ?? current.appRules : current.appRules } : current);
      setUndoReceipt(body.receipt && Date.now() < body.receipt.undoExpiresAt ? body.receipt : null);
      setNotice(`${capability === DELEGATION_TOOL ? DELEGATION_LABEL : CAPABILITIES.find((item) => item.id === capability)?.label ?? capability} is now ${LEVEL_LABELS[level]}.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };

  const undoLevelChange = async () => {
    if (!employeeId || !undoReceipt || busy) return;
    const revision = ruleRevision.current;
    setBusy(true); setError(null);
    try {
      const body = await readJson<{ levels?: ToolLevel[]; appRules?: AppActionRule[]; level?: Level }>(await fetch(`/api/employee-tools/${encodeURIComponent(employeeId)}/levels/undo`, {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ capabilityId: undoReceipt.capabilityId, undoToken: undoReceipt.undoToken }),
      }));
      setPolicy((current) => current && shown.current.employeeId === employeeId ? { ...current, levels: body.levels ?? current.levels, appRules: revision === ruleRevision.current ? body.appRules ?? current.appRules : current.appRules } : current);
      setUndoReceipt(null);
      setNotice(`Undone. Approval level restored to ${LEVEL_LABELS[body.level ?? undoReceipt.previousLevel]}.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };

  const decide = async (approval: Approval, approved: boolean, alwaysApprove = false) => {
    setBusy(true); setError(null); setNotice(null);
    try {
      const endpoint = approval.employeeContext ? `/api/v1/mcp/servers/${encodeURIComponent(approval.employeeId)}/approvals/${encodeURIComponent(approval.approvalId)}`
        : `/api/employee-tools/approvals/${encodeURIComponent(approval.approvalId)}`;
      const result = await readJson<{ dispatch?: { status: string; errorCode?: string } }>(await fetch(endpoint, {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify(approval.employeeContext ? { approved } : { employeeId: approval.employeeId, approved, ...(alwaysApprove ? { alwaysApprove } : {}) }),
      }));
      await refreshApprovals();
      if (!approval.employeeContext && employeeId === approval.employeeId) {
        const revision = ruleRevision.current;
        const current = await readJson<Policy>(await fetch(`/api/employee-tools/${encodeURIComponent(employeeId)}/policy`, { credentials: "same-origin" }));
        setPolicy((previous) => previous && shown.current.employeeId === employeeId ? { ...previous, levels: current.levels, appRules: revision === ruleRevision.current ? current.appRules : previous.appRules } : previous);
      }
      if (alwaysApprove) {
        setNotice(`Approved. ${approval.action} now runs on Auto for this employee.`);
        return;
      }
      if (approval.employeeContext && approved) {
        if (result.dispatch?.status !== "succeeded") throw new Error(`MCP action ${result.dispatch?.status ?? "not dispatched"}${result.dispatch?.errorCode ? `: ${result.dispatch.errorCode}` : ""}. Inspect its receipt before retrying.`);
        setNotice("Exact MCP payload approved and dispatched. Its durable receipt records success.");
      } else setNotice(approved ? "Exact payload approved. The requesting MCP agent can retry the same call; changed payloads require a new approval." : "Approval denied.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };

  if (loading) return <div className="flex-1 overflow-y-auto p-6"><SkeletonLines rows={5} /></div>;

  return <div className="flex-1 overflow-y-auto">
    <PageHeader title="What it may do" detail="Grant bounded MCP actions to an employee and review exact-payload approvals." />
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      {error ? <StatusNotice tone="err">{error}</StatusNotice> : null}
      {notice ? <StatusNotice tone="ok"><span className="inline-flex flex-wrap items-center gap-2">{notice}{undoReceipt ? <button type="button" className={BUTTON} disabled={busy} onClick={() => void undoLevelChange()}>Undo level change</button> : null}</span></StatusNotice> : null}
      {requestUnavailable ? <StatusNotice tone="info">The employee in this link is not available to you. No employee is selected. Choose one below before granting anything.</StatusNotice> : null}
      {!employees.length ? <StatusNotice tone="info">Create an employee profile first. This page only configures tool access for existing profiles.</StatusNotice> : null}
      {!principals.some((principal) => principal.live) ? <StatusNotice tone="info">No active MCP principals are registered. Existing grants can still be revoked; granting requires an active principal.</StatusNotice> : null}

      <section className="rounded-(--radius-card) border border-(--border-1) bg-(--card) p-5 space-y-4">
        <div><h3 className="text-sm font-semibold text-(--fg)">Configure grants</h3><p className="mt-1 text-xs text-(--muted-foreground-2)">Saving replaces this employee’s current grant set. Clear selections and save to revoke access.</p></div>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="space-y-1 text-[12px] font-mono text-(--muted-foreground-2)">Employee
            <select className={FIELD} value={employeeId} disabled={busy} onChange={(event) => void chooseEmployee(event.target.value)}>{employeeId ? null : <option value="">Choose an employee</option>}{activeEmployees.map((employee) => <option key={employee.id} value={employee.id}>{employee.config.name || employee.slug}</option>)}</select>
          </label>
          <label className="space-y-1 text-[12px] font-mono text-(--muted-foreground-2)">Actor identity
            <select className={FIELD} value={actorId} onChange={(event) => void chooseActor(event.target.value)}>{principals.map((principal) => <option key={principal.principal} value={principal.principal}>{principal.principal}{principal.source === "web-session" ? " · current web identity" : principal.live ? " · active MCP" : " · inactive"}</option>)}</select>
          </label>
          <label className="space-y-1 text-[12px] font-mono text-(--muted-foreground-2)">Role
            <select className={FIELD} value={role} onChange={(event) => setRole(event.target.value as Role)}>{ROLES.map((value) => <option key={value}>{value}</option>)}</select>
          </label>
        </div>
        {employeeId ? <EmployeeBrowserProfiles employeeId={employeeId} /> : null}
        {(() => {
          const level = policy?.levels?.find((item) => item.tool === DELEGATION_TOOL);
          if (!employeeId || !level) return null;
          return <section aria-label={DELEGATION_LABEL} className="rounded-lg border border-(--border-1) p-3 space-y-2">
            <div><h4 className="text-xs font-semibold text-(--fg)">{DELEGATION_LABEL}</h4><p className="mt-1 text-[12px] text-(--muted-foreground-2)">Lets this employee hand one bounded question to a colleague you can see. The colleague answers in its own conversation; asking never grants access, memory, credentials or approvals.</p></div>
            <RadioGroupRoot aria-label="Approval level for asking other employees" value={level.level} onValueChange={(next) => { if (next) void changeLevel(DELEGATION_TOOL, next as Level); }} className="items-center">
              <span className="text-[12px] font-mono text-(--muted-foreground-2)">Approval</span>
              {(["ask", "auto", "off"] as Level[]).map((value) => <RadioControl key={value} value={value} disabled={busy || !level.allowedLevels.includes(value)} title={DELEGATION_HINTS[value]}
                className={`${BUTTON} min-w-14 data-[checked]:border-(--accent-border) data-[checked]:text-(--text-link)`}>{LEVEL_LABELS[value]}</RadioControl>)}
              <span className="text-[12px] text-(--muted-foreground-2)">{DELEGATION_HINTS[level.level]}{level.level === level.defaultLevel ? " (default)" : ""}</span>
            </RadioGroupRoot>
          </section>;
        })()}
        <div className="space-y-5">{(["Discover", "Execute"] as const).map((group) => <section key={group} aria-label={group} className="space-y-3">
          <h4 className="border-b border-(--border-1) pb-2 text-xs font-semibold text-(--muted-foreground-2)">{group}</h4>
          {CAPABILITIES.filter((capability) => capability.group === (group === "Discover" ? "discover" : "execute")).map((capability) => <div key={capability.id} className="rounded-lg border border-(--border-1) p-3">
          <label className="flex items-start gap-2 text-xs text-(--fg)"><input type="checkbox" checked={selected.includes(capability.id)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, capability.id] : current.filter((value) => value !== capability.id))} />
            <span><span className="font-semibold">{capability.label}</span><span className="ml-2 font-mono text-[12px] text-(--muted-foreground-2)">{capability.scope}</span><span className="mt-1 block text-(--muted-foreground-2)">{capability.description}</span></span>
          </label>
          {(() => {
            const level = policy?.levels?.find((item) => item.tool === capability.id);
            if (!level) return null;
            return <div className="mt-3 space-y-2">
              <RadioGroupRoot aria-label={`Approval level for ${capability.label}`} value={level.level} onValueChange={(next) => { if (next) void changeLevel(capability.id, next as Level); }} className="items-center">
                <span className="text-[12px] font-mono text-(--muted-foreground-2)">Approval</span>
                {(["ask", "auto", "off"] as Level[]).map((value) => {
                  const allowed = level.allowedLevels.includes(value);
                  return <RadioControl key={value} value={value} disabled={busy || !allowed}
                    title={allowed ? LEVEL_HINTS[value] : "Coding run requests and mailbox sends always need a per-call approval."}
                    className={`${BUTTON} min-w-14 data-[checked]:border-(--accent-border) data-[checked]:text-(--text-link)`}>{LEVEL_LABELS[value]}</RadioControl>;
                })}
                <span className="text-[12px] text-(--muted-foreground-2)">{LEVEL_HINTS[level.level]}{level.level === level.defaultLevel ? " (default)" : ""}</span>
              </RadioGroupRoot>
              {level.suggestStanding ? <div className="flex flex-wrap items-center gap-2 border-l-2 border-(--accent-border) pl-3 text-xs text-(--fg)">
                <span>You approved this {level.recentApprovals} times in the last 14 days. Make it a standing approval?</span>
                <button type="button" className={BUTTON} disabled={busy} onClick={() => void changeLevel(capability.id, "auto")}>Switch to Auto</button>
              </div> : null}
              {capability.id === "integrations.execute" && level.level === "auto" && policy?.appRules?.length ? <AppActionRules key={`${employeeId}:${actorId}`} employeeId={employeeId}
                rules={policy.appRules} canManage onChange={(appRules) => {
                  if (shown.current.employeeId !== employeeId || shown.current.actorId !== actorId) return;
                  ruleRevision.current++;
                  setPolicy((current) => current?.levels?.some((item) => item.tool === "integrations.execute" && item.level === "auto") ? { ...current, appRules } : current);
                }} /> : null}
            </div>;
          })()}
          {selected.includes(capability.id) ? capability.id.startsWith("integrations.") ? <div className="mt-3 space-y-2 text-xs text-(--muted-foreground-2)">
            <p>Select a connected app from your authenticated account. The server freezes its connection ID and provider policy into this employee version; discovery is separate from execution permission.</p>
            {appConnectionsError ? <p role="status">{appConnectionsError}</p> : null}
            {appConnectionsLoading ? <p>Loading owned app connections…</p> : !selectableAppConnections.length ? <p>No unambiguous owned app connections available. <a href="/settings/?tab=integrations&integration=connectors" className="text-(--text-link) underline">Connect an app</a> first.</p> : null}
            {appConnections.some((connection) => appConnections.filter((other) => other.providerKey === connection.providerKey).length > 1) ? <p>Multiple accounts for one app cannot be selected by this resource policy. Choose a single configured account before granting that app.</p> : null}
            {appConnections.filter((connection) => connection.executionReady !== true).map((connection) => <div key={connection.id} className="rounded-lg border border-(--border-1) p-2"><label className="flex items-center gap-2"><input type="checkbox" disabled checked={false} readOnly />{connection.providerKey} · Employee actions unavailable</label><p>{connection.unavailableReason ?? "This account's current consent generation could not be verified. Review it in Your app accounts before granting access."}</p></div>)}
            {selectableAppConnections.map((connection) => <label key={connection.id} className="flex min-h-11 items-start gap-2 rounded-lg border border-(--border-1) p-2"><input type="checkbox" checked={resources[capability.id].split("\n").includes(connection.providerKey)} onChange={(event) => setResources((current) => {
              const values = current[capability.id].split("\n").filter(Boolean);
              return { ...current, [capability.id]: (event.target.checked ? [...new Set([...values, connection.providerKey])] : values.filter((value) => value !== connection.providerKey)).join("\n") };
            })} /><span>{connection.providerKey}{connection.identityLabel ? ` · ${connection.identityLabel}` : ""}<span className="block font-mono text-[12px]">Connection {connection.id} · provider {connection.provider}</span></span></label>)}
            {resources[capability.id].split("\n").filter((value) => value && !selectableAppConnections.some((connection) => connection.providerKey === value)).map((value) => <p key={value}>Saved connection unavailable: {value} <button type="button" className={BUTTON} onClick={() => setResources((current) => ({ ...current, [capability.id]: current[capability.id].split("\n").filter((item) => item !== value).join("\n") }))}>Remove unavailable app grant</button></p>)}
          </div> : capability.id === "gmail_read" ? <div className="mt-3 space-y-3 text-[12px] text-(--muted-foreground-2)">
            <p>Search reads message metadata from the connected account. Check exact messages to grant; selected IDs are stored in this policy. Thread IDs are shown for context and do not grant whole-thread access.</p>
            <div className="flex gap-2"><input aria-label="Search connected Gmail" className={`${FIELD} normal-case`} value={gmailQuery} onChange={(event) => setGmailQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void searchGmail(); } }} placeholder="from:… subject:…" /><button type="button" className={BUTTON} disabled={gmailSearching || !gmailQuery.trim()} onClick={() => void searchGmail()}>{gmailSearching ? "Searching…" : "Search Gmail"}</button></div>
            {gmailCandidates.length ? <div className="max-h-56 space-y-2 overflow-auto rounded-lg border border-(--border-1) p-2">{gmailCandidates.map((candidate) => <label key={candidate.messageId} className="flex gap-2"><input type="checkbox" checked={selectedGmailIds.includes(candidate.messageId)} onChange={(event) => toggleGmailId(candidate.messageId, event.target.checked)} /><span><span className="font-semibold text-(--fg)">{candidate.subject || "(no subject)"}</span><span className="block">{candidate.from} · {candidate.date}</span><span className="block font-mono">Message {candidate.messageId} · thread {candidate.threadId}</span></span></label>)}</div> : null}
            <p>Selected: {selectedGmailIds.length ? selectedGmailIds.map((id) => <span key={id} className="mr-1 inline-flex items-center gap-1 rounded-full border border-(--border-1) px-2 py-1 font-mono">{id}<button type="button" aria-label={`Remove Gmail message ${id}`} onClick={() => toggleGmailId(id, false)}>×</button></span>) : "none"}</p>
          </div> : capability.workspaceScoped ? <p className="mt-3 text-[12px] text-(--muted-foreground-2)">Granting this capability stores the exact resource <span className="font-mono">workspace</span>. Each call is still filtered per actor: personal notes stay visible only to their owner, and task calls require an active membership in that team workspace.</p> : <label className="mt-3 block text-[12px] font-mono text-(--muted-foreground-2)">Allowed {capability.resource.toLowerCase()} values, one per line<textarea className={`${FIELD} mt-1 min-h-16 normal-case`} value={resources[capability.id]} onChange={(event) => setResources((current) => ({ ...current, [capability.id]: event.target.value }))} placeholder={capability.id === "run_status" ? "run_..." : capability.id === "queue_run" ? "https://github.com/org/repo" : capability.id === "knowledge_read" ? "file_... or note_..." : "mailbox-id"} /></label> : null}
        </div>)}</section>)}</div>
        <div className="space-y-3"><h4 className="text-xs font-semibold text-(--fg)">Reviewed HTTPS MCP tools</h4>
          <p className="text-xs text-(--muted-foreground-2)">Enable and review a server in MCP Servers first. Employee grants allow only exact values in one required string resource argument. Saving grants does not create broad MCP actor access.</p>
          {!externalCapabilities.length ? <p className="text-xs text-(--muted-foreground-2)">No reviewed, healthy MCP tools with a supported resource argument are available.</p> : null}
          {externalCapabilities.map((capability) => <div key={capability.capabilityId} className="rounded-lg border border-(--border-1) p-3 space-y-2">
            <label className="flex items-center gap-2 text-xs text-(--fg)"><input type="checkbox" checked={selectedExternal.includes(capability.capabilityId)} onChange={(event) => setSelectedExternal((current) => event.target.checked ? [...current, capability.capabilityId] : current.filter((id) => id !== capability.capabilityId))} />{capability.label} · {capability.effect === "read" ? "read" : "exact approval required"}</label>
            <p className="text-[12px] font-mono text-(--muted-foreground-2)" title={capability.schemaVersion}>Reviewed schema {capability.schemaVersion.slice(0, 12)}</p>
            {selectedExternal.includes(capability.capabilityId) ? <div className="space-y-2">
              <label className="block text-xs text-(--fg)">Resource argument for {capability.label}<select className={FIELD} value={externalArguments[capability.capabilityId] ?? ""} onChange={(event) => setExternalArguments((current) => ({ ...current, [capability.capabilityId]: event.target.value }))}>{capability.resourceArguments.map((field) => <option key={field}>{field}</option>)}</select></label>
              <label className="block text-xs text-(--fg)">Exact resource values for {capability.label}<textarea className={FIELD} value={externalResources[capability.capabilityId] ?? ""} onChange={(event) => setExternalResources((current) => ({ ...current, [capability.capabilityId]: event.target.value }))} /></label>
            </div> : null}
          </div>)}
          {selectedExternal.filter((id) => !externalCapabilities.some((item) => item.capabilityId === id)).map((id) => <div key={id} className="text-xs text-(--warning-fg)">Saved MCP capability unavailable: {id} <button type="button" className={BUTTON} onClick={() => setSelectedExternal((current) => current.filter((item) => item !== id))}>Remove unavailable grant</button></div>)}
        </div>
        <div className="flex flex-wrap items-center gap-2"><button type="button" className={BUTTON} disabled={busy || !employeeId || !policy || !actorId} onClick={() => void save()}>{busy ? "Saving…" : selected.length || selectedExternal.length ? "Save grants" : "Revoke all grants"}</button><span className="text-[12px] text-(--muted-foreground-2)">{policy ? `Employee version ${policy.employeeVersion}` : "Policy unavailable"}</span></div>
      </section>

      {setupStatus.kind === "data" ? <ToolSetupList tools={setupStatus.data.toolSetup} /> : null}

      <section className="space-y-3">
        <div><h3 className="text-sm font-semibold text-(--fg)">Pending exact-payload approvals</h3><p className="mt-1 text-xs text-(--muted-foreground-2)">A request appears when an employee calls a tool that needs approval. Approval authorizes only the recorded payload, resource and connection generation.</p></div>
        {!approvals.length ? <div className="rounded-lg border border-dashed border-(--border-1) p-5 text-center text-xs text-(--muted-foreground-2)">No pending employee tool approvals.</div> : approvals.map((approval) => <article key={approval.approvalId} className="rounded-(--radius-card) border border-(--border-1) bg-(--card) p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><div className="text-xs font-semibold text-(--fg)">{approval.action} · {approval.actorId}</div><span className="text-[12px] font-mono text-(--muted-foreground-2)">Expires {new Date(approval.expiresAt).toLocaleString()}</span></div>
          <div className="text-[12px] font-mono text-(--muted-foreground-2)">Employee {approval.employeeContext?.employeeId ?? approval.employeeId} v{approval.employeeContext?.employeeVersion ?? approval.employeeVersion} · resource {approval.employeeContext?.resourceIds.join(", ") ?? approval.resourceId ?? "—"}{approval.employeeContext?.executionContextId || approval.executionContextId ? ` · context ${approval.employeeContext?.executionContextId ?? approval.executionContextId}` : ""}</div>
          {approval.importantReason ? <p className="text-xs text-(--fg)">{importantActionCopy(approval.importantReason)}</p> : null}
          <pre className="max-h-48 overflow-auto rounded-lg border border-(--border-1) bg-(--panel) p-3 text-[12px] text-(--fg)">{JSON.stringify(approval.payload, null, 2)}</pre>
          <div className="flex flex-wrap gap-2"><button type="button" className={BUTTON} disabled={busy} onClick={() => void decide(approval, true)}>Approve exact payload</button>{!approval.employeeContext && !approval.importantReason && approval.action !== DELEGATION_TOOL && employeeId === approval.employeeId && policy?.levels?.some((level) => level.tool === approval.action && level.level === "ask" && level.allowedLevels.includes("auto")) ? <button type="button" className={BUTTON} disabled={busy} onClick={() => void decide(approval, true, true)}>Approve and always allow</button> : null}<button type="button" className={BUTTON} disabled={busy} onClick={() => void decide(approval, false)}>Deny</button></div>
        </article>)}
      </section>

      <section className="space-y-3">
        <div><h3 className="text-sm font-semibold text-(--fg)">Approval history</h3><p className="mt-1 text-xs text-(--muted-foreground-2)">Recent decisions you’re authorized to view, with the approval level at decision and dispatch.</p></div>
        {historyError ? <StatusNotice tone="err">Approval history could not be loaded.</StatusNotice> : !history.length ? <div className="rounded-lg border border-dashed border-(--border-1) p-5 text-center text-xs text-(--muted-foreground-2)">No decided employee tool approvals yet.</div> : <div className="overflow-x-auto rounded-lg border border-(--border-1) bg-(--card)">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead className="text-[12px] font-mono text-(--muted-foreground-2)"><tr><th className="p-2">Decided</th><th className="p-2">Action</th><th className="p-2">Outcome</th><th className="p-2">Decided by</th><th className="p-2">Level at decision → execution</th><th className="p-2">Payload</th></tr></thead>
            <tbody>{history.map((item) => <tr key={item.approvalId} className="border-t border-(--border-1) align-top text-(--fg)">
              <td className="p-2 font-mono text-[12px] tabular-nums">{item.decidedAt ? new Date(item.decidedAt).toLocaleString() : "—"}</td>
              <td className="p-2">{item.action}<span className="block font-mono text-[12px] text-(--muted-foreground-2)">{item.actorId}</span></td>
              <td className="p-2">{item.status}</td>
              <td className="p-2 font-mono text-[12px]">{item.decidedBy ?? "—"}</td>
              <td className="p-2">{item.levelAtDecision ? LEVEL_LABELS[item.levelAtDecision] : "—"} → {item.levelAtExecution ? LEVEL_LABELS[item.levelAtExecution] : "—"}</td>
              <td className="p-2"><details><summary className="cursor-pointer text-(--muted-foreground-2)">View</summary><pre className="mt-1 max-w-xs overflow-auto text-[12px]">{JSON.stringify(item.payload, null, 2)}</pre></details></td>
            </tr>)}</tbody>
          </table>
        </div>}
      </section>
      <p className="border-l-2 border-(--warning-fg) pl-3 text-xs text-(--muted-foreground-2)">Limits: native employee tools cover registered provider action discovery and execution, Gmail selected-message reads, run status, queue run and send email. App grants select owned provider connections; Gmail grants select exact messages. Reviewed HTTPS MCP tools additionally support exact values in one required string resource argument. Unsupported schemas and transports fail closed. These grants do not constrain shell/CLI tools in a coding harness; they add no token or MCP credential to the sandbox. External MCP clients still authenticate with their own bearer token.</p>
    </div>
  </div>;
}
