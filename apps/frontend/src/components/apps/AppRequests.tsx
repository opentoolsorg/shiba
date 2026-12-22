import { useId, useState, type JSX, type ReactNode } from "react";
import type { IntegrationProviderCatalogItem, WorkspaceAppRequest } from "@shiba/shared";
import { IntegrationLogo } from "../IntegrationLogo";
import { ConnectButton, ManageAppLink, type AppCardActions } from "./AppCard";
import { appButtonClass, appCardState, appQuietButtonClass, askedText, canSignInAgain, connectionStatusLabel, isInterrupted, setupReason, type MarketplaceConnectedApp } from "./app-state";
import type { AppLookupState } from "./useAppsData";

const SHOWN = 4;

function names(people: readonly string[] | null): string | null {
  if (!people?.length) return null;
  const rest = people.length - 3;
  return rest > 0 ? `${people.slice(0, 3).join(", ")} and ${rest} more` : people.join(", ");
}

function RequestList({ title, requests, children }: { title: string; requests: readonly WorkspaceAppRequest[]; children: (request: WorkspaceAppRequest) => ReactNode }): JSX.Element {
  const titleId = useId();
  const [all, setAll] = useState(false);
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3">
      <h2 id={titleId} tabIndex={-1} className="outline-hidden text-base font-semibold text-(--fg)">{title}</h2>
      <ul className="divide-y divide-(--border-1) rounded-(--radius-card-sm) border border-(--border-1) bg-(--card)">
        {(all ? requests : requests.slice(0, SHOWN)).map((request) => <li key={request.id} data-testid={`app-request-${request.id}`} className="flex flex-col gap-3 p-4 @xl:flex-row @xl:items-center">{children(request)}</li>)}
      </ul>
      {requests.length > SHOWN && !all ? <button type="button" onClick={() => setAll(true)} className={`${appQuietButtonClass} self-start`}>Show all {requests.length} requests</button> : null}
    </section>
  );
}

function RequestText({ request, item, children }: { request: WorkspaceAppRequest; item?: IntegrationProviderCatalogItem; children: ReactNode }): JSX.Element {
  return (
    <div className="flex min-w-0 flex-1 items-start gap-3">
      <IntegrationLogo providerKey={request.providerKey ?? request.name} logoUrl={item?.logoUrl} />
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-semibold text-(--fg) wrap-anywhere">{item?.name ?? request.name}</h3>
        {children}
      </div>
    </div>
  );
}

const lineClass = "mt-0.5 text-[13px] text-(--muted-foreground-1) wrap-anywhere";
const quoteClass = "mt-1 text-[13px] text-(--fg) wrap-anywhere";

/** Open requests, for the people who can connect apps. */
export function TeamAppRequests({ requests, known, lookup, connections, actions, busyId, onFind, onMarkAdded, onNotNow }: {
  requests: readonly WorkspaceAppRequest[]; known: ReadonlyMap<string, IntegrationProviderCatalogItem>; lookup: (providerKey: string) => AppLookupState;
  connections: ReadonlyMap<string, MarketplaceConnectedApp>; actions: AppCardActions; busyId: string | null;
  onFind: (name: string) => void; onMarkAdded: (request: WorkspaceAppRequest) => void; onNotNow: (request: WorkspaceAppRequest) => void;
}): JSX.Element {
  return <RequestList title="Requests from your team" requests={requests}>{(request) => {
    const key = request.providerKey;
    const item = key ? known.get(key) : undefined, connection = key ? connections.get(key) : undefined;
    const state = appCardState(item, connection), name = item?.name ?? request.name;
    const search = key && !item && state !== "connected" ? lookup(key) : "absent";
    const people = names(request.requesters);
    return <>
      <RequestText request={request} item={item}>
        <p className={lineClass}>{askedText(request)}{people ? `: ${people}` : ""}</p>
        {request.reason ? <p className={quoteClass}>“{request.reason}”</p> : null}
        {connection && state === "interrupted" ? <p className={`${lineClass} font-medium`}>{connectionStatusLabel(connection.state, false)}</p> : null}
        {item && state === "setup" ? <p className={lineClass}>{setupReason(item, "manager")}</p> : null}
      </RequestText>
      <div className="flex flex-wrap items-center gap-2 @xl:justify-end">
        <button type="button" aria-label={`Not now: ${name}`} className={appQuietButtonClass} aria-disabled={busyId === request.id} onClick={() => { if (busyId !== request.id) onNotNow(request); }}>Not now</button>
        {isInterrupted(connection) && !canSignInAgain(connection) ? (connection.state === "revoking" ? null : <ManageAppLink name={name} />)
          : item?.connectable && actions.canConnect && state !== "connected" ? <ConnectButton item={item} connection={connection} actions={actions} />
          : search === "looking" ? <span aria-hidden="true" className="skeleton h-11 w-22 rounded-button" />
          : search === "unread" ? <button type="button" aria-label={`Find it: ${name}`} className={appButtonClass} onClick={() => onFind(name)}>Find it</button>
          : <button type="button" aria-label={`Mark as added: ${name}`} className={appButtonClass} aria-disabled={busyId === request.id} onClick={() => { if (busyId !== request.id) onMarkAdded(request); }}>Mark as added</button>}
      </div>
    </>;
  }}</RequestList>;
}

function statusWords(request: WorkspaceAppRequest): string {
  if (request.status === "added") return "Added";
  if (request.status === "declined") return "Not now";
  return "Waiting for your team owner";
}

/** What this member asked for, with the answer. */
export function MyAppRequests({ requests, known, onWithdraw }: {
  requests: readonly WorkspaceAppRequest[]; known: ReadonlyMap<string, IntegrationProviderCatalogItem>; onWithdraw: (request: WorkspaceAppRequest) => void;
}): JSX.Element {
  return <RequestList title="Your requests" requests={requests}>{(request) => {
    const item = request.providerKey ? known.get(request.providerKey) : undefined;
    return <>
      <RequestText request={request} item={item}>
        <p className={lineClass}>{statusWords(request)}</p>
        {request.note ? <p className={quoteClass}>“{request.note}”</p> : null}
      </RequestText>
      {request.status === "open" ? <button type="button" className={`${appQuietButtonClass} self-start @xl:self-center`} onClick={() => onWithdraw(request)}>Withdraw<span className="sr-only"> your request for {item?.name ?? request.name}</span></button> : null}
    </>;
  }}</RequestList>;
}
