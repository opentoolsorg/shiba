import { slackChannel } from "../../src/channels/slack/index.js";
import type { Env } from "../../src/env.js";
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

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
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
