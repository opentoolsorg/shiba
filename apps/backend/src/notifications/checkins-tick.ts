import { getAgentByName } from "agents/routing";
import { DECIDED_APPROVALS_LIMIT, type RunStatus, type TeamWorkspaceRole } from "@shiba/shared";
import { personalBillingSubject, teamBillingSubject } from "../billing-subject.js";
import { COLLAB_TENANT_ID, COLLAB_WORKSPACE_ID } from "../collaboration-store.js";
import type { Env } from "../env.js";
import { log } from "../obs/log.js";
import { routineMetadata, readRoutines } from "../routine-metadata.js";
import { isApprover, parseApproverAllowlist } from "../slack-approvers.js";
import { getTeamWorkspaceMembership } from "../team-workspaces-store.js";
import { listTeamWorkTasks } from "../team-work-tasks-store.js";
import { isAuthorizedSessionAgent } from "../web-sessions.js";
import { isWorkspaceBillingEnabled, readBillingAccount, readCreditState } from "../workspace-billing.js";
import { queueWorkspaceNotification } from "./channel-fanout.js";
import {
  buildDailyDigest,
  buildWeeklyDigest,
  CHECKIN_DEFAULT_LOOKBACK_MS,
  CHECKIN_MAX_LOOKBACK_MS,
  type CheckinApprovalRecord,
  type CheckinAudience,
  type CheckinQueue,
  type CheckinSources,
  canSeeWorkspaceTotals,
  checkinsEnabled,
  dueDailySlot,
  dueWeeklySlot,
  endOfLocalDay,
} from "./checkins.js";
import {
  CHECKIN_DELIVERY_RETENTION_MS,
  type CheckinKind,
  type CheckinScope,
  checkinSubject,
  claimCheckinSlot,
  finishCheckinSlot,
  getCheckinWorkspaceSettings,
  lastCheckinAt,
  listActiveCheckinMembers,
  pruneCheckinDeliveries,
  releaseCheckinSlot,
} from "./checkins-store.js";
import { createWorkspaceNotification } from "./notifications-store.js";

/**
 * The 5-minute job tick for proactive check-ins (SHIBA_CHECKINS). For each
 * member whose chosen slot is due in their own time zone it claims the slot,
 * reads Shiba's own state for that member, builds the digest without a model
 * call, and delivers it as a dashboard notification plus one notification
 * outbox job (Web Push, and Slack DM or email where the member registered
 * those endpoints). An empty digest records the slot and sends nothing.
 */

const MEMBER_SCAN_LIMIT = 500;
/** Source reads fan out to Durable Objects; bound the work one tick may start. */
const MAX_DIGESTS_PER_TICK = 25;

export interface CheckinMember extends CheckinScope {
  role: TeamWorkspaceRole;
  /** Orchestrator workspace key: `self-hosted` or `team:<workspaceId>`. */
  orgId: string;
}

export type CheckinSourceReader = (env: Env, member: CheckinMember, now: number) => Promise<CheckinSources>;

export function checkinAudience(env: Pick<Env, "DASHBOARD_APPROVERS" | "SHIBA_SCOPED_DO">, member: CheckinMember): CheckinAudience {
  return {
    userId: member.userId.trim().toLowerCase(),
    role: member.role,
    teamScope: member.workspaceId !== COLLAB_WORKSPACE_ID && env.SHIBA_SCOPED_DO === "1",
    sharedApprover: isApprover(member.userId, parseApproverAllowlist(env.DASHBOARD_APPROVERS)),
  };
}

function approvalRecord(value: Record<string, unknown>): CheckinApprovalRecord | null {
  if (typeof value.approvalId !== "string" || typeof value.createdAt !== "number") return null;
  const status = value.status === "approved" || value.status === "rejected" ? value.status : "pending";
  return {
    approvalId: value.approvalId,
    status,
    createdAt: value.createdAt,
    ...(typeof value.threadKey === "string" ? { threadKey: value.threadKey } : {}),
    ...(typeof value.task === "string" ? { task: value.task } : {}),
    ...(typeof value.kind === "string" ? { kind: value.kind } : {}),
    ...(typeof value.decidedAt === "number" ? { decidedAt: value.decidedAt } : {}),
    ...(typeof value.decidedBy === "string" ? { decidedBy: value.decidedBy } : {}),
  };
}

