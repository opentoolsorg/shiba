import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from "react";
import { Plus, Search } from "lucide-react";
import {
  integrationProviderCatalogItemSchema,
  type IntegrationProviderCatalogItem,
  type TeamWorkspaceRole,
} from "@shiba/shared";
import { z } from "zod";
import { ownedAppConnections, integrationProviderReadError, useIntegrationOAuth } from "../integration-oauth";
import { teamWorkspaceHeaders } from "../team-workspaces-client";
import { useWorkspaceIntegrationOAuth } from "../workspace-integration-oauth";
import { disconnectWorkspaceApp, workspaceAppConnections } from "../workspace-integrations-client";
import { IntegrationLogo } from "./IntegrationLogo";
import { catalogReadinessLabel } from "./IntegrationsBrowseCatalogDialog";

const catalogPageSchema = z.object({
  items: z.array(integrationProviderCatalogItemSchema),
  nextCursor: z.string().nullable().optional(),
  hasMore: z.boolean().optional(),
  total: z.number().int().nonnegative().optional(),
  featured: z.array(integrationProviderCatalogItemSchema.extend({ category: z.string().optional() })).optional(),
});

export interface MarketplaceConnectedApp {
  id: string;
  providerKey: string;
  label: string;
  detail: string;
  status: string;
  /** Raw backend connection state (e.g. active/pending/error/reauth_required); never synthesized. */
  state: string;
  /** True only when the account is active AND upstream-ready/execution-ready. */
  ready: boolean;
  /** Workspace rows carry the CAS version/generation needed for disconnect validation; absent for personal rows. */
  version?: number;
  generation?: number;
}

function connectionStatusLabel(state: string, ready: boolean): string {
  if (ready) return "Connected";
  if (state === "pending") return "Setup incomplete";
  if (state === "revoking") return "Disconnecting";
  if (state === "revoked") return "Disconnected";
  if (state === "reauth_required") return "Sign-in expired";
  if (state === "unavailable") return "Unavailable";
  if (state === "error" || state === "unknown") return "Needs attention";
  return "Needs attention";
}

export type MarketplaceConnectionsState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; apps: MarketplaceConnectedApp[] };

type CatalogItem = IntegrationProviderCatalogItem & { category?: string };

const DOMAIN_LABELS: Record<string, string> = {
  marketing: "Marketing",
  sales: "Sales",
  ops: "Operations",
  revenue: "Revenue",
  design: "Design",
  pm: "Product & engineering",
};

function categoryFor(item: CatalogItem, featuredCategories: ReadonlyMap<string, string>): string {
  if (item.domain) return DOMAIN_LABELS[item.domain] ?? item.domain;
  return item.category ?? featuredCategories.get(item.providerKey) ?? "Integrations";
}

function setupCopy(item: IntegrationProviderCatalogItem): string {
  if (item.setupState === "needs_configuration") return "OAuth app setup required";
  if (item.setupState === "unsupported") return "No OAuth sign-in";
  if (item.setupState === "unverified") return "Readiness unverified";
  return "Operator setup required";
}

export interface MarketplaceAppsProps {
  actorId?: string | null;
  workspaceId?: string;
  workspaceRole?: TeamWorkspaceRole;
  onAddCustom?: () => void;
  onConnectionsChange?: (state: MarketplaceConnectionsState) => void;
}

