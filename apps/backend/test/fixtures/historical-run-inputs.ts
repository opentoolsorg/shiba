import type { PendingApproval } from "@shiba/shared";

const base: PendingApproval = {
  threadKey: "web:user:abc", approvalId: "approval-1", repoUrl: "https://github.com/o/r",
  task: "ship it", baseBranch: "trunk", publishPullRequest: false, status: "pending", createdAt: 1,
};
const attachments = [{ name: "brief.md", sha256: "a".repeat(64), size: 42 }];
const full: PendingApproval = {
  ...base,
  draftTaskId: "draft_00000000-0000-4000-8000-000000000000", draftTaskVersion: 2,
  onboardingSourceSnapshot: { sources: [] },
  executionTarget: { kind: "repository", repoUrl: base.repoUrl, baseBranch: "trunk" },
  outputArchive: {
    version: 1, maxBytes: 8388608, maxEvents: 8192, sourceMaxBytes: 4194304, sourceMaxFrames: 4096,
    roomMaxBytes: 16777216, roomMaxArchives: 2, ownerMaxBytes: 33554432, ownerMaxArchives: 4,
    audience: "original-native-owner", ownerAccountId: "owner", expiresAt: 86400000,
  },
  routineRun: { automationId: "nightly", test: true, dryRun: true },
  publishPullRequest: true, reviewAfterPublish: true,
  route: { purpose: "coding", connectionId: null, modelId: "openai/gpt-5", harness: "codex", policyVersion: 1 },
  authAccount: "acct-1", runtime: "local", targetMachineId: "m1",
  personalExecution: {
    version: 1, grantId: `plex_${"1".repeat(32)}`, grantVersion: 1, ownerAccountId: "owner",
    actorId: "owner@example.test", workspaceId: `ws_${"2".repeat(24)}`, membershipVersion: 1,
    machineId: "m1", machineRevision: 1, harness: "codex", billingMode: "native-subscription",
    accountFingerprint: "3".repeat(64), authVersion: "4".repeat(64), codingModel: "openai/gpt-5",
    repoUrl: base.repoUrl, expiresAt: 86400000, allowedPhases: ["local_repository_task"],
  },
  testCommand: ["npm", "test"], expectedDeliverables: ["report.md"], verifierKind: "repository_evidence",
  forkedFrom: { runId: "r0", checkpointRef: "refs/shiba/checkpoints/s0/1" },
  parentRunId: "r0", subagentPath: "1", subagentSandbox: "fresh", captainId: "den-1", role: "reviewer",
  sandboxProvider: "cloudflare", customAgentId: "profile-1", customAgentVersion: 2,
  employeeToolPolicyVersion: 3, collaborationHandoffId: "handoff-1",
  envNames: ["APP_MODE"], envDigest: "b".repeat(64), runSetup: true, computer: true, computerDisplay: "1280x800",
  skillPins: [{ skillId: `skill-${"c".repeat(24)}`, version: 1, name: "Security" }], attachments,
};

export const historicalInputs = [
  {
    name: "empty test command", approval: { ...base, testCommand: [] },
    frozenHash: "823d648c003ef0d2ca43ed7e7e8354f68d1e2877f7f248ea7088754905d5f8ea",
    runHash: "823d648c003ef0d2ca43ed7e7e8354f68d1e2877f7f248ea7088754905d5f8ea",
  },
  {
    name: "attachment", approval: { ...base, attachments, verifierKind: "repository_evidence" },
    frozenHash: "823d648c003ef0d2ca43ed7e7e8354f68d1e2877f7f248ea7088754905d5f8ea",
    runHash: "62b8df349d78773bd280e1d9c046dcb59ab5eb44033c2a5e9baf85e132306f55",
  },
  {
    name: "default branch", approval: { ...base, baseBranch: undefined },
    frozenHash: "e477fccd892eb517c5c23ae5df39cf42e97f1d0e9f0b008fcb0c9afda178730c",
    runHash: "e477fccd892eb517c5c23ae5df39cf42e97f1d0e9f0b008fcb0c9afda178730c",
  },
  {
    name: "fully populated", approval: full,
    frozenHash: "eee5f13ce483211ab6f6a9004bf8cf5bed266487663b0f3899e1f9c4835fd6fa",
    runHash: "eb8ea21a188ce757fb49e1c26aedef5c7d755d1cc1012ae5c362c0524a71ddc3",
  },
] satisfies { name: string; approval: PendingApproval; frozenHash: string; runHash: string }[];
