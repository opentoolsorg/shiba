/**
 * Slack, Discord, and Telegram can target a saved employee profile with
 * `bot:<slug>` or `employee:<slug>` in the task text, or `CHAT_EMPLOYEE_DEFAULT`.
 * Run queue bodies and employee-tool approval cards reuse the same thread keys
 * as coding approvals (`slack:…`, `discord:…`, `telegram:…`).
 */
import { isTeamWorkspaceId, parseChatThreadName, type ExecutionTarget } from "@shiba/shared";
import type { CustomAgentRecord } from "@shiba/shared";
import { overridesFromCustomAgent, resolveCustomAgentForRun } from "./custom-agents-resolve.js";
import { getCustomAgentById, listCustomAgents } from "./custom-agents-store.js";
import type { Env } from "./env.js";
import { DASHBOARD_ORG_ID } from "./org-request-auth.js";
import { hasEmployeeRunToolGrants, resolveEmployeeRunToolContext } from "./employee-run-tools.js";
import { decideEmployeeActionApproval, type EmployeeApprovalRecord } from "./employee-tool-store.js";
import { deliverSlackThreadReply } from "./slack-reply-review.js";
import {
  buildEmployeeToolApprovalBlocks,
} from "./slack-approval.js";
import { slackEmployeeIdentity, type SlackIdentity } from "./slack-persona.js";
import { parseSlackThreadName } from "./slack-thread.js";
import { postToChatThread, discordApi, NO_MENTIONS, telegramApi } from "./chat-lane.js";
import { buildEmployeeDecisionData } from "@shiba/shared";

export const CHAT_EMPLOYEE_TOKEN = /(?:^|\s)(?:bot|employee):([a-z0-9][a-z0-9-]{0,62})\b/i;

export function stripChatEmployeeToken(text: string): { slug: string | null; remainder: string } {
  const match = CHAT_EMPLOYEE_TOKEN.exec(text);
  if (!match) {
    return { slug: null, remainder: text.replace(/\s+/g, " ").trim() };
  }
  const slug = match[1]!.toLowerCase();
  const remainder = text.replace(match[0], " ").replace(/\s+/g, " ").trim();
  return { slug, remainder };
}

export function resolveChatEmployeeOrgId(env: Pick<Env, "CHAT_EMPLOYEE_ORG_ID">, workspaceId?: string): string {
  const workspace = workspaceId?.trim();
  if (workspace && isTeamWorkspaceId(workspace)) return `team:${workspace}`;
  const raw = env.CHAT_EMPLOYEE_ORG_ID?.trim();
  return raw && raw.length <= 128 ? raw : DASHBOARD_ORG_ID;
}

const ROSTER_COMMAND = /^(?:employees|employee\s+list|bots|bot\s+list|roster)\s*$/i;
export function isChatEmployeeRosterCommand(text: string): boolean {
  return ROSTER_COMMAND.test(text.replace(/\s+/g, " ").trim());
}

export async function chatEmployeeRosterText(
  env: Pick<Env, "AGENT_AUDIT" | "CHAT_EMPLOYEE_ORG_ID">,
  workspaceId?: string,
): Promise<string> {
  if (!env.AGENT_AUDIT) return "Employee storage is not configured.";
  const orgId = resolveChatEmployeeOrgId(env, workspaceId);
  const agents = (await listCustomAgents(env as never, orgId)).slice(0, 20);
  if (!agents.length) return "No employees are configured for this workspace yet. Create one in the dashboard, then route with `employee:<slug>`.";
  const rows = agents.map((agent) => `- ${agent.config.name?.trim() || agent.slug} (\`employee:${agent.slug}\`)`);
  return `Workspace employees:\n${rows.join("\n")}\nRoute a task with \`employee:<slug> <task>\`. Nothing runs before approval.`;
}

