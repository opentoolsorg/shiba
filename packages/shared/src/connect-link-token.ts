// Apart from connect-links.ts, because the sign-in screen reads the token and must not load the schemas.

/** Fragment key on `/integrations#connect-link=<token>`. */
export const CONNECT_LINK_FRAGMENT = "connect-link";

/** `ccl_<24 hex>.<43 base64url>`: the row id, then the secret whose digest is stored. */
export const CONNECT_LINK_TOKEN = /^ccl_[0-9a-f]{24}\.[A-Za-z0-9_-]{43}$/;

/** Read the token from a dashboard URL fragment; null when absent or malformed. */
export function connectLinkTokenFromHash(hash: string): string | null {
  const params = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  const token = params.get(CONNECT_LINK_FRAGMENT);
  return token && CONNECT_LINK_TOKEN.test(token) ? token : null;
}
