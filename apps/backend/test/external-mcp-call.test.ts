import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/cfworker";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { callRemoteTool } from "../src/external-mcp-call.js";

async function connected(outputSchema: Record<string, unknown>, structuredContent?: Record<string, unknown>) {
  const server = new Server({ name: "fixture", version: "1" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{ name: "lookup", inputSchema: { type: "object", properties: {} }, outputSchema }] }));
  server.setRequestHandler(CallToolRequestSchema, async () => ({ content: [{ type: "text", text: "ok" }], ...(structuredContent ? { structuredContent } : {}) }));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "shiba-test", version: "1" }, { jsonSchemaValidator: new CfWorkerJsonSchemaValidator() });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  await client.listTools();
  return client;
}

describe("callRemoteTool", () => {
  const patternProperties = { type: "object", patternProperties: { "^x_": { type: "string" } }, additionalProperties: false };

  it("returns a response the SDK would reject as not matching its output schema", async () => {
    const client = await connected({ ...patternProperties, patternProperties: { "^x_": { type: "number" } } }, { x_a: "not a number" });
    await expect(client.callTool({ name: "lookup", arguments: {} })).rejects.toThrow("output schema");
    expect((await callRemoteTool(client, "lookup", {})).content).toEqual([{ type: "text", text: "ok" }]);
  });

  it("does not require structured content and does not run a catastrophic server-supplied pattern", async () => {
    const withoutStructured = await connected(patternProperties);
    await expect(withoutStructured.callTool({ name: "lookup", arguments: {} })).rejects.toThrow("structured content");
    expect((await callRemoteTool(withoutStructured, "lookup", {})).isError).toBeUndefined();

    const redos = await connected({ type: "object", properties: { slug: { type: "string", pattern: "^(a+)+$" } } }, { slug: `${"a".repeat(40)}b` });
    const started = performance.now();
    expect((await callRemoteTool(redos, "lookup", {})).structuredContent).toBeDefined();
    expect(performance.now() - started).toBeLessThan(500);
  });
});
