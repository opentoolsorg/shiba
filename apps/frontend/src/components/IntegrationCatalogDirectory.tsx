import { IntegrationLogo } from "./IntegrationLogo";
import {
  INTEGRATION_CATALOG,
  integrationCatalogDomains,
  type IntegrationCatalogEntry,
  type IntegrationConnectionPhase,
  type IntegrationDomain,
  type IntegrationProviderCatalogItem,
  type IntegrationProviderHealth,
} from "@shiba/shared";
import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from "react";
import {
  integrationProviderReadError,
  ownedAppConnections,
  useIntegrationOAuth,
} from "../integration-oauth";
import {
  buildIntegrationConnectionSnapshot,
  connectionPhaseLabel,
  type IntegrationBindingInputs,
} from "../integration-connection-bindings";
import {
  catalogReadinessLabel,
  IntegrationsBrowseCatalogDialog,
} from "./IntegrationsBrowseCatalogDialog";
import { ToneChip } from "./ToneChip";
import { RoleCapabilityFilter } from "./RoleCapabilityFilter";
import {
  integrationRecommendedForRole,
  type CapabilityRoleFilter,
} from "../role-capability-recommendations";
import { CURATED_MCP_VENDORS } from "@shiba/shared";

const LIST_PAGE_SIZE = 8;

type ReadinessFilter = "all" | "supported" | "ready" | "configured" | "reference";

function matchesReadiness(row: DisplayRow, readiness: ReadinessFilter): boolean {
  if (readiness === "all") return true;
  if (readiness === "ready") return Boolean(row.providerItem?.connectable) && !row.connected;
  if (readiness === "configured") return row.connected;
  if (readiness === "supported")
    return (
      (row.providerItem !== undefined && row.providerItem.source !== "static") ||
      row.connected ||
      row.entry?.status === "live"
    );
  return !row.providerItem;
}

const DOMAIN_LABELS: Record<IntegrationDomain, string> = {
  marketing: "Marketing",
  sales: "Sales",
  ops: "Operations",
  revenue: "Revenue",
  design: "Design",
  pm: "Product & engineering",
};

function kindLabel(kind: IntegrationCatalogEntry["kind"]): string {
  switch (kind) {
    case "native":
      return "Native";
    case "mcp":
      return "Custom MCP";
    case "openconnector":
      return "open-connector";
    case "webhook":
      return "Webhook";
    default:
      return kind;
  }
}

function safeLogoUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    return url.href;
  } catch {
    return null;
  }
}

type DisplayRow = {
  key: string;
  testId?: string;
  name: string;
  description: string;
  connected: boolean;
  phase?: IntegrationConnectionPhase;
  entry?: IntegrationCatalogEntry;
  providerItem?: IntegrationProviderCatalogItem;
  logoUrl?: string | null;
  docsUrl?: string;
};

function nativeRows(
  entries: IntegrationCatalogEntry[],
  bindingInputs: IntegrationBindingInputs,
): DisplayRow[] {
  const connections = buildIntegrationConnectionSnapshot(entries, bindingInputs);
  return entries.map((entry) => {
    const phase = connections[entry.id] ?? "catalog_only";
    const connected = phase === "configured";
    return {
      key: `native:${entry.id}`,
      testId: `integration-catalog-row-${entry.id}`,
      name: entry.name,
      description: entry.summary,
      connected,
      phase,
      entry,
      docsUrl: entry.docsUrl,
    };
  });
}

