import type { DelegatedRun } from "@shiba/shared";
import { z } from "zod";
import { runActivity, runMessages, runStatus } from "./runs.js";
import { textUpTo } from "./text.js";

const version = z.int().nonnegative().optional();
const threadPatchSchema = z.strictObject({
  archived: z.boolean().optional(),
  status: z.enum(["archived", "ready"]).optional(),
  title: z.string().nullish(),
  spendLimitMicros: z.int().positive().nullish(),
  expectedArchiveVersion: version,
  expectedTitleVersion: version,
  expectedVersion: version,
  clientOperationId: textUpTo(64).min(1).optional(),
}).refine((patch) => patch.archived === undefined || patch.status === undefined || patch.archived === (patch.status === "archived"));

/** What a PATCH asks for: `unsupported` needs a thread registry that does not exist. Null means an invalid body. */
export function threadPatch(body: unknown): "archive" | "unsupported" | "nothing" | null {
  const parsed = threadPatchSchema.safeParse(body);
  if (!parsed.success) return null;
  const { archived, status, clientOperationId: _operation, ...metadata } = parsed.data;
  const archive = archived ?? (status === undefined ? undefined : status === "archived");
  if (archive === false || Object.values(metadata).some((value) => value !== undefined)) return "unsupported";
  return archive ? "archive" : "nothing";
}

const threadTitle = (run: DelegatedRun) => run.task.split("\n")[0]?.trim().slice(0, 80) || "Untitled thread";

function threadStatus(run: DelegatedRun) {
  if (run.archivedAt !== undefined) return "archived";
  const status = runStatus(run);
  return status === "completed" ? "ready" : status === "cancelled" ? "failed" : status;
}

export function threadView(threadId: string, run: DelegatedRun) {
  return { id: threadId, projectId: run.repoUrl, title: threadTitle(run), status: threadStatus(run),
    archivedAt: run.archivedAt === undefined ? null : new Date(run.archivedAt).toISOString(),
    createdAt: new Date(run.createdAt).toISOString(), updatedAt: new Date(run.updatedAt).toISOString() };
}

const encodeCursor = (value: object) => btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function decodeCursor(cursor: string): { id?: unknown; createdAt?: unknown } | null {
  try { return JSON.parse(atob(cursor.replace(/-/g, "+").replace(/_/g, "/"))) as { id?: unknown; createdAt?: unknown } | null; }
  catch { return null; }
}

const wholeNumber = (value: string) => /^\d+$/.test(value) && Number.isSafeInteger(Number(value));

/**
 * One page of messages, newest last. This projection contains the stored task
 * and final summary, not an unavailable harness transcript.
 */
export function messagePage(run: DelegatedRun, query: URLSearchParams) {
  const messages = runMessages(run);
  const limit = query.get("limit") ?? "500";
  if (!wholeNumber(limit) || Number(limit) < 1 || !wholeNumber(query.get("activityLimit") ?? "5000")) return "invalid_request";
  let end = messages.length;
  const cursor = query.get("cursor");
  if (cursor !== null) {
    const position = decodeCursor(cursor);
    end = messages.findIndex((message) => message.id === position?.id && message.createdAt === position.createdAt);
    if (end < 0) return "invalid_cursor";
  }
  const page = messages.slice(Math.max(0, end - Math.min(Number(limit), 500)), end);
  const hasMore = page.length < end;
  const first = page[0];
  return { messages: page, hasMore, activityHasMore: false,
    nextCursor: hasMore && first ? encodeCursor({ id: first.id, createdAt: first.createdAt }) : null };
}

const exportOptionsSchema = z.object({
  level: z.enum(["messages", "activity", "full"]).default("messages"),
  format: z.enum(["markdown", "json"]).default("markdown"),
  subagents: z.enum(["true", "false"]).default("true"),
});
export type ExportOptions = z.output<typeof exportOptionsSchema>;

export function exportOptions(query: URLSearchParams): ExportOptions | null {
  const read = (name: string) => query.get(name) ?? undefined;
  return exportOptionsSchema.safeParse({ level: read("level"), format: read("format"), subagents: read("subagents") }).data ?? null;
}

export function jsonTranscript(threadId: string, run: DelegatedRun, { level, subagents }: ExportOptions) {
  const entries: object[] = runMessages(run).map((message) => ({ type: "message", id: message.id, role: message.role,
    author: message.role, content: message.content, createdAt: message.createdAt }));
  if (level === "activity") entries.push(...runActivity(run).map((item) => ({ type: "tool_call", id: item.id,
    createdAt: item.createdAt, toolName: item.toolName, label: item.description, status: item.status })));
  const createdAt = new Date(run.createdAt).toISOString();
  return { schemaVersion: 1, exportedAt: new Date().toISOString(), level,
    includeSubagents: subagents === "true", thread: { id: threadId, title: threadTitle(run), createdAt },
    runs: [{ id: threadId, status: runStatus(run), createdAt, entries }] };
}

export function markdownTranscript(run: DelegatedRun, { level }: ExportOptions): string {
  const lines = [`# ${threadTitle(run)}`, "", ...runMessages(run).flatMap((message) => [`## ${message.role}`, "", message.content, ""])];
  if (level === "activity") lines.push("## Activity", "", ...runActivity(run).map((item) => `- ${item.createdAt} ${item.description}`));
  return lines.join("\n");
}
