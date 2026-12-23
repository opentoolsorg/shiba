import { useEffect, useMemo, useRef, useState, type FormEvent, type JSX } from "react";
import type {
  EmployeeGoalDetail,
  EmployeeGoalExecutionLaneKind,
  EmployeeGoalListItem,
  CustomAgentRoleTemplateId,
} from "@shiba/shared";
import type { StoredApproval } from "../types";
import type { CustomAgentWire } from "./CustomAgentsView";
import { GoalDeliverableVersions } from "./GoalDeliverableVersions";
import { RunDeliverables } from "./RunDeliverables";
import { RunFailureDetails } from "./RunFailureDetails";
import { RoomApprovalReview } from "./RoomApprovalReview";
import { StoredApprovalCard } from "./WorkspacePanel";
import { PERSONAL_APPROVAL_SCOPE, useApprovalsState, type ApprovalScope, type ClaimAction } from "../state/approvals";
import { INVITED_RUN_NOTICE } from "../run-access";
import { confirmAction } from "./ui/ConfirmDialog";

const MUTED = "text-(--muted-foreground-2)";
const ACTION = "inline-flex min-h-11 items-center justify-center rounded-button border border-(--border-1) bg-(--card) px-4 text-xs font-medium text-(--fg) hover:bg-(--card-hover) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) disabled:cursor-not-allowed disabled:opacity-50";
const PRIMARY = "inline-flex min-h-11 items-center justify-center rounded-button border border-(--accent-border) bg-(--primary) px-4 text-xs font-medium text-(--primary-text) hover:opacity-90 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) disabled:cursor-not-allowed disabled:opacity-50";
const INPUT = "min-h-11 w-full rounded-button border border-(--border-1) bg-(--bg) px-3 text-sm text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)";
const CARD = "rounded-lg border border-(--border-1) bg-(--card) p-3";

type LoadState = "loading" | "error" | "ready";
type DetailResponse = EmployeeGoalDetail & { error?: string };
type ListResponse = { goals?: EmployeeGoalListItem[]; error?: string };

function headers(workspaceId?: string, json = false): HeadersInit {
  return {
    ...(workspaceId ? { "X-Shiba-Workspace": workspaceId } : {}),
    ...(json ? { "Content-Type": "application/json" } : {}),
  };
}

async function readJson<T>(response: Response): Promise<T & { error?: string }> {
  return await response.json().catch(() => ({})) as T & { error?: string };
}

function defaultLane(roleTemplateId: CustomAgentRoleTemplateId | undefined): EmployeeGoalExecutionLaneKind {
  if (roleTemplateId === "engineering") return "repository";
  if (roleTemplateId === "operations") return "supplied-events";
  return "artifact-workspace";
}

function defaultPaths(roleTemplateId: CustomAgentRoleTemplateId | undefined, configured: readonly string[] | undefined): string {
  if (configured?.length) return configured.join(", ");
  if (roleTemplateId === "marketing") return "marketing/brief.md, marketing/campaign.md";
  if (roleTemplateId === "research") return "research/report.md, research/sources.json";
  if (roleTemplateId === "operations") return "operations/runbook.md";
  return "";
}

function parsePaths(value: string): string[] {
  return [...new Set(value.split(/[\n,]+/).map((path) => path.trim()).filter(Boolean))];
}

function laneLabel(kind: EmployeeGoalExecutionLaneKind): string {
  if (kind === "repository") return "Repository evidence";
  if (kind === "artifact-workspace") return "Workspace files";
  return "Supplied events";
}

function readinessClass(state: string): string {
  if (state === "ready") return "text-(--text-link)";
  if (state === "blocked") return "text-(--danger-fg)";
  return "text-(--orange)";
}

function linkText(link: EmployeeGoalDetail["links"][number]): string {
  if (link.kind === "room_handoff") return `Room handoff ${link.roomHandoffId}`;
  if (link.kind === "parent_goal") return `Parent goal ${link.parentGoalId}`;
  if (link.kind === "child_goal") return `Child goal ${link.childGoalId}`;
  if (link.kind === "approval") return `Approval ${link.approvalId}`;
  if (link.kind === "run") return `Run ${link.runId}`;
  return `Durable task ${link.durableTaskId}`;
}

