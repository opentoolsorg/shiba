/**
 * Routine report delivery: after an approved scheduled routine run completes,
 * post its report to the routine's saved targets (Slack channel or DM, an
 * existing Teams conversation, or a workspace member's email address).
 *
 * Delivery never replaces the run's approval. It happens only after the
 * approved run settled, only for scheduled (never test) runs, only when
 * SHIBA_ROUTINE_DELIVERY=1, and only to targets whose authority was verified
 * against the routine owner both when saved and again before each send.
 * Every send claims a receipt first so a retried settle cannot post twice.
 */
import {
  ROUTINE_DELIVERY_LIMITS,
  isExternalDeliveryTarget,
  isTeamWorkspaceId,
  routineDeliveryTargetKey,
  type DelegatedRun,
  type RoutineDeliveryReceipt,
  type RoutineDeliveryTarget,
} from "@shiba/shared";
import { automationsStub } from "./automations-stub.js";
import { claimChannelOutput, outputDashboardUrl } from "./channel-output-delivery.js";
import { postTeamsTaskReply, teamsSettings, teamsSettingsKey } from "./channels/teams/connection.js";
import { flag } from "./config/flags.js";
import type { Env } from "./env.js";
import { nativeEnrollmentEmailConfiguration } from "./native-enrollment-email.js";
import { verifySlackDestinationAuthority } from "./notifications/slack-destination.js";
import { createChannelAdapter } from "./ports/channel/registry.js";
import { isQuietRoutine } from "./routine-outcome.js";
import { redactSecrets } from "./security.js";
import { slackChannelAudience } from "./slack-reply-review.js";
import { getTeamWorkspaceMembership } from "./team-workspaces-store.js";

export function routineDeliveryEnabled(env: unknown): boolean {
  return flag(env, "SHIBA_ROUTINE_DELIVERY") === "1";
}

export type DeliveryVerification =
  | { ok: true }
  | { ok: false; error: string };

/** Lookups a verification needs; tests replace them, production uses the real stores. */
export interface DeliveryAuthority {
  slack(channelId: string, ownerEmail: string): Promise<DeliveryVerification>;
  teams(threadKey: string, ownerEmail: string): Promise<DeliveryVerification>;
  isMember(workspaceId: string, email: string): Promise<boolean>;
}

export function deliveryAuthority(env: Env): DeliveryAuthority {
  return {
    async slack(channelId, ownerEmail) {
      const verdict = await verifySlackDestinationAuthority(env, ownerEmail, channelId);
      return verdict.ok ? { ok: true } : { ok: false, error: verdict.error };
    },
    async teams(threadKey, ownerEmail) {
      const settings = teamsSettings(env);
      if (!settings || !env.AGENT_AUDIT) return { ok: false, error: "teams_not_configured" };
      if (!await getTeamWorkspaceMembership(env, settings.workspaceId, ownerEmail).catch(() => null)) {
        return { ok: false, error: "teams_workspace_not_member" };
      }
      const known = await env.AGENT_AUDIT.prepare(`SELECT r.thread_key FROM teams_task_replies r JOIN teams_connections c
        ON c.generation=r.generation WHERE r.thread_key=? AND c.workspace_id=? AND c.app_id=? AND c.tenant_id=?`)
        .bind(threadKey, ...teamsSettingsKey(settings)).first<{ thread_key: string }>().catch(() => null);
      return known ? { ok: true } : { ok: false, error: "teams_conversation_unknown" };
    },
    async isMember(workspaceId, email) {
      if (!env.AGENT_AUDIT) return false;
      return (await getTeamWorkspaceMembership(env, workspaceId, email).catch(() => null)) !== null;
    },
  };
}

/**
 * Check every target against the owner's own access. The dashboard target is
 * always allowed. Any other target needs the flag, an email identity and:
 * Slack — the owner is a member of the channel (or owns the DM);
 * Teams — the owner belongs to the Teams-connected workspace and Shiba
 *   already replies in that conversation;
 * email — the address is the owner's own or an active member's of the
 *   routine's team workspace.
 */
