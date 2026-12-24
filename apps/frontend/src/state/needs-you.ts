import { useCallback, useEffect, useRef, useState } from "react";
import type { OperationalInboxItem, OperationalInboxResponse } from "@shiba/shared";
import { isViewListedForScope, navigationLabel } from "../app-navigation";
import type { RuntimeApproval } from "../components/bot/RuntimeApprovals";
import { createCompletionDrivenPoll, documentVisibilityPause, POLL_REQUEST_TIMEOUT_MS } from "../polling";
import { teamWorkNeedsYouReason, type TeamWorkItem, type TeamWorkNeedsReason } from "../team-work-items";
import { teamWorkspaceHeaders, teamWorkspaceRequest } from "../team-workspaces-client";
import type { StoredApproval } from "../types";
import type { PendingApproval } from "../ui-helpers";
import { isPendingQuestion, type PendingQuestion } from "./pending-questions";

/** One entry of the Needs you page. `open` is false once the viewer decided it here. */
export type NeedsYouItem = { key: string; at: number; open: boolean } & (
  | { kind: "tool-approval"; approval: PendingApproval }
  | { kind: "stored-approval"; approval: StoredApproval }
  /** A run that this viewer asked for in a team room; only the requester decides it. */
  | { kind: "room-approval"; task: TeamWorkItem }
  /** An AI employee wants to use a tool or an app. */
  | { kind: "employee-request"; approval: RuntimeApproval }
  | { kind: "question"; question: PendingQuestion }
  | { kind: "task"; task: TeamWorkItem; reason: Exclude<TeamWorkNeedsReason, "approval"> }
  | { kind: "problem"; problem: OperationalInboxItem }
);

type Source = "requests" | "questions" | "problems";
const SOURCE_LABEL: Record<Source, string> = {
  requests: "requests from AI employees",
  questions: "questions",
  problems: "problems",
};
const PROBLEM_SOURCE_LABEL = { automations: "automations", delegations: "work given to employees", orchestrators: "runs" } as const;

interface SourceData {
  requests: RuntimeApproval[];
  questions: PendingQuestion[];
  problems: OperationalInboxItem[];
  /** Plain names of what could not be read. */
  problemGaps: string[];
  truncated: boolean;
}
/** How long the server keeps an employee's request open. It sends only the expiry, and the list needs the age. */
const EMPLOYEE_REQUEST_TTL_MS = 15 * 60_000;
const NO_DATA: SourceData = { requests: [], questions: [], problems: [], problemGaps: [], truncated: false };

/** Approvals come from their own lists. A problem is listed only when the page that owns it opens in this workspace. */
function listedProblems(items: readonly OperationalInboxItem[], team: boolean): OperationalInboxItem[] {
  return items.filter((item) => item.kind !== "approval" && isViewListedForScope(item.target.surface, team));
}

async function readSource(source: Source, workspaceId: string, signal: AbortSignal): Promise<Partial<SourceData>> {
  const team = Boolean(workspaceId);
  const init = { headers: teamWorkspaceHeaders(workspaceId || undefined), signal };
  if (source === "requests") {
    const body = await teamWorkspaceRequest<{ approvals?: RuntimeApproval[] }>("/api/employee-tools/approvals", init);
    // An MCP request is decided in Tool policy, so it is listed only where that page opens.
    return { requests: (body.approvals ?? []).filter((item) => item.expiresAt > Date.now() && (!item.employeeContext || isViewListedForScope("employee-tools", team))) };
  }
  if (source === "questions") {
    const body = await teamWorkspaceRequest<{ questions?: unknown[] }>("/api/needs-you", init);
    return { questions: (body.questions ?? []).filter(isPendingQuestion) };
  }
  const body = await teamWorkspaceRequest<Partial<OperationalInboxResponse>>("/api/operational-inbox", init);
  return {
    problems: listedProblems(body.items ?? [], team),
    problemGaps: (body.incompleteSources ?? []).flatMap((name) =>
      name === "approvals" || (name === "automations" && !isViewListedForScope("automations", team)) ? [] : [PROBLEM_SOURCE_LABEL[name]]),
    truncated: body.truncated === true,
  };
}

interface NeedsYouSources extends SourceData {
  failed: string[];
  loading: boolean;
  reload: () => void;
}

/**
 * Reads what waits for the viewer outside the approval and task lists. The menu count and the page share
 * this one read, so they cannot disagree. A failed source keeps its last rows and is named in `failed`.
 * A question belongs to a run of the viewer. An invited account cannot start one, so `ownsRuns` leaves that read out.
 */