/** Workspace-scoped goal ledger. Execution is requested only through a frozen human approval. */
export function EmployeeGoalsPanel({ employee, workspaceId, workspaceName, actorId, canStartRuns = true, onOpenHandoff }: {
  employee: CustomAgentWire;
  workspaceId?: string;
  workspaceName?: string;
  actorId?: string;
  /** False for a person who joined by invitation: the server refuses their runs. */
  canStartRuns?: boolean;
  onOpenHandoff?: (roomId: string, handoffId: string) => void;
}): JSX.Element {
  const [items, setItems] = useState<EmployeeGoalListItem[]>([]);
  const [listState, setListState] = useState<LoadState>("loading");
  const [selectedGoalId, setSelectedGoalId] = useState<string | null>(null);
  const [detail, setDetail] = useState<EmployeeGoalDetail | null>(null);
  const [detailState, setDetailState] = useState<LoadState>("loading");
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const decisionsInFlight = useRef(0);

  const initialPaths = useMemo(() => defaultPaths(employee.config.roleTemplateId, employee.config.expectedDeliverables), [employee.config.roleTemplateId, employee.config.expectedDeliverables]);
  const [outcome, setOutcome] = useState("");
  const [paths, setPaths] = useState(initialPaths);
  const [material, setMaterial] = useState("");
  const [criterion, setCriterion] = useState("");
  const [newPlan, setNewPlan] = useState("");
  const [newLane, setNewLane] = useState<EmployeeGoalExecutionLaneKind>(defaultLane(employee.config.roleTemplateId));
  const [editSummary, setEditSummary] = useState("");
  const [editLane, setEditLane] = useState<EmployeeGoalExecutionLaneKind>(defaultLane(employee.config.roleTemplateId));

  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh is an explicit invalidation token for the same scoped query.
  useEffect(() => {
    const controller = new AbortController();
    setListState("loading");
    setError(null);
    void fetch(`/api/employee-goals?leadEmployeeId=${encodeURIComponent(employee.id)}`, {
      credentials: "same-origin", cache: "no-store", signal: controller.signal, headers: headers(workspaceId),
    }).then(async (response) => {
      const body = await readJson<ListResponse>(response);
      if (controller.signal.aborted) return;
      if (!response.ok || !Array.isArray(body.goals)) {
        setListState("error");
        setError(body.error ?? "Goals are unavailable.");
        return;
      }
      const goals = body.goals;
      setItems(goals);
      setListState("ready");
      setSelectedGoalId((current) => current && goals.some((item) => item.goal.goalId === current) ? current : goals[0]?.goal.goalId ?? null);
    }).catch(() => {
      if (!controller.signal.aborted) {
        setListState("error");
        setError("Goals are unavailable.");
      }
    });
    return () => controller.abort();
  }, [employee.id, workspaceId, refresh]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh is an explicit invalidation token for the same scoped detail query.
  useEffect(() => {
    if (!selectedGoalId) {
      setDetail(null);
      setDetailState("ready");
      return;
    }
    const controller = new AbortController();
    setDetailState("loading");
    void fetch(`/api/employee-goals/${encodeURIComponent(selectedGoalId)}`, {
      credentials: "same-origin", cache: "no-store", signal: controller.signal, headers: headers(workspaceId),
    }).then(async (response) => {
      const body = await readJson<DetailResponse>(response);
      if (controller.signal.aborted) return;
      if (!response.ok || !body.goal) {
        setDetail(null);
        setDetailState("error");
        setError(body.error ?? "Goal detail is unavailable.");
        return;
      }
      setDetail(body);
      setEditSummary(body.currentPlan.plan.summary);
      setEditLane(body.currentPlan.plan.executionLaneKind);
      setDetailState("ready");
    }).catch(() => {
      if (!controller.signal.aborted) {
        setDetail(null);
        setDetailState("error");
        setError("Goal detail is unavailable.");
      }
    });
    return () => controller.abort();
  }, [selectedGoalId, workspaceId, refresh]);

  // Reads and decisions go through the one approvals owner, scoped to the
  // same inbox the goal routes use, so this card gets the dashboard's input
  // hash binding, claim-conflict handling and double-submit guard.
  const approvalScope = useMemo<ApprovalScope>(
    () => (workspaceId ? { kind: "team", workspaceId } : PERSONAL_APPROVAL_SCOPE),
    [workspaceId],
  );
  const pendingApprovalId = detail?.execution?.state === "approval_pending" ? detail.execution.approvalId : null;
  const goalApprovals = useApprovalsState(refresh, pendingApprovalId !== null && workspaceId === undefined, false, {
    scope: approvalScope,
    onDecisionOutcome: (outcome) => {
      if (outcome.status === "conflict") setError("Someone is already working on this branch. Queue, start a new branch, or cancel.");
      else if (outcome.status === "failed") setError(outcome.message);
      else if (outcome.status === "recorded") {
        setError(null);
        setRefresh((value) => value + 1);
      }
    },
  });
  const goalApproval = pendingApprovalId
    ? goalApprovals.approvals.find((approval) => approval.approvalId === pendingApprovalId) ?? null
    : null;
  const goalApprovalDecision = goalApproval ? goalApprovals.decisions.decisions[goalApproval.approvalId] : undefined;

  const decideGoalApproval = async (approval: StoredApproval, approved: boolean, claimAction?: ClaimAction) => {
    decisionsInFlight.current += 1;
    setBusy(true);
    setError(null);
    try {
      await goalApprovals.decisions.decide(approval, approved, claimAction);
    } finally {
      decisionsInFlight.current -= 1;
      setBusy(decisionsInFlight.current > 0);
    }
  };

  const createGoal = async (event: FormEvent) => {
    event.preventDefault();
    const requiredPaths = parsePaths(paths);
    if (!outcome.trim() || !newPlan.trim() || requiredPaths.length === 0) {
      setError("Outcome, plan summary, and at least one deliverable path are required.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/employee-goals", {
        method: "POST", credentials: "same-origin", cache: "no-store", headers: headers(workspaceId, true),
        body: JSON.stringify({
          leadEmployeeId: employee.id,
          leadEmployeeVersion: employee.version,
          outcome: outcome.trim(),
          materials: material.trim() ? [{ id: "source-1", kind: "manual_fact", reference: material.trim() }] : [],
          deliverableContract: { kind: "workspace-files", requiredPaths },
          successCriteria: criterion.trim() ? [{ id: "criterion-1", description: criterion.trim(), verification: "human_review" }] : [],
          executionLimits: {},
          plan: { summary: newPlan.trim(), executionLaneKind: newLane, tasks: [], requiredResources: [], questions: [] },
        }),
      });
      const body = await readJson<DetailResponse>(response);
      if (!response.ok || !body.goal) throw new Error(body.error ?? "Goal creation failed.");
      setOutcome(""); setMaterial(""); setCriterion(""); setNewPlan("");
      setSelectedGoalId(body.goal.goalId);
      setRefresh((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Goal creation failed.");
    } finally {
      setBusy(false);
    }
  };

  const savePlan = async (event: FormEvent) => {
    event.preventDefault();
    if (!detail) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/employee-goals/${encodeURIComponent(detail.goal.goalId)}/plan`, {
        method: "POST", credentials: "same-origin", cache: "no-store", headers: headers(workspaceId, true),
        body: JSON.stringify({
          expectedRevision: detail.goal.revision,
          plan: { ...detail.currentPlan.plan, summary: editSummary.trim(), executionLaneKind: editLane },
        }),
      });
      const body = await readJson<DetailResponse>(response);
      if (!response.ok || !body.goal) throw new Error(body.error ?? "Plan update failed.");
      setRefresh((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Plan update failed.");
    } finally {
      setBusy(false);
    }
  };

  const executeGoal = async () => {
    if (!detail) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/employee-goals/${encodeURIComponent(detail.goal.goalId)}/execute`, {
        method: "POST", credentials: "same-origin", cache: "no-store", headers: headers(workspaceId, true),
        body: JSON.stringify({ expectedRevision: detail.goal.revision }),
      });
      const body = await readJson<DetailResponse>(response);
      if (!response.ok || !body.goal) throw new Error(body.error ?? "Goal execution request failed.");
      setDetail(body);
      setRefresh((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Goal execution request failed.");
    } finally {
      setBusy(false);
    }
  };

  const cancelGoal = async () => {
    if (!detail || !(await confirmAction({ title: "Cancel this planning goal?", description: "Only goals that have not entered execution can be cancelled here.", confirmLabel: "Cancel goal", cancelLabel: "Keep goal" }))) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/employee-goals/${encodeURIComponent(detail.goal.goalId)}/cancel`, {
        method: "POST", credentials: "same-origin", cache: "no-store", headers: headers(workspaceId, true),
        body: JSON.stringify({ expectedRevision: detail.goal.revision, reason: "Cancelled from the employee workspace." }),
      });
      const body = await readJson<DetailResponse>(response);
      if (!response.ok) throw new Error(body.error ?? "Goal cancellation failed.");
      setRefresh((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Goal cancellation failed.");
    } finally {
      setBusy(false);
    }
  };

  const editable = detail !== null && (detail.goal.state === "planning" || detail.goal.state === "blocked");
  const executable = detail !== null && editable &&
    detail.readiness.state === "ready" && detail.currentPlan.plan.executionLaneKind === "artifact-workspace";
  const projectedGoal = (goal: EmployeeGoalListItem["goal"]) =>
    detail?.goal.goalId === goal.goalId && detail.goal.revision >= goal.revision ? detail.goal : goal;
  const projectedReadiness = (item: EmployeeGoalListItem) =>
    detail?.goal.goalId === item.goal.goalId && detail.goal.revision >= item.goal.revision ? detail.readiness : item.readiness;
  return <div className="flex flex-col gap-4">
    <p className={`text-xs ${MUTED}`}>Goals record ownership, plan history, and linked execution evidence. Requesting execution freezes the plan into {workspaceId === undefined ? "a normal approval card" : "a shared-room approval"}; no sandbox starts until a human approves it.</p>
    {canStartRuns ? null : <p role="note" className="text-xs text-(--fg)">You can write a goal and its plan here. {INVITED_RUN_NOTICE}</p>}
    {error ? <p role="alert" className="text-xs text-(--danger-fg)">{error}</p> : null}

    <form aria-label="Create employee goal" onSubmit={createGoal} className={`${CARD} grid gap-3`}>
      <h3 className="text-sm font-semibold text-(--fg)">Create a planning goal</h3>
      <label className="grid gap-1 text-xs font-medium text-(--fg)">Outcome
        <textarea className={`${INPUT} min-h-20 py-2`} value={outcome} onChange={(event) => setOutcome(event.target.value)} maxLength={2000} />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-xs font-medium text-(--fg)">Deliverable paths
          <input className={INPUT} value={paths} onChange={(event) => setPaths(event.target.value)} placeholder="research/report.md, research/sources.json" />
        </label>
        <label className="grid gap-1 text-xs font-medium text-(--fg)">Execution lane
          <select className={INPUT} value={newLane} onChange={(event) => setNewLane(event.target.value as EmployeeGoalExecutionLaneKind)}>
            <option value="repository">Repository evidence</option>
            <option value="artifact-workspace">Workspace files</option>
            <option value="supplied-events">Supplied events</option>
          </select>
        </label>
      </div>
      <label className="grid gap-1 text-xs font-medium text-(--fg)">Material or source reference
        <input className={INPUT} value={material} onChange={(event) => setMaterial(event.target.value)} placeholder="Optional note, file, or fact reference" />
      </label>
      <label className="grid gap-1 text-xs font-medium text-(--fg)">Success criterion
        <input className={INPUT} value={criterion} onChange={(event) => setCriterion(event.target.value)} placeholder="How a human will know the result is acceptable" />
      </label>
      <label className="grid gap-1 text-xs font-medium text-(--fg)">Initial plan summary
        <textarea className={`${INPUT} min-h-20 py-2`} value={newPlan} onChange={(event) => setNewPlan(event.target.value)} maxLength={4000} />
      </label>
      <div><button type="submit" className={PRIMARY} disabled={busy}>Save planning goal</button></div>
    </form>

    <section aria-label="Existing goals" className="grid gap-3 lg:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
      <div className={`${CARD} flex flex-col gap-2`}>
        <h3 className="text-sm font-semibold text-(--fg)">Goals for {employee.config.name}</h3>
        {listState === "loading" ? <p className={`text-xs ${MUTED}`}>Loading goals…</p> : null}
        {listState !== "loading" && items.length === 0 ? <p className={`text-xs ${MUTED}`}>No planning goals yet.</p> : null}
        {items.map((item) => <button key={item.goal.goalId} type="button" onClick={() => setSelectedGoalId(item.goal.goalId)}
          className={`min-h-11 rounded-button border px-3 text-left text-xs focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) ${selectedGoalId === item.goal.goalId ? "border-(--accent-border) bg-(--primary-soft)" : "border-(--border-1) bg-(--bg)"}`}>
          <span className="block truncate font-medium text-(--fg)">{item.goal.outcome}</span>
          <span className={`mt-1 block ${readinessClass(projectedReadiness(item).state)}`}>{projectedGoal(item.goal).state} · readiness {projectedReadiness(item).state}</span>
        </button>)}
      </div>

      <div className={`${CARD} flex flex-col gap-4`}>
        {detailState === "loading" ? <p className={`text-xs ${MUTED}`}>Loading goal detail…</p> : null}
        {detailState !== "loading" && !detail ? <p className={`text-xs ${MUTED}`}>Select a goal to inspect its plan, readiness, and linked work.</p> : null}
        {detail ? <>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="wrap-break-word text-sm font-semibold text-(--fg)">{detail.goal.outcome}</h3>
              <p className={`mt-1 text-xs ${MUTED}`}>Owner {detail.goal.ownerUserId} · lead {employee.config.name} pinned at profile v{detail.goal.leadEmployeeVersion} · goal revision {detail.goal.revision}</p>
            </div>
            <div className="text-right text-xs">
              <p className="font-medium text-(--fg)">{detail.goal.state}</p>
              <p className={readinessClass(detail.readiness.state)}>readiness {detail.readiness.state}</p>
            </div>
          </div>

          <section aria-label="Readiness reasons" className="grid gap-1">
            <h4 className="text-xs font-semibold text-(--fg)">Honest readiness</h4>
            {detail.readiness.reasons.length === 0 ? <p className={`text-xs ${MUTED}`}>Planning inputs check out. This is not live inference evidence and does not authorize execution.</p>
              : <ul className="grid gap-1 text-xs">{detail.readiness.reasons.map((reason) => <li key={`${reason.code}:${reason.capabilityId ?? ""}:${reason.resourceId ?? ""}:${reason.message}`} className={readinessClass(reason.severity)}>{reason.message}</li>)}</ul>}
          </section>

          <div className="grid gap-3 sm:grid-cols-2">
            <section aria-label="Goal materials">
              <h4 className="text-xs font-semibold text-(--fg)">Materials</h4>
              {detail.goal.materials.length ? <ul className="mt-1 grid gap-1 text-xs">{detail.goal.materials.map((source) => <li key={source.id} className="wrap-break-word"><span className="font-mono">{source.kind}:{source.id}</span> {source.label ?? source.reference}</li>)}</ul> : <p className={`mt-1 text-xs ${MUTED}`}>No materials recorded.</p>}
            </section>
            <section aria-label="Goal success criteria">
              <h4 className="text-xs font-semibold text-(--fg)">Success criteria</h4>
              {detail.goal.successCriteria.length ? <ul className="mt-1 grid gap-1 text-xs">{detail.goal.successCriteria.map((item) => <li key={item.id}>{item.description} <span className={MUTED}>({item.verification})</span></li>)}</ul> : <p className={`mt-1 text-xs ${MUTED}`}>No success criteria recorded.</p>}
            </section>
          </div>

          <section aria-label="Deliverable contract">
            <h4 className="text-xs font-semibold text-(--fg)">Deliverables and limits</h4>
            <p className="mt-1 break-all font-mono text-xs">{detail.goal.deliverableContract.requiredPaths.join(", ")}</p>
            <p className={`mt-1 text-xs ${MUTED}`}>Lane {laneLabel(detail.currentPlan.plan.executionLaneKind)}{detail.goal.executionLimits.maxRuntimeMinutes ? ` · max ${detail.goal.executionLimits.maxRuntimeMinutes} minutes` : ""}{detail.goal.executionLimits.maxCostUnits ? ` · max ${detail.goal.executionLimits.maxCostUnits} cost units` : ""}</p>
          </section>

          <section aria-label="Goal execution" className="grid gap-2 border-t border-(--border-1) pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-semibold text-(--fg)">Execution</h4>
                <p className={`mt-1 text-xs ${MUTED}`}>The approval card is the authority boundary. This panel only requests it and projects linked run evidence.</p>
              </div>
              {executable && canStartRuns ? <button type="button" className={PRIMARY} disabled={busy} onClick={executeGoal}>Request approval to execute</button> : null}
            </div>
            {detail.currentPlan.plan.executionLaneKind !== "artifact-workspace" ? <p className={`text-xs ${MUTED}`}>Only workspace-file goal execution is implemented here; other lanes remain explicit non-goals.</p> : null}
            {workspaceId !== undefined && canStartRuns ? <p className={`text-xs ${MUTED}`}>Team execution creates a dedicated shared-room handoff. The requesting human still approves the exact frozen input before any work starts.</p> : null}
            {detail.execution ? <>
              <p className="text-xs text-(--fg)">Execution state: <span className="font-medium">{detail.execution.state}</span>{detail.execution.runStatus ? ` · run ${detail.execution.runStatus}` : ""}</p>
              {detail.execution.state === "approval_pending" && workspaceId !== undefined && detail.execution.roomId && detail.execution.roomHandoffId && actorId ? <RoomApprovalReview
                workspaceId={workspaceId}
                {...(workspaceName ? { workspaceName } : {})}
                roomId={detail.execution.roomId}
                handoffId={detail.execution.roomHandoffId}
                actorId={actorId}
                onDecided={() => setRefresh((value) => value + 1)}
              /> : null}
              {detail.execution.state === "approval_pending" && workspaceId === undefined && goalApproval ? <StoredApprovalCard
                approval={goalApproval}
                decided={goalApprovalDecision !== undefined}
                decision={goalApprovalDecision}
                onDecide={(approval, approved) => void decideGoalApproval(approval, approved)}
                conflict={goalApprovals.decisions.conflicts[goalApproval.approvalId] ?? null}
                onClaimChoice={(choice) => void decideGoalApproval(goalApproval, choice !== "cancel", choice)}
              /> : null}
              {detail.execution.state === "approval_pending" && workspaceId === undefined && !goalApproval && goalApprovals.error ? <p role="alert" className="text-xs text-(--danger-fg)">Approvals are unavailable: {goalApprovals.error}</p> : null}
              {detail.execution.state === "approval_pending" && workspaceId === undefined && !goalApproval && !goalApprovals.error ? <p className={`text-xs ${MUTED}`}>The approval is queued. Open Needs you if it does not appear here.</p> : null}
              {detail.execution.state === "approval_pending" && workspaceId !== undefined && !(detail.execution.roomId && detail.execution.roomHandoffId) ? <p className={`text-xs ${MUTED}`}>The approval is queued in the shared room. Refresh, or open it from Team chat if you have room access.</p> : null}
              {detail.execution.roomId && detail.execution.roomHandoffId && onOpenHandoff ? <div><button type="button" className={ACTION} onClick={() => onOpenHandoff(detail.execution?.roomId ?? "", detail.execution?.roomHandoffId ?? "")}>Open shared room</button></div> : null}
              {detail.execution.summary ? <p className={`text-xs ${MUTED}`}>{detail.execution.summary}</p> : null}
              {detail.execution.error ? <p className="text-xs text-(--danger-fg)">{detail.execution.error}</p> : null}
              {detail.execution.state === "failed" ? <RunFailureDetails detail={detail.execution.errorDetail} reason={detail.execution.error} /> : null}
              {workspaceId === undefined ? <RunDeliverables
                runId={detail.execution.runId}
                status={detail.execution.runStatus ?? "pending"}
                expected={detail.goal.deliverableContract.requiredPaths}
                deliverables={detail.execution.deliverables ?? []}
              /> : <p className={`text-xs ${MUTED}`}>Shared deliverables are reviewed and downloaded inside the room after the employee explicitly publishes them there.</p>}
              <div><button type="button" className={ACTION} disabled={busy} onClick={() => setRefresh((value) => value + 1)}>Refresh goal state</button></div>
            </> : <p className={`text-xs ${MUTED}`}>No approval or run is linked yet.</p>}
            {workspaceId === undefined ? <GoalDeliverableVersions key={detail.goal.goalId} goalId={detail.goal.goalId} refreshKey={refresh} /> : null}
          </section>

          <form aria-label="Edit immutable plan before execution" onSubmit={savePlan} className="grid gap-3 border-t border-(--border-1) pt-3">
            <h4 className="text-xs font-semibold text-(--fg)">Current plan v{detail.goal.currentPlanVersion}</h4>
            <label className="grid gap-1 text-xs font-medium text-(--fg)">Plan summary
              <textarea className={`${INPUT} min-h-20 py-2`} value={editSummary} onChange={(event) => setEditSummary(event.target.value)} maxLength={4000} disabled={!editable || busy} />
            </label>
            <label className="grid gap-1 text-xs font-medium text-(--fg)">Execution lane
              <select className={INPUT} value={editLane} onChange={(event) => setEditLane(event.target.value as EmployeeGoalExecutionLaneKind)} disabled={!editable || busy}>
                <option value="repository">Repository evidence</option>
                <option value="artifact-workspace">Workspace files</option>
                <option value="supplied-events">Supplied events</option>
              </select>
            </label>
            {!editable ? <p className={`text-xs ${MUTED}`}>This plan is closed to editing after execution is requested or the goal closes. Existing versions remain immutable.</p> : null}
            <div className="flex flex-wrap gap-2">
              <button type="submit" className={ACTION} disabled={!editable || busy || !editSummary.trim()}>Save new immutable plan version</button>
              <button type="button" className={ACTION} disabled={!editable || busy} onClick={cancelGoal}>Cancel goal</button>
            </div>
          </form>

          <div className="grid gap-3 sm:grid-cols-2">
            <section aria-label="Linked existing work">
              <h4 className="text-xs font-semibold text-(--fg)">Linked work and lineage</h4>
              {detail.links.length ? <ul className="mt-1 grid gap-1 text-xs">{detail.links.map((link) => <li key={link.linkId} className="break-all">{linkText(link)}</li>)}</ul> : <p className={`mt-1 text-xs ${MUTED}`}>No approvals, runs, handoffs, or lineage links are recorded.</p>}
            </section>
            <section aria-label="Immutable plan history">
              <h4 className="text-xs font-semibold text-(--fg)">Immutable plan history</h4>
              <ol className="mt-1 grid gap-1 text-xs">{detail.planVersions.map((version) => <li key={version.version}>v{version.version} · {new Date(version.createdAt).toLocaleString()} · {version.plan.summary}</li>)}</ol>
            </section>
          </div>
        </> : null}
      </div>
    </section>
  </div>;
}
