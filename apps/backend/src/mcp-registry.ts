/**
 * Read-only client for the official MCP Registry. Search never connects to
 * a listed server and never treats registry inclusion as connection authority:
 * a result can only prefill the existing draft → discovery → review → enable
 * external-MCP lifecycle.
 */
import {
  hostWithinDomain,
  publisherDomainForMcpServerName,
  type McpRegistryEndpointVerification,
  type McpRegistrySearchResult,
  type McpRegistrySearchResults,
} from "@shiba/shared";

const REGISTRY_SERVERS_URL = "https://registry.modelcontextprotocol.io/v0.1/servers";
const MAX_RESPONSE_BYTES = 256 * 1024;
const MAX_RESULTS = 20;

export class McpRegistryError extends Error {
  constructor(message: string, readonly status = 502) { super(message); }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, max = 500): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}

async function readBoundedJson(response: Response): Promise<unknown> {
  if (!response.body) throw new McpRegistryError("registry_response_invalid");
  const reader = response.body.getReader();
  const bytes = new Uint8Array(MAX_RESPONSE_BYTES + 1);
  let used = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      if (used + part.value.byteLength > MAX_RESPONSE_BYTES) throw new McpRegistryError("registry_response_too_large");
      bytes.set(part.value, used);
      used += part.value.byteLength;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, used)));
  } catch (error) {
    if (error instanceof McpRegistryError) throw error;
    throw new McpRegistryError("registry_response_invalid");
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

function serverRecord(entry: unknown): Record<string, unknown> | null {
  if (!isRecord(entry)) return null;
  if (isRecord(entry.server)) return entry.server;
  return typeof entry.name === "string" ? entry : null;
}

function concreteStreamableRemote(server: Record<string, unknown>): string | null {
  if (!Array.isArray(server.remotes)) return null;
  for (const remote of server.remotes) {
    if (!isRecord(remote) || remote.type !== "streamable-http" || typeof remote.url !== "string") continue;
    if (remote.url.includes("{")) continue;
    try {
      const url = new URL(remote.url);
      if (url.protocol !== "https:" || url.username || url.password || url.hash) continue;
      return url.toString();
    } catch {
      // Try the next declared remote; malformed untrusted entries are not fatal to search.
    }
  }
  return null;
}

function verificationFor(name: string, endpoint: string | null): Pick<McpRegistrySearchResult, "publisherDomain" | "verification" | "verificationDetail"> {
  const publisherDomain = publisherDomainForMcpServerName(name);
  if (!publisherDomain) {
    return { publisherDomain: null, verification: "unsupported-namespace", verificationDetail: "The registry name is not a reverse-DNS publisher namespace." };
  }
  if (!endpoint) {
    return { publisherDomain, verification: "no-concrete-remote", verificationDetail: "No concrete HTTPS Streamable HTTP remote is declared." };
  }
  const hostname = new URL(endpoint).hostname;
  const verification: McpRegistryEndpointVerification = hostWithinDomain(hostname, publisherDomain) ? "domain-match" : "domain-mismatch";
  return {
    publisherDomain,
    verification,
    verificationDetail: verification === "domain-match"
      ? `The remote host is within publisher domain ${publisherDomain}.`
      : `The remote host ${hostname} is outside publisher domain ${publisherDomain}.`,
  };
}

function normalizeResults(payload: unknown): McpRegistrySearchResults {
  if (!isRecord(payload) || !Array.isArray(payload.servers)) throw new McpRegistryError("registry_response_invalid");
  const results: McpRegistrySearchResult[] = [];
  for (const entry of payload.servers) {
    const server = serverRecord(entry);
    if (!server) continue;
    const name = text(server.name, 200);
    if (!name || !name.includes("/")) continue;
    const endpoint = concreteStreamableRemote(server);
    results.push({
      name,
      title: text(server.title, 160),
      description: text(server.description, 500),
      version: text(server.version, 80),
      endpoint,
      ...verificationFor(name, endpoint),
    });
    if (results.length >= MAX_RESULTS) break;
  }
  const metadata = isRecord(payload.metadata) ? payload.metadata : null;
  return { results, nextCursor: text(metadata?.nextCursor, 500) };
}

export async function searchMcpRegistry(input: {
  query: string;
  cursor?: string | null;
  fetchImpl?: typeof fetch;
}): Promise<McpRegistrySearchResults> {
  const query = input.query.trim();
  if (query.length < 3 || query.length > 100) throw new McpRegistryError("invalid_registry_query", 400);
  const url = new URL(REGISTRY_SERVERS_URL);
  url.searchParams.set("version", "latest");
  url.searchParams.set("limit", String(MAX_RESULTS));
  url.searchParams.set("search", query);
  if (input.cursor) {
    if (input.cursor.length > 500) throw new McpRegistryError("invalid_registry_cursor", 400);
    url.searchParams.set("cursor", input.cursor);
  }
  let response: Response;
  try {
    response = await (input.fetchImpl ?? fetch)(url, {
      headers: { accept: "application/json" },
      // workerd rejects redirect:"error"; "manual" plus explicit 3xx
      // rejection preserves the never-follow boundary in both runtimes.
      redirect: "manual",
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    throw new McpRegistryError("registry_unavailable");
  }
  if (response.type === "opaqueredirect" || response.status === 0 || (response.status >= 300 && response.status < 400) || !response.ok || (response.url && response.url !== url.toString())) {
    await response.body?.cancel().catch(() => undefined);
    throw new McpRegistryError(response.ok || response.status === 0 || (response.status >= 300 && response.status < 400) ? "registry_redirect_rejected" : "registry_unavailable");
  }
  return normalizeResults(await readBoundedJson(response));
}
