import type { Client } from "@modelcontextprotocol/sdk/client/index.js";

/**
 * Sends tools/call without the SDK's output-schema check. Shiba reads only the wrapped `content`, so a remote
 * `structuredContent` mismatch (or a server-supplied regex run against it) must never turn a call that already
 * ran into a local failure that marks the server unhealthy.
 */
export async function callRemoteTool(client: Client, name: string, args: Record<string, unknown>) {
  const { CallToolResultSchema } = await import("@modelcontextprotocol/sdk/types.js");
  return client.request({ method: "tools/call", params: { name, arguments: args } }, CallToolResultSchema);
}
