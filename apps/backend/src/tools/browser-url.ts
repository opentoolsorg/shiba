import { getDomain } from "tldts";

function isPrivateIpv4(part: number[]): boolean {
  if (part.length !== 4) return false;
  if (part[0] === 0 || part[0] === 10 || (part[0] ?? 0) >= 224) return true;
  if (part[0] === 127) return true;
  if (part[0] === 169 && part[1] === 254) return true;
  const second = part[1];
  if (part[0] === 100 && second !== undefined && second >= 64 && second <= 127) return true;
  if (part[0] === 172 && second !== undefined && second >= 16 && second <= 31) return true;
  if (part[0] === 192 && part[1] === 168) return true;
  return false;
}

/** Deny link-local, loopback, and metadata hosts for browser egress. */
export function assertPublicBrowserUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("URL is invalid.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("Only http(s) URLs are allowed.");
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (url.username || url.password || host.includes("*")) throw new Error("Only explicit, credential-free hosts are allowed.");
  if (host === "localhost" || host.endsWith(".localhost") || host === "0.0.0.0") {
    throw new Error("Local hosts are not allowed.");
  }
  if (host === "[::1]" || host.includes(":")) {
    throw new Error("IPv6 destinations are not allowed.");
  }
  const parts = host.split(".").map((p) => Number(p));
  if (parts.every((n) => Number.isInteger(n))) {
    if (isPrivateIpv4(parts)) throw new Error("Private network hosts are not allowed.");
  }
  if (host.endsWith(".internal") || host.endsWith(".local") || !host.includes(".")) {
    throw new Error("Metadata hosts are not allowed.");
  }
  return url;
}

/** Google and Microsoft sign-in pages with their static files, for a person who signs in through Take over. */
const SIGN_IN_DOMAINS = [
  "accounts.google.com",
  "*.gstatic.com",
  "login.microsoftonline.com",
  "login.live.com",
  "*.msauth.net",
  "*.msftauth.net",
];

/**
 * The site a host belongs to: `app.example.com` and `login.example.com` are both `example.com`.
 * Hosts under a shared suffix, such as `alice.github.io`, are each their own site.
 */
export function browserSite(hostname: string): string {
  return getDomain(hostname, { allowPrivateDomains: true }) ?? hostname;
}

/** Hosts one browser session may reach: the opened site, common CDNs and the sign-in pages above. */
export function browserGuardrails(hostname: string) {
  const site = getDomain(hostname, { allowPrivateDomains: true });
  return {
    allowedDomains: [...(site ? [site, `*.${site}`] : [hostname]), ...SIGN_IN_DOMAINS],
    allowedDomainSets: ["common-cdns"],
  };
}

export function selectorRequiresSubmitApproval(selector: string, text?: string): boolean {
  const lower = selector.toLowerCase();
  if (lower.includes("password") || lower.includes('type="password"')) return true;
  if (lower.includes("submit") || lower.includes("[type=submit]")) return true;
  if (text !== undefined && /password/i.test(text)) return true;
  return false;
}
