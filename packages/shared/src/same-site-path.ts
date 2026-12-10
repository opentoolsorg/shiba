const MAX_TARGET_CHARS = 2048;
const ENCODED_SEPARATOR_OR_ESCAPE = /%(?:25|2f|5c)/i;

/**
 * Where a caller-supplied return target lands when it stays on `origin`: a
 * root-relative path, or an absolute http(s) URL on that exact origin. Returns
 * the normalized path, query and fragment. Returns null for any target a
 * browser, router or later decode could resolve to another host or scheme.
 */
export function sameSitePath(value: unknown, origin: string): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_TARGET_CHARS) return null;
  if (hasControlOrBackslash(value)) return null;
  const site = parseUrl(origin)?.origin;
  if (!site || site === "null") return null;
  if (value.startsWith("/")) {
    if (value.startsWith("//")) return null;
  } else {
    const absolute = parseUrl(value);
    if (!absolute || (absolute.protocol !== "https:" && absolute.protocol !== "http:")) return null;
    if (absolute.username || absolute.password || absolute.origin !== site) return null;
  }
  const target = parseUrl(value, site);
  if (!target || target.origin !== site || ENCODED_SEPARATOR_OR_ESCAPE.test(target.pathname)) return null;
  return `${target.pathname}${target.search}${target.hash}`;
}

function hasControlOrBackslash(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code === 0x5c || code < 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}

function parseUrl(value: string, base?: string): URL | null {
  try {
    return new URL(value, base);
  } catch {
    return null;
  }
}
