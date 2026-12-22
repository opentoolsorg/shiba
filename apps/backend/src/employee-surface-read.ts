/**
 * Reads the conversations that an employee had outside its own chat, from the
 * employee's Durable Object.
 *
 * The object does not know who may read them. The Worker asks for the list
 * first, which holds no words, and then only for the ones it may show.
 */
import type { EmployeeSurfaceName } from "@shiba/shared";
import { z } from "zod";
import type { SqlExec } from "./employee-runtime-store.js";

export const MAX_SURFACE_CONVERSATIONS = 300;
const MAX_SURFACE_MESSAGES = 200;

export const surfaceReadSchema = z.object({
  /** Without IDs, the answer is the list of conversations without their words. */
  ids: z.array(z.string().min(1).max(600)).min(1).max(30).optional(),
  /** `opening` gives the first message of each conversation, and `all` gives the last messages. */
  messages: z.enum(["opening", "all"]).default("opening"),
}).strict();

export interface SurfaceConversationRecord {
  id: string;
  lastAt: number;
  messageCount: number;
  messages: Array<{ id: string; role: string; content: string; createdAt: number }>;
}

/** Conversations with one person. They never leave the object. */
const DIRECT: Record<EmployeeSurfaceName, string> = { slack: "slack:*:D*" };

export function readSurfaceConversations(exec: SqlExec, surface: EmployeeSurfaceName, raw: unknown): SurfaceConversationRecord[] {
  const input = surfaceReadSchema.parse(raw);
  const wanted = input.ids ? ` AND conversation_id IN (${input.ids.map(() => "?").join(",")})` : "";
  const rows = exec(
    `SELECT conversation_id,used_at FROM employee_surface_conversations
     WHERE conversation_id GLOB ? AND conversation_id NOT GLOB ?${wanted} ORDER BY used_at DESC,conversation_id LIMIT ?`,
    `${surface}:*`, DIRECT[surface], ...(input.ids ?? []), MAX_SURFACE_CONVERSATIONS,
  );
  return rows.map((row) => {
    const id = String(row.conversation_id);
    const base = { id, lastAt: Number(row.used_at) };
    if (!input.ids) return { ...base, messageCount: 0, messages: [] };
    const messages = exec(
      input.messages === "opening"
        ? "SELECT * FROM employee_runtime_messages WHERE conversation_id=? AND role='user' ORDER BY created_at,rowid LIMIT 1"
        : `SELECT * FROM employee_runtime_messages WHERE conversation_id=? AND role IN ('user','assistant')
           ORDER BY created_at DESC,rowid DESC LIMIT ${MAX_SURFACE_MESSAGES}`,
      id,
    );
    if (input.messages === "all") messages.reverse();
    const count = exec("SELECT COUNT(*) AS n FROM employee_runtime_messages WHERE conversation_id=? AND role IN ('user','assistant')", id)[0]?.n;
    return {
      ...base,
      messageCount: Number(count ?? 0),
      messages: messages.map((message) => ({
        id: String(message.id), role: String(message.role), content: String(message.content), createdAt: Number(message.created_at),
      })),
    };
  });
}