export type ResolveChatEmployeeResult =
  | { kind: "none"; taskText: string }
  | { kind: "error"; error: string; taskText: string }
  | { kind: "ok"; agent: CustomAgentRecord; taskText: string; orgId: string };

export async function resolveChatEmployeeFromText(
  env: Pick<Env, "AGENT_AUDIT" | "CHAT_EMPLOYEE_DEFAULT" | "CHAT_EMPLOYEE_ORG_ID">,
  text: string,
  workspaceId?: string,
): Promise<ResolveChatEmployeeResult> {
  const { slug: explicit, remainder } = stripChatEmployeeToken(text);
  const slug = explicit ?? env.CHAT_EMPLOYEE_DEFAULT?.trim().toLowerCase() ?? null;
  if (!slug) return { kind: "none", taskText: remainder };
  if (!env.AGENT_AUDIT) return { kind: "error", error: "Bot storage is not configured.", taskText: remainder };
  const orgId = resolveChatEmployeeOrgId(env, workspaceId);
  const agent = await resolveCustomAgentForRun(env, orgId, slug);
  if (!agent) {
    return {
      kind: "error",
      error: `Bot "${slug}" was not found. Create it in the dashboard or check the slug.`,
      taskText: remainder,
    };
  }
  return { kind: "ok", agent, taskText: remainder, orgId };
}

export interface ChatEmployeeQueueExtras {
  customAgentId: string;
  customAgentVersion: number;
  orgId: string;
  employeeToolPolicyVersion?: number;
  executionTarget?: ExecutionTarget;
  harness?: string;
  employeeLabel: string;
  repoUrl?: string;
  publishPullRequest?: boolean;
}

/** Merge profile overrides into a chat-lane queue body after repo resolution. */
export async function chatEmployeeQueueExtras(
  env: Pick<Env, "AGENT_AUDIT">,
  agent: CustomAgentRecord,
  orgId: string,
  taskText: string,
  repoUrl: string | null,
): Promise<
  | { ok: true; task: string; extras: ChatEmployeeQueueExtras }
  | { ok: false; error: string; task: string }
> {
  const overrides = overridesFromCustomAgent(agent);
  let task = taskText;
  if (overrides.instructions) {
    task = `${overrides.instructions}\n\n---\n\n${taskText}`;
  }
  let employeeToolPolicyVersion: number | undefined;
  if (agent.config.toolScopes?.length) {
    const policy = await resolveEmployeeRunToolContext(env as Env, agent.id, orgId);
    if (!hasEmployeeRunToolGrants(policy, agent.version, agent.config.toolScopes)) {
      return {
        ok: false,
        error: "Bot tool policy is unavailable or contains unsupported actions. Review employee tool grants in the dashboard.",
        task,
      };
    }
    employeeToolPolicyVersion = agent.version;
  }
  let resolvedRepo = repoUrl ?? overrides.repoUrl ?? null;
  let executionTarget: ExecutionTarget | undefined;
  let publishPullRequest = true;
  if (!resolvedRepo && overrides.expectedDeliverables?.length) {
    executionTarget = {
      kind: "artifact-workspace",
      workspaceName: `${agent.slug}-workspace`,
      expectedDeliverables: [...overrides.expectedDeliverables],
    };
    resolvedRepo = "";
    publishPullRequest = false;
  }
  if (!resolvedRepo && !executionTarget) {
    return { ok: false, error: "", task };
  }
  return {
    ok: true,
    task,
    extras: {
      customAgentId: agent.id,
      customAgentVersion: overrides.customAgentVersion,
      orgId,
      ...(employeeToolPolicyVersion !== undefined ? { employeeToolPolicyVersion } : {}),
      ...(executionTarget ? { executionTarget } : {}),
      harness: overrides.harness,
      employeeLabel: agent.config.name?.trim() || agent.slug,
      ...(resolvedRepo ? { repoUrl: resolvedRepo } : {}),
      publishPullRequest,
    },
  };
}

