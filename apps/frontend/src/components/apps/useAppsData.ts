import { useCallback, useEffect, useRef, useState } from "react";
import { integrationProviderCatalogItemSchema, integrationsProviderIdSchema, type IntegrationProviderCatalogItem } from "@shiba/shared";
import { z } from "zod";
import { ownedAppConnections } from "../../integration-oauth";
import { forgetAnswers, keepAnswer, readAhead, recallAnswer } from "../../last-answers";
import { reuseSame } from "../../same-answer";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";
import { NATIVE_SESSION_REQUIRED } from "../../workspace-integration-error";
import { workspaceAccessChanged, workspaceAppConnections, WorkspaceIntegrationRequestError, workspaceIntegrationFailure } from "../../workspace-integrations-client";
import { connectionStatusLabel, type MarketplaceConnectedApp } from "./app-state";

const catalogPageSchema = z.object({
  provider: integrationsProviderIdSchema.optional(),
  configured: z.boolean().optional(),
  items: z.array(integrationProviderCatalogItemSchema),
  nextCursor: z.string().nullable().optional(),
  hasMore: z.boolean().optional(),
  total: z.number().int().nonnegative().optional(),
});
type CatalogPage = z.infer<typeof catalogPageSchema>;

export interface AppCategory { id: string; name: string }
const MAX_CATEGORIES = 10;
/** Apps looked up one by one because an account or a request names them but no loaded page holds them. */
const MAX_LOOKUPS = 12;
const ACCESS_CHANGED = "Your access to this workspace changed. Refresh the page.";

async function readCatalog(workspaceId: string | undefined, params: Record<string, string | null | undefined>, signal: AbortSignal): Promise<CatalogPage> {
  const search = new URLSearchParams({ limit: String(PAGE_SIZE) });
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
  const path = workspaceId ? "/api/workspace-integrations/catalog" : "/api/integrations/provider/catalog";
  const response = await fetch(`${path}?${search.toString()}`, { credentials: "same-origin", cache: "no-store", signal, headers: teamWorkspaceHeaders(workspaceId) });
  if (!response.ok) {
    const failure = await workspaceIntegrationFailure(response);
    throw failure.code === NATIVE_SESSION_REQUIRED ? failure : new Error(response.status === 401 ? "Sign in to Shiba to see your apps."
      : response.status === 403 || response.status === 404 ? ACCESS_CHANGED
      : "Apps are not available right now. Try again in a moment.");
  }
  const parsed = catalogPageSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new Error("We could not read the list of apps. Try again.");
  return parsed.data;
}

async function readConnections(workspaceId: string | undefined, signal: AbortSignal): Promise<MarketplaceConnectedApp[]> {
  if (workspaceId) {
    const body = await workspaceAppConnections(workspaceId, signal);
    return body.connections.map((connection) => {
      const ready = connection.state === "active" && connection.upstreamReady === true;
      return {
        id: connection.id, providerKey: connection.providerKey, label: connection.providerKey,
        detail: connection.identityLabel ?? "Shared account", status: connectionStatusLabel(connection.state, ready),
        state: connection.state, ready, version: connection.version, generation: connection.generation,
      };
    });
  }
  return (await ownedAppConnections(signal, true)).map((connection) => {
    const state = connection.connectionState ?? "active";
    const ready = state === "active" && connection.executionReady !== false;
    return {
      id: connection.id, providerKey: connection.providerKey, label: connection.providerKey,
      detail: connection.identityLabel ?? "Your account", status: connectionStatusLabel(state, ready), state, ready,
    };
  });
}

/** Why there are no apps to show. `email` is about the person, so it holds for each view. `failed` is about one view. */
type AppsProblem = { kind: "email" } | { kind: "failed"; view: string; message: string };

const needsVerifiedEmail = (read: PromiseSettledResult<unknown>) => read.status === "rejected" && read.reason instanceof WorkspaceIntegrationRequestError && read.reason.code === NATIVE_SESSION_REQUIRED;

const byKey = (items: readonly IntegrationProviderCatalogItem[]) => [...new Map(items.map((item) => [item.providerKey, item])).values()];

/** Most common first. Chips already on screen keep their place; new ones go to the end. */
function mergeCategories(current: readonly AppCategory[], items: readonly IntegrationProviderCatalogItem[]): readonly AppCategory[] {
  const counts = new Map<string, AppCategory & { count: number }>();
  for (const item of items) for (const category of item.categories ?? []) {
    counts.set(category.id, { ...category, count: (counts.get(category.id)?.count ?? 0) + 1 });
  }
  const added = [...counts.values()]
    .filter((entry) => !current.some((shown) => shown.id === entry.id))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, Math.max(0, MAX_CATEGORIES - current.length))
    .map(({ id, name }) => ({ id, name }));
  return added.length ? [...current, ...added] : current;
}

