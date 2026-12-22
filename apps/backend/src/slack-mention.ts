/**
 * Mention dispatch (PLAN T13/T14/T16). Events already acked; this runs in waitUntil.
 * No bot token → no in-thread card and no run. No repo → ask, no run.
 */
import { CHAT_MUTE_REACTION, parseChatCommand, type ReasoningEffort } from "@shiba/shared";
import type { Env } from "./env.js";
import {
  chatCommandsEnabled,
  consumeChatReplyTier,
  isChatThreadMuted,
  pendingChatReplyEffort,
  runChatCommand,
  setChatThreadMuted,
  type ChatCommandOrchestrator,
} from "./chat-commands.js";
import { isApprover, parseApproverAllowlist } from "./slack-approvers.js";
import { tryAnswerUiBlockFallback } from "./ui-block-fallback.js";
import { redactSecrets } from "./security.js";
import { postSlackMessageWithReceipt, updateSlackMessage, deleteSlackMessage, addSlackReaction, SLACK_POST_TIMEOUT_MS } from "./slack.js";
import { deliverSlackThreadReply, slackChannelAudience } from "./slack-reply-review.js";
import { buildSlackCanvasUrl, signSlackCanvasIntake, slackCanvasOwner } from "./slack-canvas.js";
import { postSystemOne, readChoiceAnswer, type TypeSafeFetch } from "./typesafe.js";
import { buildApprovalBlocks, slackCanvasUrl } from "./slack-approval.js";
import {
  applyThreadControls,
  gatherSlackContext,
  isSlackPersonSubtype,
  MAX_CONTEXT_MESSAGES,
  parseChannelRepoMap,
  resolveSlackRepo,
  slackFileNote,
  type SlackThreadMessage,
} from "./slack-context.js";
import type { SlackEventCallbackBody } from "./slack-events.js";
import {
  slackAck,
  slackAskForRepo,
  slackAskForTask,
  slackEmployeeIdentity,
  type SlackIdentity,
  slackQueueFailed,
} from "./slack-persona.js";
import {
  buildSlackRunPayload,
  buildSlackThreadName,
  getSlackThreadStub,
  resolveSlackHarness,
  resolveThreadTs,
  slackWorkspaceTarget,
  type SlackContinuationTarget,
} from "./slack-thread.js";
import {
  chatEmployeeQueueExtras,
  chatEmployeeRosterText,
  isChatEmployeeRosterCommand,
  resolveChatEmployeeFromText,
  slackIdentityForEmployee,
} from "./chat-employee.js";
import { requestSlackMedia } from "./slack-media-output.js";
import { slackMentions } from "./channels/slack/index.js";

import { isSlackMessageTimestamp, signSlackBufferRequest, type BufferedSlackMessage } from "./slack-turn-buffer.js";
import { log } from "./obs/log.js";

const SLACK_REPLIES = "https://slack.com/api/conversations.replies";

export interface SlackMentionQueueResult {
  approvalId: string;
  approvalInputHash?: string;
  approvalExpiresAt?: number;
}

export interface SlackMentionDeps {
  bufferMessage?: (input: BufferedSlackMessage & { threadKey: string; lookupOnly?: boolean }) => Promise<{ buffered: boolean; status?: string; continuation?: SlackContinuationTarget | null }>;
  queueRun?: (input: Partial<SlackContinuationTarget> & {
    threadKey: string;
    repoUrl: string;
    task: string;
    channelId: string;
    userId: string;
    harness: string;
    workspaceTarget?: import("@shiba/shared").WorkspaceTarget;
    publishPullRequest?: boolean;
    reasoningEffort?: ReasoningEffort;
  }) => Promise<SlackMentionQueueResult>;
  postMessage?: (input: {
    channel: string;
    threadTs: string;
    text: string;
    blocks?: unknown[];
  }) => Promise<void>;
  postMessageWithReceipt?: (input: { channel: string; threadTs: string; text: string; persona?: SlackIdentity }) => Promise<{ channel: string; ts: string }>;
  updateMessage?: (input: { channel: string; ts: string; text: string; blocks?: unknown[] }) => Promise<void>;
  deleteMessage?: (input: { channel: string; ts: string }) => Promise<void>;
  addReaction?: (input: { channel: string; timestamp: string; name: string }) => Promise<void>;
  fetchThread?: (channel: string, threadTs: string) => Promise<SlackThreadMessage[]>;
  /** The thread's orchestrator, for `!stop`; defaults to the Slack thread stub. */
  threadOrchestrator?: () => Promise<ChatCommandOrchestrator>;
  /** Thread root of a reacted message; defaults to conversations.replies. */
  resolveMessageThread?: (channel: string, ts: string) => Promise<string | null>;
  /** Injected in tests to mock the TypeSafe API call for intent classification. */
  typeSafeFetch?: MentionFetchImpl;
}

