/**
 * Slack slash-command route. Verifies the Slack HMAC signature, parses
 * `/shiba <github-repo-url> <task>`, queues an orchestrator run, and
 * returns an ephemeral "Task queued" reply.
 *
 * Signature verification itself lives in src/slack.ts (Agent 7); this
 * module only wires the command to the orchestrator.
 */
import { chatCommandHelpText, parseChatCommand } from "@shiba/shared";
import { chatCommandsEnabled } from "./chat-commands.js";
import { orchestratorFor } from "./platform/do-resolver.js";
import { seenDelivery } from "./automations-stub.js";
import type { Env } from "./env.js";
import { parseGitHubRepoUrl, redactSecrets } from "./security.js";
import { buildApprovalBlocks, slackCanvasUrl, type ExecutionContextLike } from "./slack-approval.js";
import { buildSlackCanvasUrl, signSlackCanvasIntake, slackCanvasOwner } from "./slack-canvas.js";
import { saveSlackCommandReplyDestination } from "./slack-command-reply.js";
import { buildSlackCommandScope, buildSlackRunPayload, resolveSlackHarness, slackWorkspaceTarget } from "./slack-thread.js";
import { slackTransport } from "./channels/slack/index.js";
import { log } from "./obs/log.js";
import { fetchNoRedirect } from "./no-redirect-fetch.js";

export const SLACK_COMMAND_PATH = "/api/slack/command";
export const SLASH_COMMAND = "/shiba";

/** One shared orchestrator conversation; queue and approvals both resolve on it. */
export const ORCHESTRATOR_NAME = "default";

export interface OrchestratorStub {
  fetch: (request: Request) => Promise<Response>;
}

export interface SlackCommandDeps {
  orchestratorStub?: OrchestratorStub;
  /** Deliver the queued card/error to the command's response_url. */
  respond?: (responseUrl: string, body: Record<string, unknown>) => Promise<void>;
}

export interface ParsedSlackCommand {
  repoUrl: string;
  task: string;
  workspaceTarget?: import("@shiba/shared").WorkspaceTarget;
}

/**
 * Extract the GitHub repository URL and task from slash-command text.
 * The first token that parses as a GitHub URL wins; everything else is
 * the task. Throws when either half is missing.
 */
export function parseSlackCommand(text: string): ParsedSlackCommand {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  const workspaceTarget = tokens[0] ? slackWorkspaceTarget(tokens[0]) : undefined;
  if (workspaceTarget) {
    const task = tokens.slice(1).join(" ").trim();
    if (!task) throw new Error("Usage: /shiba workspace:<id> <task>. Describe the task after the workspace.");
    return { repoUrl: "", task, workspaceTarget };
  }
  let repoUrl: string | null = null;
  const rest: string[] = [];
  for (const token of tokens) {
    if (repoUrl === null) {
      const candidate = token.replace(/[.,;:!?)]+$/, "");
      try {
        parseGitHubRepoUrl(candidate);
        repoUrl = candidate;
        continue;
      } catch {
        // Not a repository URL — it belongs to the task description.
      }
    }
    rest.push(token);
  }
  if (!repoUrl) {
    throw new Error("Usage: /shiba <github-repo-url> <task>. Include a https://github.com/owner/repo URL.");
  }
  const task = rest.join(" ").trim();
  if (!task) {
    throw new Error("Usage: /shiba <github-repo-url> <task>. Describe the task after the URL.");
  }
  return { repoUrl, task };
}

/**
 * Slash-command response_urls live under hooks.slack.com/commands/ — the
 * /actions/ check in slack-approval.ts covers interactivity URLs only.
 */
export function isSlackCommandResponseUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      ["hooks.slack.com", "hooks.slack-gov.com"].includes(url.hostname) &&
      url.username === "" && url.password === "" && url.port === "" &&
      url.pathname.startsWith("/commands/");
  } catch {
    return false;
  }
}

async function respondToCommand(
  responseUrl: string,
  body: Record<string, unknown>,
  respond?: SlackCommandDeps["respond"],
): Promise<void> {
  if (respond) {
    await respond(responseUrl, body);
    return;
  }
  const response = await fetchNoRedirect(fetch, responseUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`Slack response_url POST failed (${response.status}).`);
  }
}

