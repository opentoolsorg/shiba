import { beforeEach, describe, expect, it, vi } from "vitest";
import { COMPUTER_TOOL_NAMES } from "@shiba/shared";
import type { TokenRecord } from "../src/agent-tokens.js";
import type { Env } from "../src/env.js";

const mock = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("../src/platform/do-resolver.js", () => ({
  orchestratorFor: async () => ({ fetch: mock.fetch }),
}));

import { createToolRegistry } from "../src/mcp-gateway.js";
import { registerComputerTools } from "../src/mcp-computer-tools.js";

class FakeD1 {
  prepare() {
    return {
      bind: () => ({
        run: async () => ({ success: true, meta: { changes: 1 } }),
        first: async () => null,
      }),
    };
  }
}

const principal: TokenRecord = {
  principal: "claude-code",
  scopes: ["sandbox:exec"],
  created: 0,
  revoked: false,
};

function setup() {
  const env = {
    AGENT_AUDIT: new FakeD1(),
    CodingOrchestrator: {},
    INTERNAL_SIGNING_KEY: "test-signing-key-with-at-least-32-chars",
  } as unknown as Env;
  const registry = createToolRegistry(env);
  registerComputerTools(registry, env);
  return { registry };
}

const data = (result: { structuredContent?: unknown }) => result.structuredContent as Record<string, unknown>;

beforeEach(() => {
  mock.fetch.mockReset();
});

describe("computer_* MCP tools", () => {
  it("registers the canonical cua-style vocabulary under sandbox:exec", () => {
    const { registry } = setup();
    const tools = registry.tools();
    expect(tools.map((tool) => tool.name)).toEqual([...COMPUTER_TOOL_NAMES]);
    expect(tools.every((tool) => tool.scope === "sandbox:exec")).toBe(true);
    expect(tools.find((tool) => tool.name === "computer_accessibility_tree")?.meta.annotations?.readOnlyHint).toBe(true);
  });

  it("fails closed with a typed unsupported result for target local before dispatch", async () => {
    const { registry } = setup();
    const result = await registry.invoke("computer_click", { runId: "run-1", target: "local", x: 1, y: 2 }, principal);
    expect(result.isError).toBe(true);
    expect(data(result)).toMatchObject({ ok: false, code: "computer_target_unsupported" });
    expect(mock.fetch).not.toHaveBeenCalled();
  });

  it("forwards one typed cloud action without target or shell text", async () => {
    mock.fetch.mockResolvedValue(Response.json({ ok: true, data: { windows: [] } }));
    const { registry } = setup();
    const result = await registry.invoke("computer_list_windows", { runId: "run-1", target: "cloud" }, principal);
    expect(result.isError).toBeUndefined();
    expect(data(result)).toMatchObject({ ok: true, placement: "cloud-sandbox", data: { windows: [] } });
    expect(mock.fetch).toHaveBeenCalledTimes(1);
    const request = mock.fetch.mock.calls.at(0)?.[0] as Request;
    expect(new URL(request.url).pathname).toBe("/api/runs/run-1/screen");
    expect(await request.json()).toEqual({ action: { type: "list_windows" } });
  });

  it("forwards element-token clicks and refuses malformed click input before dispatch", async () => {
    mock.fetch.mockResolvedValue(Response.json({ ok: true, data: { ok: true, x: 10, y: 10 } }));
    const { registry } = setup();
    const result = await registry.invoke(
      "computer_click",
      { runId: "run-1", elementToken: "window:123", clicks: 2, button: "right" },
      principal,
    );
    expect(result.isError).toBeUndefined();
    const request = mock.fetch.mock.calls.at(0)?.[0] as Request;
    expect(await request.json()).toEqual({
      action: { type: "click", elementToken: "window:123", button: "right", clicks: 2 },
    });
    const invalid = await registry.invoke("computer_click", { runId: "run-1", x: 1 }, principal);
    expect(invalid.isError).toBe(true);
    expect(mock.fetch).toHaveBeenCalledTimes(1);
  });

  it("returns screenshot and zoom frames as MCP image content", async () => {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jT1sAAAAASUVORK5CYII=";
    mock.fetch.mockResolvedValue(Response.json({ ok: true, screenshotBase64: png }));
    const { registry } = setup();
    const result = await registry.invoke("computer_zoom", { runId: "run-1" }, principal);
    expect(result.content[0]).toMatchObject({ type: "image", data: png, mimeType: "image/png" });
    expect(data(result)).toMatchObject({ ok: true, placement: "cloud-sandbox" });
  });
});