interface AppMentionEvent {
  type: "app_mention" | "message";
  user?: string;
  text?: string;
  ts?: string;
  thread_ts?: string;
  channel?: string;
  channel_type?: string;
  files?: unknown;
}

function sameThreadMessage(left: SlackThreadMessage, right: SlackThreadMessage): boolean {
  if (left.eventId && left.eventId === right.eventId) return true;
  // The native history reader retains exact timestamps. Numeric-only records
  // remain compatible with existing context providers and tests.
  return left.messageTs && right.messageTs ? left.messageTs === right.messageTs : left.ts === right.ts;
}

function compareThreadMessages(left: SlackThreadMessage, right: SlackThreadMessage): number {
  if (isSlackMessageTimestamp(left.messageTs) && isSlackMessageTimestamp(right.messageTs)) {
    const [leftSeconds = "0", leftFraction = ""] = left.messageTs.split(".");
    const [rightSeconds = "0", rightFraction = ""] = right.messageTs.split(".");
    const first = BigInt(leftSeconds), second = BigInt(rightSeconds);
    if (first !== second) return first < second ? -1 : 1;
    const firstFraction = leftFraction.padEnd(20, "0"), secondFraction = rightFraction.padEnd(20, "0");
    return firstFraction === secondFraction ? 0 : firstFraction < secondFraction ? -1 : 1;
  }
  return left.ts - right.ts;
}

/** The verified trigger wins over fetched copies and always fits in context. */
function mergeIncomingMessage(history: SlackThreadMessage[], incoming: SlackThreadMessage): SlackThreadMessage[] {
  const messages: SlackThreadMessage[] = [];
  for (const message of history) {
    if (sameThreadMessage(message, incoming) || messages.some((saved) => sameThreadMessage(saved, message))) continue;
    messages.push(message);
  }
  messages.sort(compareThreadMessages);
  return [...messages.slice(-(MAX_CONTEXT_MESSAGES - 1)), incoming].sort(compareThreadMessages);
}

function asAppMention(event: unknown): AppMentionEvent | null {
  if (typeof event !== "object" || event === null) return null;
  const candidate = event as Record<string, unknown>;
  if (candidate.type !== "app_mention") return null;
  if (typeof candidate.bot_id === "string" || typeof candidate.subtype === "string") return null;
  return event as AppMentionEvent;
}

/**
 * A top-level DM to the intern is a task request, same as a channel
 * @mention. Only a person's own `message` events in an IM channel qualify —
 * bot echoes and edits/joins/leaves are not tasks.
 * Thread replies use the conversation continuation path instead.
 */
function asDirectMessage(event: unknown): AppMentionEvent | null {
  if (typeof event !== "object" || event === null) return null;
  const candidate = event as Record<string, unknown>;
  if (candidate.type !== "message" || candidate.channel_type !== "im") return null;
  if (typeof candidate.bot_id === "string" || !isSlackPersonSubtype(candidate.subtype)) return null;
  if (typeof candidate.thread_ts === "string") return null;
  return event as AppMentionEvent;
}

function asThreadReply(event: unknown): AppMentionEvent | null {
  if (typeof event !== "object" || event === null) return null;
  const candidate = event as Record<string, unknown>;
  if (candidate.type !== "message" || typeof candidate.thread_ts !== "string") return null;
  if (typeof candidate.bot_id === "string" || !isSlackPersonSubtype(candidate.subtype)) return null;
  return event as AppMentionEvent;
}

function stripMentionMarkers(text: string): string {
  return text.replace(/<@[A-Z0-9]+>/gi, " ").replace(/\s+/g, " ").trim();
}