const PAGE_SIZE = 50;

interface LoadedList {
  /** Search text and category this list answers. */
  view: string;
  items: IntegrationProviderCatalogItem[];
  nextCursor: string | null;
  hasMore: boolean;
  total: number | null;
  provider: string | null;
  configured: boolean;
}

/** The page as it was when the person left it. */
interface KeptApps {
  list: LoadedList;
  connections: MarketplaceConnectedApp[];
  known: ReadonlyMap<string, IntegrationProviderCatalogItem>;
  categories: readonly AppCategory[];
}

const memoryKeyOf = (actorId: string | null | undefined, workspaceId: string | undefined) => `apps:${actorId ?? ""}:${workspaceId ?? "personal"}`;
const viewOf = (query: string, category: string | null) => `${query}\0${category ?? ""}`;

function firstPage(view: string, page: CatalogPage): LoadedList {
  return {
    view, items: byKey(page.items), nextCursor: page.nextCursor ?? null, hasMore: Boolean(page.hasMore && page.nextCursor),
    total: page.total ?? null, provider: page.provider ?? null, configured: page.configured !== false,
  };
}

/** Reads the first page and the accounts before the person opens Apps. */
export function readAppsAhead(actorId: string, workspaceId: string | undefined, signal: AbortSignal): Promise<void> {
  return readAhead(memoryKeyOf(actorId, workspaceId), signal, async (): Promise<KeptApps> => {
    const [page, connections] = await Promise.all([readCatalog(workspaceId, {}, signal), readConnections(workspaceId, signal)]);
    const list = firstPage(viewOf("", null), page);
    return { list, connections, known: new Map(list.items.map((item) => [item.providerKey, item])), categories: mergeCategories([], page.items) };
  });
}

/**
 * Apps and accounts for one actor and one workspace. The caller remounts this
 * hook when either changes, and every read is aborted on unmount, so one
 * workspace never shows another's rows.
 */