export function MarketplaceApps({
  actorId,
  workspaceId,
  workspaceRole,
  onAddCustom,
  onConnectionsChange,
}: MarketplaceAppsProps): JSX.Element {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [featuredCategories, setFeaturedCategories] = useState<ReadonlyMap<string, string>>(new Map());
  const [connections, setConnections] = useState<MarketplaceConnectedApp[]>([]);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState<number | null>(null);
  const [revision, setRevision] = useState(0);
  const epoch = useRef(0);
  const controller = useRef(new AbortController());
  const canManageWorkspace = Boolean(workspaceId && actorId && (workspaceRole === "owner" || workspaceRole === "admin"));

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const reportConnections = useCallback((state: MarketplaceConnectionsState) => {
    onConnectionsChange?.(state);
  }, [onConnectionsChange]);

  const load = useCallback(async (options: { cursor?: string | null; append?: boolean } = {}) => {
    const generation = ++epoch.current;
    controller.current.abort();
    controller.current = new AbortController();
    const signal = controller.current.signal;
    const active = () => generation === epoch.current && !signal.aborted;
    if (!options.append) {
      setLoading(true);
      setCatalogError(null);
      setItems([]);
      setNextCursor(null);
      setHasMore(false);
      setTotal(null);
      reportConnections({ kind: "loading" });
    } else {
      setLoadingMore(true);
    }
    try {
      const params = new URLSearchParams({ limit: "50" });
      if (query) params.set("query", query);
      if (options.cursor) params.set("cursor", options.cursor);
      const catalogPath = workspaceId ? "/api/workspace-integrations/catalog" : "/api/integrations/provider/catalog";
      const catalogRequest = fetch(`${catalogPath}?${params.toString()}`, {
        credentials: "same-origin",
        cache: "no-store",
        signal,
        headers: teamWorkspaceHeaders(workspaceId),
      }).then(async (response) => {
        const body: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(workspaceId
            ? `Catalog unavailable (${response.status}).`
            : integrationProviderReadError(response.status, body, `Catalog unavailable (${response.status}).`));
        }
        const parsed = catalogPageSchema.safeParse(body);
        if (!parsed.success) throw new Error("Invalid provider catalog response.");
        return parsed.data;
      });
      const connectionRequest = options.append || actorId === null
        ? Promise.resolve(null)
        : workspaceId
          ? workspaceAppConnections(workspaceId, signal).then((body) => body.connections.map((connection) => {
              const ready = connection.state === "active" && connection.upstreamReady === true;
              return {
                id: connection.id,
                providerKey: connection.providerKey,
                label: connection.providerKey,
                detail: connection.identityLabel ?? "Workspace-shared account",
                status: ready ? "Connected" : connection.state.replaceAll("_", " "),
                state: connection.state,
                ready,
                version: connection.version,
                generation: connection.generation,
              };
            }))
          : ownedAppConnections(signal, true).then((rows) => rows.map((connection) => {
              const state = connection.connectionState ?? "active";
              const ready = state === "active" && connection.executionReady !== false;
              return {
                id: connection.id,
                providerKey: connection.providerKey,
                label: connection.providerKey,
                detail: connection.identityLabel ?? "Owned app account",
                status: ready ? "Connected" : connectionStatusLabel(state, false),
                state,
                ready,
              };
            }));
      const [catalog, nextConnections] = await Promise.all([catalogRequest, connectionRequest]);
      if (!active()) return;
      const pageItems = catalog.items as CatalogItem[];
      setItems((current) => [...new Map((options.append ? [...current, ...pageItems] : pageItems).map((item) => [item.providerKey, item])).values()]);
      setFeaturedCategories((current) => {
        const next = new Map(current);
        for (const item of catalog.featured ?? []) {
          if (item.category) next.set(item.providerKey, item.category);
        }
        return next;
      });
      setNextCursor(catalog.nextCursor ?? null);
      setHasMore(Boolean(catalog.hasMore));
      setTotal(typeof catalog.total === "number" ? catalog.total : null);
      if (nextConnections) {
        setConnections(nextConnections);
        reportConnections({ kind: "ready", apps: nextConnections });
      } else if (!options.append && actorId === null) {
        setConnections([]);
        reportConnections({ kind: "ready", apps: [] });
      }
    } catch (cause) {
      if (!active()) return;
      const message = cause instanceof Error ? cause.message : "Catalog unavailable.";
      setCatalogError(message);
      if (!options.append) {
        setItems([]);
        setConnections([]);
        reportConnections({ kind: "error", message });
      }
    } finally {
      if (active()) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [actorId, query, reportConnections, workspaceId]);

  useEffect(() => {
    void load();
    return () => {
      epoch.current += 1;
      controller.current.abort();
    };
  }, [load, revision]);

  const personalOAuth = useIntegrationOAuth({
    actorId,
    onVerified: () => setRevision((value) => value + 1),
  });
  const workspaceOAuth = useWorkspaceIntegrationOAuth({
    workspaceId: workspaceId ?? "",
    actorId,
    canManage: canManageWorkspace,
    onConfirmed: () => setRevision((value) => value + 1),
    onAccessLost: () => setCatalogError("Workspace access or permission changed. Refresh before continuing."),
  });
  const oauthError = workspaceId ? workspaceOAuth.error : personalOAuth.error;
  const oauthNotice = workspaceId ? workspaceOAuth.notice : personalOAuth.notice;
  const connectingKey = workspaceId ? workspaceOAuth.connectingKey : personalOAuth.connectingKey;
  const connectionsByKey = useMemo(() => {
    const map = new Map<string, MarketplaceConnectedApp>();
    for (const connection of connections) {
      const existing = map.get(connection.providerKey);
      if (!existing || (connection.ready && !existing.ready)) map.set(connection.providerKey, connection);
    }
    return map;
  }, [connections]);
  const groups = useMemo(() => {
    const grouped = new Map<string, CatalogItem[]>();
    for (const item of items) {
      const category = categoryFor(item, featuredCategories);
      grouped.set(category, [...(grouped.get(category) ?? []), item]);
    }
    return [...grouped.entries()]
      .map(([title, rows]) => ({ title, rows: rows.sort((a, b) => a.name.localeCompare(b.name)) }))
      .sort((a, b) => b.rows.length - a.rows.length || a.title.localeCompare(b.title));
  }, [featuredCategories, items]);

  const beginConnect = (item: IntegrationProviderCatalogItem) => {
    if (workspaceId) void workspaceOAuth.beginConnect(item);
    else void personalOAuth.beginConnect(item);
  };

  // Recovery never dead-ends: personal rows are replaced through the reconnect
  // lane (replaceUnavailable); workspace rows are explicitly disconnected first
  // because the backend refuses fresh consent over a non-revoked row.
  const recoverConnect = (item: IntegrationProviderCatalogItem, connection: MarketplaceConnectedApp) => {
    if (workspaceId) {
      if (typeof connection.version !== "number" || typeof connection.generation !== "number") {
        setCatalogError("This account state cannot be recovered safely. Refresh before continuing.");
        return;
      }
      // The popup must open synchronously inside the click gesture: real browsers
      // block window.open once the stack unwinds into an await continuation.
      const popup = window.open("about:blank", "_blank", "width=520,height=720");
      if (!popup) {
        setCatalogError("Allow a new sign-in window for Shiba, then try again.");
        return;
      }
      void (async () => {
        try {
          const disconnected = await disconnectWorkspaceApp(
            workspaceId,
            {
              id: connection.id,
              providerKey: connection.providerKey,
              version: connection.version,
              generation: connection.generation,
            } as Parameters<typeof disconnectWorkspaceApp>[1],
            controller.current.signal,
          );
          // Backend uniqueness only excludes fully revoked rows; revoking is not replaceable.
          if (disconnected.connection.state !== "revoked") {
            popup.close();
            setCatalogError("The account is still disconnecting. Refresh in a moment, then try again.");
            return;
          }
          setRevision((value) => value + 1);
          void workspaceOAuth.beginConnect(item, { popup });
        } catch (cause) {
          popup.close();
          setCatalogError(cause instanceof Error ? cause.message : "Disconnect failed. Refresh and try again.");
        }
      })();
    } else {
      void personalOAuth.beginConnect(item, { reconnect: true });
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 lg:px-8" data-testid="marketplace-apps">
      <header className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.02em] text-[var(--fg)]">Apps</h1>
          <p className="mt-1 max-w-2xl text-sm text-[var(--muted-foreground-2)]">
            Connect the tools and services that your agents work with. Connecting an account never grants employee access by itself.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative block min-w-0 flex-1 md:w-72 md:flex-none">
            <span className="sr-only">Search apps</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--muted-foreground-2)]" aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search apps"
              className="h-11 w-full rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] pl-9 pr-3 text-sm text-[var(--fg)] outline-none focus:border-[var(--accent)]"
            />
          </label>
          <button
            type="button"
            onClick={onAddCustom}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--surface-muted)] px-3 text-sm font-medium text-[var(--fg)] hover:bg-[var(--surface-subtle)]"
          >
            <Plus className="size-4" aria-hidden="true" /> Add custom
          </button>
        </div>
      </header>

      {catalogError || oauthError ? <p role="alert" className="rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-3 py-2 text-sm text-[var(--danger-fg)]">{catalogError ?? oauthError}</p> : null}
      {oauthNotice ? <p role="status" className="rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-3 py-2 text-sm text-[var(--muted-foreground-2)]">{oauthNotice}</p> : null}
      {workspaceId && !canManageWorkspace ? <p className="text-xs text-[var(--muted-foreground-2)]">Only workspace owners and admins can connect shared apps. Visible accounts are limited to what this workspace grants you.</p> : null}

      {loading ? (
        <p role="status" className="py-12 text-center text-sm text-[var(--muted-foreground-2)]">Loading the app catalog…</p>
      ) : groups.length === 0 ? (
        <section className="rounded-[var(--radius-card)] border border-dashed border-[var(--border-1)] bg-[var(--card)] px-6 py-12 text-center">
          <h2 className="text-base font-semibold text-[var(--fg)]">{query ? `No apps match “${query}”` : "No apps returned by the connector catalog"}</h2>
          <p className="mt-2 text-sm text-[var(--muted-foreground-2)]">Only services returned by the backend catalog are shown. Check the connector provider setup or try another search.</p>
        </section>
      ) : (
        <>
          <p className="text-xs text-[var(--muted-foreground-2)]">
            {items.length} catalog entr{items.length === 1 ? "y" : "ies"} loaded{total !== null ? ` of ${total} reported by the provider` : ""}. Counts below reflect loaded entries{hasMore ? "; load more for complete coverage" : ""}.
          </p>
          {groups.map((group) => (
            <section key={group.title} aria-labelledby={`marketplace-apps-${group.title}`} className="flex flex-col gap-3">
              <div className="flex items-baseline justify-between gap-3">
                <h2 id={`marketplace-apps-${group.title}`} className="text-base font-semibold text-[var(--fg)]">{group.title}</h2>
                <span className="text-xs text-[var(--muted-foreground-2)]">{group.rows.length}</span>
              </div>
              <div className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)] shadow-[var(--sh-card)]">
                {group.rows.map((item) => {
                  const connection = connectionsByKey.get(item.providerKey);
                  const connected = Boolean(connection?.ready) || (!connection && item.isConnected);
                  const effective = { ...item, isConnected: connected };
                  const interrupted = connection !== undefined && !connection.ready && connection.state !== "revoked";
                  const canConnect = item.connectable && !connected && !interrupted && (workspaceId ? canManageWorkspace : actorId !== null);
                  const canRecover = item.connectable && interrupted && (workspaceId ? canManageWorkspace : actorId !== null);
                  return (
                    <div key={`${item.source}:${item.providerKey}`} data-testid={`marketplace-app-${item.providerKey}`} className="flex min-w-0 items-center gap-3 border-b border-[var(--border-1)] px-4 py-3 last:border-b-0">
                      <IntegrationLogo providerKey={item.providerKey} logoUrl={item.logoUrl} />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="truncate text-sm font-semibold text-[var(--fg)]">{item.name}</h3>
                          <span className="text-[12px] text-[var(--muted-foreground-2)]">{catalogReadinessLabel(effective)}</span>
                        </div>
                        <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-[var(--muted-foreground-2)]">{item.description || "No description returned by the provider."}</p>
                      </div>
                      {connected ? (
                        <span className="shrink-0 rounded-full border border-[var(--border-1)] px-2.5 py-1 text-xs text-[var(--success-fg)]">Connected</span>
                      ) : interrupted && connection ? (
                        <span className="flex shrink-0 items-center gap-2">
                          <span className="rounded-full border border-[var(--border-1)] px-2.5 py-1 text-xs text-[var(--warning-fg,var(--muted-foreground-2))]" data-testid={`marketplace-app-state-${item.providerKey}`}>{connectionStatusLabel(connection.state, connection.ready)}</span>
                          <button
                            type="button"
                            disabled={!canRecover || Boolean(connectingKey)}
                            onClick={() => recoverConnect(item, connection)}
                            className="inline-flex min-h-11 items-center gap-1 rounded-[var(--radius-button)] border border-[var(--border-1)] px-3 text-xs font-medium text-[var(--text-link)] disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {connectingKey === item.providerKey
                              ? "Connecting…"
                              : connection.state === "pending"
                                ? "Resume setup"
                                : "Try again"}
                          </button>
                        </span>
                      ) : item.connectable ? (
                        <button
                          type="button"
                          disabled={!canConnect || Boolean(connectingKey)}
                          onClick={() => beginConnect(item)}
                          className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-[var(--radius-button)] border border-[var(--border-1)] px-3 text-xs font-medium text-[var(--text-link)] disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {connectingKey === item.providerKey ? "Connecting…" : <><Plus className="size-3.5" aria-hidden="true" /> Connect</>}
                        </button>
                      ) : (
                        <span className="shrink-0 text-right text-[12px] text-[var(--muted-foreground-2)]">{setupCopy(item)}</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
          {hasMore ? (
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void load({ cursor: nextCursor, append: true })}
              className="min-h-11 self-start rounded-[var(--radius-button)] border border-[var(--border-1)] px-3 text-sm text-[var(--fg)] disabled:opacity-50"
            >
              {loadingMore ? "Loading…" : "Load more apps"}
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}
