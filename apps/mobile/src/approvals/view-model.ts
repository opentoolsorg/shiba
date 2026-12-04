import { describeRoute, isApprovedRoute, storedApprovalInputHash, type PendingApproval } from "@shiba/shared";
import type { ApprovalItem } from "@shiba/sdk";

export type ApprovalSummary = {
  approvalId: string;
  threadKey: string | null;
  kind: string;
  title: string;
  target: string | null;
  lane: string | null;
  createdAt: number | null;
  facts: string[];
  frozenJson: string;
  canDecide: boolean;
  decisionBlockReason: string | null;
  /** Frozen input hash the backend requires on decide (409 without it), computed like the dashboard does. */
  expectedInputHash: string | null;
};

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

const RUN_FROZEN_KEYS = [
  "repoUrl",
  "executionTarget",
  "task",
  "baseBranch",
  "publishPullRequest",
  "reviewAfterPublish",
  "route",
  "harness",
  "authAccount",
  "runtime",
  "targetMachineId",
  "personalExecution",
  "testCommand",
  "expectedDeliverables",
  "forkedFrom",
  "subagentBudget",
  "parentRunId",
  "subagentPath",
  "subagentSandbox",
  "captainId",
  "denId",
  "sandboxProvider",
  "customAgentId",
  "customAgentVersion",
  "employeeToolPolicyVersion",
  "collaborationHandoffId",
  "skillPins",
  "attachments",
  "envNames",
  "envDigest",
  "runSetup",
  "computer",
  "computerDisplay",
  "outputArchive",
  "routineRun",
  "budgetHoldRunId",
] as const;

const KNOWN_KINDS = new Set(["run", "email_send", "email_delete", "pr_merge", "pr_publish", "budget_override"]);
const PAYLOAD_KINDS = new Set(["email_send", "email_delete", "pr_merge", "pr_publish"]);

function frozenRunInput(item: ApprovalItem): Record<string, unknown> {
  const frozen: Record<string, unknown> = {};
  for (const key of RUN_FROZEN_KEYS) {
    if (item[key] !== undefined) frozen[key] = item[key];
  }
  return frozen;
}

function executionTargetFact(value: unknown): string | null {
  const target = record(value);
  if (!target) return null;
  if (target.kind === "repository") {
    return `Target: repository ${text(target.repoUrl) ?? "unknown"} · branch ${text(target.baseBranch) ?? "unknown"}`;
  }
  if (target.kind === "artifact-workspace") {
    const name = text(target.workspaceName) ?? text(target.workspaceId) ?? "ephemeral workspace";
    return `Target: artifact workspace ${name}`;
  }
  if (target.kind === "connected-app") {
    return `Target: connected app ${text(target.connectionId) ?? "unknown"} · action ${text(target.action) ?? "unknown"}`;
  }
  return null;
}

function containsKey(value: unknown, key: string): boolean {
  if (Array.isArray(value)) return value.some((item) => containsKey(item, key));
  const row = record(value);
  return row !== null && Object.entries(row).some(([name, nested]) => name === key || containsKey(nested, key));
}

function omitKey(value: unknown, key: string): unknown {
  if (Array.isArray(value)) return value.map((item) => omitKey(item, key));
  const row = record(value);
  if (!row) return value;
  return Object.fromEntries(Object.entries(row).filter(([name]) => name !== key).map(([name, nested]) => [name, omitKey(nested, key)]));
}