/** The name and picture of the employee behind a coding run in Slack. `null` keeps the app's own persona. */
export async function slackIdentityForEmployee(
  env: Pick<Env, "AGENT_AUDIT">,
  orgId: string | undefined,
  employeeId: string | undefined,
): Promise<SlackIdentity | null> {
  if (!env.AGENT_AUDIT || !employeeId) return null;
  // A post must not fail because of its name.
  const agent = await getCustomAgentById(env, orgId ?? DASHBOARD_ORG_ID, employeeId, { includeArchived: true }).catch(() => null);
  return agent ? slackEmployeeIdentity(agent.config) : null;
}

export function chatLaneActorId(
  env: Pick<Env, "CHAT_EMPLOYEE_ACTOR">,
  threadName: string | undefined,
): string | undefined {
  if (!threadName) return undefined;
  if (parseSlackThreadName(threadName) || parseChatThreadName(threadName)) {
    const actor = env.CHAT_EMPLOYEE_ACTOR?.trim();
    return actor || undefined;
  }
  return undefined;
}

export function isChatIngressThreadName(threadName: string): boolean {
  return parseSlackThreadName(threadName) !== null || parseChatThreadName(threadName) !== null;
}

function summarizeEmployeePayload(payload: Record<string, unknown>, tool: string): string {
  // The address is what the person approves. Other arguments must not push it off the card.
  if (tool === "browser_open") return `url=${JSON.stringify(payload.url)}`;
  const keys = Object.keys(payload).sort().slice(0, 8);
  const preview = keys.map((key) => `${key}=${JSON.stringify(payload[key]).slice(0, 120)}`).join("; ");
  return preview || `${tool} (empty payload)`;
}

/** Discord allows 2000 characters in a message. A cut payload says so. */
function clipPreview(preview: string): string {
  const limit = 1500;
  return preview.length <= limit ? preview
    : `${preview.slice(0, limit)}… (${preview.length - limit} more characters, full payload in the dashboard under What it may do)`;
}