function mergeProviderRows(
  native: DisplayRow[],
  providerItems: IntegrationProviderCatalogItem[],
  connectedKeys: Set<string>,
): DisplayRow[] {
  const byKey = new Map<string, DisplayRow>();
  for (const row of native) byKey.set(row.entry?.id ?? row.key, row);

  for (const item of providerItems) {
    const catalogEntry = INTEGRATION_CATALOG.find(
      (e) =>
        e.id === item.providerKey ||
        e.id === item.id ||
        (item.source === "openconnector" && e.openConnectorServiceIds?.includes(item.providerKey)),
    );
    const connected = connectedKeys.has(item.providerKey);
    const existing = catalogEntry ? byKey.get(catalogEntry.id) : undefined;
    if (catalogEntry && existing && (catalogEntry.openConnectorServiceIds?.length ?? 0) <= 1) {
      byKey.set(catalogEntry.id, {
        ...existing,
        connected: existing.connected || connected,
        providerItem: { ...item, isConnected: connected },
        logoUrl: safeLogoUrl(item.logoUrl),
        description: item.description || existing.description,
      });
      continue;
    }
    byKey.set(`provider:${item.providerKey}`, {
      key: `provider:${item.providerKey}`,
      testId: `integration-catalog-row-provider-${item.providerKey}`,
      name: item.name,
      description: item.description,
      connected,
      providerItem: { ...item, isConnected: connected },
      logoUrl: safeLogoUrl(item.logoUrl),
      docsUrl: item.docsUrl,
      entry: catalogEntry,
    });
  }

  // A bundled reference row covers several apps at once. Once the provider lists
  // every one of those apps, the per-app rows replace a provider-only bundle;
  // a bundle that also names a native binding keeps its own row. A bundle only
  // claims configured when every app it covers is connected, judged from account
  // state rather than from which apps the current search happened to return.
  for (const [key, row] of byKey) {
    const entry = row.entry;
    const services = entry?.openConnectorServiceIds;
    if (row.providerItem || !entry || !services || services.length < 2) continue;
    if (!entry.nativeBinding && services.every((serviceId) => byKey.has(`provider:${serviceId}`))) {
      byKey.delete(key);
      continue;
    }
    if (
      row.phase === "configured" &&
      !services.every(
        (serviceId) => serviceId === entry.nativeBinding || connectedKeys.has(serviceId),
      )
    ) {
      byKey.set(key, { ...row, connected: false, phase: "partial" });
    }
  }

  return [...byKey.values()];
}

