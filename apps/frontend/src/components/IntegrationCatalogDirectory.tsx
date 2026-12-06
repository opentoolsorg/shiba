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
import { Search } from "lucide-react";
import { integrationProviderReadError, ownedAppConnections, useIntegrationOAuth } from "../integration-oauth";
import {
  buildIntegrationConnectionSnapshot,
  connectionPhaseLabel,
  type IntegrationBindingInputs,
} from "../integration-connection-bindings";
import { catalogReadinessLabel, IntegrationsBrowseCatalogDialog } from "./IntegrationsBrowseCatalogDialog";
import { ToneChip } from "./ToneChip";
import { RoleCapabilityFilter } from "./RoleCapabilityFilter";
import { integrationRecommendedForRole, type CapabilityRoleFilter } from "../role-capability-recommendations";
import { CURATED_MCP_VENDORS } from "@shiba/shared";
import { Tabs, TabsList, TabsPanel, TabsTab } from "./ui/Tabs";
import { ToggleChip, ToggleGroupRoot } from "./ui/Controls";

const LIST_PAGE_SIZE = 9;

type ReadinessFilter = "all" | "supported" | "ready" | "configured" | "reference";

function matchesReadiness(row: DisplayRow, readiness: ReadinessFilter): boolean {
  if (readiness === "all") return true;
  if (readiness === "ready") return Boolean(row.providerItem?.connectable) && !row.connected;
  if (readiness === "configured") return row.connected;
  if (readiness === "supported") return row.connected || row.entry?.status === "live" || row.providerItem?.connectable === true;
  return !(row.connected || row.entry?.status === "live" || row.providerItem?.connectable === true);
}

const DOMAIN_LABELS: Record<IntegrationDomain, string> = {
  marketing: "Marketing",
  sales: "Sales",
  ops: "Operations",
  revenue: "Revenue",
  design: "Design",
  pm: "Product & engineering",
};

function catalogServiceIds(entry: IntegrationCatalogEntry | undefined, source: string | undefined): string[] | undefined {
  if (!entry) return undefined;
  return source === "composio" ? entry.composioServiceIds ?? entry.openConnectorServiceIds : entry.openConnectorServiceIds;
}

