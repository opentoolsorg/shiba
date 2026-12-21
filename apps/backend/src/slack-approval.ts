/**
 * Block Kit approval with an approver allowlist (PLAN T15).
 *
 * Security model: a valid Slack signature proves the request came from
 * Slack — it proves nothing about who clicked. A Block Kit button in a
 * channel is clickable by every member, so the human behind the click is
 * authorized separately against SLACK_APPROVERS. Unset/empty means nobody
 * can approve from Slack — never "anyone in the channel".
 *
 * The button value is a pointer ({threadKey, approvalId}), not a
 * capability. It is re-resolved server-side and honored only while the
 * approval is still pending (Slack messages never expire; last week's card
 * must not start a run).
 *
 * The handler acks within Slack's 3s window and does the dispatch behind
 * `ctx.waitUntil` when a context is provided.
 */
import { APPROVAL_STALE_HASH_REFUSAL, approvalPresentation } from "@shiba/shared";
import type { Env } from "./env.js";
import type { ApprovalKind } from "./pending-approvals.js";
import { redactSecrets } from "./security.js";
import { slackChannel, slackTransport } from "./channels/slack/index.js";
import type { ChannelPublicationCardInput, ChannelPublicationResult } from "./ports/channel/index.js";
import { parseSlackCommandScope, parseSlackThreadName, slackApprovalOrchestratorName } from "./slack-thread.js";
import { answerSlackUiBlock, type SlackUiPayload } from "./slack-ui-blocks.js";
import { log } from "./obs/log.js";
import { isApprover, parseApproverAllowlist } from "./slack-approvers.js";
import { deliverSlackThreadReply, SEND_SLACK_REPLY_ACTION, sendReviewedSlackReply } from "./slack-reply-review.js";
import { fetchNoRedirect } from "./no-redirect-fetch.js";
export { isApprover, parseApproverAllowlist };

export const SLACK_INTERACT_PATH = "/api/slack/interact";

export const APPROVE_ACTION_ID = "approve";
export const REJECT_ACTION_ID = "reject";
export const EMPLOYEE_APPROVE_ACTION_ID = "employee_approve";
export const EMPLOYEE_REJECT_ACTION_ID = "employee_reject";

export interface ApprovalPointer {
  threadKey: string;
  approvalId: string;
  /** Frozen input hash for hash-bound approvals. Legacy cards may omit it. */
  inputHash?: string;
}

export interface SlackApprovalEnv {
  SLACK_SIGNING_SECRET?: string;
  SLACK_APPROVERS?: string;
}

export interface SlackApprovalDeps {
  /** Re-resolve the pointer server-side. False = already resolved/replayed. */
  isUnresolved?: (pointer: ApprovalPointer) => Promise<boolean>;
  /** Approve path: resolves the pending call and starts the run. */
  dispatchApprove?: (pointer: ApprovalPointer, userId: string) => Promise<{ result: string }>;
  /** Reject path: resolves the pending call, starts no container. */
  dispatchReject?: (pointer: ApprovalPointer, userId: string) => Promise<{ result: string }>;
  /** Ephemeral reply via response_url. Defaults to a best-effort POST. */
  respond?: (responseUrl: string, text: string) => Promise<void>;
  /** Replace the clicked card via response_url. Defaults to a best-effort POST. */
  replaceCard?: (responseUrl: string, body: Record<string, unknown>) => Promise<void>;
  /** Fallback when no dispatch callbacks are injected. */
  orchestratorStub?: { fetch: (request: Request) => Promise<Response> };
  /** Resolve the DO that owns this pointer; mention cards live on thread DOs. */
  resolveOrchestrator?: (threadKey: string) => Promise<{ fetch: (request: Request) => Promise<Response> }>;
}

export interface ExecutionContextLike {
  waitUntil: (promise: Promise<unknown>) => void;
}

/** Encode a pointer for a button value. Pointer only — no task content. */
export function buildApprovalValue(pointer: ApprovalPointer): string {
  return JSON.stringify({
    threadKey: pointer.threadKey,
    approvalId: pointer.approvalId,
    ...(pointer.inputHash ? { inputHash: pointer.inputHash } : {}),
  });
}