export async function verifyRoutineDeliveryTargets(
  env: unknown,
  input: { targets: readonly RoutineDeliveryTarget[]; ownerEmail: string | null; orgId: string },
  authority: DeliveryAuthority,
): Promise<DeliveryVerification> {
  const keys = input.targets.map(routineDeliveryTargetKey);
  if (new Set(keys).size !== keys.length) return { ok: false, error: "Each delivery target can be listed once." };
  if (input.targets.length > ROUTINE_DELIVERY_LIMITS.maxTargets) {
    return { ok: false, error: `A routine can deliver to at most ${ROUTINE_DELIVERY_LIMITS.maxTargets} places.` };
  }
  const external = input.targets.filter(isExternalDeliveryTarget);
  if (external.length === 0) return { ok: true };
  if (!routineDeliveryEnabled(env)) return { ok: false, error: "Routine delivery outside Shiba is turned off on this deployment (SHIBA_ROUTINE_DELIVERY)." };
  const owner = input.ownerEmail?.trim().toLowerCase() ?? "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(owner)) return { ok: false, error: "Delivery outside Shiba needs a signed-in member with an email identity." };
  const teamWorkspace = input.orgId.startsWith("team:") ? input.orgId.slice(5) : "";
  for (const target of external) {
    if (target.kind === "slack") {
      const verdict = await authority.slack(target.channelId, owner);
      if (!verdict.ok) return { ok: false, error: `Slack ${target.channelId}: ${verdict.error}` };
    } else if (target.kind === "teams") {
      const verdict = await authority.teams(target.threadKey, owner);
      if (!verdict.ok) return { ok: false, error: `Teams conversation: ${verdict.error}` };
    } else if (target.kind === "email" && target.address !== owner &&
      !(isTeamWorkspaceId(teamWorkspace) && await authority.isMember(teamWorkspace, target.address))) {
      return { ok: false, error: `${target.address} is not a member of this workspace.` };
    }
  }
  return { ok: true };
}

export interface RoutineReportSource {
  id: string;
  name?: string;
  delivery?: RoutineDeliveryTarget[];
  deliveryOwner?: string;
}

/** Transport for one external target. Returns a short detail on refusal. */
export interface RoutineReportTransport {
  slack(channelId: string, text: string): Promise<void>;
  teams(threadKey: string, text: string): Promise<void>;
  email(address: string, subject: string, text: string): Promise<void>;
  slackAudience(channelId: string): Promise<"internal" | "external" | "unknown">;
}

export function routineReportTransport(env: Env): RoutineReportTransport {
  return {
    async slack(channelId, text) {
      const adapter = createChannelAdapter(env, "slack");
      if (!adapter) throw new Error("Slack is not configured.");
      await adapter.post({ placeId: channelId, text });
    },
    async teams(threadKey, text) {
      await postTeamsTaskReply(env, threadKey, text);
    },
    async email(address, subject, text) {
      const config = nativeEnrollmentEmailConfiguration(env);
      if (!env.SEND_EMAIL || !config) throw new Error("Email sending is not configured.");
      await env.SEND_EMAIL.send({ from: config.from, to: address, subject, text } as never);
    },
    async slackAudience(channelId) {
      const token = env.SLACK_BOT_TOKEN?.trim();
      return token ? slackChannelAudience(token, channelId) : "unknown";
    },
  };
}

export function routineReportText(env: Pick<Env, "WORKER_HOSTNAME">, routineName: string, answer: string): string {
  const body = redactSecrets(answer.trim() || "The routine finished without a written answer.");
  const clipped = body.length > ROUTINE_DELIVERY_LIMITS.maxReportChars
    ? `${body.slice(0, ROUTINE_DELIVERY_LIMITS.maxReportChars - 1)}…`
    : body;
  let link = "";
  try { link = `\n\nOpen in Shiba: ${outputDashboardUrl(env, "runs")}`; } catch { /* no dashboard link */ }
  return `${routineName}\n\n${clipped}${link}`;
}