export function isSlackAcknowledgmentOnly(text: string): boolean {
  const stripped = stripMentionMarkers(text);
  if (stripped.length > 100 || /[?？¿؟‽⁇⁈⁉❓❔]/u.test(stripped)) return false;
  const normalized = stripped.toLowerCase().replace(/:\+1:/g, "👍").replace(/\uFE0F/g, "")
    .replace(/[\p{P}\s]+/gu, " ").trim();
  return /^(?:(?:thanks|thank you|ty|ok|okay|got it|cool|great|perfect|sounds good|👍|🙏)(?:\s+|$))+$/u.test(normalized);
}

function stripMentionMarkersKeepLines(text: string): string {
  return text
    .replace(/<@[A-Z0-9]+>/gi, " ")
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}


function requireSlackOk(response: Response, json: Record<string, unknown>): void {
  // Slack answers HTTP 200 with {ok:false, error} — check both.
  if (!response.ok || json.ok !== true) {
    throw new Error(typeof json.error === "string" ? json.error : `Slack API ${response.status}`);
  }
}

// conversations.replies is a GET method — query params, not a JSON body.
async function slackApiGet(
  token: string,
  url: string,
  params: Record<string, string>,
): Promise<Record<string, unknown>> {
  const query = new URLSearchParams(params);
  const response = await fetch(`${url}?${query.toString()}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(SLACK_POST_TIMEOUT_MS),
  });
  const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  requireSlackOk(response, json);
  return json;
}

async function defaultFetchThread(token: string, channel: string, threadTs: string): Promise<SlackThreadMessage[]> {
  const json = await slackApiGet(token, SLACK_REPLIES, { channel, ts: threadTs, limit: "50" });
  const messages = Array.isArray(json.messages) ? json.messages : [];
  const out: SlackThreadMessage[] = [];
  for (const raw of messages) {
    if (typeof raw !== "object" || raw === null) continue;
    const msg = raw as { user?: unknown; text?: unknown; ts?: unknown };
    if (typeof msg.text !== "string" || !isSlackMessageTimestamp(msg.ts)) continue;
    const ts = Number(msg.ts);
    if (!Number.isFinite(ts)) continue;
    out.push({
      user: typeof msg.user === "string" ? msg.user : "unknown",
      text: msg.text,
      ts,
      messageTs: msg.ts,
    });
  }
  return out;
}


export const SLACK_INTENT_TYPES = ["fix", "implement", "explain", "other"] as const;
export type SlackMentionIntent = (typeof SLACK_INTENT_TYPES)[number];

/** Pluggable fetch for tests. */
export type MentionFetchImpl = TypeSafeFetch;

export interface SlackMentionIntentResult {
  intent: SlackMentionIntent;
  /** Probability [0, 1] that the chosen intent is correct. */
  probability: number;
}

/**
 * Use TypeSafe Choice to classify what a Slack mention is asking for.
 * Returns null when apiKey is absent, or on HTTP/parse failure — callers
 * treat null as no classification and proceed unchanged.
 *
 * The result sharpens the orchestrator system prompt; it does not gate the
 * run. The approval card remains the human checkpoint regardless of intent.
 */
export async function classifySlackMentionIntent(
  apiKey: string,
  mentionText: string,
  threadSummary: string,
  fetchImpl: MentionFetchImpl = fetch,
): Promise<SlackMentionIntentResult | null> {
  if (!apiKey.trim() || !mentionText.trim()) return null;
  const answers = await postSystemOne(
    apiKey,
    { mention: mentionText, thread: threadSummary },
    {
      intent: {
        type: "choice",
        instructions: "What is the user primarily asking the coding agent to do?",
        criteria: {
          fix: "Fix a bug, error, test failure, or broken behaviour",
          implement: "Add a new feature, function, endpoint, or capability",
          explain: "Explain, summarise, or document existing code or behaviour",
          other: "Anything else: refactor, chore, question, or unclear",
        },
      },
    },
    fetchImpl,
  );
  if (answers === null) return null;
  const parsed = readChoiceAnswer(answers, "intent");
  if (!parsed) return null;
  const intent = SLACK_INTENT_TYPES.includes(parsed.choice as SlackMentionIntent)
    ? (parsed.choice as SlackMentionIntent)
    : "other";
  return { intent, probability: parsed.probability };
}

/**
 * Build a sharpened system-prompt hint from a TypeSafe intent classification.
 * Returns an empty string when classification is absent so callers can append
 * it without a branch.
 */
export function intentHint(classification: SlackMentionIntentResult | null): string {
  if (!classification) return "";
  const labels: Record<SlackMentionIntent, string> = {
    fix: "The user wants you to fix a bug or broken behaviour.",
    implement: "The user wants you to implement a new feature or capability.",
    explain: "The user wants an explanation or documentation update.",
    other: "",
  };
  return labels[classification.intent] ?? "";
}


/** Bot user ids this delivery was authorized for. */
function slackBotUserIds(body: SlackEventCallbackBody): string[] {
  if (!Array.isArray(body.authorizations)) return [];
  return body.authorizations.flatMap((auth: unknown) => {
    if (auth === null || typeof auth !== "object") return [];
    const row = auth as Record<string, unknown>;
    return row.is_bot === true && typeof row.user_id === "string" ? [row.user_id] : [];
  });
}

async function defaultResolveMessageThread(token: string, channel: string, ts: string): Promise<string | null> {
  const json = await slackApiGet(token, SLACK_REPLIES, { channel, ts, limit: "1" });
  const first = Array.isArray(json.messages) ? json.messages[0] as { ts?: unknown; thread_ts?: unknown } | undefined : undefined;
  if (!first || first.ts !== ts) return null;
  return isSlackMessageTimestamp(first.thread_ts) ? first.thread_ts : ts;
}

/**
 * A chequered-flag reaction on a message mutes its thread, the same as
 * sending `!mute` there. Returns true when the event was a reaction.
 */
async function handleSlackMuteReaction(body: SlackEventCallbackBody, env: Env, deps: SlackMentionDeps): Promise<boolean> {
  const event = body.event;
  if (event?.type !== "reaction_added") return false;
  if (!chatCommandsEnabled(env) || event.reaction !== CHAT_MUTE_REACTION) return true;
  const item = event.item as { type?: unknown; channel?: unknown; ts?: unknown } | undefined;
  const userId = typeof event.user === "string" ? event.user : "";
  const teamId = typeof body.team_id === "string" ? body.team_id : "";
  const channelId = typeof item?.channel === "string" ? item.channel : "";
  if (item?.type !== "message" || !userId || !teamId || !channelId || !isSlackMessageTimestamp(item.ts)) return true;
  if (slackBotUserIds(body).includes(userId)) return true;
  const token = env.SLACK_BOT_TOKEN?.trim() ?? "";
  const resolve = deps.resolveMessageThread ?? (token ? (channel: string, ts: string) => defaultResolveMessageThread(token, channel, ts) : undefined);
  if (!resolve) return true;
  try {
    const threadTs = await resolve(channelId, item.ts);
    if (!threadTs) return true;
    await setChatThreadMuted(env, buildSlackThreadName(teamId, channelId, threadTs), true, `slack:${userId}`);
    const text = "Muted. I won't answer follow-ups in this thread unless someone mentions me. Send !unmute to undo.";
    if (deps.postMessage) await deps.postMessage({ channel: channelId, threadTs, text });
    else await deliverSlackThreadReply(env, { teamId, channelId, threadTs }, `event:${body.event_id}`, { text });
  } catch (error) {
    log.error("Slack mute reaction failed", redactSecrets(String(error)));
  }
  return true;
}

export async function handleSlackEvent(
  body: SlackEventCallbackBody,
  env: Env,
  deps: SlackMentionDeps = {},
): Promise<void> {
  if (await handleSlackMuteReaction(body, env, deps)) return;
  // Mentions, direct messages and engaged thread replies can start work.
  const reply = asThreadReply(body.event);
  const event = asAppMention(body.event) ?? asDirectMessage(body.event) ?? reply;
  if (!event) return;

  const token = env.SLACK_BOT_TOKEN?.trim() ?? "";
  const teamId = typeof body.team_id === "string" ? body.team_id : "";
  const channelId = event.channel?.trim() ?? "";
  const userId = event.user?.trim() ?? "";
  if (Array.isArray(body.authorizations) && body.authorizations.some((auth: unknown) =>
    auth !== null && typeof auth === "object" && (auth as Record<string, unknown>).is_bot === true &&
    (auth as Record<string, unknown>).user_id === userId)) return;
  // Commands, repositories and workspaces are read only from the person's words.
  const mentionText = event.text ?? "";
  // The note reaches the approval card, so the approver sees that a file is missing.
  const fileNote = stripMentionMarkers(mentionText) ? slackFileNote(event.files) : "";
  const taskText = `${mentionText}${fileNote ? `\n${fileNote}` : ""}`;
  let workspaceTarget = slackWorkspaceTarget(stripMentionMarkers(mentionText));
  const threadTs = resolveThreadTs({ thread_ts: event.thread_ts, ts: event.ts });
  if (!channelId || !threadTs || !isSlackMessageTimestamp(event.ts)) return;
  const incoming: SlackThreadMessage = {
    user: userId || "unknown",
    text: taskText,
    ts: Number(event.ts),
    messageTs: event.ts,
    eventId: body.event_id,
  };
  // An aside stays outside both the active-turn queue and task fallback.
  if (applyThreadControls([incoming]).length === 0) return;

  // Set once the employee is known. Replies before that come from the app itself.
  let persona: SlackIdentity | null = null;
  const sendMessage =
    deps.postMessage ??
    (token ? (input: Parameters<NonNullable<SlackMentionDeps["postMessage"]>>[0]) =>
      deliverSlackThreadReply(env, { teamId, channelId, threadTs }, `event:${body.event_id}`, {
        text: input.text,
        ...(input.blocks ? { native: { blocks: input.blocks } } : {}),
        ...(persona ? { persona } : {}),
      }) : undefined);
  // No bot token: cannot ask or post a card, so start no run.
  if (!sendMessage) return;
  let postMessage: NonNullable<SlackMentionDeps["postMessage"]> = async (input) => {
    try { await sendMessage(input); }
    catch (error) { console.error("Slack message post failed", redactSecrets(String(error))); }
  };
  const strippedMentionText = stripMentionMarkersKeepLines(mentionText);
  const threadName = buildSlackThreadName(teamId, channelId, threadTs);
  const command = chatCommandsEnabled(env) ? parseChatCommand(strippedMentionText) : null;
  if (command) {
    // Slack also delivers a bot mention as a plain message event; the
    // app_mention copy carries the command, so the duplicate is dropped.
    const botIds = slackBotUserIds(body);
    if (event.type === "message" && slackMentions(mentionText).some((id) => botIds.includes(id))) return;
    const text = await runChatCommand(env, {
      command,
      controlKey: threadName,
      actor: `slack:${userId}`,
      canStop: isApprover(userId, parseApproverAllowlist(env.SLACK_APPROVERS)),
      orchestrators: async () => [deps.threadOrchestrator
        ? await deps.threadOrchestrator()
        : await getSlackThreadStub<ChatCommandOrchestrator>(env, { teamId, channelId, threadTs })],
    });
    await postMessage({ channel: channelId, threadTs, text });
    return;
  }
  // A muted thread ignores unmentioned follow-ups; a mention still reaches it.
  if (event.type === "message" && event.thread_ts && await isChatThreadMuted(env, threadName)) return;
  if (isChatEmployeeRosterCommand(strippedMentionText)) {
    await postMessage({ channel: channelId, threadTs, text: await chatEmployeeRosterText(env) });
    return;
  }
  if ((!reply || event.channel_type === "im") && teamId && await requestSlackMedia(env, {
    id: body.event_id, threadName: buildSlackThreadName(teamId, channelId, threadTs),
    slackUserId: userId, text: stripMentionMarkersKeepLines(mentionText),
  })) return;
  let continuation: SlackContinuationTarget | null = null;
  const ackOnly = Boolean(event.thread_ts) && isSlackAcknowledgmentOnly(mentionText);
  let threadMessages = [incoming];
  const fetchThread = deps.fetchThread ?? (token ? (ch: string, ts: string) => defaultFetchThread(token, ch, ts) : undefined);
  const loadThread = async () => {
    if (fetchThread) {
      try {
        const fetched = await fetchThread(channelId, threadTs);
        threadMessages = mergeIncomingMessage(fetched, incoming);
      } catch (error) {
        console.error("Slack thread fetch failed", redactSecrets(String(error)));
      }
    }
  };

  if (await tryAnswerUiBlockFallback(env, buildSlackThreadName(teamId, channelId, threadTs), userId, stripMentionMarkersKeepLines(mentionText))) {
    await postMessage({ channel: channelId, threadTs, text: "Answer recorded." });
    return;
  }

  if (event.thread_ts) {
    const threadKey = buildSlackThreadName(teamId, channelId, threadTs);
    const buffer = deps.bufferMessage ?? (env.WorkOrchestrator ? async (input: BufferedSlackMessage & { threadKey: string; lookupOnly?: boolean }) => {
      const stub = await getSlackThreadStub<{ fetch(request: Request): Promise<Response> }>(env, { teamId, channelId, threadTs });
      const response = await stub.fetch(await signSlackBufferRequest(new Request("https://internal/api/slack/buffer", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
      }), env.INTERNAL_SIGNING_KEY ?? ""));
      if (!response.ok) throw new Error(`Slack buffer unavailable (${response.status}).`);
      return await response.json() as { buffered: boolean; status?: string; continuation?: SlackContinuationTarget | null };
    } : undefined);
    if (buffer) {
      try {
        const result = await buffer({ threadKey, eventId: body.event_id, userId, text: taskText, createdAt: Date.now(), messageTs: event.ts, ...(ackOnly ? { lookupOnly: true } : {}) });
        continuation = result.continuation ?? null;
        if (result.buffered || result.status === "duplicate") return;
        if (result.status === "full" || result.status === "invalid") {
          await postMessage({ channel: channelId, threadTs, text: "That follow-up could not fit in the queue. Please send a shorter message after this turn completes." });
          return;
        }
      } catch (error) {
        log.error("Slack turn buffering failed", redactSecrets(String(error)));
        await postMessage({ channel: channelId, threadTs, text: "I could not save that follow-up. Please try again after this turn completes." });
        return;
      }
    }
    if (reply && !continuation) return;
    await loadThread();
    const visible = applyThreadControls(threadMessages, "", event.type === "app_mention" ? body.event_id : undefined);
    if (!visible.slice(-MAX_CONTEXT_MESSAGES).includes(incoming)) return;
    const internal = deps.postMessage ? true : token && await slackChannelAudience(token, channelId) === "internal";
    const postReceipt = internal ? deps.postMessageWithReceipt ?? (!deps.postMessage && token ? (input: Parameters<NonNullable<SlackMentionDeps["postMessageWithReceipt"]>>[0]) => postSlackMessageWithReceipt(token, input) : undefined) : undefined;
    let receipt: { channel: string; ts: string } | undefined;
    // Slack keeps the first name of a message, so the employee must be known before the receipt.
    if (continuation) persona = await slackIdentityForEmployee(env, continuation.orgId, continuation.customAgentId);
    else if (!workspaceTarget) {
      const named = await resolveChatEmployeeFromText(env, strippedMentionText).catch(() => null);
      if (named?.kind === "ok") persona = slackEmployeeIdentity(named.agent.config);
    }
    if (postReceipt) {
      try { receipt = await postReceipt({ channel: channelId, threadTs, text: "Working on it…", ...(persona ? { persona } : {}) }); }
      catch (error) { console.error("Slack interim post failed", redactSecrets(String(error))); }
    }
    if (ackOnly) {
      if (receipt) {
        try { await (deps.deleteMessage ?? ((input) => deleteSlackMessage(token, input)))(receipt); }
        catch (error) { console.error("Slack interim delete failed", redactSecrets(String(error))); }
      }
      try { if (internal) await (deps.addReaction ?? ((input) => addSlackReaction(token, input)))({ channel: channelId, timestamp: event.ts, name: "white_check_mark" }); }
      catch (error) { console.error("Slack acknowledgment reaction failed", redactSecrets(String(error))); }
      return;
    }
    if (receipt) {
      const fallback = postMessage;
      const interim = receipt;
      postMessage = async (input) => {
        if (!deps.postMessage && await slackChannelAudience(token, channelId) !== "internal") return fallback(input);
        try { await (deps.updateMessage ?? ((message) => updateSlackMessage(token, message)))({ channel: interim.channel, ts: interim.ts, text: input.text, ...(input.blocks ? { blocks: input.blocks } : {}) }); }
        catch (error) {
          console.error("Slack interim update failed", redactSecrets(String(error)));
          await fallback(input);
        }
      };
    }
    if (continuation) workspaceTarget = undefined;
  } else {
    await loadThread();
  }

  const resolution = resolveSlackRepo({
    mentionText,
    threadTexts: threadMessages.map((m) => m === incoming ? mentionText : m.text),
    channelId,
    channelRepos: parseChannelRepoMap(env.SLACK_CHANNEL_REPOS),
  });

  const task = gatherSlackContext({ threadMessages,
    ...(event.type === "app_mention" ? { verifiedMentionEventId: body.event_id } : {}),
  }) || stripMentionMarkers(taskText);
  // In a thread, a bare mention points at the messages above it.
  if (!task || (!event.thread_ts && !stripMentionMarkers(mentionText))) {
    await postMessage({
      channel: channelId,
      threadTs,
      text: slackAskForTask(),
    });
    return;
  }

  const employeeResolution = workspaceTarget || continuation
    ? { kind: "none" as const, taskText: task }
    : await resolveChatEmployeeFromText(env, task);
  if (employeeResolution.kind === "error") {
    await postMessage({ channel: channelId, threadTs, text: employeeResolution.error });
    return;
  }
  if (employeeResolution.kind === "ok") persona = slackEmployeeIdentity(employeeResolution.agent.config);
  const taskForRun = employeeResolution.taskText;
  if (!taskForRun) {
    await postMessage({ channel: channelId, threadTs, text: slackAskForTask() });
    return;
  }

  // TypeSafe Choice: classify intent to sharpen the orchestrator system prompt.
  // Fail-open — null means no classification, no change to the run path.
  const intentApiKey = env.TYPESAFE_API_KEY?.trim() ?? "";
  const intentClassification = intentApiKey
    ? await classifySlackMentionIntent(
        intentApiKey,
        stripMentionMarkers(mentionText),
        taskForRun,
        deps.typeSafeFetch,
      ).catch(() => null)
    : null;
  const hint = intentHint(intentClassification);

  const threadKey = buildSlackThreadName(teamId, channelId, threadTs);
  // The hint becomes part of the task the run executes — the card renders
  // taskWithHint verbatim so the human approves exactly what will run.
  const taskWithHint = hint ? `${hint}
${taskForRun}` : taskForRun;

  let employeeExtras: Awaited<ReturnType<typeof chatEmployeeQueueExtras>> | null = null;
  if (employeeResolution.kind === "ok") {
    employeeExtras = await chatEmployeeQueueExtras(
      env,
      employeeResolution.agent,
      employeeResolution.orgId,
      taskWithHint,
      resolution.kind === "ask" ? null : resolution.repoUrl,
    );
    if (!employeeExtras.ok) {
      if (employeeExtras.error) {
        await postMessage({ channel: channelId, threadTs, text: employeeExtras.error });
        return;
      }
      await postMessage({ channel: channelId, threadTs, text: slackAskForRepo() });
      return;
    }
  }

  if (!continuation && !workspaceTarget && !employeeExtras?.ok && resolution.kind === "ask") {
    await postMessage({ channel: channelId, threadTs, text: slackAskForRepo() });
    return;
  }

  const repoUrl = continuation ? continuation.repoUrl : workspaceTarget ? "" : employeeExtras?.ok
    ? (employeeExtras.extras.repoUrl ?? "")
    : resolution.kind === "ask"
      ? ""
      : resolution.repoUrl;
  const harness = continuation?.harness ?? (employeeExtras?.ok && employeeExtras.extras.harness
    ? employeeExtras.extras.harness
    : resolveSlackHarness(env));
  // A `!fast`/`!deep` tier freezes into this approval, so the card shows it.
  const tier = await pendingChatReplyEffort(env, threadKey, harness);
  const payload = { ...buildSlackRunPayload({
    repoUrl,
    ...(workspaceTarget ? { workspaceTarget } : {}),
    task: employeeExtras?.ok ? employeeExtras.task : taskWithHint,
    channelId,
    userId,
    harness,
    ...(employeeExtras?.ok
      ? {
          orgId: employeeExtras.extras.orgId,
          customAgentId: employeeExtras.extras.customAgentId,
          customAgentVersion: employeeExtras.extras.customAgentVersion,
          ...(employeeExtras.extras.employeeToolPolicyVersion !== undefined
            ? { employeeToolPolicyVersion: employeeExtras.extras.employeeToolPolicyVersion }
            : {}),
          ...(employeeExtras.extras.executionTarget
            ? { executionTarget: employeeExtras.extras.executionTarget }
            : {}),
          publishPullRequest: employeeExtras.extras.publishPullRequest,
        }
      : {}),
  }), ...(continuation ?? {}), ...(tier ? { reasoningEffort: tier.effort } : {}) };
  const queueRun =
    deps.queueRun ??
    (async (input) => {
      const stub = await getSlackThreadStub<{ fetch: (request: Request) => Promise<Response> }>(env, {
        teamId,
        channelId,
        threadTs,
      });
      let request = new Request("https://internal/api/runs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, threadKey: input.threadKey }),
        });
      if ((env.INTERNAL_SIGNING_KEY?.length ?? 0) >= 32 && slackCanvasOwner(env, input.threadKey)) {
        request = await signSlackCanvasIntake(request, env.INTERNAL_SIGNING_KEY ?? "", input.threadKey, Date.now(), env);
      }
      const queued = await stub.fetch(request);
      if (!queued.ok) throw new Error(`Queue failed (${queued.status}).`);
      const queuedBody = (await queued.json().catch(() => ({}))) as { approvalId?: string; approvalInputHash?: string; approvalExpiresAt?: number };
      if (!queuedBody.approvalId) throw new Error("Orchestrator did not return an approval id.");
      return { approvalId: queuedBody.approvalId, approvalInputHash: queuedBody.approvalInputHash, approvalExpiresAt: queuedBody.approvalExpiresAt };
    });

  try {
    const { approvalId, approvalInputHash, approvalExpiresAt } = await queueRun({
      ...payload,
      threadKey,
      repoUrl,
      task: payload.task,
      ...(workspaceTarget ? { workspaceTarget } : {}),
      publishPullRequest: payload.publishPullRequest,
      channelId,
      userId,
      harness,
      ...(tier ? { reasoningEffort: tier.effort } : {}),
    });
    if (tier) await consumeChatReplyTier(env, threadKey, tier.tier);
    const liveCanvasUrl = buildSlackCanvasUrl(env, { threadKey, approvalId });
    const canvasUrl = liveCanvasUrl ?? slackCanvasUrl(env.WORKER_HOSTNAME);
    await postMessage({
      channel: channelId,
      threadTs,
      text: slackAck({
        repoUrl: repoUrl || undefined,
        harness,
        ...(employeeExtras?.ok ? { employeeLabel: employeeExtras.extras.employeeLabel } : {}),
      }),
      blocks: buildApprovalBlocks({
        threadKey,
        approvalId,
        repoUrl: repoUrl || "(artifact workspace)",
        task: payload.task,
        harness,
        canvasUrl,
        liveCanvas: !!liveCanvasUrl,
        workspaceLabel: workspaceTarget ? `Workspace ${workspaceTarget.workspaceId}` : repoUrl || "Ephemeral workspace",
        publishPullRequest: payload.publishPullRequest,
        actor: userId,
        ...(approvalInputHash ? { inputHash: approvalInputHash } : {}),
        ...(approvalExpiresAt ? { expiresAt: approvalExpiresAt } : {}),
        ...(employeeExtras?.ok ? { employeeLabel: employeeExtras.extras.employeeLabel } : {}),
        ...(tier ? { reasoningEffort: tier.effort } : {}),
      }),
    });
  } catch (error) {
    log.error("Slack mention dispatch failed", redactSecrets(String(error)));
    await postMessage({
      channel: channelId,
      threadTs,
      text: slackQueueFailed(),
    });
  }
}