/** Decode a button value back to a pointer. Throws on anything else. */
export function parseApprovalValue(value: string): ApprovalPointer {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error("Invalid approval value: not JSON.");
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("Invalid approval value: not a pointer.");
  }
  const { threadKey, approvalId, inputHash } = parsed as Record<string, unknown>;
  if (typeof threadKey !== "string" || threadKey === "" || typeof approvalId !== "string" || approvalId === "") {
    throw new Error("Invalid approval value: pointer requires threadKey and approvalId.");
  }
  if (inputHash !== undefined && (typeof inputHash !== "string" || !/^[a-f0-9]{64}$/.test(inputHash)))
    throw new Error("Invalid approval value: inputHash must be a SHA-256 hex digest.");
  return { threadKey, approvalId, ...(typeof inputHash === "string" ? { inputHash } : {}) };
}

export interface ApprovalCardInput extends ApprovalPointer {
  /** Repository URL for run approvals; the sending mailbox for email kinds. */
  repoUrl: string;
  task: string;
  workspaceLabel?: string;
  canvasUrl?: string;
  liveCanvas?: boolean;
  publishPullRequest?: boolean;
  computer?: boolean;
  /** PendingApproval kind — "email_send" / "email_delete" get email copy. */
  kind?: ApprovalKind;
  /** Saved employee profile label for run cards. */
  employeeLabel?: string;
  /**
   * Human-readable requester for email kinds (e.g. the mailbox's agent
   * label). Falls back to the mailbox address the record already carries.
   */
  agent?: string;
  /** Coding agent the run will execute — shown so the human approves it too. */
  harness?: string;
  /** Reasoning effort frozen into the run (e.g. from `!fast`/`!deep`) — shown so the human approves it too. */
  reasoningEffort?: string;
  /** Test command as argv — shown so the human approves it too. */
  testCommand?: string[];
  /** Canonical requester shown on every approval surface. */
  actor?: string;
  /** Hash of the exact frozen run input, when the approval kind has one. */
  inputHash?: string;
  /** Canonical expiry timestamp shown on every approval surface. */
  expiresAt?: number;
}

function safeCanvasUrl(value: string | undefined): value is string {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.hash;
  } catch {
    return false;
  }
}

export function slackCanvasUrl(hostname: string | undefined): string | undefined {
  if (!hostname) return undefined;
  try {
    const base = new URL(hostname.includes("://") ? hostname : `https://${hostname}`);
    if (base.protocol !== "https:" || base.username || base.password || base.port) return undefined;
    return new URL("/app/", base).toString();
  } catch {
    return undefined;
  }
}

/**
 * Slack mrkdwn escaping for untrusted interpolations: `&`, `<`, `>`
 * are the characters Slack's parser honors (`<@U…>`/`<!channel>`
 * mention syntax and entity refs), so escaping them renders attacker
 * text literally. Email-kind fields carry inbound mail content — the
 * task phrase embeds to_addr and subject — that an outside sender
 * controls, unlike the run-kind fields built from dashboard input.
 */