function kindLabel(kind: IntegrationCatalogEntry["kind"]): string {
  switch (kind) {
    case "native":
      return "Native";
    case "mcp":
      return "Custom MCP";
    case "connector":
    case "openconnector":
      return "Connector";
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
    const catalogEntry = INTEGRATION_CATALOG.find((e) =>
      e.id === item.providerKey || e.id === item.id ||
      catalogServiceIds(e, item.source)?.includes(item.providerKey),
    );
    const connected = connectedKeys.has(item.providerKey);
    const existing = catalogEntry ? byKey.get(catalogEntry.id) : undefined;
    if (catalogEntry && existing && (catalogServiceIds(catalogEntry, item.source)?.length ?? 0) <= 1) {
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
    const services = catalogServiceIds(entry, row.providerItem?.source);
    const allServices = [...new Set([...(entry?.openConnectorServiceIds ?? []), ...(entry?.composioServiceIds ?? [])])];
    if (row.providerItem || !entry || !services || services.length < 2) continue;
    if (!entry.nativeBinding && services.every((serviceId) => byKey.has(`provider:${serviceId}`))) {
      byKey.delete(key);
      continue;
    }
    if (row.phase === "configured" && !allServices.every((serviceId) => serviceId === entry.nativeBinding || connectedKeys.has(serviceId))) {
      byKey.set(key, { ...row, connected: false, phase: "partial" });
    }
  }

  return [...byKey.values()];
}

type CardActions = {
  onOpenDocs?: (entry: IntegrationCatalogEntry) => void;
  onConnect?: (item: IntegrationProviderCatalogItem) => void;
  onManage?: (providerKey: string) => void;
  connectingKey?: string | null;
};

type SortKey = "recommended" | "name" | "status";

const PRIORITY_RANK: Record<string, number> = { P0: 0, P1: 1, P2: 2 };

const READINESS_TABS: ReadonlyArray<readonly [ReadinessFilter, string]> = [
  ["all", "All"],
  ["configured", "Connected"],
  ["ready", "Ready to connect"],
  ["supported", "Supported"],
  ["reference", "Reference"],
];

const VISIBLE_DOMAIN_CHIPS = 4;
const HOME_CATEGORY_PREVIEW = 3;
const ACTION =
  "inline-flex min-h-11 shrink-0 items-center rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-3 text-xs font-medium text-[var(--text-link)] transition-colors hover:bg-[var(--card-hover)] disabled:opacity-50";
const PRIMARY_ACTION =
  "inline-flex min-h-11 shrink-0 items-center rounded-[var(--radius-button)] bg-[var(--fg)] px-3 text-xs font-medium text-[var(--bg)] transition-opacity hover:opacity-90 disabled:opacity-50";
const TOOLBAR_BUTTON =
  "inline-flex min-h-11 items-center gap-1.5 rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-3 text-xs font-medium text-[var(--fg)] hover:bg-[var(--card-hover)] disabled:opacity-50";

function rowDomain(row: DisplayRow): IntegrationDomain | undefined {
  return row.providerItem?.domain ?? row.entry?.domain;
}

/** Small mono line under the name: how the app is wired and the key it is known by. */
function rowOwner(row: DisplayRow): string {
  if (row.entry) return `${kindLabel(row.entry.kind)} · ${row.providerItem?.providerKey ?? row.entry.id}`;
  if (row.providerItem) return `${row.providerItem.source} · ${row.providerItem.providerKey}`;
  return row.key;
}

function rowPathLabel(row: DisplayRow): string {
  if (row.providerItem) return "Provider listing";
  return row.entry?.status === "live" ? "Implemented product path" : "Reference integration";
}

function rowPriority(row: DisplayRow): number {
  return PRIORITY_RANK[row.providerItem?.priority ?? row.entry?.priority ?? ""] ?? 3;
}

function rowStatusRank(row: DisplayRow): number {
  if (row.connected) return 0;
  if (row.phase === "partial") return 1;
  if (row.providerItem?.connectable) return 2;
  if (row.entry?.status === "live") return 3;
  return 4;
}

const SORTERS: Record<SortKey, (a: DisplayRow, b: DisplayRow) => number> = {
  recommended: (a, b) => rowPriority(a) - rowPriority(b),
  name: (a, b) => a.name.localeCompare(b.name),
  status: (a, b) => rowStatusRank(a) - rowStatusRank(b) || rowPriority(a) - rowPriority(b),
};

function RowStatus({ row }: { row: DisplayRow }): JSX.Element {
  const entry = row.entry;
  const phaseChip = entry && row.phase
    ? connectionPhaseLabel(row.phase)
    : row.connected
      ? { tone: "ok" as const, label: "Connected" }
      : { tone: "neutral" as const, label: "Available" };
  const domain = rowDomain(row);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {row.providerItem && row.phase === "configured" && <ToneChip tone={phaseChip.tone} label={phaseChip.label} />}
      <ToneChip tone={row.providerItem ? row.providerItem.isConnected ? "ok" : "neutral" : phaseChip.tone} label={row.providerItem ? catalogReadinessLabel(row.providerItem) : phaseChip.label} />
      {domain ? <span className="rounded-full border border-[var(--border-1)] px-2 py-0.5 text-[12px] text-[var(--muted-foreground-1)]">{DOMAIN_LABELS[domain]}</span> : null}
      {(row.providerItem?.priority ?? entry?.priority) === "P0" ? <span className="text-[12px] font-medium text-[var(--text-link)]">Recommended</span> : null}
    </div>
  );
}

function RowActions({ row, onOpenDocs, onConnect, onManage, connectingKey, docsLabel = "Docs ↗" }: CardActions & { row: DisplayRow; docsLabel?: string }): JSX.Element {
  const entry = row.entry;
  const item = row.providerItem;
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {item && !item.connectable && !item.isConnected ? (
        <span className="text-[12px] text-[var(--muted-foreground-2)]">
          {item.setupState === "needs_configuration" ? "OAuth app setup required" : item.setupState === "unverified" ? "Sign-in readiness unverified" : "Operator credential setup required"}
        </span>
      ) : null}
      {entry && CURATED_MCP_VENDORS.some((vendor) => vendor.catalogId === entry.id) ? (
        <a href={`/settings/?tab=integrations&integration=mcp#mcp-preset-${entry.id}`} className={ACTION}>Configure MCP</a>
      ) : null}
      {row.docsUrl ? (
        <a href={row.docsUrl} target="_blank" rel="noreferrer" onClick={() => entry && onOpenDocs?.(entry)} className={ACTION}>
          {docsLabel}
        </a>
      ) : null}
      {item?.isConnected && onManage ? (
        <button type="button" onClick={() => onManage(item.providerKey)} className={PRIMARY_ACTION}>Manage</button>
      ) : null}
      {item?.connectable && !item.isConnected && onConnect ? (
        <button type="button" disabled={Boolean(connectingKey)} onClick={() => onConnect(item)} className={PRIMARY_ACTION}>
          {connectingKey === item.providerKey ? "Connecting…" : "Connect app"}
        </button>
      ) : null}
    </div>
  );
}

type CardProps = CardActions & { row: DisplayRow; titleAs?: "h4" | "h5" };

