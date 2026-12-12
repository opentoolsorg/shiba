import { UI_BLOCK_VERSION } from "@shiba/shared";
import { slackChannel } from "../../src/channels/slack/index.js";
import type { Env } from "../../src/env.js";
import { buildApprovalValue, handleSlackInteract } from "../../src/slack-approval.js";
import { handleSlackCommand } from "../../src/slack-routes.js";
import { buildSlackCommandScope, buildSlackThreadName } from "../../src/slack-thread.js";
import { createUiBlock } from "../../src/ui-block-store.js";
import { uiBlockRunId } from "../../src/ui-block-scope.js";
import { fetchNoRedirect, RedirectRejectedError } from "../../src/no-redirect-fetch.js";
import { reportError } from "../../src/observability.js";
import { isPublicPersonalRepository } from "../../src/personal-execution-store.js";
import { GoogleVideoBackend } from "../../src/tools/video-gen.js";

type Outcome = { ok: true; value: unknown } | { ok: false; error: string };

async function attempt(run: () => Promise<unknown>): Promise<Outcome> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    return { ok: false, error: error instanceof RedirectRejectedError ? "redirect_rejected" : error instanceof Error ? error.message : String(error) };
  }
}

const SECRET = "fixture-signing-secret";
const TEAM = "T1";
const CHANNEL = "C1";
const THREAD_TS = "1700000000.000100";
const OWNER = "owner@example.test";
const APPROVER = "UAPPROVER";

async function signed(path: string, body: string): Promise<Request> {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`v0:${timestamp}:${body}`)));
  const signature = `v0=${[...mac].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  return new Request(`https://fixture${path}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-slack-request-timestamp": timestamp, "x-slack-signature": signature },
    body,
  });
}

function slackEnv(bindings: Record<string, unknown>): Env {
  const automations = { idFromName: () => "automations", get: () => ({ fetch: async () => Response.json({ seen: false }) }) };
  return { ...bindings, SLACK_SIGNING_SECRET: SECRET, SLACK_APPROVERS: APPROVER, CHAT_EMPLOYEE_ACTOR: OWNER, Automations: automations } as unknown as Env;
}

const queuedStub = { fetch: async () => Response.json({ approvalId: "apr_fixture" }) };

async function slackCallback(kind: string, responseUrl: string, env: Env, pending: Promise<unknown>[]): Promise<Response | null> {
  const ctx = { waitUntil: (promise: Promise<unknown>) => void pending.push(promise) };
  if (kind === "command") {
    const form = new URLSearchParams({
      command: "/shiba", text: "https://github.com/o/r do the thing", team_id: TEAM, channel_id: CHANNEL, user_id: "U1",
      trigger_id: "trigger.fixture.1", response_url: responseUrl,
    });
    return handleSlackCommand(await signed("/api/slack/command", form.toString()), env as Env & { SLACK_SIGNING_SECRET?: string }, { orchestratorStub: queuedStub }, ctx);
  }
  const base = { team: { id: TEAM }, channel: { id: CHANNEL }, message: { ts: THREAD_TS, blocks: [] }, response_url: responseUrl };
  let payload: Record<string, unknown>;
  const deps: Parameters<typeof handleSlackInteract>[2] = {};
  if (kind === "interact-unauthorized") {
    payload = { ...base, user: { id: "UOTHER" }, actions: [{ action_id: "approve", value: buildApprovalValue({ threadKey: buildSlackCommandScope(TEAM, CHANNEL), approvalId: "apr_fixture" }) }] };
  } else if (kind === "interact-approve") {
    payload = { ...base, user: { id: APPROVER }, actions: [{ action_id: "approve", value: buildApprovalValue({ threadKey: buildSlackCommandScope(TEAM, CHANNEL), approvalId: "apr_fixture" }) }] };
    deps.isUnresolved = async () => true;
    deps.dispatchApprove = async () => ({ result: "approved" });
  } else if (kind === "interact-question") {
    const runId = uiBlockRunId(buildSlackThreadName(TEAM, CHANNEL, THREAD_TS), crypto.randomUUID());
    await createUiBlock(env, OWNER, runId, { version: UI_BLOCK_VERSION, type: "confirm", id: "confirm1", prompt: "Proceed?", confirmLabel: "Yes", cancelLabel: "No" });
    payload = { ...base, user: { id: APPROVER }, actions: [{ action_id: "ui_block:button:yes", value: JSON.stringify({ runId, blockId: "confirm1", optionId: "yes" }) }] };
  } else {
    throw new Error("unknown callback");
  }
  return handleSlackInteract(await signed("/api/slack/interact", new URLSearchParams({ payload: JSON.stringify(payload) }).toString()), env as Env & { SLACK_APPROVERS?: string }, deps, ctx);
}

export default {
  async fetch(request: Request, bindings: Record<string, unknown>): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/slack-callback") {
      const pending: Promise<unknown>[] = [];
      const outcome = await attempt(async () => {
        const response = await slackCallback(url.searchParams.get("kind") ?? "", url.searchParams.get("target") ?? "", slackEnv(bindings), pending);
        await Promise.allSettled(pending);
        return response?.status ?? "unrouted";
      });
      return Response.json(outcome);
    }
    const target = url.searchParams.get("target") ?? "";
    const outcome = await attempt(async () => {
      switch (url.pathname) {
        case "/wrapper": {
          const method = url.searchParams.get("method") ?? "GET";
          const response = await fetchNoRedirect(fetch, target, { method, ...(method === "GET" ? {} : { body: "payload" }) });
          return { status: response.status, body: await response.text() };
        }
        case "/personal-repository":
          return await isPublicPersonalRepository(target);
        case "/video-poll": {
          const job = await new GoogleVideoBackend("fixture-key").poll(url.searchParams.get("job") ?? "ok");
          return job.status;
        }
        case "/telemetry":
          await reportError({ SHIBA_ERROR_REPORTING: "sentry", SENTRY_DSN: target } as unknown as Env, "worker", new Error("fixture"));
          return "settled";
        case "/slack-upload": {
          const adapter = slackChannel.createAdapter({ SLACK_BOT_TOKEN: "xoxb-fixture" } as unknown as Env, { fetch });
          const ref = await adapter!.upload({ placeId: "C1", filename: url.searchParams.get("file") ?? "a.txt", contentType: "text/plain", data: new TextEncoder().encode("hello") });
          return ref.messageId;
        }
        default:
          throw new Error("unknown route");
      }
    });
    return Response.json(outcome);
  },
};