export function escapeMrkdwn(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

// Slack rejects a section over 3000 chars; the full task stays on the dashboard card.
const CARD_TASK_LIMIT = 2000;
function clipTask(task: string): string {
  if (escapeMrkdwn(task).length <= CARD_TASK_LIMIT) return task;
  let length = 0;
  let prefix = "";
  for (const character of task) {
    const size = escapeMrkdwn(character).length;
    if (length + size > CARD_TASK_LIMIT) break;
    prefix += character;
    length += size;
  }
  return `${prefix}… (${task.length - prefix.length} more chars, full task on the dashboard)`;
}

/**
 * Plain-text mirror of the card headline for the chat.postMessage
 * `text` field — notifications and other block-less surfaces render
 * it, so it carries the same requester the mrkdwn headline does
 * rather than the bare action phrase.
 */
export function slackApprovalPresentation(input: ApprovalCardInput): ReturnType<typeof approvalPresentation> {
  return approvalPresentation({
    actor: input.actor ?? input.agent ?? input.employeeLabel ?? (input.kind === "email_send" || input.kind === "email_delete" ? input.repoUrl : input.threadKey),
    target: input.workspaceLabel ?? input.repoUrl,
    action: input.task,
    inputHash: input.inputHash,
    expiresAt: input.expiresAt,
  });
}

function escapedPresentationLines(input: ApprovalCardInput, markdown: boolean): string {
  return slackApprovalPresentation(input).fields.map((field) => {
    const value = field.id === "action" ? clipTask(field.value) : field.value;
    return markdown ? `*${field.label}:* ${escapeMrkdwn(value)}` : `${field.label}: ${escapeMrkdwn(value)}`;
  }).join("\n");
}

function approvalSupplementText(input: ApprovalCardInput, markdown: boolean): string {
  const label = (text: string) => markdown ? `*${text}:*` : `${text}:`;
  const canvasUrl = safeCanvasUrl(input.canvasUrl) ? input.canvasUrl : undefined;
  return (input.employeeLabel ? `\n${label("Bot")} ${escapeMrkdwn(input.employeeLabel)}` : "") +
    (input.harness ? `\n${label("Agent")} ${escapeMrkdwn(input.harness)}` : "") +
    (input.reasoningEffort ? `\n${label("Reasoning effort")} ${escapeMrkdwn(input.reasoningEffort)}` : "") +
    (input.computer ? "\nUses a cloud computer." : "") +
    (input.testCommand?.length ? `\n${label("Tests")} ${escapeMrkdwn(input.testCommand.join(" "))}` : "") +
    (input.kind === "pr_publish" ? `\n${label("External Action")} Push this frozen snapshot and publish its pull request.` : input.publishPullRequest ? "\nPublication requested. A separate approval is required after the changes are ready." : "") +
    (canvasUrl
      ? markdown
        ? `\n<${escapeMrkdwn(canvasUrl)}|${input.liveCanvas ? "Live Web Canvas" : "Open Shiba"}>`
        : `\n${input.liveCanvas ? "Live Web Canvas" : "Open Shiba"}: ${escapeMrkdwn(canvasUrl)}`
      : "");
}

export function approvalCardText(input: ApprovalCardInput): string {
  return `Approval requested\n${escapedPresentationLines(input, false)}${approvalSupplementText(input, false)}`;
}

/**
 * Block Kit approval card. Renders the exact structured input that will
 * execute (same discipline as the dashboard approval cards) and two
 * buttons whose values are pointers back to the pending approval.
 * Email kinds render the megaplan's copy — "Agent X requests email send
 * to Y: subject" — where X is the mailbox/agent identity and the
 * record's task already carries the action phrase ("email send to
 * Y: subject" / "email delete of id \"subject\""). Those fields are
 * mrkdwn-escaped: the task phrase embeds an untrusted sender address
 * and subject, so raw interpolation would let an inbound mail body
 * inject `<!channel>`-style mentions or mangled formatting.
 */
export function buildApprovalBlocks(input: ApprovalCardInput): unknown[] {
  const value = buildApprovalValue({ threadKey: input.threadKey, approvalId: input.approvalId, ...(input.inputHash ? { inputHash: input.inputHash } : {}) });
  const presentation = slackApprovalPresentation(input);
  const headline = `*Approval requested*\n${escapedPresentationLines(input, true)}${approvalSupplementText(input, true)}`;
  return [
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: headline,
      },
    },
    {
      type: "context",
      elements: [{
        type: "mrkdwn",
        text: `thread \`${escapeMrkdwn(input.threadKey)}\` · approval \`${escapeMrkdwn(input.approvalId)}\``,
      }],
    },
    {
      type: "actions",
      elements: [
        { type: "button", text: { type: "plain_text", text: presentation.approveLabel }, style: "primary", action_id: APPROVE_ACTION_ID, value },
        { type: "button", text: { type: "plain_text", text: presentation.denyLabel }, style: "danger", action_id: REJECT_ACTION_ID, value },
      ],
    },
  ];
}

