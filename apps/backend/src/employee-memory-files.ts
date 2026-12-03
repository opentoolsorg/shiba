import type { EmployeeRuntimeMemory, EmployeeRuntimeMemoryFile } from "@shiba/shared";
import { canonicalMemoryScope, type EmployeeRuntimeMemoryJournalEntry } from "./employee-runtime-store.js";

/** MEMORY.md has an 8 KiB hard cap; topic files are smaller focused projections. */
export const INSPECTABLE_MEMORY_MAIN_MAX_BYTES = 8 * 1024;
export const INSPECTABLE_MEMORY_TOPIC_MAX_BYTES = 4 * 1024;
export const INSPECTABLE_MEMORY_DAILY_MAX_BYTES = 3 * 1024;
export const INSPECTABLE_MEMORY_UNDO_MAX_BYTES = 8 * 1024;

function byteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

function utf8Bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function capUtf8(text: string, maxBytes: number): string {
  const bytes = utf8Bytes(text);
  if (bytes.byteLength <= maxBytes) return text;
  const marker = "\n\n…[truncated to byte cap]\n";
  const markerBytes = byteLength(marker);
  const sliced = bytes.slice(0, Math.max(0, maxBytes - markerBytes));
  return new TextDecoder().decode(sliced).replace(/�+$/u, "") + marker;
}

function escapeText(text: string): string {
  return text.replaceAll("\r", "").trim();
}

export function memoryTopicSlug(memory: EmployeeRuntimeMemory): string {
  const raw = memory.topic?.trim() || memory.kind;
  const slug = raw.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return slug || "facts";
}

function memoryLine(memory: EmployeeRuntimeMemory): string {
  const scope = canonicalMemoryScope(memory.scope);
  const topic = memoryTopicSlug(memory);
  return `- (${scope}/${memory.kind}/${topic}${memory.essential ? ", essential" : ""}) ${escapeText(memory.content)}`;
}

function dayKey(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

function journalLine(entry: EmployeeRuntimeMemoryJournalEntry): string {
  const memory = entry.after ?? entry.before;
  const summary = memory ? escapeText(memory.content).slice(0, 240) : "memory unavailable";
  return `- ${new Date(entry.createdAt).toISOString()} ${entry.action} ${entry.memoryId ?? "memory"}: ${summary}`;
}

function file(path: string, content: string, maxBytes: number, updatedAt: number): EmployeeRuntimeMemoryFile {
  const capped = capUtf8(content, maxBytes);
  return { path, content: capped, bytes: byteLength(capped), updatedAt };
}

/**
 * Render inspectable markdown projections. DO SQLite remains the sole mutable
 * system of record; these files are deterministic read views for humans.
 */
export function renderInspectableMemoryFiles(input: {
  memories: EmployeeRuntimeMemory[];
  journal: EmployeeRuntimeMemoryJournalEntry[];
  now?: number;
}): EmployeeRuntimeMemoryFile[] {
  const now = input.now ?? Date.now();
  const memories = [...input.memories].sort((left, right) =>
    Number(right.essential) - Number(left.essential) || right.updatedAt - left.updatedAt || left.id.localeCompare(right.id),
  );
  const essential = memories.filter((memory) => memory.essential);
  const working = memories.filter((memory) => !memory.essential);
  const main = file("MEMORY.md", [
    "# MEMORY.md",
    "",
    "Read-only inspection projection. The EmployeeRuntime Durable Object SQLite store owns mutable memory; edit memory through Shiba so the undo journal stays accurate.",
    "",
    "## Essential memory",
    ...(essential.length ? essential.map(memoryLine) : ["- none"]),
    "",
    "## Working memory",
    ...(working.length ? working.map(memoryLine) : ["- none"]),
    "",
  ].join("\n"), INSPECTABLE_MEMORY_MAIN_MAX_BYTES, now);

  const byTopic = new Map<string, EmployeeRuntimeMemory[]>();
  for (const memory of memories) {
    const slug = memoryTopicSlug(memory);
    byTopic.set(slug, [...(byTopic.get(slug) ?? []), memory]);
  }
  const topics = [...byTopic.entries()].slice(0, 12).map(([slug, rows]) => file(
    `topics/${slug}.md`,
    [`# Topic: ${slug}`, "", ...rows.map(memoryLine), ""].join("\n"),
    INSPECTABLE_MEMORY_TOPIC_MAX_BYTES,
    Math.max(now, ...rows.map((memory) => memory.updatedAt)),
  ));

  const journal = [...input.journal].sort((left, right) => left.createdAt - right.createdAt || left.id.localeCompare(right.id));
  const byDay = new Map<string, EmployeeRuntimeMemoryJournalEntry[]>();
  for (const entry of journal) {
    const key = dayKey(entry.createdAt);
    byDay.set(key, [...(byDay.get(key) ?? []), entry]);
  }
  const daily = [...byDay.entries()].sort(([left], [right]) => right.localeCompare(left)).slice(0, 7).map(([day, rows]) => file(
    `daily/${day}.md`,
    [`# Memory log ${day}`, "", ...rows.map(journalLine), ""].join("\n"),
    INSPECTABLE_MEMORY_DAILY_MAX_BYTES,
    Math.max(...rows.map((entry) => entry.createdAt), now),
  ));

  const undoLines = [...input.journal]
    .sort((left, right) => right.createdAt - left.createdAt || right.id.localeCompare(left.id))
    .slice(0, 50)
    .map((entry) => JSON.stringify({
      id: entry.id,
      action: entry.action,
      memoryId: entry.memoryId,
      scope: entry.scope,
      actor: entry.actor,
      createdAt: entry.createdAt,
      ...(entry.undoneAt ? { undoneAt: entry.undoneAt } : {}),
      ...(entry.retiredAt ? { retiredAt: entry.retiredAt } : {}),
      ...(entry.undoOf ? { undoOf: entry.undoOf } : {}),
    }));
  const undo = file("undo.jsonl", `${undoLines.join("\n")}${undoLines.length ? "\n" : ""}`, INSPECTABLE_MEMORY_UNDO_MAX_BYTES, now);
  return [main, ...topics, ...daily, undo];
}