async function readQueue(env: Env, name: string, userId: string): Promise<CheckinQueue | null> {
  try {
    const stub = await getAgentByName(env.WorkOrchestrator, name);
    const [approvalsResponse, stateResponse] = await Promise.all([
      stub.fetch(new Request("https://internal/api/approvals")),
      stub.fetch(new Request("https://internal/internal/operational-state")),
    ]);
    if (!approvalsResponse.ok || !stateResponse.ok) return null;
    const approvals = (await approvalsResponse.json()) as { approvals?: Record<string, unknown>[]; decided?: Record<string, unknown>[] };
    const state = (await stateResponse.json()) as { runs?: Array<Record<string, unknown>> };
    const records = (list: Record<string, unknown>[] | undefined) =>
      (list ?? []).map(approvalRecord).filter((record): record is CheckinApprovalRecord => record !== null);
    return {
      name,
      owned: name !== "default" && isAuthorizedSessionAgent(name, userId),
      approvals: records(approvals.approvals),
      decided: records(approvals.decided),
      runs: (state.runs ?? []).flatMap((run) =>
        typeof run.runId === "string" && typeof run.status === "string" && typeof run.updatedAt === "number"
          ? [{
              runId: run.runId,
              status: run.status as RunStatus,
              createdAt: typeof run.createdAt === "number" ? run.createdAt : run.updatedAt,
              updatedAt: run.updatedAt,
              ...(typeof run.task === "string" ? { task: run.task } : {}),
              ...(typeof run.archivedAt === "number" ? { archivedAt: run.archivedAt } : {}),
              ...(typeof run.queuedBy === "string" ? { queuedBy: run.queuedBy } : {}),
            }]
          : []),
    };
  } catch {
    return null;
  }
}

/** Reads the same stores the approvals page and operational inbox read, scoped to one member. Read-only. */
export const readCheckinSources: CheckinSourceReader = async (env, member, now) => {
  const incomplete = new Set<string>();
  const { orchestratorNames } = await import("../operational-inbox-routes.js");
  const discovery = await orchestratorNames(env, member.userId, member.orgId);
  if (discovery.failed || discovery.truncated) incomplete.add("runs");
  const queues: CheckinQueue[] = [];
  for (const queue of await Promise.all(discovery.names.map((name) => readQueue(env, name, member.userId)))) {
    if (queue) queues.push(queue);
    else incomplete.add("approvals and runs");
  }
  let tasks: CheckinSources["tasks"] = [];
  if (member.workspaceId !== COLLAB_WORKSPACE_ID) {
    try {
      tasks = (await listTeamWorkTasks(env, member.workspaceId)).tasks.map((task) => ({
        taskId: task.taskId, title: task.title, status: task.status, reviewerId: task.reviewerId, waitingOn: task.waitingOn,
      }));
    } catch {
      incomplete.add("tasks");
    }
  }
  const dayEnd = endOfLocalDay(now, "UTC") + 24 * 60 * 60_000;
  const routines = (await readRoutines(env, member.orgId)).flatMap((automation) => {
    const metadata = routineMetadata(automation);
    return metadata && metadata.nextRunAt !== null && metadata.nextRunAt <= dayEnd
      ? [{ id: metadata.id, name: metadata.name, nextRunAt: metadata.nextRunAt }]
      : [];
  });
  let credit: CheckinSources["credit"] = null;
  if (canSeeWorkspaceTotals(member.role) && isWorkspaceBillingEnabled(env)) {
    try {
      const subject = member.workspaceId === COLLAB_WORKSPACE_ID
        ? personalBillingSubject(member.userId).key
        : teamBillingSubject(member.workspaceId).key;
      if (await readBillingAccount(env.AGENT_AUDIT, subject)) {
        const state = await readCreditState(env, subject, now);
        credit = { balanceUsd: state.balanceUsd, exhausted: state.exhausted };
      }
    } catch {
      incomplete.add("credits");
    }
  }
  return { queues, tasks, routines, credit, incompleteSources: [...incomplete] };
};

async function resolveMember(env: Env, scope: CheckinScope): Promise<CheckinMember | null> {
  if (scope.tenantId !== COLLAB_TENANT_ID) return null;
  if (scope.workspaceId === COLLAB_WORKSPACE_ID) return { ...scope, role: "owner", orgId: "self-hosted" };
  const membership = await getTeamWorkspaceMembership(env, scope.workspaceId, scope.userId).catch(() => null);
  return membership ? { ...scope, role: membership.role, orgId: `team:${scope.workspaceId}` } : null;
}