/**
 * Post a publication approval to Slack's legacy thread or slash-command destination.
 * `unrouted` means the legacy caller fallback applies; it is not a delivery failure.
 */
export async function postSlackPublicationApproval(
  env: Env,
  input: ChannelPublicationCardInput,
): Promise<ChannelPublicationResult> {
  const slack = parseSlackThreadName(input.ownerId);
  const commandScope = parseSlackCommandScope(input.threadKey);
  const channel = slack?.channelId ?? commandScope?.channelId;
  const adapter = channel ? slackChannel.createAdapter(env) : null;
  if (!channel || !adapter) return { status: "unrouted" };
  const card: ApprovalCardInput = {
    threadKey: input.threadKey,
    approvalId: input.approvalId,
    repoUrl: input.repoUrl,
    task: input.task,
    kind: "pr_publish",
    publishPullRequest: true,
    ...(input.canvasUrl ? { canvasUrl: input.canvasUrl } : {}),
    ...(input.liveCanvas ? { liveCanvas: true } : {}),
    ...(input.actor ? { actor: input.actor } : {}),
    ...(input.inputHash ? { inputHash: input.inputHash } : {}),
    ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
  };
  const blocks = buildApprovalBlocks(card);
  // A thread in a channel shared outside the workspace holds its cards in one
  // authorized reviewer's DM rather than publishing task text to the other
  // organization. A slash-command destination has no thread identity yet, so it
  // keeps the direct post.
  if (slack) {
    await deliverSlackThreadReply(env, slack, `publication:${input.approvalId}`, {
      text: input.text,
      native: { blocks },
      persona: "reviewer",
    });
    return { status: "posted" };
  }
  await adapter.post({
    placeId: channel,
    text: input.text,
    native: { blocks },
    persona: "reviewer",
  });
  return { status: "posted" };
}

export interface EmployeeToolApprovalPointer {
  kind: "employee_tool";
  threadKey: string;
  approvalId: string;
  employeeId: string;
  orgId: string;
}

export function buildEmployeeToolApprovalValue(pointer: EmployeeToolApprovalPointer): string {
  return JSON.stringify(pointer);
}

export function parseEmployeeToolApprovalValue(value: string): EmployeeToolApprovalPointer {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error("Invalid employee approval value: not JSON.");
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("Invalid employee approval value: not a pointer.");
  }
  const record = parsed as Record<string, unknown>;
  if (
    record.kind !== "employee_tool" ||
    typeof record.threadKey !== "string" ||
    record.threadKey === "" ||
    typeof record.approvalId !== "string" ||
    record.approvalId === "" ||
    typeof record.employeeId !== "string" ||
    record.employeeId === "" ||
    typeof record.orgId !== "string" ||
    record.orgId === ""
  ) {
    throw new Error("Invalid employee approval value: pointer requires threadKey, approvalId, employeeId, and orgId.");
  }
  return {
    kind: "employee_tool",
    threadKey: record.threadKey,
    approvalId: record.approvalId,
    employeeId: record.employeeId,
    orgId: record.orgId,
  };
}

export function buildEmployeeToolApprovalBlocks(input: {
  threadKey: string;
  approvalId: string;
  employeeId: string;
  orgId: string;
  tool: string;
  employeeLabel: string;
  payloadPreview: string;
}): unknown[] {
  const value = buildEmployeeToolApprovalValue({
    kind: "employee_tool",
    threadKey: input.threadKey,
    approvalId: input.approvalId,
    employeeId: input.employeeId,
    orgId: input.orgId,
  });
  const headline =
    `*Employee action approval*\n*Bot:* ${escapeMrkdwn(input.employeeLabel)}\n*Tool:* ${escapeMrkdwn(input.tool)}\n` +
    `*Payload:* ${escapeMrkdwn(clipTask(input.payloadPreview))}`;
  return [
    { type: "section", text: { type: "mrkdwn", text: headline } },
    {
      type: "context",
      elements: [{
        type: "mrkdwn",
        text: `thread \`${escapeMrkdwn(input.threadKey)}\` · approval \`${escapeMrkdwn(input.approvalId)}\``,
      }],
    },
    {
      type: "actions",
      elements: [
        {
          type: "button",
          text: { type: "plain_text", text: "Approve Action" },
          style: "primary",
          action_id: EMPLOYEE_APPROVE_ACTION_ID,
          value,
        },
        {
          type: "button",
          text: { type: "plain_text", text: "Reject" },
          style: "danger",
          action_id: EMPLOYEE_REJECT_ACTION_ID,
          value,
        },
      ],
    },
  ];
}

