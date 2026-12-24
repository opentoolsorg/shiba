// Pure helpers shared by the dashboard. Keep deterministic: no fetch, no React.
import {
  getToolApproval,
  getToolCallId,
  getToolInput,
  getToolPartState,
} from "@cloudflare/ai-chat/react";
import { isToolUIPart, type UIMessage } from "ai";
import type { PullRequestStateValue, RunPullRequest } from "@shiba/shared";
import type { StoredApproval } from "./types";

export type ToolPart = UIMessage["parts"][number];

export interface PendingApproval {
  messageId: string;
  toolCallId: string;
  approvalId: string;
  tool: string;
  input: unknown;
  computer?: boolean;
}

export function storedApprovalUsesCloudComputer(approval: Pick<StoredApproval, "computer" | "payload">): boolean {
  const { payload } = approval;
  return approval.computer === true ||
    (typeof payload === "object" && payload !== null && "computer" in payload && payload.computer === true);
}

// Mirrors app.tsx: only tool parts sitting in "waiting-approval" with an approval id.
export function extractPendingApprovals(
  messages: UIMessage[],
  storedApprovals: readonly Pick<StoredApproval, "approvalId" | "computer" | "payload">[] = [],
): PendingApproval[] {
  const approvals: PendingApproval[] = [];
  const frozen = new Map(storedApprovals.map((approval) => [approval.approvalId, storedApprovalUsesCloudComputer(approval)]));
  let composerComputer = false;
  for (const message of messages) {
    if (message.role === "user") {
      const metadata = message.metadata as { shibaTask?: { computer?: unknown } } | undefined;
      composerComputer = metadata?.shibaTask?.computer === true;
    }
    for (const part of message.parts) {
      if (!isToolUIPart(part)) continue;
      if (getToolPartState(part) !== "waiting-approval") continue;
      const approval = getToolApproval(part);
      if (!approval) continue;
      const toolCallId = getToolCallId(part);
      const tool = toolDisplayName(part);
      const computer = frozen.get(toolCallId) ?? frozen.get(approval.id)
        ?? (tool === "delegate_coding_task" && composerComputer ? true : undefined);
      approvals.push({
        messageId: message.id,
        toolCallId,
        approvalId: approval.id,
        tool,
        input: getToolInput(part),
        ...(computer !== undefined ? { computer } : {}),
      });
    }
  }
  return approvals;
}

export function toolDisplayName(part: ToolPart): string {
  const raw = (part as { type?: unknown }).type;
  if (typeof raw === "string" && raw.startsWith("tool-")) {
    return raw.slice("tool-".length);
  }
  return typeof raw === "string" ? raw : "tool";
}

/**
 * /api/runs list URL. Ordinary views consume the lean `view=summary`
 * projection (required run fields plus `hasDiff`, without
 * diff/receipts/signals/steering); the diff inspector
 * asks for the full payload. No `limit` — retained history stays whole.
 */
export function runsListUrl(
  sessionId: string,
  sessionApiAvailable: boolean,
  fullDetail: boolean,
): string {
  const params = new URLSearchParams();
  if (sessionApiAvailable) params.set("session", sessionId);
  if (!fullDetail) params.set("view", "summary");
  const query = params.toString();
  return query === "" ? "/api/runs" : `/api/runs?${query}`;
}

// Object-valued tool outputs serialize identically for identical objects;
// cache by output identity so re-rendered history doesn't re-stringify.
const toolOutputCache = new WeakMap<object, string>();

/** Default tool-output renderer for the step timeline. */
export function formatToolOutput(part: ToolPart): string | null {
  if (typeof part !== "object" || part === null) return null;
  const typed = part as Record<string, unknown>;
  const output = typed.output ?? typed.result;
  if (output === undefined || output === null) return null;
  if (typeof output === "string") return output;
  if (typeof output === "object") {
    const cached = toolOutputCache.get(output);
    if (cached !== undefined) return cached;
    const serialized = JSON.stringify(output, null, 2);
    toolOutputCache.set(output, serialized);
    return serialized;
  }
  return JSON.stringify(output, null, 2);
}

