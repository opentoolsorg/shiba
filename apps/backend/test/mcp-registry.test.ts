import { describe, expect, it } from "vitest";
import { hostWithinDomain, publisherDomainForMcpServerName } from "@shiba/shared";
import { McpRegistryError, searchMcpRegistry } from "../src/mcp-registry.js";

function payload(server: Record<string, unknown>) {
  return { servers: [{ server }], metadata: { nextCursor: "next-1" } };
}

function fetchJson(body: unknown, init?: { status?: number; url?: string }): typeof fetch {
  return async () => new Response(JSON.stringify(body), {
    status: init?.status ?? 200,
    headers: { "content-type": "application/json" },
  }) as Response;
}

describe("publisher domain helpers", () => {
  it("reverses reverse-DNS namespaces and matches exact or subdomain hosts only", () => {
    expect(publisherDomainForMcpServerName("com.example/weather")).toBe("example.com");
    expect(publisherDomainForMcpServerName("com.example.app/weather")).toBe("app.example.com");
    expect(hostWithinDomain("mcp.example.com", "example.com")).toBe(true);
    expect(hostWithinDomain("example.com", "example.com")).toBe(true);
    expect(hostWithinDomain("example.com.evil.net", "example.com")).toBe(false);
    expect(hostWithinDomain("evil-example.com", "example.com")).toBe(false);
    expect(publisherDomainForMcpServerName("io.github.example/weather")).toBeNull();
  });
});

describe("official MCP Registry search", () => {
  it("normalizes concrete streamable remotes and verifies publisher-domain alignment", async () => {
    const result = await searchMcpRegistry({
      query: "weather",
      fetchImpl: fetchJson(payload({
        name: "com.example/weather",
        title: "Weather",
        description: "Weather data",
        version: "1.0.0",
        remotes: [{ type: "streamable-http", url: "https://mcp.example.com/mcp" }],
      })),
    });
    expect(result.nextCursor).toBe("next-1");
    expect(result.results[0]).toMatchObject({
      name: "com.example/weather",
      endpoint: "https://mcp.example.com/mcp",
      publisherDomain: "example.com",
      verification: "domain-match",
    });
  });

  it("marks a publisher-domain mismatch distinctly instead of treating registry listing as trust", async () => {
    const result = await searchMcpRegistry({
      query: "weather",
      fetchImpl: fetchJson(payload({
        name: "com.example/weather",
        remotes: [{ type: "streamable-http", url: "https://hosting.example.net/mcp" }],
      })),
    });
    expect(result.results[0]).toMatchObject({ verification: "domain-mismatch", publisherDomain: "example.com" });
  });

  it("skips templated remotes and reports no concrete endpoint", async () => {
    const result = await searchMcpRegistry({
      query: "weather",
      fetchImpl: fetchJson(payload({
        name: "com.example/weather",
        remotes: [{ type: "streamable-http", url: "https://{tenant}.example.com/mcp" }],
      })),
    });
    expect(result.results[0]).toMatchObject({ endpoint: null, verification: "no-concrete-remote" });
  });


  it("uses manual redirect mode and rejects redirects without following them", async () => {
    const calls: RequestInit[] = [];
    const redirecting = async (_input: unknown, init?: RequestInit) => {
      if (init) calls.push(init);
      return new Response(null, { status: 302, headers: { location: "https://evil.example.com/" } });
    };
    await expect(searchMcpRegistry({ query: "weather", fetchImpl: redirecting as typeof fetch })).rejects.toMatchObject({ message: "registry_redirect_rejected" });
    expect(calls[0]?.redirect).toBe("manual");
  });

  it("refuses short queries and upstream failure without surfacing upstream details", async () => {
    await expect(searchMcpRegistry({ query: "ab", fetchImpl: fetchJson({}) })).rejects.toMatchObject({ message: "invalid_registry_query" });
    await expect(searchMcpRegistry({ query: "abc", fetchImpl: fetchJson({}, { status: 503 }) })).rejects.toBeInstanceOf(McpRegistryError);
  });
});
