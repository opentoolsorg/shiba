import { z } from "zod";
import { RESPONSE_STYLE_PRESETS } from "./workspace-behaviour.js";

/** Provider-independent employee runtime wire contracts. */

export const EMPLOYEE_RUNTIME_MESSAGE_MAX_LENGTH = 12000;
export const EMPLOYEE_RUNTIME_SUMMARY_TRIGGER_MESSAGES = 36;

export const EMPLOYEE_RUNTIME_MODES = ["chat", "work"] as const;
export type EmployeeRuntimeMode = (typeof EMPLOYEE_RUNTIME_MODES)[number];

export const employeeRuntimeProfileSchema = z.object({
  orgId: z.string().trim().min(1).max(128),
  employeeId: z.string().trim().min(1).max(128),
  employeeVersion: z.number().int().positive(),
  name: z.string().trim().min(1).max(120),
  role: z.string().trim().max(120).optional(),
  instructions: z.string().max(32000).default(""),
  model: z.string().trim().max(200).optional(),
  /** Employee-level response style override; unset follows the workspace preset. */
  responseStyle: z.enum(RESPONSE_STYLE_PRESETS).optional(),
});
export type EmployeeRuntimeProfile = z.infer<typeof employeeRuntimeProfileSchema>;

export const employeeRuntimeChatRequestSchema = z.object({
  conversationId: z.string().trim().min(1).max(128).default("default"),
  message: z.string().trim().min(1).max(EMPLOYEE_RUNTIME_MESSAGE_MAX_LENGTH),
  mode: z.enum(EMPLOYEE_RUNTIME_MODES).default("chat"),
  inferenceOnly: z.literal(true).optional(),
});
export type EmployeeRuntimeChatRequest = z.infer<typeof employeeRuntimeChatRequestSchema>;

export const employeeRuntimeStreamResumeSchema = z.object({
  conversationId: z.string().trim().min(1).max(128).default("default"),
  executionId: z.string().trim().min(1).max(128),
  afterSeq: z.number().int().nonnegative().default(0),
}).strict();
export type EmployeeRuntimeStreamResumeRequest = z.infer<typeof employeeRuntimeStreamResumeSchema>;

export const employeeRuntimeConversationRequestSchema = z.object({
  conversationId: z.string().trim().min(1).max(128).default("default"),
});
export type EmployeeRuntimeConversationRequest = z.infer<typeof employeeRuntimeConversationRequestSchema>;

export const employeeRuntimeRecoveryRequestSchema = z.object({
  conversationId: z.string().trim().min(1).max(128).optional(),
}).strict();
export type EmployeeRuntimeRecoveryRequest = z.infer<typeof employeeRuntimeRecoveryRequestSchema>;

export const employeeRuntimeMemoryWriteSchema = z.object({
  conversationId: z.string().trim().min(1).max(128).optional(),
  scope: z.enum(["personal", "employee", "team", "thread"]).default("employee"),
  kind: z.enum(["fact", "preference", "summary", "skill"]).default("fact"),
  content: z.string().trim().min(1).max(8000),
  topic: z.string().trim().min(1).max(80).optional(),
  essential: z.boolean().default(false),
});
export type EmployeeRuntimeMemoryWrite = z.infer<typeof employeeRuntimeMemoryWriteSchema>;

export const employeeRuntimeMemoryUpdateSchema = z.object({
  memoryId: z.string().trim().min(1).max(128),
  conversationId: z.string().trim().min(1).max(128).optional(),
  content: z.string().trim().min(1).max(8000).optional(),
  topic: z.string().trim().min(1).max(80).optional(),
  essential: z.boolean().optional(),
}).refine((value) => value.content !== undefined || value.topic !== undefined || value.essential !== undefined, { message: "content, topic, or essential is required" });
export type EmployeeRuntimeMemoryUpdateRequest = z.infer<typeof employeeRuntimeMemoryUpdateSchema>;

export const employeeRuntimeMemoryDeleteSchema = z.object({
  memoryId: z.string().trim().min(1).max(128),
  conversationId: z.string().trim().min(1).max(128).optional(),
});
export type EmployeeRuntimeMemoryDeleteRequest = z.infer<typeof employeeRuntimeMemoryDeleteSchema>;

