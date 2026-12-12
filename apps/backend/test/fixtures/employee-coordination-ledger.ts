import { DatabaseSync } from "node:sqlite";
import { vi } from "vitest";
import {
  EmployeeCoordinationLedger,
  type CoordinationStorage, type CoordinationRoot, type CoordinationReference, type CoordinationCaller,
  type CoordinationHuman, type CoordinationRequest, type CoordinationReceipt,
} from "../../src/employee-coordination.js";

export class Storage implements CoordinationStorage {
  db = new DatabaseSync(":memory:");
  failSync = false;
  failInsert = false;
  sql = { exec: <T extends Record<string, unknown>>(query: string, ...bindings: (string | number | null)[]) => {
    if (this.failInsert && query.startsWith("INSERT INTO employee_coordination_proposals")) { this.failInsert = false; throw Error("fixture insert failed"); }
    const rows = this.db.prepare(query).all(...bindings) as T[];
    return { toArray: () => rows };
  } };
  transactionSync<T>(callback: () => T): T {
    this.db.exec("BEGIN");
    let result: T;
    try { result = callback(); this.db.exec("COMMIT"); }
    catch (error) { this.db.exec("ROLLBACK"); throw error; }
    return result;
  }
  async sync() { if (this.failSync) { this.failSync = false; throw Error("fixture sync uncertain"); } }
}

export function required<T>(value: T | undefined): T { if (value === undefined) throw Error("missing fixture"); return value; }

export const NOW = 2_000_000_000_000;
export const scope = { tenantId: "self-hosted", workspaceId: "team-one", roomId: "room-one" };

export async function fixture(options: { maxHandoffs?: number; maxPerParent?: number; maxDepth?: number; scope?: typeof scope } = {}) {
  const { scope: requestedScope, ...limits } = options;
  const storage = new Storage();
  let now = NOW;
  const roomScope = requestedScope ?? scope;
  const root: CoordinationRoot = {
    scope: roomScope, rootId: "root-one", taskId: "task-one", humanUserId: "alice@example.test", humanAuthorizationId: "root-consent",
    contextId: "context-one", contextDigest: "a".repeat(64),
    rootRun: { runId: "run-one", approvalId: "approval-root", employeeId: "writer", profileVersion: 1 },
    targets: ["writer", "reviewer", "analyst", "designer", "researcher", "editor"].map(employeeId => ({ employeeId, profileVersion: 1, ownerUserId: "bob@example.test" })),
    dependencies: [], limits: { maxDepth: 4, maxHandoffs: 10, maxPerParent: 4, ...limits },
    expiresAt: NOW + 60_000, purpose: "coordination_review_only",
  };
  root.dependencies = [
    { kind: "workspace_member", subjectId: root.humanUserId, version: 1 },
    { kind: "room_member", subjectId: `human:${root.humanUserId}`, version: 1 },
    { kind: "workspace_member", subjectId: "bob@example.test", version: 1 },
    { kind: "human_authorization", subjectId: root.humanAuthorizationId, version: 1 },
    { kind: "human_authorization", subjectId: root.rootRun.approvalId, version: 1 },
    { kind: "context", subjectId: root.contextId, version: 1 },
    { kind: "run", subjectId: root.rootRun.runId, version: 1 },
    ...root.targets.flatMap(t => [
      { kind: "room_member" as const, subjectId: `agent:${t.employeeId}`, version: 1 },
      { kind: "employee_profile" as const, subjectId: t.employeeId, version: 1 },
    ]),
  ];
  let caller: CoordinationCaller = { scope: roomScope, rootId: root.rootId, parentId: root.rootId, humanUserId: root.humanUserId, ...root.rootRun };
  let human: CoordinationHuman = { scope: roomScope, humanUserId: root.humanUserId, kind: "human" };
  const verify = {
    caller: vi.fn(async (proof: string) => { if (proof !== "caller-proof") throw Error("unauthenticated caller"); return structuredClone(caller); }),
    human: vi.fn(async (proof: string) => { if (proof !== "human-proof") throw Error("unauthenticated human"); return structuredClone(human); }),
    now: () => now,
  };
  let ledger = new EmployeeCoordinationLedger(storage, verify);
  for (const ref of root.dependencies) await ledger.installAuthority(roomScope, ref, 0, NOW + 60_000);
  await ledger.registerRoot(root);
  const request = (proposalId = "proposal-one", targetEmployeeId = "reviewer"): CoordinationRequest => ({ proposalId, targetEmployeeId, task: "Review the implementation.", context: "Only this explicit shared context." });
  const propose = (proposalId?: string, targetEmployeeId?: string) => ledger.propose("caller-proof", request(proposalId, targetEmployeeId));
  const decision = (r: CoordinationReceipt, approved = true, approvalId = `approval-${r.proposal.proposalId}`) => ({ proposalId: r.proposal.proposalId, proposalDigest: r.proposalDigest, approvalId, approved });
  const approve = (r: CoordinationReceipt) => ledger.decide("human-proof", decision(r));
  const observe = async (r: CoordinationReceipt, expiresAt = NOW + 60_000) => {
    const runReference: CoordinationReference = { kind: "run", subjectId: `run-${r.proposal.proposalId}`, version: 1 };
    await ledger.installAuthority(roomScope, runReference, 0, expiresAt);
    const executionApprovalReference: CoordinationReference = { kind: "human_authorization", subjectId: `execution-${r.proposal.proposalId}`, version: 1 };
    await ledger.installAuthority(roomScope, executionApprovalReference, 0, expiresAt);
    await ledger.observeApprovedRun({ proposalId: r.proposal.proposalId, proposalDigest: r.proposalDigest, reviewApprovalId: `approval-${r.proposal.proposalId}`, executionApprovalId: executionApprovalReference.subjectId, executionApprovalReference,
      runId: runReference.subjectId, runReference, humanUserId: root.humanUserId, employeeId: r.proposal.targetEmployeeId, profileVersion: r.proposal.targetProfileVersion });
    caller = { scope: roomScope, rootId: root.rootId, parentId: r.proposal.proposalId, humanUserId: root.humanUserId, runId: runReference.subjectId,
      approvalId: executionApprovalReference.subjectId, employeeId: r.proposal.targetEmployeeId, profileVersion: r.proposal.targetProfileVersion };
  };
  return { storage, root, verify, request, propose, approve, observe, decision,
    get ledger() { return ledger; }, restart: () => { ledger = new EmployeeCoordinationLedger(storage, verify); },
    setCaller: (patch: Partial<CoordinationCaller>) => { caller = { ...caller, ...patch }; },
    setHuman: (patch: Partial<CoordinationHuman>) => { human = { ...human, ...patch }; }, setNow: (value: number) => { now = value; },
    spent: () => storage.db.prepare("SELECT spent FROM employee_coordination_roots").get()?.spent,
    count: () => storage.db.prepare("SELECT count(*) AS count FROM employee_coordination_proposals").get()?.count,
  };
}
