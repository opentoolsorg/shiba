import { sameSitePath } from "@shiba/shared";

/**
 * Post-sign-in return path. The Worker sends a signed-out browser on the
 * OAuth consent screen to `/?next=/oauth/authorize?...`; only a same-site
 * path to that screen is honoured, so `next` can never become an open redirect.
 */
export function signInReturnPath(search: string, origin: string): string | null {
  const next = sameSitePath(new URLSearchParams(search).get("next"), origin);
  return next !== null && /^\/oauth\/authorize(?:\?|$)/.test(next) ? next : null;
}