interface BlockActionPayload {
  uiPayload?: SlackUiPayload;
  userId: string;
  actionId: string;
  pointer?: ApprovalPointer;
  employeePointer?: EmployeeToolApprovalPointer;
  employeeThreadKey?: string;
  responseUrl: string;
  /** Blocks of the clicked card — kept so the decision can replace it in place. */
  blocks: unknown[];
}

/**
 * Whether a click came from where its card was delivered: the approval's own
 * thread or, for a channel shared outside the workspace, the reviewer's DM
 * (see deliverSlackThreadReply). Only this app can post a card with its own
 * buttons, and the approver allowlist still decides who may use them.
 */
function clickedOnDeliveredCard(threadKey: string, teamId?: string, channelId?: string, threadTs?: string): boolean {
  const thread = parseSlackThreadName(threadKey);
  if (!thread || teamId !== thread.teamId || !channelId) return false;
  if (channelId === thread.channelId) return threadTs === thread.threadTs;
  return channelId.startsWith("D") && !thread.channelId.startsWith("D");
}

function parseBlockActionsPayload(payloadParam: string | null): BlockActionPayload {
  if (!payloadParam) {
    throw new Error("Missing interaction payload.");
  }
  let payload: unknown;
  try {
    payload = JSON.parse(payloadParam);
  } catch {
    throw new Error("Interaction payload is not valid JSON.");
  }
  if (typeof payload !== "object" || payload === null) {
    throw new Error("Interaction payload has an unexpected shape.");
  }
  const record = payload as Record<string, unknown>;
  const user = record.user as { id?: unknown } | undefined;
  const userId = typeof user?.id === "string" ? user.id : "";
  const actions = record.actions;
  const first = Array.isArray(actions) ? (actions[0] as { action_id?: unknown; value?: unknown } | undefined) : undefined;
  const actionId = typeof first?.action_id === "string" ? first.action_id : "";
  const value = typeof first?.value === "string" ? first.value : "";
  const responseUrl = typeof record.response_url === "string" ? (record.response_url as string) : "";
  const message = record.message as { blocks?: unknown; thread_ts?: string; ts?: string } | undefined;
  const container = record.container as { thread_ts?: string } | undefined;
  const threadTs = message?.thread_ts ?? container?.thread_ts ?? message?.ts;
  const blocks = Array.isArray(message?.blocks) ? (message.blocks as unknown[]) : [];
  if (userId === "" || actionId === "" || (!actionId.startsWith("ui_block:") && value === "") || responseUrl === "") {
    throw new Error("Interaction payload is missing user, action, value, or response_url.");
  }
  if (!isSlackResponseUrl(responseUrl)) {
    throw new Error("Invalid Slack response URL.");
  }
  if (actionId.startsWith("ui_block:")) return { userId, actionId, responseUrl, blocks, uiPayload: record as SlackUiPayload };
  const employeeAction = actionId === EMPLOYEE_APPROVE_ACTION_ID || actionId === EMPLOYEE_REJECT_ACTION_ID;
  if (employeeAction) {
    const team = record.team as { id?: string } | undefined;
    const channel = record.channel as { id?: string } | undefined;
    const employeePointer = parseEmployeeToolApprovalValue(value);
    if (!clickedOnDeliveredCard(employeePointer.threadKey, team?.id, channel?.id, threadTs)) throw new Error("Employee approval does not belong to this chat thread.");
    return {
      userId,
      actionId,
      employeePointer,
      employeeThreadKey: employeePointer.threadKey,
      responseUrl,
      blocks,
    };
  }
  const pointer = parseApprovalValue(value);
  const thread = parseSlackThreadName(pointer.threadKey);
  const command = parseSlackCommandScope(pointer.threadKey);
  if (pointer.threadKey.startsWith("slack-command:") && !command) {
    throw new Error("Invalid Slack command approval scope.");
  }
  if (command) {
    const team = record.team as { id?: string } | undefined;
    const channel = record.channel as { id?: string } | undefined;
    if (team?.id !== command.teamId || channel?.id !== command.channelId) {
      throw new Error("Approval does not belong to this Slack workspace and channel.");
    }
  }
  if (thread) {
    const team = record.team as { id?: string } | undefined;
    const channel = record.channel as { id?: string } | undefined;
    if (!clickedOnDeliveredCard(pointer.threadKey, team?.id, channel?.id, threadTs)) {
      throw new Error("Approval does not belong to this Slack workspace and thread.");
    }
  }
  return { userId, actionId, pointer, responseUrl, blocks };
}