export function useNeedsYouSources(enabled: boolean, workspaceId: string, actorId: string | null, onPage: boolean, ownsRuns = true): NeedsYouSources {
  const scope = enabled ? `${actorId ?? ""}|${workspaceId}` : "";
  const [state, setState] = useState<{ scope: string; data: SourceData; failed: Source[]; settled: boolean }>({ scope: "", data: NO_DATA, failed: [], settled: false });
  const [tick, setTick] = useState(0);
  const loadedScope = useRef("");
  useEffect(() => {
    if (!scope) return;
    const controller = new AbortController();
    const load = async () => {
      const sources: Source[] = ownsRuns ? ["requests", "questions", "problems"] : ["requests", "problems"];
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(POLL_REQUEST_TIMEOUT_MS)]);
      const results = await Promise.allSettled(sources.map((source) => readSource(source, workspaceId, signal)));
      if (controller.signal.aborted) return;
      loadedScope.current = scope;
      setState((previous) => ({
        scope,
        data: Object.assign({}, previous.scope === scope ? previous.data : NO_DATA, ...results.map((result) => result.status === "fulfilled" ? result.value : null)),
        failed: sources.filter((_, index) => results[index]?.status === "rejected"),
        settled: true,
      }));
    };
    let stop = () => {};
    const start = () => {
      stop = createCompletionDrivenPoll({ intervalMs: onPage ? 15_000 : 60_000, load, pause: documentVisibilityPause() }).stop;
    };
    // Away from the page only the menu count needs this, so the first read waits for the page that is opening.
    const timer = setTimeout(start, onPage ? 0 : loadedScope.current === scope ? 60_000 : 3_000);
    return () => { controller.abort(); clearTimeout(timer); stop(); };
  }, [scope, workspaceId, onPage, tick, ownsRuns]);
  const reload = useCallback(() => setTick((value) => value + 1), []);
  const current = scope !== "" && state.scope === scope;
  const data = current ? state.data : NO_DATA;
  return {
    ...data,
    failed: current ? [...state.failed.map((source) => SOURCE_LABEL[source]), ...(state.failed.includes("problems") ? [] : data.problemGaps)] : [],
    // Off counts as loading: a page that waits for access must not say that nothing waits.
    loading: !(current && state.settled),
    reload,
  };
}

export interface NeedsYouInput {
  /** The actor's own `human:` id; decides which team tasks wait for this viewer. */
  actorId?: string;
  toolApprovals: readonly PendingApproval[];
  toolDecisions: Record<string, boolean>;
  storedApprovals: readonly StoredApproval[];
  storedDecisions: Record<string, boolean>;
  tasks: readonly TeamWorkItem[];
  sources: Pick<SourceData, "requests" | "questions" | "problems">;
}

export function byNewest(left: NeedsYouItem, right: NeedsYouItem): number {
  return right.at - left.at || left.key.localeCompare(right.key);
}

/** Everything that waits for this viewer in the selected workspace, newest first. */
export function buildNeedsYouItems(input: NeedsYouInput): NeedsYouItem[] {
  const items: NeedsYouItem[] = [
    // A chat approval has no time of its own. The chat waits on it now, so it comes first.
    ...input.toolApprovals.map((approval): NeedsYouItem => ({
      key: `tool:${approval.approvalId}`, kind: "tool-approval", at: Number.MAX_SAFE_INTEGER,
      open: input.toolDecisions[approval.approvalId] === undefined, approval,
    })),
    ...input.storedApprovals.map((approval): NeedsYouItem => ({
      key: `approval:${approval.approvalId}`, kind: "stored-approval", at: approval.createdAt,
      open: input.storedDecisions[approval.approvalId] === undefined, approval,
    })),
    ...input.sources.requests.map((approval): NeedsYouItem => ({
      key: `request:${approval.approvalId}`, kind: "employee-request", at: approval.expiresAt - EMPLOYEE_REQUEST_TTL_MS, open: true, approval,
    })),
    ...input.sources.questions.map((question): NeedsYouItem => ({
      key: `question:${question.runId}:${question.askId}`, kind: "question", at: question.updatedAt, open: true, question,
    })),
    ...input.sources.problems.map((problem): NeedsYouItem => ({
      key: problem.id, kind: "problem", at: problem.updatedAt, open: true, problem,
    })),
  ];
  for (const task of input.tasks) {
    const reason = teamWorkNeedsYouReason(task, input.actorId);
    if (reason === "approval") items.push({ key: `room:${task.id}`, kind: "room-approval", at: task.updatedAt, open: true, task });
    else if (reason) items.push({ key: `task:${task.id}`, kind: "task", at: task.updatedAt, open: true, task, reason });
  }
  return items.sort(byNewest);
}

export function countOpen(items: readonly NeedsYouItem[]): number {
  return items.filter((item) => item.open).length;
}

/** A problem in plain words: what it is about, what went wrong, and the one place to go. */
export function problemWords(problem: OperationalInboxItem): { title: string; detail: string; action: string } {
  switch (problem.kind) {
    case "automation":
      return { title: problem.title, detail: problem.state === "failed" ? "This automation did not finish." : "This automation stopped making progress.", action: "Open automation" };
    case "delegation":
      return { title: problem.title, detail: problem.state === "budget-exhausted" ? "The work used its full budget before it started." : "The employee got this work, but nothing happened yet.", action: "Open chat" };
    case "orphaned-process":
      return {
        title: problem.refs?.runId ? problem.title : "A cloud computer did not stop",
        detail: `The cloud computer may still run. ${problem.refs?.runId ? "Check the task that used it." : problem.detail}`,
        action: problem.target.surface === "work" ? "Open task" : `Open ${navigationLabel("activity").toLowerCase()}`,
      };
    default:
      return { title: problem.title, detail: problem.state === "outcome-unknown" ? "We do not know if this task finished. Check it before you start it again." : "This task stopped making progress.", action: "Open task" };
  }
}
