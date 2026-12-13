import { type JSX, useCallback, useEffect, useRef, useState } from "react";
import { externalMcpErrorMessage } from "../external-mcp-errors";
import type { AgentPrincipal } from "../types";

interface ExternalTool {
  id: string;
  remoteName: string;
  capabilityId: string;
  gatewayName: string;
  description: string;
  schemaVersion: string;
  effect: "unreviewed" | "read" | "approval_required";
  reviewedAt: number | null;
  enabled: boolean;
  recommendedEffect?: "unreviewed" | "read" | "approval_required";
}
interface ExternalServer {
  id: string;
  generation: number;
  name: string;
  transport: "streamable_http";
  endpoint?: string;
  credentialRef: string | null;
  status: string;
  health: string;
  healthStale: boolean;
  lastCheckedAt: number | null;
  lastErrorCode: string | null;
  catalogId?: string | null;
  connectionLabel?: string | null;
  visibility?: "private" | "workspace";
  authMode?: string;
  canManage?: boolean;
  tools: ExternalTool[];
}
interface ExternalAccess {
  capabilityId: string;
  principal: string;
  enabled: boolean;
}
interface ExternalApproval {
  approvalId: string;
  action: string;
  actorId: string;
  payload: Record<string, unknown>;
  expiresAt: number;
  status: string;
}
const base = "/api/v1/mcp/servers";
const inputClass =
  "w-full border border-(--border-1) bg-(--panel) px-3 py-2 text-xs text-(--fg) focus:border-(--accent-border) focus:outline-none";
const buttonClass =
  "border border-(--border-1) bg-(--panel) px-3 py-2 text-[12px] font-mono text-(--fg) hover:border-(--accent-border) disabled:cursor-not-allowed disabled:opacity-50";

