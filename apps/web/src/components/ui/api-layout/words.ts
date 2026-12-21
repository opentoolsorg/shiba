/**
 * Plain names for the API reference. The OpenAPI file leaves some things without words
 * (an operation with no summary, a tag, a status code), so the pages take them from here.
 */

export interface ApiGroupWords {
  tag: string;
  label: string;
  /** One line under the group's name, used when the tag has no description of its own. */
  text: string;
}

/** The groups in reading order: the work first, then the people and apps, then the server. */
export const GROUPS: ApiGroupWords[] = [
  { tag: "threads", label: "Threads", text: "A thread is one task and the messages about it." },
  { tag: "runs", label: "Runs", text: "A run is one try at the work of a thread." },
  { tag: "approvals", label: "Approvals", text: "Work that waits for a yes or a no from a person." },
  { tag: "events", label: "Events", text: "What changed, as a list or as a live stream." },
  { tag: "artifacts", label: "Files", text: "The files that a thread produced." },
  { tag: "diffs", label: "Changes and checkpoints", text: "The code that a thread changed, and points to run again from." },
  { tag: "pulls", label: "Pull requests", text: "The pull request of a thread, its checks and its reviews." },
  { tag: "previews", label: "Previews", text: "Kept for a live preview of the work. It does not run yet." },
  { tag: "subagents", label: "Subagents", text: "Helper runs that the agent of a thread started." },
  { tag: "employees", label: "Employees", text: "The AI employees and bot profiles that the caller can see." },
  { tag: "rooms", label: "Team rooms", text: "Rooms where people and AI employees talk." },
  { tag: "connections", label: "Connections", text: "The apps that are connected to the workspace." },
  { tag: "repositories", label: "Repositories", text: "The GitHub repositories that this server can use." },
  { tag: "openai-compatible", label: "OpenAI-compatible", text: "Chat with an employee from a tool that is made for the OpenAI API." },
  { tag: "computers", label: "Computers", text: "The paired computers that can run work." },
  { tag: "devices", label: "Devices", text: "Phones and other devices that sign in with a pairing code." },
  { tag: "notifications", label: "Notifications", text: "Where notices go, and which ones are on." },
  { tag: "billing", label: "Usage and budget", text: "What the work cost, and the daily limit." },
  { tag: "system", label: "System", text: "What this server can do, its models, and the API description file." },
];

const sentence = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export function groupWords(tag: string): ApiGroupWords {
  return GROUPS.find((group) => group.tag === tag) ?? { tag, label: sentence(tag.replace(/[-_.]+/g, " ")), text: "" };
}

/** The group of an operation with no tag, from the first part of its path. */
export function groupOfPath(path: string): string {
  const first = path.split("/").filter(Boolean)[0] ?? "";
  if (first === "org-agents") return "employees";
  return GROUPS.some((group) => group.tag === first) ? first : "system";
}

const PATH_WORDS: Record<string, string> = { pr: "pull request", github: "GitHub", "source-control": "" };
const ACTIONS = new Set(["archive", "cancel", "compact", "inspect", "interrupt", "merge", "pair", "refresh", "restore", "retry", "revoke", "start", "stop", "triage"]);

const isParam = (part: string): boolean => part.startsWith("{");
const isPlural = (word: string): boolean => /[^su]s$/.test(word);
const one = (word: string): string => (isPlural(word) ? word.replace(/ies$/, "y").replace(/s$/, "") : word);
const a = (noun: string): string => `${/^[aeio]/i.test(noun) ? "an" : "a"} ${noun}`;

/** `GET /threads/{threadId}/pr/comments` becomes "List pull request comments of a thread". */
export function titleFromPath(method: string, path: string): string {
  const verb = method.toUpperCase();
  const parts = path
    .split("/")
    .filter(Boolean)
    .map((part) => (isParam(part) ? part : (PATH_WORDS[part] ?? part.replace(/\.\w+$/, "").replace(/[-_]+/g, " "))))
    .filter(Boolean);
  const lastParam = parts.findLastIndex(isParam);
  const owner = lastParam > 0 ? one(parts.slice(0, lastParam).findLast((part) => !isParam(part)) ?? "item") : undefined;
  const tail = parts.slice(lastParam + 1);
  if (tail.length === 0) {
    const item = { GET: "Get", DELETE: "Delete", POST: "Send to" }[verb] ?? "Update";
    return `${item} ${a(owner ?? "item")}`;
  }
  const of = owner ? ` of ${a(owner)}` : "";
  const last = tail.at(-1) as string;
  const before = tail.slice(0, -1).map(one).join(" ");
  if (last === "ready" && before) return `Mark the ${before}${of} as ready`;
  if (ACTIONS.has(last)) return before ? `${sentence(last)} the ${before}${of}` : `${sentence(last)} ${a(owner ?? "item")}`;
  const name = [before, last].filter(Boolean).join(" ");
  if (verb === "GET") return isPlural(last) ? `List ${name}${of}` : `Get the ${name}${of}`;
  if (verb === "POST") return isPlural(last) ? `Create ${a(one(name))}${of}` : `Create the ${name}${of}`;
  return `${verb === "DELETE" ? "Delete" : "Update"} the ${name}${of}`;
}

/** The summary, or a name made from the method and path where the summary is missing. An id has no space in it. */
export const operationTitle = (summary: string, method: string, path: string): string =>
  /\s/.test(summary.trim()) ? summary : titleFromPath(method, path);

/** The first sentence of a description, without Markdown marks. */
export function firstSentence(markdown: string | undefined): string {
  const text = (markdown ?? "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[`*]/g, "").replace(/\s+/g, " ").trim();
  return /^.*?[.!?](?=\s|$)/.exec(text)?.[0] ?? text;
}

const STATUS: Record<string, string> = {
  "200": "It worked",
  "201": "Created",
  "202": "Accepted",
  "204": "It worked, with no content",
  "400": "The request is not valid",
  "401": "Not signed in",
  "403": "Not allowed",
  "404": "Not found",
  "409": "It conflicts with a newer change",
  "413": "Too large",
  "422": "The request cannot be used",
  "429": "Too many requests",
  "500": "The server failed",
  "501": "Not available here",
  "502": "Another service failed",
  "503": "Not set up, or not ready",
};
const STATUS_CLASS: Record<string, string> = { "2": "It worked", "3": "Go to another address", "4": "The request was refused", "5": "The server failed" };

export const statusWords = (status: string): string => STATUS[status] ?? STATUS_CLASS[status.charAt(0)] ?? "Any other answer";

/** A response's own description, unless it only repeats a type name such as `V1RunsNotFound` or the code's name. */
export const isStatusNote = (description: string | undefined): boolean => /\s/.test((description ?? "").trim());

const escapeHtml = (value: string): string => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** The path as HTML that may break after each slash, so a long one wraps between its parts. */
export const breakablePath = (path: string): string => escapeHtml(path).replace(/\/(?=.)/g, "/<wbr>");
