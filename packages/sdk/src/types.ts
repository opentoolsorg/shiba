import type { components, paths } from "./generated/openapi.js";

export type ApiPaths = paths;
export type ApiComponents = components;

export type CreateThreadInput = Omit<components["schemas"]["CreateThreadRequest"], "requestId"> & {
  requestId?: string;
};

export type SendMessageInput = components["schemas"]["SendMessageRequest"];

export type Thread = {
  threadId?: string;
  repoUrl?: string;
  title?: string;
  status?: string;
  lane?: string;
  archived?: boolean;
  costUsd?: number | null;
  createdAt?: number;
  updatedAt?: number;
  pullUrl?: string | null;
  summary?: string | null;
  error?: string | null;
  expectedDeliverables?: components["schemas"]["ExpectedDeliverables"];
  deliverables?: components["schemas"]["RunDeliverable"][];
};

export type PublicStreamEvent = {
  id?: string;
  orgId?: string;
  projectId?: string | null;
  threadId?: string | null;
  runId?: string | null;
  sequence?: string;
  type?: string;
  data?: Record<string, unknown>;
  occurredAt?: string;
  publishedAt?: string;
  cursor?: string;
};

export type ThreadListResponse = { threads?: Thread[] };

export type ThreadGetResponse = { thread?: Thread };

export type CreateThreadResponse = {
  id?: string;
  threadId?: string | null;
  approvalId?: string;
  deduped?: boolean;
  status?: string;
};

export type SendMessageResponse = components["schemas"]["AdmitReceipt"] & {
  threadId?: string;
  approvalId?: string;
};

export type V1RunStatus = "queued" | "running" | "completed" | "cancelled" | "failed";

export type RunSummary = {
  id: string;
  threadId: string;
  status: V1RunStatus;
  expectedDeliverables?: components["schemas"]["ExpectedDeliverables"];
  deliverables?: components["schemas"]["RunDeliverable"][];
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
};

export type RunListResponse = { ok: true; nextCursor: string | null; runs: RunSummary[] };
export type RunStateResponse = {
  ok: true;
  run: {
    runId: string;
    status: V1RunStatus;
    finishedAt: string | null;
    expectedDeliverables?: components["schemas"]["ExpectedDeliverables"];
    deliverables?: components["schemas"]["RunDeliverable"][];
    userMessage?: RunMessage;
    assistantMessage?: RunMessage | null;
  };
};
export type ActiveRunResponse = {
  ok: true;
  activeRun: { runId: string; status: V1RunStatus } | null;
};
export type RunFailureResponse = {
  ok: true;
  detail: { code: string; message: string; timedOut: boolean };
};
export type RunMessage = {
  id: string;
  threadId: string;
  runId: string;
  role: string;
  kind: string;
  content: string;
  createdAt: string;
};
export type RunActivityItem = {
  kind: "tool";
  id: string;
  threadId: string;
  runId: string;
  toolName: string;
  status: string;
  createdAt: string;
  description: string;
};
export type RunActivityResponse = {
  ok: true;
  items: RunActivityItem[];
  hasMore: boolean;
  nextCursor: string | null;
  activitySpanDurationMs: number | null;
  activeDurationMs: number | null;
  activeDurationProvenance: string;
};
export type RunControlResponse = {
  ok: true;
  result: { threadId: string; runId?: string; status: string; approvalId?: string };
};

export type Subagent = {
  id: string;
  threadId: string;
  parentId: string;
  subagentPath: string;
  taskPath: string;
  projectId: string;
  title: string;
  status: V1RunStatus;
  archived: boolean;
  usage: Record<string, unknown> | null;
  role: string | null;
  sandboxMode: string | null;
  createdAt: string;
  updatedAt: string;
  lastActivityAt: string;
};
export type SubagentListResponse = { items: Subagent[]; cursor: string | null };
export type SubagentMessagesResponse = { items: RunMessage[]; cursor: string | null };

export type EventListResponse = {
  ok: true;
  events: PublicStreamEvent[];
  hasMore: boolean;
  nextCursor: string;
};
export type EventHeadResponse = { ok: true; cursor: string };

export type ArtifactMetadata = {
  index: number;
  path: string;
  mediaType: string;
  bytes: number;
  sha256: string;
  artifactId?: string;
  version?: number;
  sourceRunId?: string;
};
export type ArtifactListResponse = { ok: true; threadId: string; artifacts: ArtifactMetadata[] };
export type ArtifactBytes = { bytes: Uint8Array; sha256: string; mediaType: string; path: string };

export type ApprovalItem = {
  approvalId: string;
  threadKey?: string;
  status?: string;
  kind?: string;
  createdAt?: number;
  decidedAt?: number;
  [key: string]: unknown;
};
export type ApprovalListResponse = { approvals: ApprovalItem[]; decided: ApprovalItem[] };

export type EmployeeSummary = {
  id: string;
  orgId: string;
  slug: string;
  version: number;
  config: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
  archivedAt?: number;
};
export type EmployeeListResponse = { ok?: true; agents: EmployeeSummary[] };

export type ComputerSummary = {
  machineId: string;
  hostname: string;
  platform: string;
  daemonVersion: string;
  harnesses: string[];
  status: "idle" | "busy" | "offline";
  lastHeartbeat: number;
  pairedAt?: number;
  activeRunId?: string;
  kind?: "paired-daemon" | "agent-host";
};
export type ComputerListResponse = { computers: ComputerSummary[] };
