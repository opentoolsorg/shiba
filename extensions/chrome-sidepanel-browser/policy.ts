export const PROTOCOL_VERSION = 1;
export const GROUP_TITLE = "Shiba agent";
export const CLICK_IGNORE_MS = 700;
export const COMMAND_ID = /^[a-f0-9]{32}$/;

type BrowserInput = (
  | { action: "open"; url: string }
  | { action: "read" | "stop" }
  | { action: "click"; selector: string }
  | { action: "type"; selector: string; text: string }
) & { url?: unknown; selector?: unknown; text?: unknown };

export type BrowserCommand = {
  version: typeof PROTOCOL_VERSION;
  id: string;
  input: BrowserInput;
  createdAt: number;
  expiresAt: number;
  session: string;
};

export type DashboardOrigin =
  | { ok: true; origin: string }
  | { ok: false; reason: "malformed" | "unsupported-address" | "insecure-destination" | "origin-only" };

export function normalizeDashboardOrigin(value: unknown): DashboardOrigin {
  if (typeof value !== "string" || !value.trim()) return { ok: false, reason: "malformed" };
  try {
    const url = new URL(value.trim());
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return { ok: false, reason: "unsupported-address" };
    if (url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && !url.hostname.endsWith(".localhost")) return { ok: false, reason: "insecure-destination" };
    if (url.pathname !== "/" || url.search || url.hash) return { ok: false, reason: "origin-only" };
    return { ok: true, origin: url.origin };
  } catch { return { ok: false, reason: "malformed" }; }
}

export const WORKSPACE_PATH = "/threads/";

export function workspaceFrameUrl(origin: unknown) {
  const normalized = normalizeDashboardOrigin(origin);
  return normalized.ok ? `${normalized.origin}${WORKSPACE_PATH}` : null;
}

export function senderUrlAllowed(senderUrl: unknown, dashboardOrigin: string | null) {
  if (typeof senderUrl !== "string" || !dashboardOrigin) return false;
  try {
    const url = new URL(senderUrl);
    return url.origin === dashboardOrigin && !url.username && !url.password;
  } catch { return false; }
}

export function parsePageUrl(value: unknown) {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return null;
    return url;
  } catch { return null; }
}

export function exactHost(url: URL) {
  return url.host.toLowerCase();
}

export function sensitiveSelector(selector: unknown) {
  const value = String(selector ?? "").toLowerCase();
  return /type\s*=\s*['"]?password/.test(value) ||
    /autocomplete\s*=\s*['"]?(?:cc-|one-time-code|current-password|new-password)/.test(value) ||
    /(?:password|passwd|otp|one[-_ ]?time[-_ ]?code|cc[-_ ]?(?:number|csc|cvv|cvc)|card[-_ ]?(?:number|csc|cvv|cvc)|cvv|cvc)/.test(value);
}

export function validCommand(value: unknown): BrowserCommand | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { version, id, input, createdAt, expiresAt, session } = value as {
    version?: unknown;
    id?: unknown;
    input?: Record<string, unknown> | null;
    createdAt?: unknown;
    expiresAt?: unknown;
    session?: unknown;
  };
  if (version !== PROTOCOL_VERSION || typeof id !== "string" || !COMMAND_ID.test(id) ||
      typeof createdAt !== "number" || typeof expiresAt !== "number" || expiresAt <= createdAt ||
      typeof session !== "string" || session.length < 1 || session.length > 300 ||
      typeof input !== "object" || input === null) return null;
  const action = input.action;
  if (action === "open") return parsePageUrl(input.url) ? { version, id, input, createdAt, expiresAt, session } as BrowserCommand : null;
  if (action === "read" || action === "stop") return { version, id, input, createdAt, expiresAt, session } as BrowserCommand;
  if ((action === "click" || action === "type") && typeof input.selector === "string" && input.selector.length > 0 && input.selector.length <= 500 &&
      !sensitiveSelector(input.selector) && (action === "click" || typeof input.text === "string")) {
    return { version, id, input, createdAt, expiresAt, session } as BrowserCommand;
  }
  return null;
}

export function approvalKey(dashboardOrigin: string | null, host: string) {
  return `host:${dashboardOrigin}:${host}`;
}

export function approvalAllowedNow(shownAt: number, now = performance.now()) {
  return now - shownAt >= CLICK_IGNORE_MS;
}