function approvalFacts(item: ApprovalItem): string[] {
  const facts: string[] = [];
  const targetFact = executionTargetFact(item.executionTarget);
  if (targetFact) facts.push(targetFact);
  if (text(item.baseBranch)) facts.push(`Base branch: ${text(item.baseBranch)}`);
  if (item.publishPullRequest === true) facts.push("Pull request requested after the run; publication still needs separate approval.");
  if (item.reviewAfterPublish === true) facts.push("Read-only PR review is included after publication.");
  if (isApprovedRoute(item.route)) facts.push(`Model route: ${describeRoute(item.route)}`);
  else if (text(item.harness)) facts.push(`Legacy harness: ${text(item.harness)}`);
  if (text(item.authAccount)) facts.push(`Subscription account: ${text(item.authAccount)}`);
  if (text(item.runtime)) facts.push(`Runtime: ${text(item.runtime)}${text(item.targetMachineId) ? ` · machine ${text(item.targetMachineId)}` : ""}`);
  if (strings(item.testCommand).length) facts.push(`Tests: ${strings(item.testCommand).join(" ")}`);
  if (strings(item.expectedDeliverables).length) facts.push(`Required deliverables: ${strings(item.expectedDeliverables).join(", ")}`);
  if (strings(item.envNames).length) facts.push(`Env names only: ${strings(item.envNames).join(", ")}`);
  if (item.runSetup === true) facts.push("Setup: runs .shiba/setup.json initialize.");
  if (item.computer === true) facts.push(`Uses a cloud computer${text(item.computerDisplay) ? ` at ${text(item.computerDisplay)}` : ""}.`);
  const fork = record(item.forkedFrom);
  if (fork && text(fork.runId) && text(fork.checkpointRef)) facts.push(`Fork: ${text(fork.runId)} at ${text(fork.checkpointRef)}`);
  const attachments = Array.isArray(item.attachments) ? item.attachments : [];
  const attachmentFacts = attachments.flatMap((attachment) => {
    const row = record(attachment);
    const name = row ? text(row.name) : null;
    const sha256 = row ? text(row.sha256) : null;
    const size = row && typeof row.size === "number" ? row.size : null;
    return name && sha256 && size !== null ? [`${name} · ${size} bytes · sha256 ${sha256}`] : [];
  });
  if (attachmentFacts.length) facts.push(`Attachments: ${attachmentFacts.join("; ")}`);
  return facts;
}

/** Project the exact frozen input an approver must review, while never reintroducing sealed environment ciphertext. */
export function approvalSummary(item: ApprovalItem): ApprovalSummary {
  const threadKey = text(item.threadKey);
  const kind = text(item.kind) ?? "run";
  const target = text(item.repoUrl);
  const runtime = text(item.runtime);
  const harness = isApprovedRoute(item.route) ? item.route.harness : text(item.harness);
  const knownKind = KNOWN_KINDS.has(kind);
  const payloadRequired = PAYLOAD_KINDS.has(kind);
  const hasPayload = item.payload !== undefined;
  let decisionBlockReason: string | null = null;
  if (!knownKind) decisionBlockReason = `Approval kind ${kind} is not recognized by this mobile scaffold.`;
  else if (payloadRequired && !hasPayload) decisionBlockReason = "The frozen payload required to review this approval is missing.";
  else if (!threadKey) decisionBlockReason = "This approval has no owning thread key.";
  const rawFrozen = hasPayload && knownKind ? item.payload : frozenRunInput(item);
  const hasSealedEnv = containsKey(rawFrozen, "envSealed");
  if (hasSealedEnv) decisionBlockReason = "The frozen input still contains sealed environment material; use the dashboard for this decision.";
  const frozen = hasSealedEnv ? omitKey(rawFrozen, "envSealed") : rawFrozen;
  return {
    approvalId: item.approvalId,
    threadKey,
    kind,
    title: text(item.task) ?? `${kind} approval ${item.approvalId}`,
    target,
    lane: [runtime, harness].filter(Boolean).join(" · ") || null,
    createdAt: typeof item.createdAt === "number" ? item.createdAt : null,
    facts: approvalFacts(item),
    frozenJson: JSON.stringify(frozen, null, 2),
    canDecide: threadKey !== null && !hasSealedEnv && decisionBlockReason === null,
    decisionBlockReason,
    expectedInputHash: knownKind ? approvalInputHash(item) : null,
  };
}

function approvalInputHash(item: ApprovalItem): string | null {
  try {
    return storedApprovalInputHash(item as unknown as PendingApproval);
  } catch {
    return null;
  }
}
