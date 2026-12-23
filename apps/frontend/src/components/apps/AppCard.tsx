import { useId, type JSX, type ReactNode } from "react";
import { Check } from "lucide-react";
import type { IntegrationProviderCatalogItem, WorkspaceAppRequest } from "@shiba/shared";
import { IntegrationLogo } from "../IntegrationLogo";
import { AppsPartLink } from "./AppsPartLink";
import {
  apiKeyHint,
  appButtonClass,
  appCardState,
  appQuietButtonClass,
  askedText,
  canSignInAgain,
  connectionStatusLabel,
  isInterrupted,
  nameFromKey,
  setupReason,
  type AppsViewer,
  type MarketplaceConnectedApp,
} from "./app-state";

export const appGridClass = "grid gap-3 @md:grid-cols-2 @3xl:grid-cols-3";
/** As high as its content. The grid makes the cards of one row equal. */
const cardClass = "flex min-w-0 flex-col rounded-(--radius-card-sm) border border-(--border-1) bg-(--card) p-4";

export interface AppCardActions {
  /** Provider key of the app whose sign-in is open now. */
  busyKey: string | null;
  /** False while signed out, or while app connections are not set up: then no sign-in can start. */
  canConnect: boolean;
  /** True when members can send requests from a card. */
  canAsk: boolean;
  onConnect: (item: IntegrationProviderCatalogItem) => void;
  onAsk: (item: IntegrationProviderCatalogItem) => void;
  onWithdraw: (request: WorkspaceAppRequest) => void;
}

export function ManageAppLink({ name }: { name: string }): JSX.Element {
  return <AppsPartLink part="connectors" className={appQuietButtonClass}>Manage<span className="sr-only"> {name}</span></AppsPartLink>;
}

/** The one button that starts or finishes a sign-in. It stays focusable while busy so focus is not lost. */
export function ConnectButton({ item, connection, actions }: {
  item: IntegrationProviderCatalogItem; connection?: MarketplaceConnectedApp; actions: AppCardActions;
}): JSX.Element {
  const blocked = Boolean(actions.busyKey);
  return (
    <button type="button" className={appButtonClass} aria-disabled={blocked} onClick={() => { if (!blocked) actions.onConnect(item); }}>
      {actions.busyKey === item.providerKey ? "Connecting…"
        : !isInterrupted(connection) ? "Connect"
        : connection.state === "pending" ? "Resume setup" : "Try again"}
      <span className="sr-only"> {item.name}</span>
    </button>
  );
}

/** One app: what it is, where it stands, and one clear next step. */
export function AppCard({ providerKey, item, connection, viewer, configured, request, actions }: {
  providerKey: string; item?: IntegrationProviderCatalogItem; connection?: MarketplaceConnectedApp; viewer: AppsViewer;
  configured: boolean; request?: WorkspaceAppRequest; actions: AppCardActions;
}): JSX.Element {
  const titleId = useId();
  const state = appCardState(item, connection);
  const name = item?.name ?? nameFromKey(providerKey);
  const canManage = viewer === "manager" || viewer === "personal";
  const manage = canManage ? <ManageAppLink name={name} /> : null;

  let note: ReactNode = null;
  let status: ReactNode = null;
  let action: ReactNode = null;
  if (state === "connected") {
    status = <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-(--success-fg)"><Check className="size-4 shrink-0" aria-hidden="true" />{viewer === "member" ? "Connected in your team" : "Connected"}</span>;
    action = manage;
  } else if (state === "interrupted" && connection) {
    status = <span className="text-[13px] font-medium text-(--warning-fg)" data-testid={`marketplace-app-state-${providerKey}`}>{connectionStatusLabel(connection.state, connection.ready)}</span>;
    // An account that is disconnecting needs nothing from the person.
    if (connection.state !== "revoking") {
      if (!canManage) note = "Your team owner can finish this.";
      else action = item?.connectable && actions.canConnect && canSignInAgain(connection) ? <ConnectButton item={item} connection={connection} actions={actions} /> : manage;
    }
  } else if (item) {
    if (state === "connect" && canManage && actions.canConnect) {
      note = apiKeyHint(item);
      action = <ConnectButton item={item} actions={actions} />;
    } else if (!configured) {
      note = "Not available yet.";
    } else {
      if (state === "setup") note = setupReason(item, viewer);
      if (viewer === "member") {
        if (!actions.canAsk) note ??= "Ask your team owner to connect this.";
        else if (request?.requestedByMe) action = <button type="button" className={appQuietButtonClass} onClick={() => actions.onWithdraw(request)}>Withdraw<span className="sr-only"> your request for {name}</span></button>;
        else action = <button type="button" aria-label={`Ask for this app: ${name}`} className={appButtonClass} onClick={() => actions.onAsk(item)}>Ask for this app</button>;
      }
    }
    if (request) {
      const mine = viewer === "member" && request.requestedByMe;
      if (mine) note = "Your team owner will see this.";
      status = <span className="min-w-0 text-[13px] text-(--muted-foreground-1)">
        {mine ? <span className="block font-medium text-(--fg)">You asked</span> : null}
        {!mine || request.voteCount > 1 ? <span className="block">{askedText(request)}</span> : null}
      </span>;
    }
  }

  return (
    <article className={cardClass} aria-labelledby={titleId} data-testid={`marketplace-app-${providerKey}`}>
      <div className="flex min-w-0 items-center gap-3">
        <IntegrationLogo providerKey={providerKey} logoUrl={item?.logoUrl} />
        <h3 id={titleId} className="line-clamp-2 min-w-0 text-sm font-semibold text-(--fg) wrap-anywhere">{name}</h3>
      </div>
      {item?.description ? <p className="mt-2.5 line-clamp-2 text-[13px] leading-5 text-(--muted-foreground-1)">{item.description}</p> : null}
      {note ? <p className="mt-1.5 text-xs text-(--muted-foreground-2)">{note}</p> : null}
      {status || action ? <div className="mt-auto flex min-h-14 items-end justify-between gap-2 pt-3">
        <div className="flex min-h-11 min-w-0 items-center">{status}</div>
        {action}
      </div> : null}
    </article>
  );
}

/** Same grid as the real list, with the size of a card that has a button. */
export function AppGridSkeleton(): JSX.Element {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">Loading apps…</span>
      <div aria-hidden="true" className={appGridClass}>
        {["a", "b", "c", "d", "e", "f"].map((key) => (
          <div key={key} className={cardClass}>
            <div className="flex items-center gap-3"><div className="skeleton size-8 shrink-0 rounded-md" /><div className="skeleton h-3.5 w-1/2 rounded-sm" /></div>
            <div className="skeleton mt-4 h-3 w-full rounded-sm" />
            <div className="skeleton mt-2 h-3 w-2/3 rounded-sm" />
            <div className="skeleton mt-auto h-11 w-24 self-end rounded-button" />
          </div>
        ))}
      </div>
    </div>
  );
}