export function useAppsData({ actorId, workspaceId, query, category, revision }: {
  actorId?: string | null; workspaceId?: string; query: string; category: string | null; revision: number;
}) {
  const view = viewOf(query, category);
  const memoryKey = memoryKeyOf(actorId, workspaceId);
  const [kept] = useState(() => {
    const last = recallAnswer<KeptApps>(memoryKey);
    return last?.list.view === view ? last : undefined;
  });
  /** The rows on screen come from the last visit, so the first answer replaces them. */
  const fromLastVisit = useRef(kept !== undefined);
  const [list, setList] = useState<LoadedList | null>(kept?.list ?? null);
  const [connections, setConnections] = useState<MarketplaceConnectedApp[]>(kept?.connections ?? []);
  const [problem, setProblem] = useState<AppsProblem | null>(null);
  const [known, setKnown] = useState<ReadonlyMap<string, IntegrationProviderCatalogItem>>(kept?.known ?? new Map());
  const [categories, setCategories] = useState<readonly AppCategory[]>(kept?.categories ?? []);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const controller = useRef(new AbortController());
  const loaded = useRef(list);
  loaded.current = list;

  const remember = useCallback((items: readonly IntegrationProviderCatalogItem[]) => {
    setKnown((current) => new Map([...current, ...items.map((item) => [item.providerKey, item] as const)]));
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: revision and attempt re-read the same view after a sign-in or a retry.
  useEffect(() => {
    const abort = new AbortController();
    controller.current = abort;
    // A second read of the same view only updates it: loaded pages and the place in the list stay.
    const refreshing = loaded.current?.view === view;
    // A new read keeps the email check on screen, or it mounts again and its `onVerified` starts a loop.
    setProblem((shown) => shown?.kind === "email" ? shown : null);
    setMoreError(null);
    setLoadingMore(false);
    void (async () => {
      const [catalog, accounts] = await Promise.allSettled([
        readCatalog(workspaceId, { query, category }, abort.signal),
        actorId === null ? Promise.resolve([]) : readConnections(workspaceId, abort.signal),
      ]);
      if (abort.signal.aborted) return;
      const unconfigured = catalog.status === "fulfilled" && catalog.value.configured === false;
      if ((catalog.status === "rejected" && !refreshing) || (accounts.status === "rejected" && !unconfigured)) {
        const message = catalog.status === "rejected"
          ? catalog.reason instanceof TypeError || !(catalog.reason instanceof Error) ? "Apps are not available right now. Try again in a moment." : catalog.reason.message
          : accounts.status === "rejected" && workspaceAccessChanged(accounts.reason) ? ACCESS_CHANGED : "We could not check your connected apps. Try again.";
        forgetAnswers(memoryKey);
        setList(null);
        setConnections([]);
        setProblem(needsVerifiedEmail(catalog) || needsVerifiedEmail(accounts) ? { kind: "email" } : { kind: "failed", view, message });
        return;
      }
      setProblem(null);
      const apps = accounts.status === "fulfilled" ? accounts.value : [];
      if (catalog.status === "fulfilled") {
        const page = catalog.value, configured = page.configured !== false;
        const fresh = new Map(page.items.map((item) => [item.providerKey, item]));
        const replace = fromLastVisit.current;
        fromLastVisit.current = false;
        setList((shown) => !replace && shown?.view === view && shown.configured === configured ? {
          ...shown, items: shown.items.map((item) => fresh.get(item.providerKey) ?? item),
        } : reuseSame(shown, firstPage(view, page)));
        remember(page.items);
        setCategories((current) => mergeCategories(current, page.items));
      }
      setConnections((current) => reuseSame(current, apps));
    })();
    return () => abort.abort();
  }, [actorId, workspaceId, query, category, view, remember, revision, attempt]);

  // The next visit opens on the first page without a search, so only that one is kept.
  useEffect(() => {
    if (list && !query && !category && list.view === view && list.items.length <= PAGE_SIZE) {
      keepAnswer(memoryKey, { list, connections, known, categories } satisfies KeptApps);
    }
  }, [memoryKey, list, connections, known, categories, query, category, view]);

  const current = list?.view === view ? list : null;

  const loadMore = async () => {
    if (!current?.nextCursor || loadingMore) return;
    const signal = controller.current.signal;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await readCatalog(workspaceId, { query, category, cursor: current.nextCursor }, signal);
      if (signal.aborted) return;
      // The first answer of this visit can still be on its way. From here it updates the rows and does not replace them.
      fromLastVisit.current = false;
      setList((shown) => shown?.view === view ? {
        ...shown, items: byKey([...shown.items, ...page.items]), nextCursor: page.nextCursor ?? null,
        hasMore: Boolean(page.hasMore && page.nextCursor), total: page.total ?? shown.total,
      } : shown);
      remember(page.items);
      setCategories((shown) => mergeCategories(shown, page.items));
    } catch {
      if (!signal.aborted) setMoreError("We could not load more apps. Try again.");
    } finally {
      if (!signal.aborted) setLoadingMore(false);
    }
  };

  return {
    list: current, configured: list?.configured ?? null, connections, known, remember, categories, loadMore, loadingMore, moreError,
    problem: problem?.kind === "failed" && problem.view !== view ? null : problem,
    retry: () => setAttempt((value) => value + 1),
  };
}

/** `absent`: the catalog does not have it. `unread`: we could not look, so we do not know. */
export type AppLookupState = "looking" | "absent" | "unread";

/** Find named apps that no loaded page holds, one at a time, in the order of `keys`. A failed read gets one more try on the next refresh. */
export function useAppLookup({ workspaceId, keys, known, enabled, revision, onFound }: {
  workspaceId?: string; keys: readonly string[]; known: ReadonlyMap<string, IntegrationProviderCatalogItem>; enabled: boolean; revision: number;
  onFound: (items: readonly IntegrationProviderCatalogItem[]) => void;
}): (providerKey: string) => AppLookupState {
  const [tried, setTried] = useState<ReadonlyMap<string, { read: boolean; tries: number; revision: number }>>(new Map());
  const missing = enabled ? [...new Set(keys)].filter((key) => !known.has(key)) : [];
  const fresh = missing.filter((key) => !tried.has(key)).slice(0, Math.max(0, MAX_LOOKUPS - tried.size));
  const queue = missing.filter((key) => {
    const last = tried.get(key);
    return last ? !last.read && last.tries < 2 && last.revision !== revision : fresh.includes(key);
  });
  const next = queue[0], tries = (next ? tried.get(next)?.tries : 0) ?? 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a refresh during a read must not restart it.
  useEffect(() => {
    if (!next) return;
    const abort = new AbortController();
    void readCatalog(workspaceId, { query: next }, abort.signal)
      .then((page) => page.items.filter((item) => item.providerKey === next), () => null)
      .then((items) => {
        if (abort.signal.aborted) return;
        if (items?.length) onFound(items);
        setTried((current) => new Map([...current, [next, { read: items !== null, tries: tries + 1, revision }]]));
      });
    return () => abort.abort();
  }, [next, tries, onFound, workspaceId]);
  return (key) => queue.includes(key) ? "looking" : tried.get(key)?.read ? "absent" : "unread";
}
