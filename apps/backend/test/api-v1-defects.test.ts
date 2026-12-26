import { afterEach, describe, expect, it, vi } from "vitest";
import { getAgentByName } from "agents/routing";
import type { Env } from "../src/env.js";
import worker from "../src/index.js";
import { log } from "../src/obs/log.js";
import { reportError } from "../src/observability.js";

vi.mock("@cloudflare/sandbox", () => ({
  Sandbox: class {},
  ContainerProxy: class {},
  proxyToSandbox: vi.fn().mockResolvedValue(null),
  getSandbox: vi.fn(),
}));
vi.mock("agents/routing", () => ({ getAgentByName: vi.fn(), routeAgentRequest: vi.fn().mockResolvedValue(null) }));
vi.mock("../src/agents/opencode-agent.js", () => ({ OpenCodeAgent: class {} }));
vi.mock("../src/agents/orchestrator.js", () => ({ WorkOrchestrator: class {} }));
vi.mock("../src/observability.js", async (original) => ({
  ...(await original<typeof import("../src/observability.js")>()),
  reportError: vi.fn().mockResolvedValue(undefined),
}));

afterEach(() => vi.clearAllMocks());

/** A loopback request with no auth configured reaches the run store as the local dashboard user. */
async function call(path: string, orchestrator: (request: Request) => Promise<Response>) {
  vi.mocked(getAgentByName).mockResolvedValue({ fetch: orchestrator } as never);
  const response = await worker.fetch(new Request(`http://localhost/api/v1${path}`), {} as Env);
  return { status: response.status, body: await response.text() };
}

describe("Effect-owned /api/v1 paths on an unexpected failure", () => {
  it.each([
    ["/threads/r1/runs", "Runs.list > Runs.read"],
    ["/threads/r1/run-state", "Runs.state > Runs.read"],
    ["/threads/r1/messages", "Threads.messages > Threads.read"],
    ["/threads/r1/pr/status", "Pulls.status > Runs.read"],
    ["/events", "Events.list"],
  ])("reports a dropped orchestrator connection on %s, names %s in the log and answers the Worker's 500", async (path, operation) => {
    const line = vi.spyOn(log, "error");
    const dropped = new Error("Network connection lost.");
    expect(await call(path, async () => { throw dropped; })).toEqual({ status: 500, body: JSON.stringify({ error: "Internal error." }) });
    expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.anything(), "worker", dropped);
    expect(line).toHaveBeenCalledWith("api_v1.unexpected_failure", { operation });
    line.mockRestore();
  });

  it("reports a run read that is not JSON", async () => {
    const result = await call("/threads/r1/runs", async () => new Response("<html>upstream</html>", { status: 200 }));
    expect(result).toEqual({ status: 500, body: JSON.stringify({ error: "Internal error." }) });
    expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.anything(), "worker", expect.any(SyntaxError));
  });

  it("still answers an orchestrator 404 itself without reporting it", async () => {
    const result = await call("/threads/r1/runs", async () => Response.json({ error: "Run not found." }, { status: 404 }));
    expect(result).toEqual({ status: 404, body: JSON.stringify({ ok: false, error: "run_not_found" }) });
    expect(reportError).not.toHaveBeenCalled();
  });
});