/** Compact catalog card: identity, two-line summary, status, then actions on one footer line. */
function IntegrationCard({ row, titleAs: Title = "h4", ...actions }: CardProps): JSX.Element {
  return (
    <article data-testid={row.testId} className="flex min-w-0 flex-col gap-3 rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)] p-4 shadow-[var(--sh-card)]">
      <div className="flex min-w-0 items-start gap-3">
        <IntegrationLogo providerKey={row.providerItem?.providerKey ?? row.entry?.id ?? row.name} logoUrl={row.logoUrl} />
        <div className="min-w-0 flex-1">
          <Title className="break-words text-sm font-semibold leading-5 text-[var(--fg)]">{row.name}</Title>
          <p className="truncate font-mono text-[12px] text-[var(--muted-foreground-2)]">{rowOwner(row)}</p>
        </div>
      </div>
      <p className="line-clamp-2 break-words text-xs leading-relaxed text-[var(--muted-foreground-2)]">{row.description}</p>
      <RowStatus row={row} />
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-1)] pt-3">
        <span className="text-[12px] text-[var(--muted-foreground-2)]">{rowPathLabel(row)}</span>
        <RowActions row={row} {...actions} />
      </div>
    </article>
  );
}

/** Featured card for connected apps: a larger summary plus the declared sign-in method, when the provider reports one. */
function FeaturedIntegrationCard({ row, titleAs: Title = "h4", ...actions }: CardProps): JSX.Element {
  const authTypes = row.providerItem?.authTypes?.filter(Boolean) ?? [];
  return (
    <article data-testid={row.testId} className="flex min-w-0 flex-col gap-4 rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)] p-5 shadow-[var(--sh-card)]">
      <div className="flex min-w-0 items-start gap-3">
        <IntegrationLogo providerKey={row.providerItem?.providerKey ?? row.entry?.id ?? row.name} logoUrl={row.logoUrl} />
        <div className="min-w-0 flex-1">
          <Title className="break-words text-base font-semibold leading-6 text-[var(--fg)]">{row.name}</Title>
          <p className="truncate font-mono text-[12px] text-[var(--muted-foreground-2)]">{rowOwner(row)}</p>
        </div>
      </div>
      <p className="line-clamp-3 break-words text-sm leading-relaxed text-[var(--muted-foreground-2)]">{row.description}</p>
      <RowStatus row={row} />
      {authTypes.length > 0 ? (
        <p className="rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--panel)] px-3 py-2 text-[12px] leading-relaxed text-[var(--muted-foreground-1)]">
          <span className="font-medium text-[var(--fg)]">Data access:</span> signs in with {authTypes.join(", ")}. Employees get no access until you grant it.
        </p>
      ) : null}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-1)] pt-3">
        <span className="text-[12px] text-[var(--muted-foreground-2)]">{rowPathLabel(row)}</span>
        <RowActions row={row} {...actions} docsLabel="Details ↗" />
      </div>
    </article>
  );
}

function SectionHeading({ id, title, count, hint, level = "h3", action }: { id: string; title: string; count: number; hint?: string; level?: "h3" | "h4"; action?: JSX.Element }): JSX.Element {
  const Heading = level;
  return (
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div className="min-w-0">
        <div className="flex items-baseline gap-2">
          <Heading id={id} className={`${level === "h3" ? "text-base" : "text-sm"} font-semibold text-[var(--fg)]`}>{title}</Heading>
          <span className="text-xs tabular-nums text-[var(--muted-foreground-2)]">{count}</span>
        </div>
        {hint ? <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-[var(--muted-foreground-2)]">{hint}</p> : null}
      </div>
      {action}
    </div>
  );
}

const CARD_GRID = "grid gap-3 sm:grid-cols-2 xl:grid-cols-3";

function IntegrationSection({
  id,
  title,
  hint,
  rows,
  visibleCount,
  onShowMore,
  emptyLabel,
  featured = false,
  ...actions
}: CardActions & {
  id: string;
  title: string;
  hint: string;
  rows: DisplayRow[];
  visibleCount: number;
  onShowMore: () => void;
  emptyLabel: string;
  featured?: boolean;
}): JSX.Element {
  const visible = rows.slice(0, visibleCount);
  const Card = featured ? FeaturedIntegrationCard : IntegrationCard;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <SectionHeading id={id} title={title} count={rows.length} hint={hint} />
      <div className={featured ? "grid gap-3 md:grid-cols-2" : CARD_GRID}>
        {visible.length === 0 ? (
          <p className="col-span-full rounded-[var(--radius-card)] border border-dashed border-[var(--border-1)] px-4 py-6 text-center text-sm text-[var(--muted-foreground-2)]">{emptyLabel}</p>
        ) : (
          visible.map((row) => <Card key={row.key} row={row} {...actions} />)
        )}
      </div>
      {rows.length > visibleCount ? (
        <button type="button" onClick={onShowMore} className={`${TOOLBAR_BUTTON} self-start`}>
          Show more ({rows.length - visibleCount} remaining)
        </button>
      ) : null}
    </section>
  );
}