export function isSlackResponseUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      ["hooks.slack.com", "hooks.slack-gov.com"].includes(url.hostname) &&
      url.username === "" && url.password === "" && url.port === "" &&
      url.pathname.startsWith("/actions/");
  } catch {
    return false;
  }
}

async function respondEphemeral(
  responseUrl: string,
  text: string,
  respond?: SlackApprovalDeps["respond"],
): Promise<void> {
  if (respond) {
    await respond(responseUrl, text);
    return;
  }
  // Callback failure must not fail the already-acknowledged interaction.
  try {
    await fetchNoRedirect(fetch, responseUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ response_type: "ephemeral", replace_original: false, text }),
    });
  } catch {
    // Intentionally swallowed — the ack already went out.
  }
}

/**
 * Swap the clicked card for a receipt: its blocks minus the buttons, plus who
 * decided. A payload without `message.blocks` leaves just the decision line.
 */
async function replaceCardWithDecision(
  interaction: BlockActionPayload,
  outcome: "approved" | "rejected" | "expired",
  replaceCard?: SlackApprovalDeps["replaceCard"],
): Promise<void> {
  const kept = interaction.blocks.filter(
    (block) => typeof block === "object" && block !== null && (block as { type?: unknown }).type !== "actions",
  );
  const decision =
    outcome === "approved" ? "Approved" : outcome === "rejected" ? "Rejected" : "Expired";
  // An action decision only records consent. It starts no run, so the card must not promise one.
  const status = outcome === "expired"
    ? "approval expired"
    : interaction.employeePointer
      ? outcome === "approved" ? "action allowed. nothing runs until the employee asks for it again" : "action not allowed"
      : outcome === "approved" ? "run starting" : "no run started";
  const body: Record<string, unknown> = {
    replace_original: true,
    text: `${decision} by <@${interaction.userId}>. ${status}.`,
    blocks: [
      ...kept,
      {
        type: "context",
        elements: [
          { type: "mrkdwn", text: `*${decision}* by <@${interaction.userId}>. ${status}` },
        ],
      },
    ],
  };
  if (replaceCard) {
    await replaceCard(interaction.responseUrl, body);
    return;
  }
  const response = await fetchNoRedirect(fetch, interaction.responseUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`Slack response_url replace failed (${response.status}).`);
  }
}

async function dispatchToOrchestrator(
  stub: { fetch: (request: Request) => Promise<Response> },
  pointer: ApprovalPointer,
  approved: boolean,
  userId: string,
): Promise<{ result: string }> {
  const response = await stub.fetch(
    new Request("https://internal/api/approvals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        threadKey: pointer.threadKey,
        approvalId: pointer.approvalId,
        approved,
        decidedBy: userId,
        source: "slack",
        ...(pointer.inputHash ? { expectedInputHash: pointer.inputHash } : {}),
      }),
    }),
  );
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = {};
  }
  if (!response.ok) {
    const error = typeof body === "object" && body !== null && typeof (body as { error?: unknown }).error === "string"
      ? (body as { error: string }).error
      : "";
    throw new Error(error || `Approval dispatch failed (${response.status}).`);
  }
  const result =
    typeof body === "object" && body !== null && typeof (body as { result?: unknown }).result === "string"
      ? (body as { result: string }).result
      : "";
  if (result === "") {
    throw new Error("Approval dispatch returned no recorded outcome.");
  }
  return { result };
}

