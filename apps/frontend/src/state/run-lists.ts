import { useCallback, useMemo, useRef } from "react";
import { threadAgentId, type WebThread } from "../agent-threads";
import type { CustomAgentWire } from "../components/CustomAgentsView";
import type { SessionItem } from "../components/SessionsSidebar";
import { normalizeRunStatus, type RetainedRun, type ToolRunRecord, type VMRun } from "../types";
import { extractCompletedDiff, parseRepoName } from "../ui-helpers";

// Live tool-run records carry the delegate call's input, not a typed payload.
function toolRunInput(run: ToolRunRecord): Record<string, unknown> {
  const preview = run.inputPreview;
  return typeof preview === "object" && preview !== null && !Array.isArray(preview)
    ? (preview as Record<string, unknown>)
    : {};
}

/** The saved runs joined with the live tool runs, as the run pages and the list of chats show them. */
export function useRunLists({
  retainedRuns,
  toolRuns,
  webSessions,
  customAgentRecords,
  chat,
  chatStreaming,
  selectedSessionId,
  launchBlocked,
}: {
  retainedRuns: RetainedRun[];
  toolRuns: ToolRunRecord[];
  webSessions: WebThread[];
  customAgentRecords: CustomAgentWire[];
  chat: { messages: readonly unknown[] };
  chatStreaming: boolean;
  selectedSessionId: string;
  launchBlocked: boolean;
}): { allRuns: VMRun[]; sessions: SessionItem[] } {
  // First-seen time per live run: a stable createdAt so ordering doesn't churn.
  const firstSeen = useRef(new Map<string, number>());
  const seenAt = useCallback((runId: string) => {
    let at = firstSeen.current.get(runId);
    if (at === undefined) {
      at = Date.now();
      firstSeen.current.set(runId, at);
    }
    return at;
  }, []);

  const allRuns: VMRun[] = useMemo(() => {
    const map = new Map<string, VMRun>();
    for (const r of retainedRuns) {
      map.set(r.runId, {
        runId: r.runId,
        sandboxId: r.sandboxId,
        repoUrl: r.repoUrl,
        task: r.task,
        baseBranch: r.baseBranch,
        publishPullRequest: r.publishPullRequest,
        ...(r.computer === true ? { computer: true } : {}),
        ...(r.computerDisplay !== undefined ? { computerDisplay: r.computerDisplay } : {}),
        ...(r.pullUrl !== undefined ? { pullUrl: r.pullUrl } : {}),
        ...(r.pullRequest !== undefined ? { pullRequest: r.pullRequest } : {}),
        ...(r.reviewAfterPublish !== undefined ? { reviewAfterPublish: r.reviewAfterPublish } : {}),
        ...(r.customAgentVersion !== undefined ? { customAgentVersion: r.customAgentVersion } : {}),
        ...(r.expectedDeliverables !== undefined
          ? { expectedDeliverables: r.expectedDeliverables }
          : {}),
        ...(r.deliverables !== undefined ? { deliverables: r.deliverables } : {}),
        ...(r.artifactBundle !== undefined ? { artifactBundle: r.artifactBundle } : {}),
        ...(r.executionTarget !== undefined ? { executionTarget: r.executionTarget } : {}),
        ...(r.approval !== undefined ? { approval: r.approval } : {}),
        status: r.status,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        summary: r.summary,
        error: r.error,
        ...(r.errorDetail !== undefined ? { errorDetail: r.errorDetail } : {}),
        diff: r.diff,
        hasDiff: r.hasDiff ?? Boolean(r.diff),
      });
    }
    for (const tr of toolRuns) {
      const existing = map.get(tr.runId);
      const completedDiff = extractCompletedDiff(tr);
      if (existing) {
        const hasFailureDetail = existing.errorDetail !== undefined;
        if (!existing.computer && !hasFailureDetail) existing.status = normalizeRunStatus(tr.status || existing.status);
        if (!existing.diff?.trim() && completedDiff) existing.diff = completedDiff;
        // Keep the retained failure and its projected user-facing text together.
        if (!hasFailureDetail) {
          if (tr.summary) existing.summary = tr.summary;
          if (tr.error) existing.error = tr.error;
        }
      } else {
        const input = toolRunInput(tr);
        const at = seenAt(tr.runId);
        map.set(tr.runId, {
          runId: tr.runId,
          sandboxId: tr.runId,
          repoUrl: typeof input.repoUrl === "string" ? input.repoUrl : "",
          task:
            typeof input.task === "string" ? input.task : `Delegated run ${tr.runId.slice(0, 8)}`,
          baseBranch: typeof input.baseBranch === "string" ? input.baseBranch : "main",
          publishPullRequest: input.publishPullRequest === true,
          status: normalizeRunStatus(tr.status || "running"),
          createdAt: at,
          updatedAt: at,
          summary: tr.summary,
          error: tr.error,
          diff: completedDiff || undefined,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.createdAt - a.createdAt);
  }, [retainedRuns, toolRuns, seenAt]);

  // Named web sessions are selectable chat contexts; retained delegated runs remain inspectable.
  const sessions = useMemo<SessionItem[]>(() => {
    const botNames = new Map(customAgentRecords.map((record) => [record.id, record.config.name]));
    const botOf = (session: WebThread) => {
      const id = threadAgentId(session);
      return id ? { id, name: botNames.get(id) ?? "Unavailable employee" } : undefined;
    };
    const items: SessionItem[] = webSessions.map((session) => ({
      id: session.id,
      title:
        session.id === "default" && chat.messages.length > 0 ? "Current session" : session.name,
      repoName: "web chat",
      status:
        session.id === selectedSessionId && chatStreaming
          ? "running"
          : launchBlocked
            ? "needs-provider"
            : "ready",
      updatedAt: session.updatedAt,
      live: session.id === selectedSessionId && chatStreaming,
      webSession: true,
      agent: botOf(session),
    }));
    if (!items.some((session) => session.id === "default")) {
      items.unshift({
        id: "default",
        title: "Default Session",
        repoName: "web chat",
        status:
          selectedSessionId === "default" && chatStreaming
            ? "running"
            : launchBlocked
              ? "needs-provider"
              : "ready",
        updatedAt: 0,
        live: selectedSessionId === "default" && chatStreaming,
        webSession: true,
      });
    }
    const seen = new Set<string>();
    for (const run of retainedRuns) {
      seen.add(run.runId);
      items.push({
        id: run.runId,
        title: run.task,
        repoName: parseRepoName(run.repoUrl),
        status: run.status,
        updatedAt: run.updatedAt || run.createdAt,
      });
    }
    for (const run of toolRuns) {
      if (seen.has(run.runId)) continue;
      const input = toolRunInput(run);
      items.push({
        id: run.runId,
        title:
          typeof input.task === "string" ? input.task : `Delegated run ${run.runId.slice(0, 8)}`,
        repoName:
          typeof input.repoUrl === "string"
            ? parseRepoName(input.repoUrl)
            : (run.agentType ?? "sandbox"),
        status: run.status,
        updatedAt: seenAt(run.runId),
      });
    }
    return items;
    // Deps are only what the list actually reads — composer keystroke
    // state (task/repoUrl) must not invalidate the sidebar per keypress.
  }, [
    chat.messages.length,
    chatStreaming,
    retainedRuns,
    toolRuns,
    seenAt,
    webSessions,
    customAgentRecords,
    selectedSessionId,
    launchBlocked,
  ]);
  return { allRuns, sessions };
}
