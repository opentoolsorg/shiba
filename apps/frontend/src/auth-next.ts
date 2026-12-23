import { sameSitePath } from "@shiba/shared";

/**
 * Post-sign-in return path. The Worker sends a signed-out browser on the
 * OAuth consent screen to `/?next=/oauth/authorize?...`, and one opening a
 * private hosted page to `/?next=/p/<pageId>/`; only a same-site path to one
 * of those is honoured, so `next` can never become an open redirect.
 */
export function signInReturnPath(search: string, origin: string): string | null {
  const next = sameSitePath(new URLSearchParams(search).get("next"), origin);
  return next !== null && (/^\/oauth\/authorize(?:\?|$)/.test(next) || /^\/p\/page_[a-f0-9]{24}\/$/.test(next)) ? next : null;
}

/** The workspace invitation that a link carries in the hash, so it never reaches a server log. */
export function invitationFromHash(): string {
  if (typeof window === "undefined") return "";
  const token = new URLSearchParams(window.location.hash.slice(1)).get("invite") ?? "";
  return /^[a-f0-9]{64}$/.test(token) ? token : "";
}
