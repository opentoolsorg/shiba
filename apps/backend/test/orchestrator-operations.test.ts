import { describe, expect, it, vi } from "vitest";
import {
  handleOrchestratorOperation,
  operationCatalog,
  operationForMcpTool,
  operationRequestPath,
  ORCHESTRATOR_OPERATIONS,
  RUN_LIST_HARD_LIMIT,
  type OrchestratorOperationHost,
} from "../src/agents/orchestrator-operations.js";

function host() {
  return {
    queueRun: vi.fn(async () => Response.json({ operation: "queue" })),
    listRuns: vi.fn(async () => Response.json({ operation: "list" })),
    clearRuns: vi.fn(async () => Response.json({ operation: "clear" })),
    readRun: vi.fn(async () => Response.json({ operation: "read" })),
    cancelRun: vi.fn(async () => Response.json({ operation: "cancel" })),
    archiveRun: vi.fn(async () => Response.json({ operation: "archive" })),
    listApprovals: vi.fn(async () => Response.json({ operation: "approvals" })),
    resolveApproval: vi.fn(async () => Response.json({ operation: "resolve" })),
  } satisfies OrchestratorOperationHost;
}

describe("orchestrator operation layer", () => {
  it("declares level, effect, callers, and one bounded ceiling for every operation", () => {
    expect(ORCHESTRATOR_OPERATIONS.length).toBeGreaterThanOrEqual(8);
    for (const operation of ORCHESTRATOR_OPERATIONS) {
      expect(operation.level).toMatch(/^(read|operator|human-approval)$/);
      expect(operation.effect).toBeTruthy();
      expect(operation.callers.length).toBeGreaterThan(0);
      expect(Object.keys(operation.ceiling).length).toBeGreaterThan(0);
      expect(operation.http.path).toMatch(/^\/api\//);
    }
    expect(operationForMcpTool("approve_run")).toBeUndefined();
    expect(operationCatalog().find((operation) => operation.id === "approval.resolve")?.mcp).toBeUndefined();
    for (const operation of ORCHESTRATOR_OPERATIONS.filter((item) => item.mcp)) {
      expect(operation.callers).toContain("agent-tool");
    }
  });

  it("selects same-path operations by method instead of hiding registry clear behind list", async () => {
    const operations = host();
    const list = await handleOrchestratorOperation(
      new Request("https://internal/api/runs"), new URL("https://internal/api/runs"), null, { signed: true }, operations,
    );
    expect(await list?.json()).toEqual({ operation: "list" });
    const clear = await handleOrchestratorOperation(
      new Request("https://internal/api/runs", { method: "DELETE" }), new URL("https://internal/api/runs"), null, { signed: true }, operations,
    );
    expect(await clear?.json()).toEqual({ operation: "clear" });
    expect(operations.listRuns).toHaveBeenCalledTimes(1);
    expect(operations.clearRuns).toHaveBeenCalledTimes(1);
  });

  it("dispatches path parameters once and leaves unknown operation paths to their existing owners", async () => {
    const operations = host();
    const response = await handleOrchestratorOperation(
      new Request("https://internal/api/runs/run%201/archive", { method: "POST" }),
      new URL("https://internal/api/runs/run%201/archive"), null, { signed: true }, operations,
    );
    expect(await response?.json()).toEqual({ operation: "archive" });
    expect(operations.archiveRun).toHaveBeenCalledWith("run 1", null);
    const unmatched = await handleOrchestratorOperation(
      new Request("https://internal/api/runs/run-1/screen", { method: "POST" }),
      new URL("https://internal/api/runs/run-1/screen"), null, { signed: true }, operations,
    );
    expect(unmatched).toBeNull();
    for (const malformed of ["https://internal/api/runs/", "https://internal/api//runs"]) {
      expect(await handleOrchestratorOperation(
        new Request(malformed, { method: "DELETE" }), new URL(malformed), null, { signed: true }, operations,
      )).toBeNull();
    }
    expect(operations.clearRuns).not.toHaveBeenCalled();
  });

  it("builds MCP paths from the same operation definitions with the list hard ceiling", () => {
    const list = ORCHESTRATOR_OPERATIONS.find((operation) => operation.id === "run.list");
    const read = ORCHESTRATOR_OPERATIONS.find((operation) => operation.id === "run.read");
    if (!list || !read) throw new Error("missing run operation definitions");
    expect(operationRequestPath(list, { limit: 10_000 })).toBe(`/api/runs?limit=${RUN_LIST_HARD_LIMIT}`);
    expect(operationRequestPath(read, { runId: "run 1" })).toBe("/api/runs/run%201");
  });
});