async function request<T>(url: string, init?: RequestInit, workspaceId?: string): Promise<T> {
  const headers = new Headers(init?.headers);
  if (workspaceId) headers.set("X-Shiba-Workspace", workspaceId);
  if (init?.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  const response = await fetch(url, {
    credentials: "same-origin",
    cache: "no-store",
    ...init,
    headers,
  });
  const value = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(externalMcpErrorMessage(value.error, `Request failed (${response.status})`));
  return value;
}

/** OAuth creates credentials only. Review, grants, and execution remain separate owner actions. */
function CustomOAuthConnect({ serverId, disabled, onRefresh, workspaceId }: { serverId: string; disabled: boolean; onRefresh: () => Promise<void>; workspaceId?: string }): JSX.Element {
  const [issuer, setIssuer] = useState("");
  const [clientId, setClientId] = useState("");
  const [scopes, setScopes] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const pending = useRef(false);
  useEffect(() => () => { generation.current++; }, []);
  useEffect(() => {
    if (!link) return;
    const timer = window.setTimeout(() => { setLink(null); setError("Sign-in link expired. Start sign-in again."); }, 15 * 60_000);
    return () => window.clearTimeout(timer);
  }, [link]);
  const begin = async () => {
    if (pending.current || disabled) return;
    pending.current = true;
    const current = ++generation.current;
    setBusy(true); setError(null); setLink(null);
    try {
      const expectedIssuer = new URL(issuer.trim());
      if (expectedIssuer.protocol !== "https:" || expectedIssuer.username || expectedIssuer.password || expectedIssuer.search || expectedIssuer.hash) throw new Error("Enter the provider's HTTPS issuer URL.");
      const result = await request<{ authorizationUrl: string }>(`${base}/${serverId}/oauth/begin`, { method: "POST", body: JSON.stringify({
        redirectUri: `${window.location.origin}/api/v1/mcp/oauth/callback`, issuer: issuer.trim(), clientId: clientId.trim(), ...(scopes.trim() ? { scopes: scopes.trim() } : {}),
      }) }, workspaceId);
      const target = new URL(result.authorizationUrl);
      if (target.protocol !== "https:" || target.origin !== expectedIssuer.origin || target.username || target.password || target.hash) throw new Error("OAuth returned an unsafe sign-in URL.");
      if (generation.current === current) setLink(target.href);
    } catch (cause) {
      if (generation.current === current) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      pending.current = false;
      if (generation.current === current) setBusy(false);
    }
  };
  return <form className="grid gap-2 border-t border-(--border-1) pt-3 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void begin(); }}>
    <p className="text-xs text-(--muted-foreground-2) sm:col-span-2">Use a pre-registered public OAuth client with PKCE S256. The operator must allowlist the MCP and issuer hosts. Register this callback with the provider: {window.location.origin}/api/v1/mcp/oauth/callback. Client secrets and dynamic registration are unsupported.</p>
    <input className={inputClass} aria-label="OAuth issuer URL" placeholder="https://auth.provider.com/tenant" required maxLength={2048} value={issuer} disabled={busy || disabled} onChange={(event) => { setIssuer(event.target.value); setLink(null); }} />
    <input className={inputClass} aria-label="OAuth public client ID" placeholder="Pre-registered public client ID" required maxLength={1024} value={clientId} disabled={busy || disabled} onChange={(event) => { setClientId(event.target.value); setLink(null); }} />
    <input className={inputClass} aria-label="OAuth scopes" placeholder="Scopes (optional, space-separated)" maxLength={512} value={scopes} disabled={busy || disabled} onChange={(event) => { setScopes(event.target.value); setLink(null); }} />
    <button type="submit" className={buttonClass} disabled={busy || disabled || !issuer.trim() || !clientId.trim()}>{busy ? "Preparing sign-in…" : "Start custom OAuth"}</button>
    {error ? <p role="alert" className="text-xs text-(--destructive) sm:col-span-2">{error}</p> : null}
    {link ? <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
      <a href={link} target="_blank" rel="noopener noreferrer" className="text-xs underline">Continue custom OAuth sign-in</a>
      <button type="button" className={buttonClass} disabled={disabled || busy} onClick={() => { void onRefresh().catch((cause) => setError(cause instanceof Error ? cause.message : String(cause))); }}>Refresh connection status</button>
      <p className="text-xs text-(--muted-foreground-2)">Return here after consent to review tools. Disable server to cancel and revoke this connection.</p>
    </div> : null}
  </form>;
}

/** Owner-controlled upstream registry; remote discovery happens only on explicit button press. */
export function ExternalMcpManagement({ workspaceId }: { workspaceId?: string } = {}): JSX.Element {
  const [servers, setServers] = useState<ExternalServer[]>([]);
  const [principals, setPrincipals] = useState<AgentPrincipal[]>([]);
  const [access, setAccess] = useState<Record<string, ExternalAccess[]>>({});
  const [approvals, setApprovals] = useState<Record<string, ExternalApproval[]>>({});
  const [detailErrors, setDetailErrors] = useState<Record<string, string>>({});
  const [visibility, setVisibility] = useState<"workspace" | "private">("workspace");
  const [name, setName] = useState("");
  const [endpoint, setEndpoint] = useState("");
  const [credentialRef, setCredentialRef] = useState("");
  const [authMode, setAuthMode] = useState<"bearer_ref" | "oauth">("bearer_ref");
  const [effectChoices, setEffectChoices] = useState<Record<string, "read" | "approval_required">>(
    {},
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const refreshEpoch = useRef(0);
  const scopedRequest = useCallback(<T,>(url: string, init?: RequestInit) => request<T>(url, init, workspaceId), [workspaceId]);

  const refresh = useCallback(async () => {
    const epoch = ++refreshEpoch.current;
    const [serverBody, tokenBody] = await Promise.all([
      scopedRequest<{ servers: ExternalServer[] }>(base),
      scopedRequest<{ principals?: AgentPrincipal[] }>("/api/agents"),
    ]);
    if (epoch !== refreshEpoch.current) return;
    const nextServers = Array.isArray(serverBody.servers) ? serverBody.servers : [];
    setPrincipals(Array.isArray(tokenBody.principals) ? tokenBody.principals : []);
    setServers(nextServers);
    const settled = await Promise.allSettled(
      nextServers.map(async (server) => {
        const [detail, pending] = await Promise.all([
          scopedRequest<{ tools?: ExternalTool[]; access?: ExternalAccess[] }>(
            `${base}/${server.id}/tools`,
          ),
          server.canManage === false
            ? Promise.resolve<{ approvals?: ExternalApproval[] }>({ approvals: [] })
            : scopedRequest<{ approvals?: ExternalApproval[] }>(`${base}/${server.id}/approvals`),
        ]);
        return {
          id: server.id,
          tools: detail.tools ?? [],
          access: detail.access ?? [],
          approvals: pending.approvals ?? [],
        };
      }),
    );
    if (epoch !== refreshEpoch.current) return;
    const details = settled.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
    setDetailErrors(
      Object.fromEntries(
        settled.flatMap((result, index) =>
          result.status === "rejected"
            ? [[nextServers[index]!.id, result.reason instanceof Error ? result.reason.message : String(result.reason)]]
            : [],
        ),
      ),
    );
    const detailsById = new Map(details.map((detail) => [detail.id, detail]));
    setServers(
      nextServers.map((server) => ({
        ...server,
        tools: detailsById.get(server.id)?.tools ?? server.tools ?? [],
      })),
    );
    setAccess(Object.fromEntries(details.map((detail) => [detail.id, detail.access])));
    setApprovals(Object.fromEntries(details.map((detail) => [detail.id, detail.approvals])));
  }, [scopedRequest]);
  const refreshDetails = useCallback(async (id: string) => {
    const epoch = ++refreshEpoch.current;
    const [detail, pending] = await Promise.all([
      scopedRequest<{ tools?: ExternalTool[]; access?: ExternalAccess[] }>(`${base}/${id}/tools`),
      scopedRequest<{ approvals?: ExternalApproval[] }>(`${base}/${id}/approvals`),
    ]);
    if (epoch !== refreshEpoch.current) return;
    setServers((current) =>
      current.map((server) =>
        server.id === id ? { ...server, tools: detail.tools ?? [] } : server,
      ),
    );
    setAccess((current) => ({ ...current, [id]: detail.access ?? [] }));
    setApprovals((current) => ({ ...current, [id]: pending.approvals ?? [] }));
  }, [scopedRequest]);
  useEffect(() => {
    void refresh().catch((cause) =>
      setError(cause instanceof Error ? cause.message : String(cause)),
    );
  }, [refresh]);

  const run = async (key: string, action: () => Promise<void>, success: string) => {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      await action();
      await refresh();
      setNotice(success);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  };
  const create = () =>
    run(
      "create",
      async () => {
        await scopedRequest(base, {
          method: "POST",
          body: JSON.stringify({
            name,
            transport: "streamable_http",
            url: endpoint,
            credentialRef: authMode === "oauth" ? null : credentialRef || null,
            visibility,
            ...(authMode === "oauth" ? { authMode } : {}),
          }),
        });
        setName("");
        setEndpoint("");
        setCredentialRef("");
      },
      "Draft saved. Upstream access stays disabled until the operator trusts its host and you explicitly discover, review, and enable capabilities.",
    );
  const discover = (server: ExternalServer) =>
    run(
      `discover:${server.id}`,
      async () => {
        await scopedRequest(`${base}/${server.id}/discover`, { method: "POST", body: "{}" });
        await refreshDetails(server.id);
      },
      "Schema discovery completed. Review each capability before enabling it.",
    );
  const disableServer = (server: ExternalServer) =>
    run(
      `disable:${server.id}`,
      async () => {
        await scopedRequest(`${base}/${server.id}`, { method: "DELETE" });
        await refreshDetails(server.id);
      },
      "Server disabled and capability access revoked.",
    );
  const updateSettings = (server: ExternalServer, form: FormData) =>
    run(
      `update:${server.id}`,
      async () => {
        await scopedRequest(`${base}/${server.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            name: String(form.get("name") ?? ""),
            url: String(form.get("url") ?? ""),
            credentialRef: String(form.get("credentialRef") ?? "") || null,
          }),
        });
        await refreshDetails(server.id);
      },
      "Settings saved. Changing endpoint or credential reference disables tools until they are rediscovered and reviewed.",
    );

  return (
    <section className="space-y-4 border border-(--border-1) bg-(--card) p-5 rounded-button">
      <div>
        <h3 className="text-sm font-semibold text-(--fg)">External MCP servers</h3>
        <p className="mt-1 max-w-3xl text-xs text-(--muted-foreground-2)">
          Register HTTPS Streamable HTTP servers you own or trust. Only exact public hostnames
          configured by the deployment operator or the curated presets can be contacted.
          Curated OAuth sign-in requires a deployment client registration; bearer fallback is
          available in the preset panel. SSE-only, stdio, local/private hosts, custom auth headers
          and redirects are unsupported. Custom servers support Worker secret references or
          pre-registered public OAuth clients. OAuth still requires tool review and approval.
        </p>
        <ol aria-label="Server review workflow" className="mt-2 list-decimal space-y-0.5 pl-4 text-xs text-(--muted-foreground-2)">
          <li>Import: register a server as a draft. It stays inactive.</li>
          <li>Review: discover its tools and set each tool’s reviewed effect.</li>
          <li>Activate: enable a reviewed tool. Employee access is granted separately in tool policy.</li>
        </ol>
        <p className="mt-2 max-w-3xl text-xs text-(--muted-foreground-2)">
          Integrations and external MCP servers let agents use outside tools. The Shiba MCP gateway is separate: it lets external coding clients connect to this workspace. A queued run still waits for human approval.
        </p>
      </div>
      {error ? (
        <p
          role="alert"
          className="border border-(--destructive) p-2 text-xs text-(--destructive)"
        >
          {error}
        </p>
      ) : null}
      {notice ? (
        <p
          role="status"
          className="border border-(--success) p-2 text-xs text-(--success-fg)"
        >
          {notice}
        </p>
      ) : null}
      <form
        className="grid gap-2 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <input
          className={inputClass}
          aria-label="MCP server name"
          required
          maxLength={80}
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Server name"
        />
        <input
          className={inputClass}
          aria-label="MCP server HTTPS endpoint"
          required
          value={endpoint}
          onChange={(event) => setEndpoint(event.target.value)}
          placeholder="https://mcp.example.com/mcp"
        />
        <select className={inputClass} aria-label="MCP authentication" value={authMode} onChange={(event) => setAuthMode(event.target.value as "bearer_ref" | "oauth")}>
          <option value="bearer_ref">Worker credential reference (optional)</option>
          <option value="oauth">Custom OAuth public client</option>
        </select>
        {authMode === "bearer_ref" ? <input
          className={inputClass}
          aria-label="MCP credential reference"
          value={credentialRef}
          onChange={(event) => setCredentialRef(event.target.value)}
          placeholder="MCP_CREDENTIAL_TEAM (optional)"
        /> : null}
        <select className={inputClass} aria-label="MCP server visibility" value={visibility} onChange={(event) => setVisibility(event.target.value === "private" ? "private" : "workspace")}>
          <option value="workspace">Workspace: every member can see and use it</option>
          <option value="private">Private: only you</option>
        </select>
        <button
          type="submit"
          className={buttonClass}
          disabled={busy !== null || !name.trim() || !endpoint.trim()}
        >
          Save draft
        </button>
      </form>

      {!servers.length ? (
        <div className="border border-dashed border-(--border-1) p-4 text-center text-xs text-(--muted-foreground-2)">
          No external MCP servers registered. The built-in Shiba gateway is separate.
        </div>
      ) : null}
      {servers.map((server) => (
        <article key={server.id} className="space-y-3 border border-(--border-1) p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h4 className="text-xs font-semibold text-(--fg)">{server.name}</h4>
              {server.catalogId ? (
                <p className="font-mono text-[12px] text-(--muted-foreground-2)">
                  {server.catalogId}
                  {server.connectionLabel ? `:${server.connectionLabel}` : ""} · {server.visibility ?? "private"} ·{" "}
                  {server.authMode ?? "bearer_ref"}
                </p>
              ) : null}
              {server.endpoint ? (
                <code className="break-all text-[12px] text-(--muted-foreground-2)">
                  {server.endpoint}
                </code>
              ) : null}
              <p className="mt-1 text-[12px] font-mono text-(--muted-foreground-2)">
                {server.transport} · {server.status} · health {server.health}
                {server.healthStale ? " (stale)" : ""}
                {server.lastCheckedAt
                  ? ` · checked ${new Date(server.lastCheckedAt).toLocaleString()}`
                  : " · never tested"}
                {server.lastErrorCode ? ` · ${server.lastErrorCode}` : ""}
              </p>
              <p className="text-[12px] text-(--muted-foreground-2)">
                Credential reference: {server.credentialRef ?? "none"}. Secret values are never
                shown or stored in the catalog.
              </p>
              {server.canManage === false ? (
                <p className="text-[12px] text-(--muted-foreground-2)">
                  Shared with this workspace. Its owner manages the connection, tool review, and grants;
                  each call still needs a grant, and approval-required tools still need the owner&apos;s approval.
                </p>
              ) : null}
              {detailErrors[server.id] ? (
                <p role="alert" className="text-[12px] text-(--destructive)">
                  Could not load this server&apos;s tools: {detailErrors[server.id]}
                </p>
              ) : null}
            </div>
            {server.canManage !== false ? <div className="flex gap-2">
              <button
                type="button"
                className={buttonClass}
                disabled={busy !== null || (!server.catalogId && server.authMode === "oauth" && server.status === "draft")}
                title={!server.catalogId && server.authMode === "oauth" && server.status === "draft" ? "Complete OAuth sign-in before discovering tools." : undefined}
                onClick={() => void discover(server)}
              >
                {busy === `discover:${server.id}` ? "Checking…" : "Discover / retry"}
              </button>
              <button
                type="button"
                className={buttonClass}
                disabled={busy !== null || server.status === "disabled"}
                onClick={() => void disableServer(server)}
              >
                Disable server
              </button>
            </div> : null}
          </div>
          {server.canManage !== false && !server.catalogId && server.authMode === "oauth" && server.status === "draft" ?
            <CustomOAuthConnect key={`${server.id}:${server.generation}:${server.endpoint}`} serverId={server.id} disabled={busy !== null} onRefresh={refresh} workspaceId={workspaceId} /> : null}
          {server.canManage !== false ? <form
            className="grid gap-2 sm:grid-cols-3"
            onSubmit={(event) => {
              event.preventDefault();
              void updateSettings(server, new FormData(event.currentTarget));
            }}
          >
            <input
              name="name"
              aria-label={`Edit ${server.name} name`}
              className={inputClass}
              defaultValue={server.name}
              maxLength={80}
            />
            <input
              name="url"
              aria-label={`Edit ${server.name} endpoint`}
              className={inputClass}
              defaultValue={server.endpoint}
            />
            <div className="flex gap-2">
              <input
                name="credentialRef"
                aria-label={`Edit ${server.name} credential reference`}
                className={inputClass}
                defaultValue={server.credentialRef ?? ""}
                placeholder="MCP_CREDENTIAL_*"
              />
              <button type="submit" className={buttonClass} disabled={busy !== null}>
                Save settings
              </button>
            </div>
          </form> : null}
          {server.tools.map((tool) => {
            const recommendation = tool.recommendedEffect === "unreviewed" ? undefined : tool.recommendedEffect;
            const effectiveEffect = effectChoices[tool.id] ??
              (tool.effect === "unreviewed" ? (recommendation ?? "") : tool.effect);
            const principalGrants = (access[server.id] ?? [])
              .filter((grant) => grant.capabilityId === tool.capabilityId && grant.enabled)
              .map((grant) => grant.principal);
            return (
              <div key={tool.id} className="space-y-2 border-t border-(--border-1) pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="font-mono text-xs text-(--fg)">{tool.gatewayName}</strong>
                  <span className="font-mono text-[12px] text-(--muted-foreground-2)">
                    → {tool.remoteName}
                  </span>
                  <span className="text-[12px]">
                    {tool.enabled
                      ? "enabled"
                      : tool.effect === "unreviewed"
                        ? "unreviewed"
                        : "disabled"}
                  </span>
                </div>
                <p className="max-w-3xl whitespace-pre-wrap text-xs text-(--muted-foreground-2)">
                  Untrusted server description: {tool.description || "(none)"}
                </p>
                <p className="break-all font-mono text-[12px] text-(--muted-foreground-2)">
                  {tool.capabilityId} · schema {tool.schemaVersion}
                </p>
                {server.canManage !== false ? <div className="flex flex-wrap items-center gap-2">
                  <label className="text-[12px] text-(--muted-foreground-2)">
                    Reviewed effect{" "}
                    <select
                      aria-label={`Effect for ${tool.remoteName}`}
                      className={inputClass}
                      value={effectiveEffect}
                      onChange={(event) => {
                        if (
                          event.target.value === "read" ||
                          event.target.value === "approval_required"
                        )
                          setEffectChoices((current) => ({
                            ...current,
                            [tool.id]: event.target.value as "read" | "approval_required",
                          }));
                      }}
                    >
                      <option value="">Select a reviewed effect</option>
                      <option value="read">Known read-only</option>
                      <option value="approval_required">
                        May mutate · approval for every call
                      </option>
                    </select>
                  </label>
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={busy !== null || !effectiveEffect}
                    onClick={() =>
                      void run(
                        `review:${tool.id}`,
                        async () => {
                          await scopedRequest(`${base}/${server.id}/tools/${tool.id}/review`, {
                            method: "POST",
                            body: JSON.stringify({
                              effect: effectiveEffect,
                              schemaVersion: tool.schemaVersion,
                            }),
                          });
                          await refreshDetails(server.id);
                        },
                        "Effect review saved; capability remains disabled until enabled.",
                      )
                    }
                  >
                    Review effect
                  </button>
                  {!tool.enabled ? (
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={busy !== null || tool.effect === "unreviewed"}
                      onClick={() =>
                        void run(
                          `enable:${tool.id}`,
                          async () => {
                            await scopedRequest(`${base}/${server.id}/tools/${tool.id}/enable`, {
                              method: "POST",
                              body: JSON.stringify({ schemaVersion: tool.schemaVersion }),
                            });
                            await refreshDetails(server.id);
                          },
                          "Capability enabled with its reviewed effect policy.",
                        )
                      }
                    >
                      Enable
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={busy !== null}
                      onClick={() =>
                        void run(
                          `disable-tool:${tool.id}`,
                          async () => {
                            await scopedRequest(`${base}/${server.id}/tools/${tool.id}/disable`, {
                              method: "POST",
                              body: JSON.stringify({ schemaVersion: tool.schemaVersion }),
                            });
                            await refreshDetails(server.id);
                          },
                          "Capability disabled.",
                        )
                      }
                    >
                      Disable
                    </button>
                  )}
                </div> : null}
                {tool.enabled && server.canManage !== false ? (
                  <fieldset className="flex flex-wrap gap-x-4 gap-y-2 text-[12px]">
                    <legend className="mb-1 text-(--muted-foreground-2)">
                      Grant this capability to active MCP principals with the mcp:external scope:
                    </legend>
                    {principals
                      .filter(
                        (principal) => principal.live && principal.scopes.includes("mcp:external"),
                      )
                      .map((principal) => (
                        <label key={principal.principal} className="flex items-center gap-1">
                          <input
                            type="checkbox"
                            checked={principalGrants.includes(principal.principal)}
                            onChange={(event) =>
                              void run(
                                `grant:${tool.id}:${principal.principal}`,
                                async () => {
                                  await scopedRequest(`${base}/${server.id}/tools/${tool.id}/grant`, {
                                    method: "POST",
                                    body: JSON.stringify({
                                      principal: principal.principal,
                                      enabled: event.target.checked,
                                    }),
                                  });
                                  await refreshDetails(server.id);
                                },
                                "Principal capability grant updated.",
                              )
                            }
                          />
                          {principal.principal}
                        </label>
                      ))}
                    {!principals.some(
                      (principal) => principal.live && principal.scopes.includes("mcp:external"),
                    ) ? (
                      <span className="text-(--muted-foreground-2)">
                        Create an active MCP token with mcp:external scope first.
                      </span>
                    ) : null}
                  </fieldset>
                ) : null}
              </div>
            );
          })}
          {(approvals[server.id] ?? []).map((approval) => (
            <div
              key={approval.approvalId}
              className="border-l-2 border-(--warning-fg) pl-3 text-xs"
            >
              <p>
                {approval.action} · {approval.actorId} · expires{" "}
                {new Date(approval.expiresAt).toLocaleString()}
              </p>
              <pre className="my-2 max-h-40 overflow-auto text-[12px]">
                {JSON.stringify(approval.payload, null, 2)}
              </pre>
              <div className="flex gap-2">
                {[true, false].map((approved) => (
                  <button
                    key={String(approved)}
                    type="button"
                    className={buttonClass}
                    disabled={busy !== null}
                    onClick={() =>
                      void run(
                        `approval:${approval.approvalId}`,
                        async () => {
                          await scopedRequest(`${base}/${server.id}/approvals/${approval.approvalId}`, {
                            method: "POST",
                            body: JSON.stringify({ approved }),
                          });
                          await refreshDetails(server.id);
                        },
                        approved
                          ? "Exact external MCP call approved and dispatched. Check the invocation receipt for its outcome."
                          : "External MCP call denied.",
                      )
                    }
                  >
                    {approved ? "Approve and dispatch exact call" : "Deny"}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </article>
      ))}
    </section>
  );
}