// Registry statuses: pending|running|completed|error|aborted|cancelled|unknown.
const STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  running: "Running",
  completed: "Completed",
  error: "Error",
  aborted: "Aborted",
  cancelled: "Cancelled",
  unknown: "Unknown",
  live: "Live",
  ready: "Ready",
  "needs-provider": "Needs a provider",
  "waiting-approval": "Waiting",
  "pr-open": "PR linked",
  "pr-review": "PR open",
  "pr-draft": "PR draft",
  "pr-merged": "PR merged",
  "pr-closed": "PR closed",
};

/** Where a pull request stands; `linked` means a URL is known but no state was observed yet. */
export type PullRequestPhase = "linked" | "draft" | "open" | "merged" | "closed";

export function pullRequestPhase(
  pullRequest: Pick<RunPullRequest, "state" | "draft"> | undefined,
): PullRequestPhase {
  return pullRequestPhaseOf(pullRequest?.state, pullRequest?.draft);
}

export function pullRequestPhaseOf(
  state: PullRequestStateValue | string | undefined,
  draft: boolean | undefined,
): PullRequestPhase {
  if (state === "merged" || state === "closed") return state;
  if (state === "open") return draft === true ? "draft" : "open";
  return "linked";
}

const PULL_REQUEST_LABELS: Record<PullRequestPhase, string> = {
  linked: "PR linked",
  draft: "PR draft",
  open: "PR open",
  merged: "PR merged",
  closed: "PR closed",
};

export function pullRequestLabel(phase: PullRequestPhase): string {
  return PULL_REQUEST_LABELS[phase];
}

const PULL_REQUEST_CHIP_CLASSES: Record<PullRequestPhase, string> = {
  linked: "text-(--muted-foreground-2) border-(--border-1) bg-(--card)",
  draft: "text-(--muted-foreground-2) border-(--border-1) bg-(--card)",
  open: "text-(--text-link) border-(--border-1) bg-(--primary-soft)",
  merged: "text-(--success-fg) border-[color-mix(in_oklch,var(--success)_30%,transparent)] bg-[color-mix(in_oklch,var(--success)_12%,transparent)]",
  closed: "text-(--destructive) border-[color-mix(in_oklch,var(--destructive)_30%,transparent)] bg-(--destructive-soft)",
};

export function pullRequestChipClass(phase: PullRequestPhase): string {
  return PULL_REQUEST_CHIP_CLASSES[phase];
}

/** Work-board/timeline status string for a pull request phase; `pr-open` keeps its original "PR linked" meaning. */
export function pullRequestWorkStatus(phase: PullRequestPhase): string {
  return phase === "linked" ? "pr-open" : phase === "open" ? "pr-review" : `pr-${phase}`;
}

/** Saves bytes as a file on the reader's computer. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}

/**
 * The error family for filters and counters: failures plus "unknown" — an
 * indeterminate outcome is grouped with failures for triage, not with success.
 */
export const ERROR_FAMILY_STATUSES: ReadonlySet<string> = new Set([
  "error",
  "aborted",
  "cancelled",
  "unknown",
]);

// Status chip classes — single source for app.tsx, WorkspacePanel, and any
// future pane that renders run/session status pills.
export const STATUS_CHIP_CLASSES: Record<string, string> = {
  completed: "text-(--success-fg) border-[color-mix(in_oklch,var(--success)_30%,transparent)] bg-[color-mix(in_oklch,var(--success)_12%,transparent)]",
  ready: "text-(--muted-foreground-2) border-(--border-1) bg-(--card)",
  running: "text-(--text-link) bg-(--primary-soft)",
  pending: "text-(--warning-fg) border-[color-mix(in_oklch,var(--warning)_40%,transparent)] bg-(--warning-subtle)",
  "waiting-approval": "text-(--warning-fg) border-[color-mix(in_oklch,var(--warning)_40%,transparent)] bg-(--warning-subtle)",
  error: "text-(--destructive) border-[color-mix(in_oklch,var(--destructive)_30%,transparent)] bg-(--destructive-soft)",
  aborted: "text-(--destructive) border-[color-mix(in_oklch,var(--destructive)_30%,transparent)] bg-(--destructive-soft)",
  cancelled: "text-(--destructive) border-[color-mix(in_oklch,var(--destructive)_30%,transparent)] bg-(--destructive-soft)",
  // Amber, not error red: ambiguous outcome is not a known failure.
  unknown: "text-(--warning-fg) border-[color-mix(in_oklch,var(--warning-fg)_30%,transparent)] bg-[color-mix(in_oklch,var(--warning-fg)_10%,transparent)]",
};