/**
 * Queue the run on the command's orchestrator and shape the reply Slack shows:
 * the approval card on success, an ephemeral error otherwise. Never throws.
 */
async function queueSlackRun(
  env: Env,
  deps: SlackCommandDeps,
  parsed: ParsedSlackCommand,
  params: URLSearchParams,
  approvalThreadKey: string,
): Promise<Record<string, unknown>> {
  // The card shows the exact agent the human is approving.
  const harness = resolveSlackHarness(env);
  let queued: Response;
  try {
    const stub: OrchestratorStub =
      deps.orchestratorStub ?? (await orchestratorFor(env, {
        workspaceId: params.get("team_id") ?? undefined,
        threadKey: approvalThreadKey,
      }));
    let request = new Request("https://internal/api/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Same payload as the mention lane: publishPullRequest on, channel/user carried.
        body: JSON.stringify(buildSlackRunPayload({
          threadKey: approvalThreadKey,
          repoUrl: parsed.repoUrl,
          task: parsed.task,
          ...(parsed.workspaceTarget ? { workspaceTarget: parsed.workspaceTarget } : {}),
          channelId: params.get("channel_id") ?? undefined,
          userId: params.get("user_id") ?? undefined,
          harness,
        })),
      });
    if ((env.INTERNAL_SIGNING_KEY?.length ?? 0) >= 32 && slackCanvasOwner(env, approvalThreadKey)) {
      request = await signSlackCanvasIntake(request, env.INTERNAL_SIGNING_KEY ?? "", approvalThreadKey, Date.now(), env);
    }
    queued = await stub.fetch(request);
  } catch {
    return { response_type: "ephemeral", text: "Failed to queue the task. The orchestrator is unreachable." };
  }
  const queuedBody = (await queued.json().catch(() => ({}))) as { approvalId?: string; approvalInputHash?: string; approvalExpiresAt?: number; error?: unknown };
  if (!queued.ok || !queuedBody.approvalId) {
    // Surface the orchestrator's reason: a config error (e.g. no GITHUB_TOKEN) won't clear on retry.
    const reason = typeof queuedBody.error === "string" ? queuedBody.error : "Try again in a moment.";
    return { response_type: "ephemeral", text: `Failed to queue the task. ${reason}` };
  }
  let completionNote = "Private completion delivery is unavailable. Track this task in Shiba.";
  if (env.ATTACHMENTS && env.SLACK_BOT_TOKEN?.trim()) {
    try {
      if (!queuedBody.approvalInputHash) throw new Error("The frozen approval digest is unavailable.");
      await saveSlackCommandReplyDestination(env, {
        approvalId: queuedBody.approvalId, approvalInputHash: queuedBody.approvalInputHash,
        origin: approvalThreadKey, userId: params.get("user_id") ?? "",
      });
      completionNote = "I will send the completion privately to you in this channel.";
    } catch (error) {
      return { response_type: "ephemeral", text: `The task is safely queued for approval (${queuedBody.approvalId}), but private Slack completion delivery could not be prepared. ${redactSecrets(error instanceof Error ? error.message : String(error))}` };
    }
  }
  const liveCanvasUrl = buildSlackCanvasUrl(env, { threadKey: approvalThreadKey, approvalId: queuedBody.approvalId });
  const canvasUrl = liveCanvasUrl ?? slackCanvasUrl(env.WORKER_HOSTNAME);
  return {
    response_type: "ephemeral",
    text: `Task queued for ${parsed.workspaceTarget?.type === "ephemeral" ? `workspace ${parsed.workspaceTarget.workspaceId}` : parsed.repoUrl}: ${parsed.task}\n${completionNote}`,
    blocks: buildApprovalBlocks({
      threadKey: approvalThreadKey,
      approvalId: queuedBody.approvalId,
      repoUrl: parsed.repoUrl,
      task: parsed.task,
      harness,
      canvasUrl,
      liveCanvas: !!liveCanvasUrl,
      publishPullRequest: parsed.workspaceTarget?.type !== "ephemeral",
      workspaceLabel: parsed.workspaceTarget?.type === "ephemeral" ? `Workspace ${parsed.workspaceTarget.workspaceId}` : parsed.repoUrl,
      actor: params.get("user_id") ?? undefined,
      inputHash: queuedBody.approvalInputHash,
      expiresAt: queuedBody.approvalExpiresAt,
    }),
  };
}

