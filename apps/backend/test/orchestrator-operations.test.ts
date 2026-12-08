import { describe, expect, it, vi } from "vitest";
import { LOCAL_INTAKE_HEADER } from "@shiba/shared";
import {
  handleOrchestratorOperation,
  operationCatalog,
  operationForMcpTool,
  operationRequestPath,
  ORCHESTRATOR_OPERATIONS,
  readOrchestratorApproval,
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
    listApprovals: vi.fn(async (_principal: string | null) => Response.json({ operation: "approvals" })),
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

  it("reads one approval by id from the pending arm or the decided arm of the principal's listing", async () => {
    const operations = host();
    operations.listApprovals = vi.fn(async (_principal: string | null) => Response.json({
      approvals: [{ approvalId: "ap_pending", task: "pending work", status: "pending" }],
      decided: [{ approvalId: "ap_decided", task: "decided work", status: "approved" }],
    }));
    const pending = await handleOrchestratorOperation(
      new Request("https://internal/api/approvals/ap_pending"), new URL("https://internal/api/approvals/ap_pending"), "agent:a", { signed: true }, operations,
    );
    expect(pending?.status).toBe(200);
    expect(await pending?.json()).toEqual({ approval: { approvalId: "ap_pending", task: "pending work", status: "pending" } });
    const decided = await handleOrchestratorOperation(
      new Request("https://internal/api/approvals/ap_decided"), new URL("https://internal/api/approvals/ap_decided"), "agent:a", { signed: true }, operations,
    );
    expect(decided?.status).toBe(200);
    expect(await decided?.json()).toEqual({ approval: { approvalId: "ap_decided", task: "decided work", status: "approved" } });
  });

  it("answers 404 for an absent id and 409 when one id matches more than one record", async () => {
    const operations = host();
    operations.listApprovals = vi.fn(async (_principal: string | null) => Response.json({
      approvals: [{ approvalId: "ap_dup", task: "first" }],
      decided: [{ approvalId: "ap_dup", task: "second", status: "rejected" }],
    }));
    const absent = await handleOrchestratorOperation(
      new Request("https://internal/api/approvals/ap_missing"), new URL("https://internal/api/approvals/ap_missing"), null, { signed: true }, operations,
    );
    expect(absent?.status).toBe(404);
    const duplicate = await handleOrchestratorOperation(
      new Request("https://internal/api/approvals/ap_dup"), new URL("https://internal/api/approvals/ap_dup"), null, { signed: true }, operations,
    );
    expect(duplicate?.status).toBe(409);
  });

  it("rejects a malformed percent-encoded approval id before reading the listing", async () => {
    const operations = host();
    const response = await handleOrchestratorOperation(
      new Request("https://internal/api/approvals/%E0%A4%A"), new URL("https://internal/api/approvals/%E0%A4%A"), null, { signed: true }, operations,
    );
    expect(response?.status).toBe(400);
    expect(operations.listApprovals).not.toHaveBeenCalled();
  });

  it("passes a failed listing response through unchanged", async () => {
    const operations = host();
    operations.listApprovals = vi.fn(async (_principal: string | null) => Response.json({ error: "Store unavailable." }, { status: 503 }));
    const response = await handleOrchestratorOperation(
      new Request("https://internal/api/approvals/ap_1"), new URL("https://internal/api/approvals/ap_1"), null, { signed: true }, operations,
    );
    expect(response?.status).toBe(503);
    expect(await response?.json()).toEqual({ error: "Store unavailable." });
  });

  it("forwards the principal so one principal cannot read another principal's approval", async () => {
    const operations = host();
    operations.listApprovals = vi.fn(async (principal: string | null) => Response.json({
      approvals: principal === "agent:owner" ? [{ approvalId: "ap_owner", task: "owner only" }] : [],
    }));
    const url = new URL("https://internal/api/approvals/ap_owner");
    const other = await handleOrchestratorOperation(new Request(url), url, "agent:other", { signed: true }, operations);
    expect(other?.status).toBe(404);
    expect(operations.listApprovals).toHaveBeenLastCalledWith("agent:other");
    const owner = await handleOrchestratorOperation(new Request(url), url, "agent:owner", { signed: true }, operations);
    expect(owner?.status).toBe(200);
    expect(operations.listApprovals).toHaveBeenLastCalledWith("agent:owner");
  });

  it("maps the approval read to found, missing, or unavailable without trusting a mismatched body", async () => {
    const orchestrator = (response: () => Response) => ({ fetch: vi.fn(async () => response()) });
    const found = orchestrator(() => Response.json({ approval: { approvalId: "ap_1", task: "work" } }));
    expect(await readOrchestratorApproval(found, "ap_1")).toEqual({ status: "found", approval: { approvalId: "ap_1", task: "work" } });
    expect(await readOrchestratorApproval(orchestrator(() => new Response(null, { status: 404 })), "ap_1")).toEqual({ status: "missing" });
    expect(await readOrchestratorApproval(orchestrator(() => Response.json({ approval: { approvalId: "ap_other" } })), "ap_1"))
      .toEqual({ status: "unavailable", httpStatus: 200 });
    expect(await readOrchestratorApproval(orchestrator(() => new Response("oops", { status: 503 })), "ap_1"))
      .toEqual({ status: "unavailable", httpStatus: 503 });
  });

  it("applies prepare to the built request before it is fetched and sends the surface headers", async () => {
    const seen: Array<{ url: string; marker: string | null; signed: string | null }> = [];
    const orchestrator = {
      fetch: vi.fn(async (request: Request) => {
        seen.push({ url: request.url, marker: request.headers.get(LOCAL_INTAKE_HEADER), signed: request.headers.get("X-Signed") });
        return Response.json({ approval: { approvalId: "ap_a/b", task: "encoded" } });
      }),
    };
    const prepare = vi.fn(async (request: Request) => {
      await Promise.resolve();
      request.headers.set("X-Signed", "yes");
    });
    const result = await readOrchestratorApproval(orchestrator, "ap_a/b", { headers: { [LOCAL_INTAKE_HEADER]: "dashboard" }, prepare });
    expect(result.status).toBe("found");
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(orchestrator.fetch.mock.invocationCallOrder[0]).toBeGreaterThan(prepare.mock.invocationCallOrder[0]!);
    expect(seen).toEqual([{ url: "https://internal/api/approvals/ap_a%2Fb", marker: "dashboard", signed: "yes" }]);
  });
});