/** Post an exact-payload employee-tool approval card into the originating chat thread. */
export async function notifyEmployeeToolApprovalInChat(
  env: Env,
  record: Pick<
    EmployeeApprovalRecord,
    "approvalId" | "employeeId" | "action" | "payload" | "executionContextId" | "orgId" | "accountId"
  > & { employeeLabel?: string },
): Promise<void> {
  const threadName = record.executionContextId?.trim() ?? "";
  if (!threadName || !isChatIngressThreadName(threadName)) return;
  const slackIds = parseSlackThreadName(threadName);
  const token = env.SLACK_BOT_TOKEN?.trim();
  if (record.accountId || record.action === "gmail_read" || record.action.startsWith("integrations.")) {
    const text = "A private employee tool call needs approval. The connected account owner can review it in the dashboard under What it may do.";
    const relay = slackIds && token
      ? deliverSlackThreadReply(env, slackIds, `employee-private:${record.approvalId}`, { text })
      : postToChatThread(env, threadName, text);
    if (relay) await relay.catch(() => undefined);
    return;
  }
  const preview = summarizeEmployeePayload(record.payload, record.action);
  const label = record.employeeLabel ?? record.employeeId;
  if (slackIds && token) {
    await deliverSlackThreadReply(env, slackIds, `employee:${record.approvalId}`, {
      text: `Employee action approval · ${label} · ${record.action}`,
      native: {
        // A link preview would fetch the address before anyone approves it.
        unfurl_links: false, unfurl_media: false,
        blocks: buildEmployeeToolApprovalBlocks({
          threadKey: threadName,
          approvalId: record.approvalId,
          employeeId: record.employeeId,
          orgId: record.orgId,
          tool: record.action,
          employeeLabel: label,
          payloadPreview: preview,
        }),
      },
    }).catch(() => undefined);
    return;
  }
  const chatIds = parseChatThreadName(threadName);
  if (chatIds?.platform === "discord") {
    const bot = env.DISCORD_BOT_TOKEN?.trim();
    if (!bot) return;
    const content =
      `Employee action approval\nBot: ${label}\nTool: ${record.action}\nPayload: ${clipPreview(preview)}\n` +
      `Use the buttons to approve or reject.`;
    await discordApi("employee approval", `/channels/${chatIds.conversationId}/messages`, {
      method: "POST",
      botToken: bot,
      body: {
        content: content.slice(0, 2000),
        allowed_mentions: NO_MENTIONS,
        flags: 4, // SUPPRESS_EMBEDS: no link preview before the approval.
        components: [{
          type: 1,
          components: [
            { type: 2, style: 3, label: "Approve", custom_id: buildEmployeeDecisionData(true, record.approvalId) },
            { type: 2, style: 4, label: "Reject", custom_id: buildEmployeeDecisionData(false, record.approvalId) },
          ],
        }],
      },
    }).catch(() => undefined);
    return;
  }
  if (chatIds?.platform === "telegram") {
    const tg = env.TELEGRAM_BOT_TOKEN?.trim();
    if (!tg) return;
    await telegramApi(tg, "sendMessage", {
      chat_id: chatIds.conversationId,
      ...(chatIds.topicId ? { message_thread_id: Number(chatIds.topicId) } : {}),
      text:
        `Employee action approval\nBot: ${label}\nTool: ${record.action}\n` +
        `${clipPreview(preview)}\nApprove: ${buildEmployeeDecisionData(true, record.approvalId)}\n` +
        `Reject: ${buildEmployeeDecisionData(false, record.approvalId)}`.slice(0, 4000),
      link_preview_options: { is_disabled: true },
    }).catch(() => undefined);
    return;
  }
  const relay = postToChatThread(env, threadName, `Employee action pending approval: ${record.action} (${record.approvalId})`);
  if (relay) await relay.catch(() => undefined);
}

export async function decideChatEmployeeToolApproval(
  env: Env,
  input: { orgId: string; threadKey: string; approvalId: string; approved: boolean; decidedBy: string },
): Promise<{ ok: true; status: string } | { ok: false; error: string }> {
  if (!env.AGENT_AUDIT) return { ok: false, error: "Employee policy storage is unavailable." };
  if (!isChatIngressThreadName(input.threadKey)) {
    return { ok: false, error: "This employee approval does not belong to this chat thread." };
  }
  const row = await env.AGENT_AUDIT.prepare(
    `SELECT employee_id, execution_context_id, status, account_id, action FROM employee_tool_approvals WHERE org_id = ? AND approval_id = ? LIMIT 1`,
  )
    .bind(input.orgId, input.approvalId)
    .first<{ employee_id: string; execution_context_id: string | null; status: string; account_id: string | null; action: string }>();
  if (!row?.employee_id) return { ok: false, error: "This employee approval is unknown or expired." };
  if (row.execution_context_id !== input.threadKey) {
    return { ok: false, error: "This employee approval does not belong to this chat thread." };
  }
  if (row.account_id || row.action === "gmail_read" || row.action.startsWith("integrations.")) {
    return { ok: false, error: "Only the connected account owner can decide this approval in the dashboard under What it may do." };
  }
  if (row.status !== "pending") {
    return { ok: false, error: "This approval is already resolved or expired — nothing to do." };
  }
  const decided = await decideEmployeeActionApproval(env, {
    orgId: input.orgId,
    employeeId: row.employee_id,
    approvalId: input.approvalId,
    approved: input.approved,
    decidedBy: input.decidedBy,
    requirePendingTransition: true,
  });
  if (!decided || decided.status !== (input.approved ? "approved" : "denied")) {
    return { ok: false, error: "This approval is already resolved or expired — nothing to do." };
  }
  return { ok: true, status: decided.status };
}