/**
 * Handle POST /api/slack/command. Returns null for any other path or
 * method so the Worker can fall through to the remaining routes.
 *
 * With a ctx and a response_url it acks at once (Slack's 3s window) and
 * posts the card or failure to the response_url under `ctx.waitUntil`;
 * otherwise it awaits the queue and returns the card inline.
 */
export async function handleSlackCommand(
  request: Request,
  env: Env & { SLACK_SIGNING_SECRET?: string },
  deps: SlackCommandDeps = {},
  ctx?: ExecutionContextLike,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== SLACK_COMMAND_PATH || request.method !== "POST") {
    return null;
  }
  // The raw body is the exact signed payload — parse the form after verifying.
  const rawBody = await request.text();
  const verified = await slackTransport.verify(rawBody, request.headers, env);
  if (!verified.ok) {
    return Response.json({ error: verified.error }, { status: verified.status });
  }
  const params = new URLSearchParams(rawBody);
  if ((params.get("command") ?? "").trim() !== SLASH_COMMAND) {
    return Response.json({ error: "Unknown command." }, { status: 400 });
  }
  let approvalThreadKey: string;
  try {
    approvalThreadKey = buildSlackCommandScope(params.get("team_id") ?? "", params.get("channel_id") ?? "");
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Invalid Slack command origin." }, { status: 400 });
  }
  // Slack retries slash commands inside the signature window; dedupe on the
  // per-invocation trigger_id so a replayed signed payload cannot queue a
  // second run. Slack always sends trigger_id. If the durable check cannot
  // prove this invocation is new, fail closed and let the human retry.
  const triggerId = params.get("trigger_id") ?? "";
  if (!/^[A-Za-z0-9._-]{8,200}$/.test(triggerId)) {
    return Response.json({ response_type: "ephemeral", text: "Malformed Slack command invocation." });
  }
  let already = false;
  try {
    already = await seenDelivery(env, `slack-command:${triggerId}`);
  } catch {
    return Response.json({ response_type: "ephemeral", text: "Shiba could not confirm whether this command was already processed. Try again." });
  }
  if (already) {
    return Response.json({ response_type: "ephemeral", text: "Already processed." });
  }
  // A slash command has no thread, so only help answers here; the thread
  // commands point at the thread they control. None of them queues work.
  const command = chatCommandsEnabled(env) ? parseChatCommand(params.get("text") ?? "", { slashArgument: true }) : null;
  if (command) {
    return Response.json({
      response_type: "ephemeral",
      text: command.name === "help"
        ? chatCommandHelpText()
        : `Send !${command.name} as a reply in the task's thread. It applies to that thread only.`,
    });
  }
  let parsed: ParsedSlackCommand;
  try {
    parsed = parseSlackCommand(params.get("text") ?? "");
  } catch (error) {
    // A 4xx renders as Slack's generic "failed" — a 200 ephemeral carries
    // the usage hint back to the user instead.
    return Response.json({
      response_type: "ephemeral",
      text: error instanceof Error ? error.message : "Invalid command text.",
    });
  }
  const responseUrl = params.get("response_url") ?? "";
  if (ctx && isSlackCommandResponseUrl(responseUrl)) {
    ctx.waitUntil(
      queueSlackRun(env, deps, parsed, params, approvalThreadKey)
        .then((body) => respondToCommand(responseUrl, body, deps.respond))
        .catch((error: unknown) => {
          log.error("Slack command reply failed", redactSecrets(String(error)));
        }),
    );
    return Response.json({ response_type: "ephemeral", text: "Queueing your task…" });
  }
  return Response.json(await queueSlackRun(env, deps, parsed, params, approvalThreadKey));
}