/** One-way promotion of an actor-private thread memory into employee/workspace scope. */
export const employeeRuntimeMemoryPromoteSchema = z.object({
  memoryId: z.string().trim().min(1).max(128),
  conversationId: z.string().trim().min(1).max(128),
}).strict();
export type EmployeeRuntimeMemoryPromoteRequest = z.infer<typeof employeeRuntimeMemoryPromoteSchema>;

export const employeeRuntimeMemoryUndoSchema = z.object({
  conversationId: z.string().trim().min(1).max(128).default("default"),
}).strict();
export type EmployeeRuntimeMemoryUndoRequest = z.infer<typeof employeeRuntimeMemoryUndoSchema>;


export const EMPLOYEE_RUNTIME_ROUTINE_MIN_INTERVAL_SECONDS = 300;
export const EMPLOYEE_RUNTIME_ROUTINE_MAX_INTERVAL_SECONDS = 7 * 24 * 60 * 60;
export const EMPLOYEE_RUNTIME_ROUTINE_MAX_PER_EMPLOYEE = 5;

export const employeeRuntimeRoutineWriteSchema = z.object({
  conversationId: z.string().trim().min(1).max(128).default("default"),
  name: z.string().trim().min(1).max(100),
  prompt: z.string().trim().min(1).max(4000),
  intervalSeconds: z.number().int().min(EMPLOYEE_RUNTIME_ROUTINE_MIN_INTERVAL_SECONDS).max(EMPLOYEE_RUNTIME_ROUTINE_MAX_INTERVAL_SECONDS),
}).strict();
export type EmployeeRuntimeRoutineWrite = z.infer<typeof employeeRuntimeRoutineWriteSchema>;

export const employeeRuntimeRoutineDeleteSchema = z.object({
  conversationId: z.string().trim().min(1).max(128).default("default"),
  routineId: z.string().trim().min(1).max(128),
}).strict();
export type EmployeeRuntimeRoutineDeleteRequest = z.infer<typeof employeeRuntimeRoutineDeleteSchema>;

export interface EmployeeRuntimeRoutine {
  id: string;
  conversationId: string;
  name: string;
  prompt: string;
  intervalSeconds: number;
  nextRunAt: number;
  createdAt: number;
}

export const employeeRuntimeCancelSchema = z.object({
  executionId: z.string().trim().min(1).max(128),
  conversationId: z.string().trim().min(1).max(128).default("default"),
});
export type EmployeeRuntimeCancelRequest = z.infer<typeof employeeRuntimeCancelSchema>;

export interface EmployeeRuntimeMessage {
  id: string;
  conversationId: string;
  role: "user" | "assistant" | "system";
  content: string;
  createdAt: number;
  executionId?: string;
  origin?: "interactive" | "routine";
}

export interface EmployeeRuntimeMemory {
  id: string;
  conversationId?: string;
  scope: "personal" | "employee" | "team" | "thread";
  kind: "fact" | "preference" | "summary" | "skill";
  content: string;
  topic?: string;
  essential: boolean;
  origin?: "manual" | "automatic";
  createdAt: number;
  updatedAt: number;
}

export interface EmployeeRuntimeMemoryFile {
  path: string;
  content: string;
  bytes: number;
  updatedAt: number;
}

export interface EmployeeRuntimeMemoryUndoResult {
  undone: boolean;
  journalId?: string;
  memoryId?: string;
  action?: "create" | "update" | "delete";
  error?: string;
}

/** Why a turn stopped early. The plain sentence travels next to it, so a client may ignore the code. */
export const EMPLOYEE_RUNTIME_ERROR_CODES = ["bad_key", "no_credit", "busy", "too_long", "cut_off", "failed", "no_key", "daily_limit"] as const;
export type EmployeeRuntimeErrorCode = (typeof EMPLOYEE_RUNTIME_ERROR_CODES)[number];