/** Whether a settled run owes a delivered report at all. */
export function routineRunDeliverable(run: Pick<DelegatedRun, "routineRun" | "routineOutcome" | "status">): boolean {
  return Boolean(run.routineRun && !run.routineRun.test && !run.routineRun.dryRun &&
    run.status === "completed" && !isQuietRoutine(run) && !run.routineOutcome?.failureReason);
}

/**
 * Post one run's report to each external target once. Authority is checked
 * again with the saved owner before each send; a refusal is recorded as a
 * receipt and nothing is posted. Returns the receipts written this call.
 */
export async function deliverRoutineReport(
  env: Pick<Env, "ATTACHMENTS" | "WORKER_HOSTNAME"> & Record<string, unknown>,
  input: { runId: string; answer: string; routine: RoutineReportSource; orgId: string; nowMs?: number },
  deps: { authority: DeliveryAuthority; transport: RoutineReportTransport },
): Promise<RoutineDeliveryReceipt[]> {
  const targets = (input.routine.delivery ?? []).filter(isExternalDeliveryTarget);
  if (!routineDeliveryEnabled(env) || targets.length === 0) return [];
  const at = input.nowMs ?? Date.now();
  const receipts: RoutineDeliveryReceipt[] = [];
  const name = input.routine.name?.trim() || "Routine report";
  const text = routineReportText(env, name, input.answer);
  for (const target of targets) {
    const key = routineDeliveryTargetKey(target);
    const receipt = (status: RoutineDeliveryReceipt["status"], detail?: string) =>
      receipts.push({ runId: input.runId, target: key, status, ...(detail ? { detail } : {}), at });
    if (!env.ATTACHMENTS) { receipt("skipped", "No receipt store, so delivery cannot be made exactly once."); continue; }
    // Claim before the external call; a lost response leaves the claim, never a second post.
    if (!await claimChannelOutput(env.ATTACHMENTS, ["routine-report", input.runId, key])) continue;
    const verdict = await verifyRoutineDeliveryTargets(env, {
      targets: [target], ownerEmail: input.routine.deliveryOwner ?? null, orgId: input.orgId,
    }, deps.authority).catch(() => ({ ok: false, error: "verification unavailable" }) as const);
    if (!verdict.ok) { receipt("skipped", verdict.error.slice(0, 200)); continue; }
    try {
      if (target.kind === "slack") {
        // A channel shared outside the workspace never gets an unreviewed post.
        if (await deps.transport.slackAudience(target.channelId) === "external") {
          receipt("skipped", "The Slack channel is shared outside the workspace.");
          continue;
        }
        await deps.transport.slack(target.channelId, text.slice(0, 3_900));
      } else if (target.kind === "teams") {
        await deps.transport.teams(target.threadKey, text);
      } else if (target.kind === "email") {
        await deps.transport.email(target.address, `${name}: routine report`, text);
      }
      receipt("posted");
    } catch (error) {
      receipt("failed", redactSecrets(error instanceof Error ? error.message : String(error)).slice(0, 200));
    }
  }
  return receipts;
}

/** Settle hook: read the routine, deliver, and keep the receipts on it. Never throws. */
export async function deliverSettledRoutineReport(env: Env, run: DelegatedRun, answer: string | undefined): Promise<void> {
  const automationId = run.routineRun?.automationId;
  if (!automationId || !routineRunDeliverable(run) || !routineDeliveryEnabled(env) || !env.Automations) return;
  const workspaceId = env.SHIBA_SCOPED_DO === "1" ? run.orgId : undefined;
  const stub = automationsStub(env, workspaceId);
  const response = await stub.fetch(new Request(`https://internal/api/automations/${encodeURIComponent(automationId)}`));
  if (!response.ok) return;
  const { automation } = await response.json() as { automation?: RoutineReportSource };
  if (!automation) return;
  const receipts = await deliverRoutineReport(env as never, {
    runId: run.runId,
    answer: answer ?? run.summary ?? "",
    routine: automation,
    orgId: run.orgId ?? workspaceId ?? "self-hosted",
  }, { authority: deliveryAuthority(env), transport: routineReportTransport(env) });
  if (receipts.length === 0) return;
  await stub.fetch(new Request("https://internal/internal/delivery-receipts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ automationId, receipts }),
  }));
}