type DirectoryProps = {
  bindingInputs: IntegrationBindingInputs; actorId?: string | null; onOpenDocs?: (entry: IntegrationCatalogEntry) => void;
  linkedConnectorKeys?: ReadonlySet<string>; onLinkExisting?: (item: IntegrationProviderCatalogItem) => void;
  linkActionLabel?: string; linkingKey?: string | null; onConnectStarted?: (providerKey: string) => void; onOAuthComplete?: () => void;
  onRequestConnect?: (item: IntegrationProviderCatalogItem) => void; connectingKey?: string | null;
  connectionError?: string | null; connectionNotice?: string | null;
  /** Invalidate owned-account reads after a verified parent connect/disconnect. Never grants access. */
  connectionRevision?: number;
  /** Jump to the parent's account controls for a connected app. Omitted where no manage surface exists. */
  onManageConnected?: (providerKey: string) => void;
};
export function IntegrationCatalogDirectory(props: DirectoryProps): JSX.Element {
  const actor = useRef(props.actorId); actor.current = props.actorId;
  return <ScopedIntegrationCatalogDirectory key={props.actorId ?? "legacy"} {...props} isCurrent={() => actor.current === props.actorId} />;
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
  onManageConnected,
  actorId, onRequestConnect, connectingKey: externalConnectingKey, connectionError, connectionNotice, connectionRevision = 0, isCurrent,
}: DirectoryProps & { isCurrent: () => boolean }): JSX.Element {
  const [search, setSearch] = useState("");
  const [readiness, setReadiness] = useState<ReadinessFilter>("all");
  const searchValue = useRef(search); searchValue.current = search;
  const readinessValue = useRef(readiness); readinessValue.current = readiness;
  const previousQuery = useRef("\0all");
  const [domain, setDomain] = useState<IntegrationDomain | "all">("all");
  const [recommendedOnly, setRecommendedOnly] = useState(false);
  const [role, setRole] = useState<CapabilityRoleFilter>("all");
  const [sort, setSort] = useState<SortKey>("recommended");
  const [showAllDomains, setShowAllDomains] = useState(false);
  const [connectedVisible, setConnectedVisible] = useState(LIST_PAGE_SIZE);
  const [availableVisible, setAvailableVisible] = useState(LIST_PAGE_SIZE);
  const [referenceVisible, setReferenceVisible] = useState(LIST_PAGE_SIZE);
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
  const controller = useRef(new AbortController()), alive = useRef(true), catalogEpoch = useRef(0), refreshEpoch = useRef(0);
  const scopeCheck = useRef(isCurrent); scopeCheck.current = isCurrent;
  const active = useCallback(() => alive.current && scopeCheck.current() && !controller.current.signal.aborted, []);
  const loadProviderCatalogPage = useCallback(async (opts: { reset: boolean; cursor?: string | null }) => {
    const generation = ++catalogEpoch.current;
    setCatalogLoading(true);
    setCatalogError(null);
    if (opts.reset) { setProviderItems([]); setCatalogCursor(null); setCatalogHasMore(false); }
    try {
      const params = new URLSearchParams();
      params.set("limit", "20");
      if (searchValue.current.trim()) params.set("query", searchValue.current.trim());
      if (readinessValue.current === "ready" || readinessValue.current === "supported") params.set("readiness", "ready");
      if (!opts.reset && opts.cursor) params.set("cursor", opts.cursor);
      const catalogRes = await fetch(`/api/integrations/provider/catalog?${params.toString()}`, {
        credentials: "same-origin",
        cache: "no-store",
        signal: controller.current.signal,
      });
      if (!catalogRes.ok) throw new Error(integrationProviderReadError(catalogRes.status, await catalogRes.json().catch(() => null), `Provider catalog unavailable (${catalogRes.status}).`));
      const catalog = (await catalogRes.json()) as {
        items?: IntegrationProviderCatalogItem[];
        nextCursor?: string | null;
        hasMore?: boolean;
        fallbackCatalog?: boolean;
      };
      if (!active() || generation !== catalogEpoch.current) return;
      if (!Array.isArray(catalog.items)) throw new Error("Invalid provider catalog response.");
      const pageItems = Array.isArray(catalog.items) ? catalog.items : [];
      setProviderItems((prev) => [...new Map((opts.reset ? pageItems : [...prev, ...pageItems]).map((item) => [item.providerKey, item])).values()]);
      setCatalogCursor(catalog.nextCursor ?? null);
      setCatalogHasMore(Boolean(catalog.hasMore));
    } catch (cause) {
      if (active() && generation === catalogEpoch.current) { setProviderItems([]); setCatalogHasMore(false); setCatalogError(cause instanceof Error ? cause.message : "Provider catalog unavailable."); }
    } finally {
      if (active() && generation === catalogEpoch.current) setCatalogLoading(false);
    }
  }, [active]);

  const refreshProvider = useCallback(async () => {
    if (!active() || actorId === null) return;
    const generation = ++refreshEpoch.current;
    setConnectedKeys(new Set()); setProviderHealth(null); setProviderError(null);
    const results = await Promise.allSettled([
      fetch("/api/integrations/provider/meta", { credentials: "same-origin", cache: "no-store", signal: controller.current.signal }).then(async (response) => { if (!response.ok) throw new Error(integrationProviderReadError(response.status, await response.json().catch(() => null), "Provider readiness unavailable.")); return await response.json() as { health?: IntegrationProviderHealth }; }),
      ownedAppConnections(controller.current.signal),
      loadProviderCatalogPage({ reset: true }),
    ]);
    if (!active() || generation !== refreshEpoch.current) return;
    const [meta, connections] = results;
    if (meta?.status === "fulfilled" && meta.value.health) setProviderHealth(meta.value.health);
    if (connections?.status === "fulfilled") setConnectedKeys(new Set(connections.value.map((row) => row.providerKey)));
    else setProviderError(connections.reason instanceof Error ? connections.reason.message : "Current app account state is unavailable. Previously connected badges were cleared; refresh before granting access.");
    if (meta?.status === "rejected") setProviderError(meta.reason instanceof Error ? meta.reason.message : "Provider readiness is unavailable. Refresh to verify current service authentication.");
  }, [actorId, active, loadProviderCatalogPage]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: A verified parent account revision invalidates this scoped cache while retaining filters.
  useEffect(() => {
    alive.current = true; controller.current = new AbortController();
    void refreshProvider();
    const focus = () => { void refreshProvider(); }; window.addEventListener("focus", focus);
    return () => { alive.current = false; refreshEpoch.current++; catalogEpoch.current++; controller.current.abort(); window.removeEventListener("focus", focus); };
  }, [refreshProvider, connectionRevision]);
  // Search the sibling catalog, not just the first loaded page. Stale query responses stay fenced.
  const catalogRequestKey = `${search}\0${readiness === "ready" || readiness === "supported" ? "ready" : "all"}`;
  useEffect(() => {
    if (previousQuery.current === catalogRequestKey) return;
    previousQuery.current = catalogRequestKey;
    catalogEpoch.current++;
    setProviderItems([]); setCatalogCursor(null); setCatalogHasMore(false);
    if (actorId === null) return;
    setCatalogLoading(true);
    const timer = window.setTimeout(() => { void loadProviderCatalogPage({ reset: true }); }, 250);
    return () => window.clearTimeout(timer);
  }, [catalogRequestKey, actorId, loadProviderCatalogPage]);
  const oauth = useIntegrationOAuth({ actorId, onVerified: () => { if (active()) { void refreshProvider(); setVerifiedRevision((value) => value + 1); onOAuthComplete?.(); } } });
  const connectingKey = externalConnectingKey ?? oauth.connectingKey;

  const mergedRows = useMemo(
    () => mergeProviderRows(nativeRows(INTEGRATION_CATALOG, bindingInputs), providerItems, connectedKeys),
    [bindingInputs, providerItems, connectedKeys],
  );

  // Every filter except domain, so each category chip can show how many results it would leave.
  const baseRows = useMemo(() => {
    const query = search.trim().toLowerCase();
    return mergedRows.filter((row) =>
      matchesReadiness(row, readiness) &&
      (!query || [row.name, row.description, row.entry?.id, row.providerItem?.providerKey].some((value) => value?.toLowerCase().includes(query))) &&
      (!recommendedOnly || (row.providerItem?.priority ?? row.entry?.priority) === "P0") &&
      integrationRecommendedForRole(role, row.entry?.id, row.providerItem));
  }, [mergedRows, search, readiness, recommendedOnly, role]);

  const allRows = useMemo(
    () => baseRows.filter((row) => domain === "all" || rowDomain(row) === domain).sort(SORTERS[sort]),
    [baseRows, domain, sort],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: Changing a filter resets both independently paginated lists.
  useEffect(() => { setConnectedVisible(LIST_PAGE_SIZE); setAvailableVisible(LIST_PAGE_SIZE); setReferenceVisible(LIST_PAGE_SIZE); }, [search, readiness, domain, recommendedOnly, role]);

  const connectedRows = useMemo(() => allRows.filter((row) => row.connected), [allRows]);
  const availableRows = useMemo(() => allRows.filter((row) => !row.connected), [allRows]);
  const supportedRows = useMemo(() => availableRows.filter((row) => row.providerItem?.connectable === true || row.entry?.status === "live"), [availableRows]);
  const referenceRows = useMemo(() => availableRows.filter((row) => row.providerItem?.connectable !== true && row.entry?.status !== "live"), [availableRows]);

  // Chips keep a stable order (largest category in the whole catalog first) so they do not jump while typing.
  const domainChips = useMemo(() => {
    const totals = new Map<IntegrationDomain, number>();
    for (const row of mergedRows) {
      const value = rowDomain(row);
      if (value) totals.set(value, (totals.get(value) ?? 0) + 1);
    }
    const counts = new Map<IntegrationDomain, number>();
    for (const row of baseRows) {
      const value = rowDomain(row);
      if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    return integrationCatalogDomains()
      .map((value, index) => ({ value, index, total: totals.get(value) ?? 0, count: counts.get(value) ?? 0 }))
      .sort((a, b) => b.total - a.total || a.index - b.index);
  }, [mergedRows, baseRows]);
  const collapsedDomainChips = domainChips.filter((chip, index) => index < VISIBLE_DOMAIN_CHIPS || chip.value === domain);
  const hiddenDomainCount = domainChips.length - collapsedDomainChips.length;
  const visibleDomainChips = showAllDomains ? domainChips : collapsedDomainChips;

  const homeCategories = useMemo(() => {
    const groups = new Map<IntegrationDomain | "other", DisplayRow[]>();
    for (const row of supportedRows) {
      const key = rowDomain(row) ?? "other";
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    return [...integrationCatalogDomains(), "other" as const]
      .filter((key) => groups.has(key))
      .map((key) => ({ key, rows: groups.get(key) ?? [] }));
  }, [supportedRows]);

  const filtersActive = Boolean(search) || domain !== "all" || role !== "all" || recommendedOnly || readiness !== "all";
  const isHome = !filtersActive;
  const clearFilters = () => { setSearch(""); setDomain("all"); setRole("all"); setRecommendedOnly(false); setReadiness("all"); };
  const beginConnect = (item: IntegrationProviderCatalogItem) => { onConnectStarted?.(item.providerKey); if (onRequestConnect) onRequestConnect(item); else void oauth.beginConnect(item); };
  const cardActions: CardActions = { onOpenDocs, onConnect: (item) => void beginConnect(item), onManage: onManageConnected, connectingKey };
  const trimmedSearch = search.trim();
  const connectedTotal = mergedRows.filter((row) => row.connected).length;
  const readyTotal = mergedRows.filter((row) => row.providerItem?.connectable && !row.connected).length;

  const configuredSection = (connectedRows.length > 0 || readiness === "configured") && (
    <IntegrationSection
      id="integration-section-configured"
      title="Configured connections"
      hint="Deployment configuration or provider-linked accounts. This does not grant employee access or prove a successful live action."
      rows={connectedRows}
      visibleCount={connectedVisible}
      onShowMore={() => setConnectedVisible((value) => value + LIST_PAGE_SIZE)}
      emptyLabel="Nothing connected yet — finish native setup or connect a SaaS app from Available."
      featured
      {...cardActions}
    />
  );
  const discoverHint = "Reference entries may require deployment support. Connect buttons appear only for provider-reported sign-in paths; MCP presets still require authentication, discovery and review.";
  const referenceSection = referenceRows.length > 0 ? (
    <IntegrationSection
      id="integration-section-reference"
      title="Reference catalog"
      hint="These entries document possible future or operator-dependent integrations. They are not working product paths in this deployment until setup and verification are complete."
      rows={referenceRows}
      visibleCount={referenceVisible}
      onShowMore={() => setReferenceVisible((value) => value + LIST_PAGE_SIZE)}
      emptyLabel="No reference integrations match this filter."
      {...cardActions}
    />
  ) : null;

  let results: JSX.Element;
  if (!isHome && !catalogLoading && allRows.length === 0) {
    results = (
      <section aria-labelledby="integration-empty-title" className="flex flex-col items-center rounded-[var(--radius-card)] border border-dashed border-[var(--border-1)] bg-[var(--card)] px-6 py-14 text-center">
        <span className="mb-3 inline-flex size-11 items-center justify-center rounded-xl bg-[var(--panel)] text-[var(--muted-foreground-2)]"><Search className="size-5" aria-hidden="true" /></span>
        <h3 id="integration-empty-title" className="text-sm font-semibold text-[var(--fg)]">{trimmedSearch ? `No integrations match “${trimmedSearch}”` : "No integrations match these filters"}</h3>
        <p className="mt-1 max-w-sm text-xs leading-relaxed text-[var(--muted-foreground-2)]">Check the spelling, pick another category, or open the provider catalog for every available service.</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <button type="button" onClick={clearFilters} className={TOOLBAR_BUTTON}>Reset search and filters</button>
          <button type="button" onClick={() => setBrowseOpen(true)} className={TOOLBAR_BUTTON}>Open provider catalog</button>
        </div>
      </section>
    );
  } else if (isHome) {
    results = (
      <>
        {configuredSection}
        <section aria-labelledby="integration-section-discover" className="flex flex-col gap-6">
          <SectionHeading id="integration-section-discover" title="Discover and set up" count={supportedRows.length} hint={discoverHint} />
          {homeCategories.length === 0 ? (
            <p className="rounded-[var(--radius-card)] border border-dashed border-[var(--border-1)] px-4 py-6 text-center text-sm text-[var(--muted-foreground-2)]">{catalogLoading ? "Checking additional provider entries…" : "No supported integrations yet. Review the reference catalog below."}</p>
          ) : homeCategories.map(({ key, rows }) => {
            const label = key === "other" ? "More apps" : DOMAIN_LABELS[key];
            const limit = key === "other" ? availableVisible : HOME_CATEGORY_PREVIEW;
            return (
              <section key={key} aria-labelledby={`integration-category-${key}`} className="flex flex-col gap-3">
                <SectionHeading
                  id={`integration-category-${key}`}
                  level="h4"
                  title={label}
                  count={rows.length}
                  action={key !== "other" && rows.length > HOME_CATEGORY_PREVIEW ? (
                    <button type="button" onClick={() => setDomain(key)} aria-label={`View all ${label}`} className="inline-flex min-h-11 items-center px-1 text-xs font-medium text-[var(--text-link)] hover:underline">View all</button>
                  ) : undefined}
                />
                <div className={CARD_GRID}>
                  {rows.slice(0, limit).map((row) => <IntegrationCard key={row.key} row={row} titleAs="h5" {...cardActions} />)}
                </div>
                {key === "other" && rows.length > limit ? (
                  <button type="button" onClick={() => setAvailableVisible((value) => value + LIST_PAGE_SIZE)} className={`${TOOLBAR_BUTTON} self-start`}>
                    Show more ({rows.length - limit} remaining)
                  </button>
                ) : null}
              </section>
            );
          })}
        </section>
        {referenceSection}
      </>
    );
  } else {
    results = (
      <>
        {configuredSection}
        <IntegrationSection
          id="integration-section-discover"
          title="Discover and set up"
          hint={discoverHint}
          rows={supportedRows}
          visibleCount={availableVisible}
          onShowMore={() => setAvailableVisible((value) => value + LIST_PAGE_SIZE)}
          emptyLabel={catalogLoading ? "Checking additional provider entries…" : "No supported integrations match this filter. Clear filters or review the reference catalog below."}
          {...cardActions}
        />
        {referenceSection}
      </>
    );
  }

  return (
    <Tabs value={readiness} onValueChange={(next) => { if (next) setReadiness(next as ReadinessFilter); }} className="flex min-h-0 flex-1 flex-col">
      <div className="border-b border-[var(--border-1)] bg-[var(--panel)] px-4 pt-5 lg:px-8">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
          <div className="flex flex-col gap-3 md:flex-row md:items-center">
            <label className="relative block min-w-0 flex-1">
              <span className="sr-only">Search integrations</span>
              <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-[var(--muted-foreground-2)]" aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search HubSpot, Slack, Stripe…"
                className="h-12 w-full rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] pl-10 pr-3 text-sm text-[var(--fg)] outline-none focus:border-[var(--accent-border)]"
                aria-label="Search integrations"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setBrowseOpen(true)} className={TOOLBAR_BUTTON}>Browse catalog</button>
              <button type="button" onClick={() => void refreshProvider()} className={TOOLBAR_BUTTON}>Refresh connections</button>
            </div>
          </div>
          <p className="font-mono text-[12px] tabular-nums text-[var(--muted-foreground-2)]">
            {mergedRows.length} apps · {connectedTotal} connected · {readyTotal} ready to connect
          </p>
          {providerHealth ? (
            <p className="rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-3 py-2 text-xs text-[var(--muted-foreground-2)]">
              {providerHealth.message ??
                (providerHealth.status === "healthy" ? "Service reports healthy. App accounts, live actions and employee grants require separate verification." : "The connector provider is not ready. Ask the operator to verify provider credentials and OAuth app setup.")}
            </p>
          ) : null}
          {catalogError || providerError || oauth.error ? (
            <p className="text-xs text-[var(--warning-fg)]" role="status">
              {catalogError ?? providerError ?? oauth.error}
            </p>
          ) : null}
          {oauth.notice && <p role="status" className="text-xs text-[var(--muted-foreground-2)]">{oauth.notice}</p>}
          <TabsList aria-label="Filter integration setup" className="-mx-1 overflow-x-auto border-b-0">
            {READINESS_TABS.map(([value, label]) => (
              <TabsTab key={value} value={value} className="min-h-11 shrink-0 px-3 text-xs font-medium">{label}</TabsTab>
            ))}
          </TabsList>
        </div>
      </div>
      <TabsPanel value={readiness} className="min-h-0 flex-1 overflow-y-auto p-4 lg:p-8">
        <div className="mx-auto flex max-w-6xl flex-col gap-8">
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
              <p className="text-xs text-[var(--muted-foreground-2)]" aria-live="polite">
                <span className="font-medium tabular-nums text-[var(--fg)]">{allRows.length}</span> {allRows.length === 1 ? "integration" : "integrations"}
                {domain !== "all" ? ` in ${DOMAIN_LABELS[domain]}` : ""}
                {trimmedSearch ? ` matching “${trimmedSearch}”` : ""}
              </p>
              <div className="flex flex-wrap items-end gap-2">
                <RoleCapabilityFilter value={role} onChange={setRole} />
                <label className="flex min-w-0 flex-col gap-1 text-xs text-[var(--muted-foreground-2)]">
                  Sort by
                  <select aria-label="Sort by" value={sort} onChange={(event) => setSort(event.target.value as SortKey)} className="min-h-11 border border-[var(--border-1)] bg-[var(--card)] px-3 text-xs text-[var(--fg)]">
                    <option value="recommended">Recommended</option>
                    <option value="name">Name (A–Z)</option>
                    <option value="status">Setup status</option>
                  </select>
                </label>
                <button
                  type="button"
                  aria-pressed={recommendedOnly}
                  onClick={() => setRecommendedOnly((value) => !value)}
                  className={`${TOOLBAR_BUTTON} ${recommendedOnly ? "border-[var(--accent-border)] bg-[var(--primary-soft)] text-[var(--text-link)]" : ""}`}
                >
                  Recommended (P0)
                </button>
                {filtersActive && <button type="button" onClick={clearFilters} className={TOOLBAR_BUTTON}>Clear filters</button>}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <ToggleGroupRoot
                aria-label="Filter by domain"
                value={[domain]}
                deselectable={false}
                onValueChange={(next: string[]) => setDomain((next[0] ?? "all") as IntegrationDomain | "all")}
              >
                <ToggleChip value="all">All <span className="tabular-nums text-[var(--muted-foreground-2)]">{baseRows.length}</span></ToggleChip>
                {visibleDomainChips.map((chip) => (
                  <ToggleChip key={chip.value} value={chip.value}>
                    {DOMAIN_LABELS[chip.value]} <span className="tabular-nums text-[var(--muted-foreground-2)]">{chip.count}</span>
                  </ToggleChip>
                ))}
              </ToggleGroupRoot>
              {hiddenDomainCount > 0 ? (
                <button type="button" aria-expanded={showAllDomains} onClick={() => setShowAllDomains((value) => !value)} className="inline-flex min-h-11 items-center px-2 text-xs font-medium text-[var(--text-link)] hover:underline">
                  {showAllDomains ? "Show fewer" : `Show ${hiddenDomainCount} more`}
                </button>
              ) : null}
            </div>
            {catalogLoading && <p role="status" className="text-xs text-[var(--muted-foreground-2)]">Searching the provider catalog…</p>}
          </div>
          {results}
          <div className="flex flex-col gap-3 border-t border-[var(--border-1)] pt-4">
            {catalogHasMore ? (
              <button
                type="button"
                disabled={catalogLoading}
                onClick={() => void loadProviderCatalogPage({ reset: false, cursor: catalogCursor })}
                className={`${TOOLBAR_BUTTON} self-start`}
              >
                {catalogLoading ? "Loading…" : "Load more integrations"}
              </button>
            ) : null}
            <p className="text-[12px] leading-relaxed text-[var(--muted-foreground-2)]">
              {connectedRows.length} matching configured or linked · {availableRows.length} matching entries need setup · {INTEGRATION_CATALOG.length} reference catalog entries ({INTEGRATION_CATALOG.filter((entry) => entry.status === "live").length} implemented product paths). {providerItems.length} provider listings loaded; {providerItems.filter((item) => item.connectable).length} report verified OAuth app setup.
              {" "}Recommendations do not install apps or grant employee access. Configuration, authentication, health and employee grants are separate steps.
            </p>
          </div>
        </div>
      </TabsPanel>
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
    </Tabs>
  );
}
