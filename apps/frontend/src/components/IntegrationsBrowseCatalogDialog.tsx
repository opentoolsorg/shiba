import { IntegrationLogo } from "./IntegrationLogo";
import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from "react";
import { INTEGRATION_COLLECTIONS, type IntegrationCollectionId, type IntegrationProviderCatalogItem, type IntegrationProviderSetupState } from "@shiba/shared";
import { ToneChip } from "./ToneChip";
import { RoleCapabilityFilter } from "./RoleCapabilityFilter";
import { integrationRecommendedForRole, type CapabilityRoleFilter } from "../role-capability-recommendations";
import { teamWorkspaceHeaders } from "../team-workspaces-client";
import { integrationProviderReadError } from "../integration-oauth";
import { Dialog, DialogBackdrop, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/Dialog";

const READINESS_OPTIONS: readonly [IntegrationProviderSetupState | "all", string][] = [
  ["all", "All services"],
  ["ready", "Ready to connect"],
  ["needs_configuration", "Needs OAuth configuration"],
  ["unsupported", "No OAuth sign-in"],
  ["unverified", "Unverified"],
];

/** Labels come from provider setup metadata only; a listing is never shown as live. */
export function catalogReadinessLabel(item: IntegrationProviderCatalogItem): string {
  if (item.isConnected) return "Account configured";
  if (item.connectable) return "Sign-in available";
  if (item.setupState === "needs_configuration") return "OAuth app setup required";
  if (item.setupState === "unverified") return "Readiness unverified";
  if (item.setupState === "unsupported") return item.authTypes?.length ? `No OAuth sign-in (${item.authTypes.join(", ")})` : "No OAuth sign-in";
  return "Operator setup required";
}

type BrowseProps = { open: boolean; actorId?: string | null; workspaceId?: string; onClose: () => void; onAccessLost?: () => void; onConnect?: (item: IntegrationProviderCatalogItem) => void; connectingKey?: string | null; connectionError?: string | null; connectionNotice?: string | null; connectionRevision?: number; linkedConnectorKeys?: ReadonlySet<string>; onLinkExisting?: (item: IntegrationProviderCatalogItem) => void; linkingKey?: string | null; linkActionLabel?: string; roleFilter?: CapabilityRoleFilter };
/** Scope catalog state to the current actor and workspace before rendering its dialog. */
export function IntegrationsBrowseCatalogDialog(props: BrowseProps): JSX.Element | null {
  const scope = `${props.actorId ?? "legacy"}\0${props.workspaceId ?? "personal"}`;
  const actor = useRef(scope); actor.current = scope;
  return <ScopedBrowseCatalog key={scope} {...props} isCurrent={() => actor.current === scope} />;
}
/** Load and filter catalog pages while fencing stale requests after scope changes. */
function ScopedBrowseCatalog({
  open,
  onClose,
  onAccessLost,
  onConnect,
  connectingKey,
  connectionError,
  connectionNotice,
  connectionRevision = 0,
  linkedConnectorKeys,
  onLinkExisting,
  linkingKey,
  linkActionLabel = "Add to view",
  roleFilter = "all",
  actorId, workspaceId, isCurrent,
}: BrowseProps & { isCurrent: () => boolean }): JSX.Element | null {
  const [search, setSearch] = useState("");
  const [items, setItems] = useState<IntegrationProviderCatalogItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [role, setRole] = useState<CapabilityRoleFilter>(roleFilter);
  const [readiness, setReadiness] = useState<IntegrationProviderSetupState | "all">("all");
  const [collection, setCollection] = useState<IntegrationCollectionId | "all">("all");
  const [totals, setTotals] = useState<{ total: number; oauthCapable: number } | null>(null);
  const controller = useRef<AbortController | null>(null), epoch = useRef(0), mounted = useRef(true), visible = useRef(open);
  const accessLost = useRef(onAccessLost); accessLost.current = onAccessLost;
  visible.current = open;
  const scopeCheck = useRef(isCurrent); scopeCheck.current = isCurrent;
  const active = useCallback(() => mounted.current && scopeCheck.current() && visible.current, []);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; epoch.current++; controller.current?.abort(); }; }, []);
  useEffect(() => { if (open) setRole(roleFilter); }, [open, roleFilter]);
  const visibleItems = useMemo(() => {
    const query = search.trim().toLowerCase();
    return items.filter((item) => integrationRecommendedForRole(role, undefined, item) &&
      (!query || [item.name, item.description, item.providerKey].some((value) => value?.toLowerCase().includes(query))));
  }, [items, role, search]);

  const loadPage = useCallback(
    async (opts: { reset: boolean; query: string; nextCursor: string | null }) => {
      if (!active() || actorId === null) return;
      controller.current?.abort(); const abort = new AbortController(); controller.current = abort;
      const generation = ++epoch.current;
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        params.set("limit", "20");
        if (opts.query.trim()) params.set("query", opts.query.trim());
        if (!opts.reset && opts.nextCursor) params.set("cursor", opts.nextCursor);
        if (readiness !== "all") params.set("readiness", readiness);
        if (collection !== "all") params.set("collection", collection);
        const response = await fetch(`${workspaceId ? "/api/workspace-integrations/catalog" : "/api/integrations/provider/catalog"}?${params.toString()}`, {
          credentials: "same-origin",
          cache: "no-store",
          redirect: "error",
          signal: abort.signal,
          headers: teamWorkspaceHeaders(workspaceId),
        });
        if (!response.ok) {
          if (workspaceId && [401, 403, 404].includes(response.status) && active() && generation === epoch.current && !abort.signal.aborted) accessLost.current?.();
          throw new Error(workspaceId ? `Catalog unavailable (${response.status}).` : integrationProviderReadError(response.status, await response.json().catch(() => null), `Catalog unavailable (${response.status}).`));
        }
        const body = (await response.json()) as {
          items?: IntegrationProviderCatalogItem[];
          nextCursor?: string | null;
          hasMore?: boolean;
          workspaceId?: string;
          total?: number;
          oauthCapable?: number;
        };
        if (!active() || generation !== epoch.current || abort.signal.aborted) return;
        if (!Array.isArray(body.items)) throw new Error("Invalid provider catalog response.");
        if (workspaceId && body.workspaceId !== workspaceId) throw new Error("The catalog belongs to another workspace. Refresh before connecting.");
        const pageItems = Array.isArray(body.items) ? body.items : [];
        setItems((prev) => [...new Map((opts.reset ? pageItems : [...prev, ...pageItems]).map((item) => [item.providerKey, item])).values()]);
        setCursor(body.nextCursor ?? null);
        setHasMore(Boolean(body.hasMore));
        setTotals(typeof body.total === "number" && typeof body.oauthCapable === "number" ? { total: body.total, oauthCapable: body.oauthCapable } : null);
      } catch (loadError) {
        if (active() && generation === epoch.current && !abort.signal.aborted) { setItems([]); setHasMore(false); setTotals(null); setError(loadError instanceof Error ? loadError.message : String(loadError)); }
      } finally {
        if (active() && generation === epoch.current && !abort.signal.aborted) setLoading(false);
      }
    },
    [active, actorId, workspaceId, readiness, collection],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: Confirmed owner-account revisions invalidate the open catalog without dropping filters.
  useEffect(() => {
    epoch.current++; controller.current?.abort();
    if (!open || actorId === null) { setItems([]); return; }
    setItems([]);
    setCursor(null);
    const handle = window.setTimeout(() => {
      void loadPage({ reset: true, query: search, nextCursor: null });
    }, search.trim() ? 250 : 0);
    return () => { window.clearTimeout(handle); epoch.current++; controller.current?.abort(); };
  }, [search, open, loadPage, actorId, connectionRevision]);

  if (!open) return null;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }} closeOnOutsidePress={false}>
      <DialogBackdrop />
      <DialogContent initialFocus='input[type="search"]' className="max-w-2xl rounded-[var(--radius-button)] bg-[var(--panel)] shadow-[var(--sh-card)]">
        <DialogHeader className="items-center px-4 py-3">
          <div>
            <DialogTitle>Browse catalog</DialogTitle>
            <DialogDescription>Search the configured provider. A listing is not an installed app or an employee permission.</DialogDescription>
          </div>
          <DialogClose className="rounded-[var(--radius-button)] border border-[var(--border-1)] px-2 py-1 text-xs font-semibold hover:bg-[var(--card-hover)]">
            Close
          </DialogClose>
        </DialogHeader>
        <div className="border-b border-[var(--border-1)] px-4 py-3">
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search connectors…"
            aria-label="Search connector catalog"
            className="w-full rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-3 py-2 text-sm"
          />
          <div role="group" aria-label="Browse by collection" className="mt-2 flex flex-wrap gap-1.5">
            {([["all", "All apps"], ...INTEGRATION_COLLECTIONS.map((entry) => [entry.id, entry.title] as const)] as const).map(([id, title]) => (
              <button
                key={id}
                type="button"
                aria-pressed={collection === id}
                onClick={() => setCollection(id)}
                className={`rounded-[var(--radius-button)] border px-2 py-0.5 text-[11px] font-medium ${collection === id ? "border-[var(--accent-border)] bg-[color-mix(in_oklch,var(--accent)_5%,transparent)] text-[var(--text-link)]" : "border-[var(--border-1)] bg-[var(--card)] text-[var(--muted-foreground-2)] hover:bg-[var(--card-hover)]"}`}
              >
                {title}
              </button>
            ))}
          </div>
          {collection !== "all" ? <p className="mt-1 text-[11px] text-[var(--muted-foreground-2)]">{INTEGRATION_COLLECTIONS.find((entry) => entry.id === collection)?.description} Apps your provider does not offer are left out.</p> : null}
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <RoleCapabilityFilter value={role} onChange={setRole} label="Catalog recommendations for role" />
            <select aria-label="Filter by readiness" value={readiness} onChange={(event) => setReadiness(event.target.value as IntegrationProviderSetupState | "all")} className="rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-2 py-1 text-xs">
              {READINESS_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
          {connectionError && <p role="alert" className="mt-2 text-xs text-[var(--danger-fg)]">{connectionError}</p>}
          {connectionNotice && <p role="status" className="mt-2 text-xs text-[var(--muted-foreground-2)]">{connectionNotice}</p>}
          {totals ? <p className="mt-2 text-[11px] text-[var(--muted-foreground-2)]">{totals.total} provider services match · {totals.oauthCapable} declare OAuth sign-in. OAuth client readiness is checked per loaded page.</p> : null}
          {error ? <div className="mt-2">
            <p role="alert" className="text-xs text-[var(--warning-fg)]">{error}</p>
            <button type="button" disabled={loading} onClick={() => void loadPage({ reset: true, query: search, nextCursor: null })} className="mt-2 min-h-11 border border-[var(--border-1)] px-3 text-xs disabled:opacity-50">Retry catalog</button>
          </div> : null}
        </div>
        <DialogBody className="px-0 py-0">
          {visibleItems.length === 0 && !loading && !error && actorId !== null ? (
            <p className="px-4 py-8 text-center text-sm text-[var(--muted-foreground-2)]">No connectors match on this page. {hasMore ? "Load more to search additional provider entries." : "Try another role or search."}</p>
          ) : (
            visibleItems.map((item) => {
              return (
                <div
                  key={`${item.source}:${item.providerKey}`}
                  className="flex gap-3 border-b border-[var(--border-1)] px-4 py-3 last:border-b-0"
                >
                  <IntegrationLogo providerKey={item.providerKey} logoUrl={item.logoUrl} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-semibold">{item.name}</span>
                      <ToneChip tone={item.isConnected ? "ok" : "neutral"} label={catalogReadinessLabel(item)} />
                      {item.priority === "P0" ? (
                        <span className="font-mono text-[11px] text-[var(--muted-foreground-2)]">P0</span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--muted-foreground-2)]">{item.description}</p>
                  </div>
                  {item.connectable && onConnect && !item.isConnected ? (
                    <button
                      type="button"
                      disabled={Boolean(connectingKey)}
                      onClick={() => onConnect(item)}
                      className="self-start rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-2.5 py-1 text-[11px] font-mono font-medium text-[var(--text-link)] hover:bg-[color-mix(in_oklch,var(--accent)_5%,transparent)] disabled:opacity-50"
                    >
                      {connectingKey === item.providerKey ? "Connecting…" : "Connect"}
                    </button>
                  ) : null}
                  {item.isConnected && item.connectionId && onLinkExisting && !linkedConnectorKeys?.has(item.providerKey) ? (
                    <button
                      type="button"
                      disabled={linkingKey === item.providerKey}
                      onClick={() => onLinkExisting(item)}
                      className="self-start rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-2.5 py-1 text-[11px] font-mono font-medium text-[var(--text-link)] hover:bg-[color-mix(in_oklch,var(--accent)_5%,transparent)] disabled:opacity-50"
                    >
                      {linkingKey === item.providerKey ? "Adding…" : linkActionLabel}
                    </button>
                  ) : null}
                </div>
              );
            })
          )}
        </DialogBody>
        <DialogFooter className="justify-between px-4 py-3">
          <span className="text-[11px] text-[var(--muted-foreground-2)]">{loading ? "Loading…" : error ? "Provider catalog not loaded" : `${visibleItems.length} shown · ${items.length} loaded`}</span>
          {hasMore ? (
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadPage({ reset: false, query: search, nextCursor: cursor })}
              className="rounded-[var(--radius-button)] border border-[var(--border-1)] px-3 py-1 text-xs font-semibold hover:bg-[var(--card-hover)] disabled:opacity-50"
            >
              Show more
            </button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