export function statusChipClass(status: string): string {
  return STATUS_CHIP_CLASSES[status] ?? "text-(--muted-foreground-2) border-(--border-1) bg-(--card)";
}

// Diff output for completed live runs. The orchestrator surfaces the unified
// diff on the run record when present; anything else is not diff output.
export function extractCompletedDiff(run: unknown): string | null {
  if (typeof run !== "object" || run === null) return null;
  const record = run as Record<string, unknown>;
  if (record["status"] !== "completed") return null;
  const direct = record["diff"];
  if (typeof direct === "string" && direct.trim() !== "") return direct;
  const summary = record["summary"];
  if (typeof summary === "string" && summary.includes("diff --git")) {
    const patch = summary.slice(summary.indexOf("diff --git"));
    // Legacy tool summaries append a protocol envelope after the patch.
    // Only an exact unprefixed marker line is a boundary: added, removed,
    // and context lines containing the marker are real patch content.
    const resultMarker = patch.search(/^SHIBA_AI_COWORKER_CODING_RESULT_JSON\r?$/m);
    return resultMarker >= 0 ? patch.slice(0, resultMarker) : patch;
  }
  return null;
}

export function parseRepoName(repoUrl: string): string {
  try {
    const url = new URL(repoUrl);
    const parts = url.pathname.replace(/^\/+/, "").replace(/\.git$/, "").split("/");
    if (parts.length >= 2) {
      return `${parts[0]}/${parts[1]}`;
    }
    return url.pathname || repoUrl;
  } catch {
    return repoUrl || "unknown repository";
  }
}

/**
 * Elapsed-duration label for dashboard metrics. Whole seconds are truncated;
 * negative, NaN, and infinite input clamps to zero and renders "under 1s".
 * Each band shows its largest unit plus the next smaller unit, omitting that
 * smaller unit when it is zero, so 60s is "1m" and 25h is "1d 1h".
 */
export function formatDuration(ms: number): string {
  const seconds = Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 1000)) : 0;
  if (seconds < 1) return "under 1s";
  if (seconds < 60) return `${seconds}s`;

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    const remainder = seconds % 60;
    return remainder === 0 ? `${minutes}m` : `${minutes}m ${remainder}s`;
  }

  const hours = Math.floor(seconds / 3600);
  if (hours < 24) {
    const remainder = Math.floor((seconds % 3600) / 60);
    return remainder === 0 ? `${hours}h` : `${hours}h ${remainder}m`;
  }

  const days = Math.floor(seconds / 86400);
  const remainder = Math.floor((seconds % 86400) / 3600);
  return remainder === 0 ? `${days}d` : `${days}d ${remainder}h`;
}

export function formatTimeAgo(timestamp: number): string {
  if (!timestamp) return "unknown time";
  const seconds = Math.floor((Date.now() - timestamp) / 1000);
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

/**
 * Reads and removes the ?prompt= parameter from location.search for composer prefill.
 * Blank or whitespace-only values return null. Length is capped at 4000 characters.
 */
export function readPromptParam(search: string): { prompt: string | null; nextSearch: string; createVideo?: true } {
  const params = new URLSearchParams(search);
  const raw = params.get("prompt");
  if (raw === null || raw.trim() === "") {
    return { prompt: null, nextSearch: params.toString() ? `?${params.toString()}` : "" };
  }
  params.delete("prompt");
  const createVideo = params.get("create") === "video";
  if (createVideo) params.delete("create");
  const nextSearch = params.toString() ? `?${params.toString()}` : "";
  const prompt = raw.slice(0, 4000);
  return { prompt, nextSearch, ...(createVideo ? { createVideo: true } : {}) };
}
