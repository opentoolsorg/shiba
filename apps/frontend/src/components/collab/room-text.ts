/** The name that a room task shows in lists: the first line of its text. */
export function taskNameFrom(task: string): string {
  return (task.trim().split("\n")[0] ?? "").slice(0, 120).trim();
}

export const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** The handoff line counts what is selected for the next task, not what the room holds. */
export function handoffSelectionSummary(messageCount: number, noteCount: number): string {
  if (messageCount === 0 && noteCount === 0) return "Nothing selected for the next approved task";
  return `${plural(messageCount, "message", "messages")} and ${plural(noteCount, "note", "notes")} selected for the next approved task`;
}
