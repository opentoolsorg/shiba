/**
 * Owner edits as learning examples. Each edit is stored, then fed to the
 * existing learning review as one turn, so any skill change it suggests
 * still waits for the owner to apply it.
 */
import type { EditExample, EditExampleInput } from "@shiba/shared";
import { redactSecrets } from "../security.js";
import type { LearningPort } from "../ports/learning/index.js";
import { builderId, type BuilderStore } from "./builder-store.js";

function words(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

/** Longest common subsequence length of two word lists, capped for cost. */
function commonWords(a: readonly string[], b: readonly string[]): number {
  const left = a.slice(0, 1_500);
  const right = b.slice(0, 1_500);
  let previous = new Array<number>(right.length + 1).fill(0);
  for (const word of left) {
    const current = new Array<number>(right.length + 1).fill(0);
    for (let j = 1; j <= right.length; j += 1) {
      current[j] = word === right[j - 1] ? previous[j - 1]! + 1 : Math.max(previous[j]!, current[j - 1]!);
    }
    previous = current;
  }
  return previous[right.length]!;
}

/** Share of the longer text that changed, from 0 (same) to 1 (all new). */
export function changedShare(before: string, after: string): number {
  const a = words(before);
  const b = words(after);
  const longest = Math.max(a.length, b.length);
  if (longest === 0) return 0;
  return Math.round((1 - commonWords(a, b) / longest) * 1000) / 1000;
}

function wordSet(text: string): Set<string> {
  return new Set(words(text.toLowerCase().replace(/[^a-z0-9\s]/g, " ")));
}

/** One plain line that says what the owner changed. */
export function editSummary(before: string, after: string): string {
  const a = wordSet(before);
  const b = wordSet(after);
  const removed = [...a].filter((word) => !b.has(word) && word.length > 3).slice(0, 6);
  const added = [...b].filter((word) => !a.has(word) && word.length > 3).slice(0, 6);
  const share = Math.round(changedShare(before, after) * 100);
  const parts = [`The owner changed about ${share}% of the draft.`];
  if (removed.length) parts.push(`Removed words: ${removed.join(", ")}.`);
  if (added.length) parts.push(`Added words: ${added.join(", ")}.`);
  return parts.join(" ");
}

export async function captureEdit(
  deps: { store: BuilderStore; learning?: LearningPort },
  scope: { workspaceId: string; ownerId: string },
  input: EditExampleInput,
  now: number,
): Promise<EditExample> {
  const before = redactSecrets(input.before);
  const after = redactSecrets(input.after);
  const edit: EditExample = {
    id: builderId("ed"),
    workspaceId: scope.workspaceId,
    ownerId: scope.ownerId,
    employeeId: input.employeeId,
    source: input.source,
    ...(input.runId ? { runId: input.runId } : {}),
    before,
    after,
    changedShare: changedShare(before, after),
    summary: editSummary(before, after),
    createdAt: now,
  };
  await deps.store.insertEdit(edit);
  if (deps.learning && edit.changedShare > 0) {
    // One learning thread per employee for edits; the turn id is the edit id, so a retry is not a second turn.
    await deps.learning.recordTurn({
      threadKey: `edits:${scope.workspaceId}:${input.employeeId}`,
      orgId: scope.workspaceId,
      workspaceId: scope.workspaceId,
      ownerId: scope.ownerId,
      employeeId: input.employeeId,
    }, {
      runId: edit.id,
      text: `${edit.summary}\nThe owner's final version:\n${after.slice(0, 3_000)}`,
      completedAt: now,
    });
  }
  return edit;
}