async function deliver(
  env: Env,
  member: CheckinMember,
  kind: CheckinKind,
  slotKey: string,
  digest: { title: string; body: string },
  now: number,
): Promise<string> {
  const key = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(
      JSON.stringify([member.tenantId, member.workspaceId, member.userId.trim().toLowerCase(), kind, slotKey]),
    ))),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("").slice(0, 24);
  const notificationId = `ntf_checkin_${key}`;
  // A retry after a failed outbox write must not insert the dashboard row twice.
  const existing = await env.AGENT_AUDIT.prepare("SELECT notification_id FROM workspace_notifications WHERE notification_id=?")
    .bind(notificationId)
    .first<{ notification_id: string }>();
  if (!existing) await createWorkspaceNotification(env, {
    notificationId,
    tenantId: member.tenantId,
    workspaceId: member.workspaceId,
    userId: member.userId,
    kind: kind === "daily" ? "check_in" : "weekly_digest",
    title: digest.title,
    body: digest.body,
    createdAt: now,
    metadata: { checkin: kind, slot: slotKey },
  });
  await queueWorkspaceNotification(env, {
    notificationId: `ntfjob_checkin_${key}`,
    workspaceId: member.orgId,
    kind: "checkin.digest",
    entityId: notificationId,
    payload: { title: digest.title, body: digest.body },
    userIds: [member.userId],
  });
  return notificationId;
}

export interface CheckinTickResult {
  sent: number;
  empty: number;
  failed: number;
}

/** Scheduled-job entry point. `now` is the job slot time so a retried tick evaluates the same slots. */
export async function tickCheckins(
  env: Env,
  now: number,
  readSources: CheckinSourceReader = readCheckinSources,
): Promise<CheckinTickResult> {
  const result: CheckinTickResult = { sent: 0, empty: 0, failed: 0 };
  if (!checkinsEnabled(env) || !env.AGENT_AUDIT) return result;
  let started = 0;
  for (const row of await listActiveCheckinMembers(env, MEMBER_SCAN_LIMIT)) {
    if (started >= MAX_DIGESTS_PER_TICK) break;
    const daily = dueDailySlot(row.prefs, now);
    let weekly = dueWeeklySlot(row.prefs, now);
    if (!daily && !weekly) continue;
    const member = await resolveMember(env, row);
    if (!member) continue;
    if (!canSeeWorkspaceTotals(member.role)) weekly = null;
    const due: Array<[CheckinKind, string]> = [];
    for (const [kind, slotKey] of [["daily", daily], ["weekly", weekly]] as const) {
      if (slotKey && await claimCheckinSlot(env, member, kind, slotKey, now)) due.push([kind, slotKey]);
    }
    if (due.length === 0) continue;
    started += 1;
    const audience = checkinAudience(env, member);
    let sources: CheckinSources;
    try {
      sources = await readSources(env, member, now);
    } catch (error) {
      result.failed += due.length;
      await Promise.all(due.map(([kind, slotKey]) => releaseCheckinSlot(env, member, kind, slotKey).catch(() => undefined)));
      log.warn("check-in sources unavailable", { errorName: error instanceof Error ? error.name : typeof error });
      continue;
    }
    for (const [kind, slotKey] of due) {
      try {
        let digest: { title: string; body: string } | null;
        if (kind === "daily") {
          const last = await lastCheckinAt(env, member, "daily");
          const since = Math.max(now - CHECKIN_MAX_LOOKBACK_MS, last ?? now - CHECKIN_DEFAULT_LOOKBACK_MS);
          digest = buildDailyDigest({ now, since, timeZone: row.prefs.timeZone, audience, sources });
        } else {
          const settings = await getCheckinWorkspaceSettings(env, checkinSubject(member.workspaceId, member.userId));
          digest = buildWeeklyDigest({
            now,
            audience,
            sources,
            minutesSavedPerRun: settings.minutesSavedPerRun,
            assumptionIsDefault: settings.isDefault,
            decidedRetentionLimit: DECIDED_APPROVALS_LIMIT,
          });
        }
        if (!digest) {
          await finishCheckinSlot(env, member, kind, slotKey, { status: "empty" }, now);
          result.empty += 1;
          continue;
        }
        const notificationId = await deliver(env, member, kind, slotKey, digest, now);
        await finishCheckinSlot(env, member, kind, slotKey, { status: "sent", notificationId }, now);
        result.sent += 1;
      } catch (error) {
        result.failed += 1;
        await releaseCheckinSlot(env, member, kind, slotKey).catch(() => undefined);
        log.warn("check-in delivery failed", { kind, errorName: error instanceof Error ? error.name : typeof error });
      }
    }
  }
  await pruneCheckinDeliveries(env, now - CHECKIN_DELIVERY_RETENTION_MS).catch(() => undefined);
  return result;
}