function IntegrationSection({
  title,
  hint,
  rows,
  visibleCount,
  onShowMore,
  emptyLabel,
  onOpenDocs,
  onConnect,
  connectingKey,
}: {
  title: string;
  hint: string;
  rows: DisplayRow[];
  visibleCount: number;
  onShowMore: () => void;
  emptyLabel: string;
  onOpenDocs?: (entry: IntegrationCatalogEntry) => void;
  onConnect?: (item: IntegrationProviderCatalogItem) => void;
  connectingKey?: string | null;
}): JSX.Element {
  const visible = rows.slice(0, visibleCount);
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h3 className="text-[10px] font-mono font-semibold uppercase tracking-[0.12em] text-[var(--muted-foreground-2)]">
          {title}
        </h3>
        <p className="text-xs text-[var(--muted-foreground-2)]">{hint}</p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {visible.length === 0 ? (
          <p className="col-span-full border border-dashed border-[var(--border-1)] px-4 py-6 text-center text-sm text-[var(--muted-foreground-2)]">
            {emptyLabel}
          </p>
        ) : (
          visible.map((row) => {
            const entry = row.entry;
            const phaseChip =
              entry && row.phase
                ? connectionPhaseLabel(row.phase)
                : row.connected
                  ? { tone: "ok" as const, label: "Connected" }
                  : { tone: "neutral" as const, label: "Available" };
            return (
              <div
                key={row.key}
                data-testid={row.testId}
                className="flex min-w-0 flex-col justify-between gap-4 rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] p-4 shadow-[var(--sh-card)]"
              >
                <div className="flex min-w-0 flex-1 gap-3">
                  <IntegrationLogo
                    providerKey={row.providerItem?.providerKey ?? entry?.id ?? row.name}
                    logoUrl={row.logoUrl}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="break-words text-sm font-semibold text-[var(--fg)]">
                        {row.name}
                      </span>
                      {row.providerItem && row.phase === "configured" && (
                        <ToneChip tone={phaseChip.tone} label={phaseChip.label} />
                      )}
                      <ToneChip
                        tone={
                          row.providerItem
                            ? row.providerItem.isConnected
                              ? "ok"
                              : "neutral"
                            : phaseChip.tone
                        }
                        label={
                          row.providerItem
                            ? catalogReadinessLabel(row.providerItem)
                            : phaseChip.label
                        }
                      />
                      {entry ? (
                        <>
                          <span className="rounded border border-[var(--border-1)] px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-[var(--muted-foreground-2)]">
                            {DOMAIN_LABELS[entry.domain]}
                          </span>
                          <span className="font-mono text-[10px] text-[var(--muted-foreground-2)]">
                            {kindLabel(entry.kind)}
                          </span>
                          {entry.priority === "P0" ? (
                            <span className="font-mono text-[10px] text-[var(--text-link)]">
                              Recommended
                            </span>
                          ) : null}
                        </>
                      ) : null}
                    </div>
                    <p className="mt-2 break-words text-xs leading-relaxed text-[var(--muted-foreground-2)]">
                      {row.description}
                    </p>
                    <p className="mt-2 text-[10px] font-mono uppercase tracking-wide text-[var(--muted-foreground-2)]">
                      {row.providerItem
                        ? "Provider listing"
                        : entry?.status === "live"
                          ? "Implemented product path"
                          : "Reference integration"}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-1)] pt-3">
                  {row.providerItem?.connectable && !row.providerItem.isConnected && onConnect ? (
                    <button
                      type="button"
                      disabled={Boolean(connectingKey)}
                      onClick={() => {
                        if (row.providerItem) onConnect(row.providerItem);
                      }}
                      className="min-h-11 border border-[var(--border-1)] px-3 text-xs text-[var(--text-link)] disabled:opacity-50"
                    >
                      {connectingKey === row.providerItem.providerKey
                        ? "Connecting…"
                        : "Connect app"}
                    </button>
                  ) : null}
                  {row.providerItem &&
                  !row.providerItem.connectable &&
                  !row.providerItem.isConnected ? (
                    <span className="self-center text-[10px] text-[var(--muted-foreground-2)]">
                      {row.providerItem.setupState === "needs_configuration"
                        ? "OAuth app setup required"
                        : row.providerItem.setupState === "unverified"
                          ? "Sign-in readiness unverified"
                          : "Operator credential setup required"}
                    </span>
                  ) : null}
                  {entry && CURATED_MCP_VENDORS.some((vendor) => vendor.catalogId === entry.id) ? (
                    <a
                      href={`/settings/?tab=integrations&integration=mcp#mcp-preset-${entry.id}`}
                      className="inline-flex min-h-11 items-center border border-[var(--border-1)] px-3 text-xs text-[var(--text-link)]"
                    >
                      Configure MCP
                    </a>
                  ) : null}
                  {row.docsUrl ? (
                    <a
                      href={row.docsUrl}
                      target="_blank"
                      rel="noreferrer"
                      onClick={() => entry && onOpenDocs?.(entry)}
                      className="inline-flex min-h-11 shrink-0 items-center self-start rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-2.5 py-1 text-[11px] font-mono font-medium text-[var(--text-link)] transition-colors hover:border-[var(--accent-border)]/40 hover:bg-[var(--accent)]/5 sm:self-center"
                    >
                      Docs ↗
                    </a>
                  ) : null}
                </div>
              </div>
            );
          })
        )}
      </div>
      {rows.length > visibleCount ? (
        <button
          type="button"
          onClick={onShowMore}
          className="self-start rounded-[var(--radius-button)] border border-[var(--border-1)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--card-hover)]"
        >
          Show more ({rows.length - visibleCount} remaining)
        </button>
      ) : null}
    </section>
  );
}

