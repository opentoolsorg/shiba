import type { ApprovalItem } from "@shiba/sdk";
import { storedApprovalInputHash, type PendingApproval } from "@shiba/shared";
import { describe, expect, it } from "vitest";
import { approvalSummary } from "../src/approvals/view-model";

describe("approval summaries", () => {
  it("shows frozen run authority facts without sealed environment ciphertext", () => {
    const item = {
      approvalId: "apv_1",
      threadKey: "thread-1",
      kind: "run",
      task: "Fix the flaky approval test",
      repoUrl: "https://github.com/opentoolsorg/shiba",
      baseBranch: "main",
      runtime: "local",
      targetMachineId: "machine-1",
      route: { purpose: "coding", connectionId: null, modelId: "openai/gpt-5", harness: "codex", policyVersion: 0, reasoningEffort: "high" },
      testCommand: ["pnpm", "test"],
      expectedDeliverables: ["out/fix.md"],
      envNames: ["DATABASE_URL"],
      envSealed: "do-not-render-sealed-env",
      createdAt: 123,
    } as ApprovalItem;
    const summary = approvalSummary(item);
    expect(summary).toMatchObject({ approvalId: "apv_1", threadKey: "thread-1", kind: "run", canDecide: true });
    expect(summary.facts.join("\n")).toContain("codex · openai/gpt-5 · effort high");
    expect(summary.facts.join("\n")).toContain("Tests: pnpm test");
    expect(summary.frozenJson).toContain('"expectedDeliverables"');
    expect(summary.frozenJson).toContain('"DATABASE_URL"');
    expect(summary.frozenJson).not.toContain("do-not-render-sealed-env");
    expect(summary.frozenJson).not.toContain("envSealed");
  });

  it("carries the stored frozen input hash the backend requires on decide", () => {
    const item = {
      approvalId: "apv_hash",
      threadKey: "thread-1",
      kind: "email_send",
      task: "Send invoice reply",
      payload: { to_addr: "person@example.com", subject: "Invoice", body_text: "Exact body" },
    } as ApprovalItem;
    const expected = storedApprovalInputHash(item as unknown as PendingApproval);
    expect(expected).toMatch(/^[a-f0-9]{64}$/);
    expect(approvalSummary(item).expectedInputHash).toBe(expected);
  });

  it("renders the exact frozen email payload required for informed approval", () => {
    const summary = approvalSummary({
      approvalId: "apv_email",
      threadKey: "thread-1",
      kind: "email_send",
      task: "Send invoice reply",
      payload: { to_addr: "person@example.com", subject: "Invoice", body_text: "Exact body" },
    } as ApprovalItem);
    expect(summary.canDecide).toBe(true);
    expect(summary.frozenJson).toContain("person@example.com");
    expect(summary.frozenJson).toContain("Exact body");
  });

  it("fails closed when the owning thread or required frozen payload is absent", () => {
    expect(approvalSummary({ approvalId: "apv_2", kind: "run", task: "Ship" } as ApprovalItem).canDecide).toBe(false);
    const missingPayload = approvalSummary({ approvalId: "apv_3", threadKey: "t", kind: "pr_publish", task: "Publish" } as ApprovalItem);
    expect(missingPayload.canDecide).toBe(false);
    expect(missingPayload.decisionBlockReason).toMatch(/payload/);
  });

  it("fails closed for an unknown future approval kind instead of guessing", () => {
    const summary = approvalSummary({ approvalId: "apv_4", threadKey: "t", kind: "future_effect", payload: {} } as ApprovalItem);
    expect(summary.canDecide).toBe(false);
    expect(summary.decisionBlockReason).toMatch(/not recognized/);
  });
  it("fails closed rather than rendering nested sealed environment ciphertext", () => {
    const summary = approvalSummary({
      approvalId: "apv_secret",
      threadKey: "t",
      kind: "run",
      task: "Run",
      payload: { nested: { envSealed: "ciphertext" }, task: "Run" },
    } as ApprovalItem);
    expect(summary.canDecide).toBe(false);
    expect(summary.frozenJson).not.toContain("ciphertext");
    expect(summary.decisionBlockReason).toMatch(/dashboard/);
  });

});
