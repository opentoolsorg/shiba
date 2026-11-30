/** Browser-safe contracts for official MCP Registry search results. */

export type McpRegistryEndpointVerification =
  | "domain-match"
  | "domain-mismatch"
  | "unsupported-namespace"
  | "no-concrete-remote";

export interface McpRegistrySearchResult {
  name: string;
  title: string | null;
  description: string | null;
  version: string | null;
  endpoint: string | null;
  publisherDomain: string | null;
  verification: McpRegistryEndpointVerification;
  verificationDetail: string;
}

export interface McpRegistrySearchResults {
  results: McpRegistrySearchResult[];
  nextCursor: string | null;
}

const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Reverse the dotted namespace before the slash in an MCP Registry name.
 * `com.example/weather` therefore publishes as `example.com`; deeper
 * namespaces remain scoped to the deeper host (`com.example.app` →
 * `app.example.com`). Returns null for non-DNS-shaped namespaces.
 */
export function publisherDomainForMcpServerName(name: string): string | null {
  const namespace = name.split("/", 1)[0]?.trim().toLowerCase() ?? "";
  const parts = namespace.split(".").filter(Boolean);
  if (parts.length < 2 || parts.some((part) => !DNS_LABEL.test(part))) return null;
  // `io.github.<owner>` is GitHub-account namespace authentication, not DNS
  // control of `<owner>.github.io`; do not present it as publisher-domain proof.
  if (parts[0] === "io" && parts[1] === "github") return null;
  return parts.reverse().join(".");
}

/** Host equality or subdomain-of-publisher match, with no public-suffix guesses. */
export function hostWithinDomain(hostname: string, domain: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, "");
  const publisher = domain.trim().toLowerCase().replace(/\.$/, "");
  return host === publisher || host.endsWith(`.${publisher}`);
}