/**
 * Handle POST /api/slack/interact (block_actions). Returns null for any
 * other path or method so the Worker can fall through. Always acks 200 on
 * a well-formed signed interaction — including refusals — so Slack does
 * not retry; only a bad signature is a 401.
 */
export async function handleSlackInteract(
  request: Request,
  env: Env & SlackApprovalEnv,
  deps: SlackApprovalDeps = {},
  ctx?: ExecutionContextLike,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== SLACK_INTERACT_PATH || request.method !== "POST") {
    return null;
  }
  // The raw body is the exact signed payload — parse the form after verifying.
  const rawBody = await request.text();
  const verified = await slackTransport.verify(rawBody, request.headers, env);
  if (!verified.ok) {
    return Response.json({ error: verified.error }, { status: verified.status });
  }
  const action = slackTransport.parse(rawBody);
  if (action?.kind === "action" && action.actionId === SEND_SLACK_REPLY_ACTION) {
    const payload = action.raw as { actions?: unknown[]; response_url?: unknown };
    const responseUrl = payload.response_url;
    if (!Array.isArray(payload.actions) || payload.actions.length !== 1 ||
      typeof responseUrl !== "string" || !isSlackResponseUrl(responseUrl)) {
      return Response.json({ error: "Invalid Slack reply review." }, { status: 400 });
    }
    const work = sendReviewedSlackReply(env, {
      id: action.value, teamId: action.workspaceId ?? "", dm: action.placeId, userId: action.actorId,
    }).catch(() => "Delivery could not be confirmed. Check the thread before sending manually.")
      .then((text) => respondEphemeral(responseUrl, text, deps.respond));
    if (ctx) ctx.waitUntil(work);
    else await work;
    return new Response("", { status: 200 });
  }
  let interaction: BlockActionPayload;
  try {
    interaction = parseBlockActionsPayload(new URLSearchParams(rawBody).get("payload"));
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Invalid interaction payload." },
      { status: 400 },
    );
  }

  // The signature authenticates Slack, not the human. Empty list = nobody.
  const approvers = parseApproverAllowlist(env.SLACK_APPROVERS);
  if (!isApprover(interaction.userId, approvers)) {
    const refusal = respondEphemeral(
      interaction.responseUrl,
      "Unauthorized. You cannot approve this run.",
      deps.respond,
    );
    if (ctx) {
      ctx.waitUntil(refusal);
    } else {
      await refusal;
    }
    return Response.json({ response_type: "ephemeral", text: "Unauthorized. You cannot approve this run." });
  }

  if (interaction.uiPayload) {
    const work = (async () => {
      try {
        const text = await answerSlackUiBlock(env, interaction.uiPayload!);
        if (text === null) return;
        const body = { replace_original: true, text, blocks: [{ type: "section", text: { type: "plain_text", text } }] };
        if (deps.replaceCard) await deps.replaceCard(interaction.responseUrl, body);
        else await fetchNoRedirect(fetch, interaction.responseUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      } catch (error) {
        await respondEphemeral(interaction.responseUrl, error instanceof Error ? error.message : "Question answer could not be recorded.", deps.respond);
      }
    })();
    if (ctx) ctx.waitUntil(work);
    else await work;
    return new Response("", { status: 200 });
  }

  if (![APPROVE_ACTION_ID, REJECT_ACTION_ID, EMPLOYEE_APPROVE_ACTION_ID, EMPLOYEE_REJECT_ACTION_ID].includes(interaction.actionId)) {
    return Response.json({ error: "Unknown approval action." }, { status: 400 });
  }

  const approved =
    interaction.actionId === APPROVE_ACTION_ID || interaction.actionId === EMPLOYEE_APPROVE_ACTION_ID;

  if (interaction.employeePointer) {
    const { decideChatEmployeeToolApproval } = await import("./chat-employee.js");
    const pointer = interaction.employeePointer;
    const work = (async () => {
      const result = await decideChatEmployeeToolApproval(env, {
        orgId: pointer.orgId,
        threadKey: interaction.employeeThreadKey ?? "",
        approvalId: pointer.approvalId,
        approved,
        decidedBy: `slack:${interaction.userId}`,
      });
      if (!result.ok) {
        await respondEphemeral(interaction.responseUrl, result.error, deps.respond);
        return;
      }
      await replaceCardWithDecision(interaction, approved ? "approved" : "rejected", deps.replaceCard).catch((error: unknown) => {
        log.error("Slack employee approval card update failed", redactSecrets(String(error)));
      });
    })();
    const reported = work.catch((error: unknown) => {
      log.error("Slack employee approval dispatch failed", redactSecrets(String(error)));
      return respondEphemeral(
        interaction.responseUrl,
        "The decision could not be recorded. Contact the installation administrator.",
        deps.respond,
      );
    });
    if (ctx) ctx.waitUntil(reported);
    else await reported;
    return new Response("", { status: 200 });
  }

  if (!interaction.pointer) {
    return Response.json({ error: "Missing run approval pointer." }, { status: 400 });
  }

  // Re-resolve the pointer server-side; stale/replayed clicks resolve nothing.
  const isUnresolved = deps.isUnresolved ?? (async () => true);
  if (!(await isUnresolved(interaction.pointer))) {
    const stale = respondEphemeral(
      interaction.responseUrl,
      "This approval is already resolved. Nothing to do.",
      deps.respond,
    );
    if (ctx) {
      ctx.waitUntil(stale);
    } else {
      await stale;
    }
    return Response.json({ response_type: "ephemeral", text: "This approval is already resolved." });
  }

  const runPointer = interaction.pointer;
  const approvedRun = interaction.actionId === APPROVE_ACTION_ID;
  const stubFor = async (pointer: ApprovalPointer) => {
    if (deps.resolveOrchestrator) return deps.resolveOrchestrator(slackApprovalOrchestratorName(pointer.threadKey, env));
    if (deps.orchestratorStub) return deps.orchestratorStub;
    throw new Error("Approval dispatch is not configured.");
  };
  const dispatchApprove = deps.dispatchApprove ??
    (async (pointer: ApprovalPointer, userId: string) =>
      dispatchToOrchestrator(await stubFor(pointer), pointer, true, userId));
  const dispatchReject = deps.dispatchReject ??
    (async (pointer: ApprovalPointer, userId: string) =>
      dispatchToOrchestrator(await stubFor(pointer), pointer, false, userId));
  const work = (async () => {
    const dispatch = approvedRun ? dispatchApprove : dispatchReject;
    const { result } = await dispatch(runPointer, interaction.userId);
    const outcome =
      result === "approved" || result === "rejected" || result === "expired" ? result : null;
    if (outcome === null) {
      throw new Error(`Unexpected approval outcome: ${result}`);
    }
    // The dispatch landed — retire the buttons and show the recorded outcome,
    // not the clicked action (stale/concurrent cards can disagree).
    await replaceCardWithDecision(interaction, outcome, deps.replaceCard).catch((error: unknown) => {
      log.error("Slack approval card update failed", redactSecrets(String(error)));
    });
  })();
  // The ack already went out, so a dispatch failure must surface to the human
  // in Slack rather than vanish into an unhandled rejection.
  const reported = work.catch((error: unknown) => {
    log.error("Slack approval dispatch failed", redactSecrets(String(error)));
    const message = error instanceof Error && error.message === APPROVAL_STALE_HASH_REFUSAL
      ? APPROVAL_STALE_HASH_REFUSAL
      : `The ${approvedRun ? "approval" : "rejection"} could not be recorded. Contact the installation administrator.`;
    return respondEphemeral(
      interaction.responseUrl,
      message,
      deps.respond,
    );
  });
  if (ctx) {
    // Ack now (<3s); the dispatch continues in the background.
    ctx.waitUntil(reported);
  } else {
    await reported;
  }
  return new Response("", { status: 200 });
}