type DirectoryProps = {
  bindingInputs: IntegrationBindingInputs;
  actorId?: string | null;
  onOpenDocs?: (entry: IntegrationCatalogEntry) => void;
  linkedConnectorKeys?: ReadonlySet<string>;
  onLinkExisting?: (item: IntegrationProviderCatalogItem) => void;
  linkActionLabel?: string;
  linkingKey?: string | null;
  onConnectStarted?: (providerKey: string) => void;
  onOAuthComplete?: () => void;
  onRequestConnect?: (item: IntegrationProviderCatalogItem) => void;
  connectingKey?: string | null;
  connectionError?: string | null;
  connectionNotice?: string | null;
  /** Invalidate owned-account reads after a verified parent connect/disconnect. Never grants access. */
  connectionRevision?: number;
};
export function IntegrationCatalogDirectory(props: DirectoryProps): JSX.Element {
  const actor = useRef(props.actorId);
  actor.current = props.actorId;
  return (
    <ScopedIntegrationCatalogDirectory
      key={props.actorId ?? "legacy"}
      {...props}
      isCurrent={() => actor.current === props.actorId}
    />
  );
}
function ScopedIntegrationCatalogDirectory({
  bindingInputs,
  onOpenDocs,
  linkedConnectorKeys,
  onLinkExisting,
  linkActionLabel,
  linkingKey,
  onConnectStarted,
  onOAuthComplete,
  actorId,
  onRequestConnect,
  connectingKey: externalConnectingKey,
  connectionError,
  connectionNotice,
  connectionRevision = 0,
  isCurrent,
}: DirectoryProps & { isCurrent: () => boolean }): JSX.Element {
  const [search, setSearch] = useState("");
  const [readiness, setReadiness] = useState<ReadinessFilter>("all");
  const searchValue = useRef(search);
  searchValue.current = search;
  const readinessValue = useRef(readiness);
  readinessValue.current = readiness;
  const previousQuery = useRef("\0all");
  const [domain, setDomain] = useState<IntegrationDomain | "all">("all");
  const [recommendedOnly, setRecommendedOnly] = useState(false);
  const [role, setRole] = useState<CapabilityRoleFilter>("all");
  const [connectedVisible, setConnectedVisible] = useState(LIST_PAGE_SIZE);
  const [availableVisible, setAvailableVisible] = useState(LIST_PAGE_SIZE);
  const [browseOpen, setBrowseOpen] = useState(false);
  const [verifiedRevision, setVerifiedRevision] = useState(0);
  const [providerError, setProviderError] = useState<string | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [providerHealth, setProviderHealth] = useState<IntegrationProviderHealth | null>(null);
  const [providerItems, setProviderItems] = useState<IntegrationProviderCatalogItem[]>([]);
  const [connectedKeys, setConnectedKeys] = useState<Set<string>>(() => new Set());
  const [catalogCursor, setCatalogCursor] = useState<string | null>(null);
  const [catalogHasMore, setCatalogHasMore] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const controller = useRef(new AbortController()),
    alive = useRef(true),
    catalogEpoch = useRef(0),
    refreshEpoch = useRef(0);
  const scopeCheck = useRef(isCurrent);
  scopeCheck.current = isCurrent;
  const active = useCallback(
    () => alive.current && scopeCheck.current() && !controller.current.signal.aborted,
    [],
  );

  const loadProviderCatalogPage = useCallback(
    async (opts: { reset: boolean; cursor?: string | null }) => {
      const generation = ++catalogEpoch.current;
      setCatalogLoading(true);
      setCatalogError(null);
      if (opts.reset) {
        setProviderItems([]);
        setCatalogCursor(null);
        setCatalogHasMore(false);
      }
      try {
        const params = new URLSearchParams();
        params.set("limit", "20");
        if (searchValue.current.trim()) params.set("query", searchValue.current.trim());
        if (readinessValue.current === "ready" || readinessValue.current === "supported")
          params.set("readiness", "ready");
        if (!opts.reset && opts.cursor) params.set("cursor", opts.cursor);
        const catalogRes = await fetch(`/api/integrations/provider/catalog?${params.toString()}`, {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.current.signal,
        });
        if (!catalogRes.ok)
          throw new Error(
            integrationProviderReadError(
              catalogRes.status,
              await catalogRes.json().catch(() => null),
              `Provider catalog unavailable (${catalogRes.status}).`,
            ),
          );
        const catalog = (await catalogRes.json()) as {
          items?: IntegrationProviderCatalogItem[];
          nextCursor?: string | null;
          hasMore?: boolean;
          fallbackCatalog?: boolean;
        };
        if (!active() || generation !== catalogEpoch.current) return;
        if (!Array.isArray(catalog.items)) throw new Error("Invalid provider catalog response.");
        const pageItems = Array.isArray(catalog.items) ? catalog.items : [];
        setProviderItems((prev) => [
          ...new Map(
            (opts.reset ? pageItems : [...prev, ...pageItems]).map((item) => [
              item.providerKey,
              item,
            ]),
          ).values(),
        ]);
        setCatalogCursor(catalog.nextCursor ?? null);
        setCatalogHasMore(Boolean(catalog.hasMore));
      } catch (cause) {
        if (active() && generation === catalogEpoch.current) {
          setProviderItems([]);
          setCatalogHasMore(false);
          setCatalogError(cause instanceof Error ? cause.message : "Provider catalog unavailable.");
        }
      } finally {
        if (active() && generation === catalogEpoch.current) setCatalogLoading(false);
      }
    },
    [active],
  );

  const refreshProvider = useCallback(async () => {
    if (!active() || actorId === null) return;
    const generation = ++refreshEpoch.current;
    setConnectedKeys(new Set());
    setProviderHealth(null);
    setProviderError(null);
    const results = await Promise.allSettled([
      fetch("/api/integrations/provider/meta", {
        credentials: "same-origin",
        cache: "no-store",
        signal: controller.current.signal,
      }).then(async (response) => {
        if (!response.ok)
          throw new Error(
            integrationProviderReadError(
              response.status,
              await response.json().catch(() => null),
              "Provider readiness unavailable.",
            ),
          );
        return (await response.json()) as { health?: IntegrationProviderHealth };
      }),
      ownedAppConnections(controller.current.signal),
      loadProviderCatalogPage({ reset: true }),
    ]);
    if (!active() || generation !== refreshEpoch.current) return;
    const [meta, connections] = results;
    if (meta?.status === "fulfilled" && meta.value.health) setProviderHealth(meta.value.health);
    if (connections?.status === "fulfilled")
      setConnectedKeys(new Set(connections.value.map((row) => row.providerKey)));
    else
      setProviderError(
        connections.reason instanceof Error
          ? connections.reason.message
          : "Current app account state is unavailable. Previously connected badges were cleared; refresh before granting access.",
      );
    if (meta?.status === "rejected")
      setProviderError(
        meta.reason instanceof Error
          ? meta.reason.message
          : "Provider readiness is unavailable. Refresh to verify current service authentication.",
      );
  }, [actorId, active, loadProviderCatalogPage]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: A verified parent account revision invalidates this scoped cache while retaining filters.
  useEffect(() => {
    alive.current = true;
    controller.current = new AbortController();
    void refreshProvider();
    const focus = () => {
      void refreshProvider();
    };
    window.addEventListener("focus", focus);
    return () => {
      alive.current = false;
      refreshEpoch.current++;
      catalogEpoch.current++;
      controller.current.abort();
      window.removeEventListener("focus", focus);
    };
  }, [refreshProvider, connectionRevision]);
  // Search the sibling catalog, not just the first loaded page. Stale query responses stay fenced.
  const catalogRequestKey = `${search}\0${readiness === "ready" || readiness === "supported" ? "ready" : "all"}`;
  useEffect(() => {
    if (previousQuery.current === catalogRequestKey) return;
    previousQuery.current = catalogRequestKey;
    catalogEpoch.current++;
    setProviderItems([]);
    setCatalogCursor(null);
    setCatalogHasMore(false);
    if (actorId === null) return;
    setCatalogLoading(true);
    const timer = window.setTimeout(() => {
      void loadProviderCatalogPage({ reset: true });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [catalogRequestKey, actorId, loadProviderCatalogPage]);
  const oauth = useIntegrationOAuth({
    actorId,
    onVerified: () => {
      if (active()) {
        void refreshProvider();
        setVerifiedRevision((value) => value + 1);
        onOAuthComplete?.();
      }
    },
  });
  const connectingKey = externalConnectingKey ?? oauth.connectingKey;

  const allRows = useMemo(() => {
    const native = nativeRows(INTEGRATION_CATALOG, bindingInputs);
    const query = search.trim().toLowerCase();
    return mergeProviderRows(native, providerItems, connectedKeys).filter(
      (row) =>
        matchesReadiness(row, readiness) &&
        (!query ||
          [row.name, row.description, row.entry?.id, row.providerItem?.providerKey].some((value) =>
            value?.toLowerCase().includes(query),
          )) &&
        (domain === "all" || (row.providerItem?.domain ?? row.entry?.domain) === domain) &&
        (!recommendedOnly || (row.providerItem?.priority ?? row.entry?.priority) === "P0") &&
        integrationRecommendedForRole(role, row.entry?.id, row.providerItem),
    );
  }, [
    search,
    readiness,
    domain,
    recommendedOnly,
    role,
    bindingInputs,
    providerItems,
    connectedKeys,
  ]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: Changing a filter resets both independently paginated lists.
  useEffect(() => {
    setConnectedVisible(LIST_PAGE_SIZE);
    setAvailableVisible(LIST_PAGE_SIZE);
  }, [search, readiness, domain, recommendedOnly, role]);

  const connectedRows = useMemo(() => allRows.filter((row) => row.connected), [allRows]);
  const availableRows = useMemo(() => allRows.filter((row) => !row.connected), [allRows]);
  const supportedRows = useMemo(
    () => availableRows.filter((row) => row.providerItem || row.entry?.status === "live"),
    [availableRows],
  );
  const referenceRows = useMemo(
    () => availableRows.filter((row) => !row.providerItem && row.entry?.status !== "live"),
    [availableRows],
  );

  const beginConnect = (item: IntegrationProviderCatalogItem) => {
    onConnectStarted?.(item.providerKey);
    if (onRequestConnect) onRequestConnect(item);
    else void oauth.beginConnect(item);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-3 border-b border-[var(--border-1)] bg-[var(--panel)] px-4 py-3 lg:px-8">
        {providerHealth ? (
          <p className="rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-3 py-2 text-xs text-[var(--muted-foreground-2)]">
            {providerHealth.message ??
              (providerHealth.status === "healthy"
                ? "Service reports healthy. App accounts, live actions and employee grants require separate verification."
                : "OpenConnector is not ready. Ask the operator to verify service credentials and OAuth app setup.")}
          </p>
        ) : null}
        {catalogError || providerError || oauth.error ? (
          <p className="text-xs text-[var(--warning-fg)]" role="status">
            {catalogError ?? providerError ?? oauth.error}
          </p>
        ) : null}
        {oauth.notice && (
          <p role="status" className="text-xs text-[var(--muted-foreground-2)]">
            {oauth.notice}
          </p>
        )}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-[var(--muted-foreground-2)]">
            Search integrations
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="HubSpot, Slack, Stripe…"
              className="rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-3 py-2 text-sm text-[var(--fg)]"
              aria-label="Search integrations"
            />
          </label>
          <label className="flex shrink-0 flex-col gap-1 text-xs text-[var(--muted-foreground-2)] sm:w-52">
            Domain
            <select
              value={domain}
              onChange={(event) => setDomain(event.target.value as IntegrationDomain | "all")}
              className="rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-3 py-2 text-sm text-[var(--fg)]"
              aria-label="Filter by domain"
            >
              <option value="all">All domains</option>
              {integrationCatalogDomains().map((value) => (
                <option key={value} value={value}>
                  {DOMAIN_LABELS[value]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <RoleCapabilityFilter value={role} onChange={setRole} />
          <label className="flex min-w-0 flex-col gap-1 text-xs text-[var(--muted-foreground-2)]">
            Setup status
            <select
              aria-label="Filter integration setup"
              value={readiness}
              onChange={(event) => setReadiness(event.target.value as typeof readiness)}
              className="min-h-11 border border-[var(--border-1)] bg-[var(--card)] px-3 text-xs text-[var(--fg)]"
            >
              <option value="supported">Supported in this deployment</option>
              <option value="all">All integrations including reference</option>
              <option value="ready">Ready to connect</option>
              <option value="configured">Configured or linked</option>
              <option value="reference">Reference only</option>
            </select>
          </label>
          <button
            type="button"
            aria-pressed={recommendedOnly}
            onClick={() => setRecommendedOnly((value) => !value)}
            className={`rounded-[var(--radius-button)] border px-3 py-1.5 text-xs font-semibold ${
              recommendedOnly
                ? "border-[var(--accent-border)] bg-[var(--accent)]/10 text-[var(--text-link)]"
                : "border-[var(--border-1)] bg-[var(--card)] text-[var(--muted-foreground-2)]"
            }`}
          >
            Recommended (P0)
          </button>
          <button
            type="button"
            onClick={() => setBrowseOpen(true)}
            className="rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--card-hover)]"
          >
            Browse catalog
          </button>
          <button
            type="button"
            onClick={() => void refreshProvider()}
            className="rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--card-hover)]"
          >
            Refresh connections
          </button>
          {(search ||
            domain !== "all" ||
            role !== "all" ||
            recommendedOnly ||
            readiness !== "all") && (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setDomain("all");
                setRole("all");
                setRecommendedOnly(false);
                setReadiness("all");
              }}
              className="min-h-11 border border-[var(--border-1)] px-3 text-xs"
            >
              Clear filters
            </button>
          )}
          {catalogHasMore ? (
            <button
              type="button"
              disabled={catalogLoading}
              onClick={() => void loadProviderCatalogPage({ reset: false, cursor: catalogCursor })}
              className="rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--card-hover)] disabled:opacity-50"
            >
              {catalogLoading ? "Loading…" : "Load more integrations"}
            </button>
          ) : null}
        </div>
        {catalogLoading && (
          <p role="status" className="text-xs text-[var(--muted-foreground-2)]">
            Searching the provider catalog…
          </p>
        )}
        <p className="text-[11px] text-[var(--muted-foreground-2)]">
          {connectedRows.length} matching configured or linked · {availableRows.length} matching
          entries need setup · {INTEGRATION_CATALOG.length} reference catalog entries (
          {INTEGRATION_CATALOG.filter((entry) => entry.status === "live").length} implemented
          product paths). {providerItems.length} provider listings loaded;{" "}
          {providerItems.filter((item) => item.connectable).length} report verified OAuth app setup.{" "}
          Recommendations do not install apps or grant employee access. Configuration,
          authentication, health and employee grants are separate steps.
        </p>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 lg:p-8">
        <div className="mx-auto flex max-w-6xl flex-col gap-8">
          {(connectedRows.length > 0 || readiness === "configured") && (
            <IntegrationSection
              title="Configured connections"
              hint="Deployment configuration or provider-linked accounts. This does not grant employee access or prove a successful live action."
              rows={connectedRows}
              visibleCount={connectedVisible}
              onShowMore={() => setConnectedVisible((value) => value + LIST_PAGE_SIZE)}
              emptyLabel="Nothing connected yet — finish native setup or connect a SaaS app from Available."
              onOpenDocs={onOpenDocs}
              onConnect={(item) => void beginConnect(item)}
              connectingKey={connectingKey}
            />
          )}
          <IntegrationSection
            title="Discover and set up"
            hint="Reference entries may require deployment support. Connect buttons appear only for provider-reported sign-in paths; MCP presets still require authentication, discovery and review."
            rows={supportedRows}
            visibleCount={availableVisible}
            onShowMore={() => setAvailableVisible((value) => value + LIST_PAGE_SIZE)}
            emptyLabel={
              catalogLoading
                ? "Checking additional provider entries…"
                : "No supported integrations match this filter. Clear filters or review the reference catalog below."
            }
            onOpenDocs={onOpenDocs}
            onConnect={(item) => void beginConnect(item)}
            connectingKey={connectingKey}
          />
          {referenceRows.length > 0 ? (
            <IntegrationSection
              title="Reference catalog"
              hint="These entries document possible future or operator-dependent integrations. They are not working product paths in this deployment until setup and verification are complete."
              rows={referenceRows}
              visibleCount={availableVisible}
              onShowMore={() => setAvailableVisible((value) => value + LIST_PAGE_SIZE)}
              emptyLabel="No reference integrations match this filter."
              onOpenDocs={onOpenDocs}
              onConnect={(item) => void beginConnect(item)}
              connectingKey={connectingKey}
            />
          ) : null}
        </div>
      </div>
      <IntegrationsBrowseCatalogDialog
        open={browseOpen}
        actorId={actorId}
        onClose={() => setBrowseOpen(false)}
        onConnect={(item) => void beginConnect(item)}
        connectingKey={connectingKey}
        connectionError={connectionError ?? oauth.error}
        connectionNotice={connectionNotice ?? oauth.notice}
        connectionRevision={connectionRevision + verifiedRevision}
        linkedConnectorKeys={linkedConnectorKeys}
        onLinkExisting={onLinkExisting}
        linkActionLabel={linkActionLabel}
        linkingKey={linkingKey}
        roleFilter={role}
      />
    </div>
  );
}
