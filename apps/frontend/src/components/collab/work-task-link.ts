import { pathForView } from "../../app-navigation";

const TASK_ID = /^task_[a-f0-9]{24}$/;

/** A plain address in the message text, so it also works in Slack, Teams and a new tab. */
export function workTaskUrl(workspaceId: string, taskId: string, origin: string): string {
  const url = new URL(pathForView("work"), origin);
  url.search = new URLSearchParams({ workspace: workspaceId, task: taskId }).toString();
  return url.toString();
}

interface WorkTaskLink { text: string; taskId: string; href: string }

/** Reads a last line that is exactly such an address, for this app and this workspace. Any other text stays text. */
export function readWorkTaskLink(body: string, workspaceId: string, origin: string): WorkTaskLink | null {
  const at = body.lastIndexOf("\n");
  const text = body.slice(0, Math.max(at, 0)).trimEnd();
  const line = body.slice(at + 1).trim();
  if (!text || !URL.canParse(line)) return null;
  const taskId = new URL(line).searchParams.get("task") ?? "";
  return TASK_ID.test(taskId) && line === workTaskUrl(workspaceId, taskId, origin) ? { text, taskId, href: line } : null;
}
