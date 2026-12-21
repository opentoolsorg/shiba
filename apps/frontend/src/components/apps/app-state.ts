import type { IntegrationProviderCatalogItem, WorkspaceAppRequest } from "@shiba/shared";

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

export type MarketplaceConnectionsState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; apps: MarketplaceConnectedApp[] };

/** Who is looking. `unknown` is a workspace whose role has not loaded yet: it gets no actions. */
export type AppsViewer = "personal" | "manager" | "member" | "unknown";

/** This page exists for both the personal and the workspace scope. */
export const MANAGE_APPS_URL = "/settings/?tab=integrations&integration=connectors";

const buttonBase = "inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-button px-3 text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) aria-disabled:cursor-not-allowed aria-disabled:opacity-50";
export const appButtonClass = `${buttonBase} border border-(--border-1) bg-(--button) text-(--fg) hover:bg-(--button-hover)`;
export const appPrimaryButtonClass = `${buttonBase} bg-(--primary) text-(--primary-text) hover:bg-(--button-primary-hover)`;
export const appQuietButtonClass = `${buttonBase} text-(--text-link) hover:bg-(--secondary)`;
export const appFieldClass = "w-full rounded-button border border-(--input-border) bg-(--input) px-3 text-sm text-(--fg) placeholder:text-(--muted-foreground-3) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--ring)";

export function connectionStatusLabel(state: string, ready: boolean): string {
  if (ready) return "Connected";
  if (state === "pending") return "Setup incomplete";
  if (state === "revoking") return "Disconnecting";
  if (state === "revoked") return "Disconnected";
  if (state === "reauth_required") return "Sign-in expired";
  if (state === "unavailable") return "Unavailable";
  return "Needs attention";
}

/** An account that exists but cannot be used yet. */
export function isInterrupted(connection: MarketplaceConnectedApp | undefined): connection is MarketplaceConnectedApp {
  return connection !== undefined && !connection.ready && connection.state !== "revoked";
}

/**
 * An unfinished account that a new sign-in may replace. An `active` account that is not ready may work
 * again in a moment, and replacing it would remove its permissions. A `revoking` one is on its way out.
 */
export function canSignInAgain(connection: MarketplaceConnectedApp | undefined): boolean {
  return isInterrupted(connection) && connection.state !== "active" && connection.state !== "revoking";
}

type AppCardState = "connected" | "interrupted" | "connect" | "setup";

export function appCardState(item: IntegrationProviderCatalogItem | undefined, connection: MarketplaceConnectedApp | undefined): AppCardState {
  if (connection?.ready || (!connection && item?.isConnected)) return "connected";
  if (isInterrupted(connection)) return "interrupted";
  return item?.connectable ? "connect" : "setup";
}

/** Why an app has no Connect button, in plain words. */
export function setupReason(item: IntegrationProviderCatalogItem, viewer: AppsViewer): string {
  if (item.setupState === "needs_configuration") {
    if (viewer === "member") return "Your team owner needs to set this up first.";
    return `Needs your own ${item.name} sign-in app${item.source === "composio" ? " in Composio" : ""}.`;
  }
  if (item.setupState === "unsupported") return "Shiba cannot connect this app yet.";
  if (item.setupState === "unverified") return "We could not check this app. Try again later.";
  return "Not set up yet.";
}

export function apiKeyHint(item: IntegrationProviderCatalogItem): string | null {
  if (item.connectMethod !== "api_key") return null;
  return `Uses an API key. You enter it on ${item.source === "composio" ? "Composio's page" : "a separate page"}, not in Shiba.`;
}

/** A readable name for an app that is not in the loaded list. */
export function nameFromKey(key: string): string {
  const words = key.replace(/[_-]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}

export function askedText(request: WorkspaceAppRequest): string {
  return `${request.voteCount} ${request.voteCount === 1 ? "person" : "people"} asked`;
}
