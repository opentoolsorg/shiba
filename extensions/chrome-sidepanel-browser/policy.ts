export const PROTOCOL_VERSION = 1;
export const GROUP_TITLE = "Shiba agent";
export const CLICK_IGNORE_MS = 700;

export function normalizeDashboardOrigin(value: any) {
  if (typeof value !== "string" || !value.trim()) return { ok: false, reason: "malformed" };
  try {
    const url = new URL(value.trim());
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return { ok: false, reason: "unsupported-address" };
    if (url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && !url.hostname.endsWith(".localhost")) return { ok: false, reason: "insecure-destination" };
    if (url.pathname !== "/" || url.search || url.hash) return { ok: false, reason: "origin-only" };
    return { ok: true, origin: url.origin };
  } catch { return { ok: false, reason: "malformed" }; }
}

export function senderUrlAllowed(senderUrl: any, dashboardOrigin: any) {
  if (typeof senderUrl !== "string" || !dashboardOrigin) return false;
  try {
    const url = new URL(senderUrl);
    return url.origin === dashboardOrigin && !url.username && !url.password;
  } catch { return false; }
}

export function parsePageUrl(value: any) {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return null;
    return url;
  } catch { return null; }
}

export function exactHost(url: any) {
  return url.host.toLowerCase();
}

export function sensitiveSelector(selector: any) {
  const value = String(selector ?? "").toLowerCase();
  return /type\s*=\s*['"]?password/.test(value) ||
    /autocomplete\s*=\s*['"]?(?:cc-|one-time-code|current-password|new-password)/.test(value) ||
    /(?:password|passwd|otp|one[-_ ]?time[-_ ]?code|cc[-_ ]?(?:number|csc|cvv|cvc)|card[-_ ]?(?:number|csc|cvv|cvc)|cvv|cvc)/.test(value);
}

export function validCommand(value: any) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { version, id, input, createdAt, expiresAt, session } = value;
  if (version !== PROTOCOL_VERSION || typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id) ||
      typeof createdAt !== "number" || typeof expiresAt !== "number" || expiresAt <= createdAt ||
      typeof session !== "string" || session.length < 1 || session.length > 300 ||
      typeof input !== "object" || input === null) return null;
  const action = input.action;
  if (action === "open") return parsePageUrl(input.url) ? { version, id, input, createdAt, expiresAt, session } : null;
  if (action === "read" || action === "stop") return { version, id, input, createdAt, expiresAt, session };
  if ((action === "click" || action === "type") && typeof input.selector === "string" && input.selector.length > 0 && input.selector.length <= 500 &&
      !sensitiveSelector(input.selector) && (action === "click" || typeof input.text === "string")) {
    return { version, id, input, createdAt, expiresAt, session };
  }
  return null;
}

export function approvalKey(dashboardOrigin: any, host: any) {
  return `host:${dashboardOrigin}:${host}`;
}

export function approvalAllowedNow(shownAt: any, now = performance.now()) {
  return now - shownAt >= CLICK_IGNORE_MS;
}
