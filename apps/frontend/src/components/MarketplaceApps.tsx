import { useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from "react";
import type { IntegrationProviderCatalogItem, TeamWorkspaceRole, WorkspaceAppRequest } from "@shiba/shared";
import { useIntegrationOAuth } from "../integration-oauth";
import { useWorkspaceIntegrationOAuth } from "../workspace-integration-oauth";
import { disconnectWorkspaceApp } from "../workspace-integrations-client";
import { AppCard, appGridClass, AppGridSkeleton, type AppCardActions } from "./apps/AppCard";
import { AppCategoryChips } from "./apps/AppCategoryChips";
import { AskForAppDialog, NotNowDialog, ShareAppDialog, type AskTarget } from "./apps/AppDialogs";
import { MyAppRequests, TeamAppRequests } from "./apps/AppRequests";
import { AppsPartLink } from "./apps/AppsPartLink";
import { AppsHeader, AppsMessage, MissingAppHelp } from "./apps/AppsChrome";
import { appButtonClass, appQuietButtonClass, canSignInAgain, isInterrupted, nameFromKey, type AppsViewer, type MarketplaceConnectedApp } from "./apps/app-state";
import { useAppRequests } from "./apps/useAppRequests";
import { useAppLookup, useAppsData } from "./apps/useAppsData";
import { useKeepFocus } from "./apps/useKeepFocus";
import { BootstrapVerificationPanel } from "./BootstrapVerificationPanel";
import { EmptyState } from "./ui/EmptyState";

export interface MarketplaceAppsProps {
  actorId?: string | null;
  workspaceId?: string;
  workspaceName?: string;
  workspaceRole?: TeamWorkspaceRole;
  /** Absent where this viewer cannot add a custom app. */
  onAddCustom?: () => void;
  /** Whether this viewer runs the deployment and can follow the setup steps. */
  operatorSetup?: boolean;
  /** Shown after the list: the developer pages. */
  footer?: ReactNode;
}

/** A new actor or workspace gets a fresh page: search, dialogs, accounts and requests never carry over. */
export function MarketplaceApps(props: MarketplaceAppsProps): JSX.Element {
  return <AppsPage key={`${props.actorId ?? ""}\0${props.workspaceId ?? ""}`} {...props} />;
}

function viewerFor(workspaceId: string | undefined, actorId: string | null | undefined, role: TeamWorkspaceRole | undefined): AppsViewer {
  if (!workspaceId) return "personal";
  if (!role) return "unknown";
  return actorId && (role === "owner" || role === "admin") ? "manager" : "member";
}

function AppsPage({ actorId, workspaceId, workspaceName, workspaceRole, onAddCustom, operatorSetup = true, footer }: MarketplaceAppsProps): JSX.Element {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const [recovering, setRecovering] = useState<string | null>(null);
  const [share, setShare] = useState<IntegrationProviderCatalogItem | null>(null);
  const [ask, setAsk] = useState<AskTarget | null>(null);
  const [notNow, setNotNow] = useState<WorkspaceAppRequest | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const page = useRef(new AbortController());
  const title = useRef<HTMLHeadingElement>(null), searchBox = useRef<HTMLInputElement>(null);
  const keepFocus = useKeepFocus(title);
  const viewer = viewerFor(workspaceId, actorId, workspaceRole);

  useEffect(() => {
    const abort = new AbortController();
    page.current = abort;
    return () => abort.abort();
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const refresh = () => setRevision((value) => value + 1);
  const data = useAppsData({ actorId, workspaceId, query, category, revision });
  const { list, known, problem } = data;
  const requests = useAppRequests({ workspaceId, actorId, revision, onAlreadyConnected: refresh });
  const allRequests = useMemo(() => requests.state.kind === "ready" ? requests.state.requests : [], [requests.state]);
  const openRequests = useMemo(() => allRequests.filter((request) => request.status === "open"), [allRequests]);
  const requestsByKey = useMemo(() => new Map(openRequests.flatMap((request) => request.providerKey ? [[request.providerKey, request] as const] : [])), [openRequests]);
  const connectionsByKey = useMemo(() => {
    const map = new Map<string, MarketplaceConnectedApp>();
    for (const connection of data.connections) {
      const existing = map.get(connection.providerKey);
      if (!existing || (connection.ready && !existing.ready)) map.set(connection.providerKey, connection);
    }
    return map;
  }, [data.connections]);
  // Unfinished accounts come first: they need the person.
  const yourApps = useMemo(() => [...connectionsByKey.values()]
    .filter((connection) => connection.ready || isInterrupted(connection))
    .sort((a, b) => Number(a.ready) - Number(b.ready) || a.providerKey.localeCompare(b.providerKey)), [connectionsByKey]);
  // Requested apps come first: a manager cannot connect one that we did not find.
  const findApp = useAppLookup({
    workspaceId, known, revision, onFound: data.remember, enabled: data.configured === true && requests.state.kind !== "loading",
    keys: [...openRequests.flatMap((request) => request.providerKey ?? []), ...yourApps.map((app) => app.providerKey)],
  });

  const accessLost = () => setActionError("Your access to this workspace changed. Refresh the page.");
  const personalOAuth = useIntegrationOAuth({ actorId, onVerified: (connection) => setConfirmed(connection.providerKey) });
  const workspaceOAuth = useWorkspaceIntegrationOAuth({
    workspaceId: workspaceId ?? "", actorId, canManage: viewer === "manager",
    onConfirmed: (connection) => setConfirmed(connection.providerKey), onAccessLost: accessLost,
  });
  const oauth = workspaceId ? workspaceOAuth : personalOAuth;
  const busyKey = recovering ?? oauth.connectingKey;

  // Every finished sign-in, good or bad, can change accounts and close requests.
  const wasConnecting = useRef<string | null>(null);
  useEffect(() => {
    if (wasConnecting.current && !oauth.connectingKey) setRevision((value) => value + 1);
    wasConnecting.current = oauth.connectingKey;
  }, [oauth.connectingKey]);

  /** An unfinished workspace account is removed first, because the server refuses a new sign-in over it. */
  const recoverWorkspaceApp = async (workspace: string, item: IntegrationProviderCatalogItem, connection: MarketplaceConnectedApp, popup: Window) => {
    const signal = page.current.signal;
    setRecovering(item.providerKey);
    try {
      const { id, providerKey, version, generation } = connection;
      const removed = await disconnectWorkspaceApp(workspace, { id, providerKey, version, generation } as Parameters<typeof disconnectWorkspaceApp>[1], signal);
      if (signal.aborted) { popup.close(); return; }
      // Only a fully removed account can be replaced.
      if (removed.connection.state !== "revoked") {
        popup.close();
        setActionError("This account is still disconnecting. Wait a moment, then try again.");
        refresh();
        return;
      }
      void workspaceOAuth.beginConnect(item, { popup });
    } catch (cause) {
      popup.close();
      if (signal.aborted) return;
      setActionError(cause instanceof Error ? cause.message : "We could not disconnect the old account. Try again.");
      refresh();
    } finally {
      if (!signal.aborted) setRecovering(null);
    }
  };

  /** Runs inside the click, so the browser allows the sign-in window. */
  const startSignIn = (item: IntegrationProviderCatalogItem) => {
    const connection = connectionsByKey.get(item.providerKey);
    setActionError(null);
    setConfirmed(null);
    setShare(null);
    workspaceOAuth.clearMessages();
    if (isInterrupted(connection) && !canSignInAgain(connection)) {
      setActionError("This account cannot sign in again now. Open Manage to check it.");
    } else if (!workspaceId) {
      void personalOAuth.beginConnect(item, isInterrupted(connection) ? { reconnect: true } : {});
    } else if (!isInterrupted(connection)) {
      void workspaceOAuth.beginConnect(item);
    } else if (typeof connection.version !== "number" || typeof connection.generation !== "number") {
      setActionError("We could not read this account. Refresh the page, then try again.");
    } else {
      const popup = window.open("about:blank", "_blank", "width=520,height=720");
      if (popup) void recoverWorkspaceApp(workspaceId, item, connection, popup);
      else setActionError("Allow a new sign-in window for Shiba, then try again.");
    }
  };

  const save = async (request: WorkspaceAppRequest, run: () => Promise<string | null>) => {
    if (savingId) return;
    setSavingId(request.id);
    setActionError(null);
    const problem = await run();
    setSavingId(null);
    if (problem) setActionError(problem);
  };

  const canAsk = viewer === "member" && (requests.state.kind === "ready" || requests.state.kind === "loading");
  const isManager = viewer === "manager";
  const signedOut = actorId === null;
  const actions: AppCardActions = {
    busyKey, canConnect: !signedOut && list?.configured !== false, canAsk,
    onConnect: (item) => { if (workspaceId) setShare(item); else startSignIn(item); },
    onAsk: (item) => setAsk({ providerKey: item.providerKey, name: item.name }),
    onWithdraw: (request) => { void save(request, () => requests.withdraw(request)); },
  };
  const card = (providerKey: string, item?: IntegrationProviderCatalogItem): JSX.Element => (
    <AppCard key={providerKey} providerKey={providerKey} item={item} connection={connectionsByKey.get(providerKey)} viewer={viewer}
      configured={list?.configured ?? true} request={requestsByKey.get(providerKey)} actions={actions} />
  );

  // A search or a category shows one flat list; otherwise connected apps have their own section.
  const browsing = !query && !category;
  const yourKeys = new Set(browsing ? yourApps.map((app) => app.providerKey) : []);
  const gridItems = list?.items.filter((item) => !yourKeys.has(item.providerKey)) ?? [];
  const myRequests = viewer === "member" ? allRequests.filter((request) => request.requestedByMe && request.status !== "withdrawn") : [];
  const showTeamRequests = isManager && requests.state.kind === "ready" && requests.state.canManage && openRequests.length > 0;
  const categoryName = data.categories.find((entry) => entry.id === category)?.name;
  const appName = (key: string) => known.get(key)?.name ?? nameFromKey(key);
  const requestName = (request: WorkspaceAppRequest) => known.get(request.providerKey ?? "")?.name ?? request.name;
  const missingHelp = (children?: ReactNode, name = "") => viewer === "unknown" || (!canAsk && (viewer === "member" || !onAddCustom)) ? null : (
    <MissingAppHelp canAsk={canAsk} suggestToComposio={isManager && list?.provider === "composio"} onAsk={() => setAsk({ providerKey: null, name })} onAddCustom={onAddCustom}>{children}</MissingAppHelp>
  );

  return <>
    <div className="@container mx-auto w-full max-w-6xl px-4 py-6 lg:px-8" data-testid="marketplace-apps" {...keepFocus.track}>
      <div className="flex flex-col gap-6">
        <AppsHeader search={search} titleRef={title} searchRef={searchBox} onSearch={setSearch} />

        {actionError ? <AppsMessage role="alert">{actionError}</AppsMessage>
          : busyKey ? <AppsMessage role="status">Finish connecting {appName(busyKey)} in the other window, then come back here.</AppsMessage>
          : oauth.error ? <AppsMessage role="alert">{oauth.error}</AppsMessage>
          : confirmed ? <AppsMessage role="status" action={<AppsPartLink part="connectors" className={appQuietButtonClass}>Choose who can use it</AppsPartLink>}>{appName(confirmed)} is connected.</AppsMessage>
          : oauth.notice ? <AppsMessage role="status">We did not see a finished sign-in. You can try again.</AppsMessage> : null}
        {signedOut ? <AppsMessage>Sign in to Shiba to connect apps.</AppsMessage> : null}
        {list && !list.configured ? (
          viewer === "member" || viewer === "unknown" ? <AppsMessage>App connections are not set up yet. Ask your team owner.</AppsMessage> : (
            <AppsMessage action={operatorSetup ? <AppsPartLink part="connectors" className={appQuietButtonClass}>See the steps</AppsPartLink> : undefined}>
              App connections are not set up yet. The person who runs this Shiba {list.provider === "composio" ? "must add a Composio key first." : "must turn them on first."}
            </AppsMessage>
          )
        ) : null}

        {showTeamRequests ? (
          <TeamAppRequests requests={openRequests} known={known} connections={connectionsByKey} actions={actions} busyId={savingId}
            lookup={(key) => data.configured === false ? "absent" : data.configured === null && !problem ? "looking" : findApp(key)}
            onFind={(name) => { setCategory(null); setSearch(name); searchBox.current?.focus(); }}
            onMarkAdded={(request) => { void save(request, () => requests.decide(request, "added")); }} onNotNow={setNotNow} />
        ) : null}
        {myRequests.length > 0 ? <MyAppRequests requests={myRequests} known={known} onWithdraw={actions.onWithdraw} /> : null}
        {requests.state.kind === "error" ? (
          <p className="flex flex-wrap items-center text-[13px] text-(--muted-foreground-1)">Team requests are not available right now.<button type="button" onClick={requests.reload} className={appQuietButtonClass}>Try again<span className="sr-only"> to load team requests</span></button></p>
        ) : null}

        {browsing && list && yourApps.length > 0 ? (
          <section aria-labelledby="your-apps-title" className="flex flex-col gap-3">
            <h2 id="your-apps-title" className="text-base font-semibold text-(--fg)">Your apps</h2>
            <div className={appGridClass}>{yourApps.map((app) => card(app.providerKey, known.get(app.providerKey)))}</div>
          </section>
        ) : null}

        <section aria-label="All apps" className="flex flex-col gap-4">
          {browsing && yourApps.length > 0 ? <h2 className="text-base font-semibold text-(--fg)">Apps to add</h2> : null}
          <AppCategoryChips categories={data.categories} value={category} onChange={setCategory} />
          {problem?.kind === "email" ? (
            // An article, so `keepFocus` catches the focus when the apps replace the check.
            <article className="flex flex-col gap-4">
              <div>
                <h2 className="text-base font-semibold text-(--fg)">Team apps need a verified email</h2>
                <p className="mt-1 text-sm text-(--muted-foreground-1)">Your team shares its apps, so Shiba must confirm who you are.</p>
              </div>
              <BootstrapVerificationPanel identityKey={actorId ?? ""} onVerified={refresh}
                otherSignIn={<EmptyState framed title="This sign-in cannot use team apps" description="Sign in with a Shiba account that has a verified email. If you do not have one, ask the person who runs your Shiba." />} />
            </article>
          ) : problem ? (
            <EmptyState framed title="We could not load your apps" description={problem.message} action={<button type="button" onClick={data.retry} className={appButtonClass}>Try again</button>} />
          ) : !list ? <AppGridSkeleton /> : (
            <>
              <p role="status" className="sr-only">{gridItems.length === 0 ? "No apps found" : `${gridItems.length} ${gridItems.length === 1 ? "app" : "apps"} shown`}</p>
              {gridItems.length > 0 ? <div className={appGridClass}>{gridItems.map((item) => card(item.providerKey, item))}</div>
                : query ? (
                  <EmptyState framed variant="filtered" title={`No app called “${query}”${categoryName ? ` in ${categoryName}` : ""}.`}
                    action={category ? <button type="button" onClick={() => setCategory(null)} className={appButtonClass}>Search all apps</button> : missingHelp(undefined, query)} />
                ) : category ? (
                  <EmptyState framed title="No apps in this group." action={<button type="button" onClick={() => setCategory(null)} className={appButtonClass}>Show all apps</button>} />
                ) : yourApps.length === 0 ? <EmptyState framed title="No apps to show yet." description="With an app, an AI employee can work in the tools that you use." action={<button type="button" onClick={data.retry} className={appButtonClass}>Try again</button>} /> : null}
              {list.hasMore ? (
                <div className="flex flex-col items-center gap-2">
                  <button type="button" aria-disabled={data.loadingMore} onClick={() => { void data.loadMore(); }} className={appButtonClass}>{data.loadingMore ? "Loading…" : "Load more apps"}</button>
                  {data.moreError ? <p role="alert" className="text-[13px] text-(--danger-fg)">{data.moreError}</p> : null}
                </div>
              ) : null}
              {gridItems.length > 0 || !query ? missingHelp("Cannot find your app?", query) : null}
            </>
          )}
        </section>
        {footer}
      </div>
    </div>

    <ShareAppDialog item={share} workspaceName={workspaceName} replacesOld={share !== null && canSignInAgain(connectionsByKey.get(share.providerKey))} onClose={() => setShare(null)} onContinue={startSignIn} />
    <AskForAppDialog target={ask} onClose={() => setAsk(null)} onSend={requests.create} />
    <NotNowDialog request={notNow} name={notNow ? requestName(notNow) : ""} finalFocus={keepFocus.place} onClose={() => setNotNow(null)} onSave={(note) => notNow ? requests.decide(notNow, "declined", note) : Promise.resolve(null)} />
  </>;
}