export interface EmployeeRuntimeExecution {
  id: string;
  conversationId: string;
  mode: EmployeeRuntimeMode;
  status: "running" | "completed" | "failed" | "cancelled" | "interrupted";
  checkpoint: string;
  createdAt: number;
  updatedAt: number;
  error?: string;
  code?: EmployeeRuntimeErrorCode;
  recoverable?: boolean;
  /** True only for executions created by the durable streaming transport. */
  resumable?: boolean;
}

export interface EmployeeRuntimeDelegationLineage {
  delegationId: string;
  rootDelegationId: string;
  parentDelegationId: string | null;
  hop: number;
  employeePath: string[];
}

export interface EmployeeRuntimeDelegationCancellationFailure {
  delegationId: string;
  childEmployeeId: string;
  childConversationId: string;
  childExecutionId?: string;
  error: string;
}

export interface EmployeeRuntimeDelegationReceipt {
  childExecutionId?: string;
  outcome: "completed" | "blocked" | "failed" | "cancelled";
  answerHash?: string;
  recordedAt: number;
  cancellation?: {
    propagated: boolean;
    failures: EmployeeRuntimeDelegationCancellationFailure[];
  };
}

export interface EmployeeRuntimeDelegation {
  id: string;
  conversationId: string;
  parentExecutionId: string;
  childEmployeeId: string;
  childConversationId: string;
  childExecutionId?: string;
  status: "pending" | "completed" | "blocked" | "failed" | "cancelled";
  task: string;
  lineage: EmployeeRuntimeDelegationLineage;
  permissionCeiling: string[];
  result?: string;
  error?: string;
  cancelledAt?: number;
  cancellationReason?: string;
  receipt?: EmployeeRuntimeDelegationReceipt;
  createdAt: number;
  updatedAt: number;
}

/** One delegation and the child conversation it created, as shown to the person who owns the parent conversation. */
export interface EmployeeRuntimeDelegationExchange {
  delegation: {
    id: string;
    status: EmployeeRuntimeDelegation["status"];
    hop: number;
    maxHops: number;
    task: string;
    permissionCeiling: string[];
    result?: string;
    cancellationReason?: string;
    createdAt: number;
    updatedAt: number;
    asker: { employeeId: string; name: string };
    target: { employeeId: string; name: string; archived: boolean };
  };
  messages: Array<Pick<EmployeeRuntimeMessage, "id" | "role" | "content" | "createdAt">>;
}

export interface EmployeeRuntimeConversationSummary {
  conversationId: string;
  summary: string;
  throughMessageId: string;
  messageCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface EmployeeRuntimeState {
  conversationId: string;
  messages: EmployeeRuntimeMessage[];
  memories: EmployeeRuntimeMemory[];
  executions: EmployeeRuntimeExecution[];
  conversationSummary?: EmployeeRuntimeConversationSummary;
  memoryFiles?: EmployeeRuntimeMemoryFile[];
  delegations?: EmployeeRuntimeDelegation[];
  permissions?: { canRecover?: boolean };
}

export interface EmployeeRuntimeChatResponse {
  execution: EmployeeRuntimeExecution;
  message: EmployeeRuntimeMessage;
  answer: string;
  /** Set with `error` when `answer` is only the part that arrived. */
  code?: EmployeeRuntimeErrorCode;
  error?: string;
}

export interface EmployeeRuntimeToolActivity {
  toolCallId: string;
  toolName: string;
  state: "call" | "result" | "error";
  input?: unknown;
  output?: unknown;
  error?: string;
}

export type EmployeeRuntimeStreamEvent =
  | { type: "execution"; execution: EmployeeRuntimeExecution }
  | { type: "delta"; text: string }
  | { type: "tool"; tool: EmployeeRuntimeToolActivity }
  /** The deltas carry the whole text. `answer` and `message.content` repeat it only while the event stays small, and are empty otherwise. */
  | { type: "done"; execution: EmployeeRuntimeExecution; message: EmployeeRuntimeMessage; answer: string }
  | { type: "error"; error: string; code?: EmployeeRuntimeErrorCode; execution?: EmployeeRuntimeExecution };
