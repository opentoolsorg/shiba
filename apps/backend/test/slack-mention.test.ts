import { describe, expect, it, vi } from "vitest";
import { handleSlackEvent, type SlackMentionDeps } from "../src/slack-mention.js";
import type { SlackEventCallbackBody } from "../src/slack-events.js";
import { escapeMrkdwn } from "../src/slack-approval.js";
import { createCustomAgent } from "../src/custom-agents-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";
import { runsOrchestrator } from "./helpers/runs-orchestrator.js";

const REPO = "https://github.com/owner/repo";
const THREAD = "slack:T1:C1:1758217392.000100";

type QueueRun = NonNullable<SlackMentionDeps["queueRun"]>;
type PostMessage = NonNullable<SlackMentionDeps["postMessage"]>;

function mention(overrides: Record<string, unknown> = {}): SlackEventCallbackBody {
  return {
    type: "event_callback",
    event_id: "Ev1",
    team_id: "T1",
    event: {
      type: "app_mention",
      user: "U1",
      channel: "C1",
      ts: "1758217392.000100",
      text: `<@U0> fix the tests ${REPO}`,
      ...overrides,
    },
  };
}

function env(overrides: Record<string, unknown> = {}) {
  return { SLACK_BOT_TOKEN: "xoxb-test", ...overrides } as never;
}

describe("slack mention dispatch", () => {
  it("queues a run and posts an approval card when a GitHub URL is in the mention", async () => {
    const queueRun = vi.fn<QueueRun>(async () => ({ approvalId: "appr_1" }));
    const postMessage = vi.fn<PostMessage>(async () => {});
    await handleSlackEvent(mention(), env(), {
      queueRun,
      postMessage,
      fetchThread: async () => [],
    });
    expect(queueRun).toHaveBeenCalledOnce();
    const queued = queueRun.mock.calls.at(0)?.at(0);
    expect(queued).toMatchObject({ threadKey: THREAD, repoUrl: REPO });
    expect(postMessage).toHaveBeenCalledOnce();
    const posted = postMessage.mock.calls.at(0)?.at(0);
    expect(posted?.blocks).toBeDefined();
    // Coworker voice: short repo name in the text, full URL on the card.
    expect(posted?.text).toContain("owner/repo");
    expect(JSON.stringify(posted?.blocks)).toContain(REPO);
  });

  it("uses SLACK_CHANNEL_REPOS when the mention has no URL", async () => {
    const queueRun = vi.fn<QueueRun>(async () => ({ approvalId: "appr_1" }));
    const postMessage = vi.fn<PostMessage>(async () => {});
    await handleSlackEvent(
      mention({ text: "<@U0> fix this" }),
      env({ SLACK_CHANNEL_REPOS: JSON.stringify({ C1: REPO }) }),
      { queueRun, postMessage, fetchThread: async () => [] },
    );
    expect(queueRun).toHaveBeenCalledOnce();
    expect(queueRun.mock.calls.at(0)?.at(0)?.repoUrl).toBe(REPO);
  });

  it("asks in-thread and starts no run when the repo cannot be resolved", async () => {
    const queueRun = vi.fn<QueueRun>(async () => ({ approvalId: "appr_1" }));
    const postMessage = vi.fn<PostMessage>(async () => {});
    await handleSlackEvent(mention({ text: "<@U0> fix this" }), env(), {
      queueRun,
      postMessage,
      fetchThread: async () => [],
    });
    expect(queueRun).not.toHaveBeenCalled();
    expect(postMessage).toHaveBeenCalledOnce();
    const asked = postMessage.mock.calls.at(0)?.at(0);
    expect(asked?.text).toMatch(/which repo/i);
    expect(asked?.blocks).toBeUndefined();
  });

  it("starts no run and posts nothing when SLACK_BOT_TOKEN is empty", async () => {
    const queueRun = vi.fn<QueueRun>(async () => ({ approvalId: "appr_1" }));
    const postMessage = vi.fn<PostMessage>(async () => {});
    await handleSlackEvent(mention(), env({ SLACK_BOT_TOKEN: "" }), {
      queueRun,
      fetchThread: async () => [],
    });
    expect(queueRun).not.toHaveBeenCalled();
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("lists the configured workspace employee roster without queueing a run", async () => {
    const fixture = customAgentD1();
    const workspaceId = "ws_aaaaaaaaaaaaaaaaaaaaaaaa";
    await createCustomAgent({ AGENT_AUDIT: fixture.database } as never, `team:${workspaceId}`, "qa", { name: "QA", instructions: "Test carefully.", harness: "opencode" });
    const queueRun = vi.fn<QueueRun>(async () => ({ approvalId: "appr_1" }));
    const postMessage = vi.fn<PostMessage>(async () => {});
    await handleSlackEvent(mention({ text: "<@U0> employees" }), env({ AGENT_AUDIT: fixture.database, CHAT_EMPLOYEE_ORG_ID: `team:${workspaceId}` }), {
      queueRun,
      postMessage,
      fetchThread: async () => [],
    });
    expect(queueRun).not.toHaveBeenCalled();
    expect(postMessage).toHaveBeenCalledOnce();
    expect(postMessage.mock.calls.at(0)?.at(0)?.text).toContain("employee:qa");
    expect(postMessage.mock.calls.at(0)?.at(0)?.text).toContain("Nothing runs before approval");
  });

  it("ignores non-mention events", async () => {
    const queueRun = vi.fn<QueueRun>(async () => ({ approvalId: "appr_1" }));
    await handleSlackEvent(
      { type: "event_callback", event_id: "Ev2", event: { type: "message" } },
      env(),
      { queueRun, postMessage: async () => {} },
    );
    expect(queueRun).not.toHaveBeenCalled();
  });
});

import {
  SLACK_INTENT_TYPES,
  classifySlackMentionIntent,
  intentHint,
  type SlackMentionIntentResult,
} from "../src/slack-mention.js";

describe("classifySlackMentionIntent (TypeSafe Choice — T14 augmentation)", () => {
  function choiceResponse(choice: string, probabilities?: Record<string, number>): Response {
    const probs = probabilities ?? { [choice]: 0.85 };
    return new Response(
      JSON.stringify({
        answers: { intent: { type: "choice", choice, probabilities: probs } },
      }),
      { status: 200 },
    );
  }

  it("returns null when apiKey is absent", async () => {
    const result = await classifySlackMentionIntent("", "fix the login bug", "bug thread");
    expect(result).toBeNull();
  });

  it("returns null when apiKey is whitespace-only", async () => {
    const result = await classifySlackMentionIntent("   ", "fix the login bug", "bug thread");
    expect(result).toBeNull();
  });

  it("returns null when mentionText is empty", async () => {
    const fetchImpl = async () => choiceResponse("fix");
    const result = await classifySlackMentionIntent("ts-key", "", "context", fetchImpl);
    expect(result).toBeNull();
  });

  it("classifies a bug fix request as fix", async () => {
    const result = await classifySlackMentionIntent(
      "ts-key",
      "fix the 500 on /orders",
      "",
      async () => choiceResponse("fix", { fix: 0.92, implement: 0.04, explain: 0.02, other: 0.02 }),
    );
    expect(result).not.toBeNull();
    expect(result!.intent).toBe("fix");
    expect(result!.probability).toBeCloseTo(0.92, 5);
  });

  it("classifies a feature request as implement", async () => {
    const result = await classifySlackMentionIntent(
      "ts-key",
      "add a dark mode toggle",
      "",
      async () => choiceResponse("implement", { fix: 0.05, implement: 0.88, explain: 0.04, other: 0.03 }),
    );
    expect(result).not.toBeNull();
    expect(result!.intent).toBe("implement");
  });

  it("classifies an explanation request as explain", async () => {
    const result = await classifySlackMentionIntent(
      "ts-key",
      "explain how the auth middleware works",
      "",
      async () => choiceResponse("explain"),
    );
    expect(result).not.toBeNull();
    expect(result!.intent).toBe("explain");
  });

  it("maps unknown choice values to other", async () => {
    const result = await classifySlackMentionIntent(
      "ts-key",
      "run the benchmarks",
      "",
      async () => choiceResponse("unknown-future-label"),
    );
    expect(result).not.toBeNull();
    expect(result!.intent).toBe("other");
  });

  it("returns null on HTTP error (fail open — does not block runs)", async () => {
    const result = await classifySlackMentionIntent(
      "ts-key",
      "fix tests",
      "",
      async () => new Response("error", { status: 500 }),
    );
    expect(result).toBeNull();
  });

  it("returns null on network error", async () => {
    const result = await classifySlackMentionIntent(
      "ts-key",
      "fix tests",
      "",
      async () => { throw new Error("network down"); },
    );
    expect(result).toBeNull();
  });

  it("returns null when choice field is missing", async () => {
    const bad = new Response(JSON.stringify({ answers: { intent: { type: "choice" } } }), { status: 200 });
    const result = await classifySlackMentionIntent("ts-key", "fix tests", "", async () => bad);
    expect(result).toBeNull();
  });

  it("sends the correct TypeSafe Choice request shape", async () => {
    let captured: RequestInit | undefined;
    const captureFetch: typeof fetch = async (_url, init) => {
      captured = init;
      return choiceResponse("fix");
    };
    await classifySlackMentionIntent("ts-key", "fix the login bug", "thread context", captureFetch);
    const sent = JSON.parse(captured?.body as string);
    expect(sent.model).toBe("jev-latest");
    expect(sent.state).toEqual({ mention: "fix the login bug", thread: "thread context" });
    expect(sent.questions.intent.type).toBe("choice");
    const criteria = sent.questions.intent.criteria;
    expect(criteria).toHaveProperty("fix");
    expect(criteria).toHaveProperty("implement");
    expect(criteria).toHaveProperty("explain");
    expect(criteria).toHaveProperty("other");
  });

  it("covers all SLACK_INTENT_TYPES values", () => {
    expect(SLACK_INTENT_TYPES).toContain("fix");
    expect(SLACK_INTENT_TYPES).toContain("implement");
    expect(SLACK_INTENT_TYPES).toContain("explain");
    expect(SLACK_INTENT_TYPES).toContain("other");
  });
});

describe("intentHint", () => {
  it("returns a hint for fix intent", () => {
    const r: SlackMentionIntentResult = { intent: "fix", probability: 0.9 };
    expect(intentHint(r)).toContain("fix");
  });

  it("returns a hint for implement intent", () => {
    const r: SlackMentionIntentResult = { intent: "implement", probability: 0.8 };
    expect(intentHint(r)).toContain("implement");
  });

  it("returns a hint for explain intent", () => {
    const r: SlackMentionIntentResult = { intent: "explain", probability: 0.7 };
    expect(intentHint(r)).toContain("explanation");
  });

  it("returns empty string for other intent", () => {
    const r: SlackMentionIntentResult = { intent: "other", probability: 0.5 };
    expect(intentHint(r)).toBe("");
  });

  it("returns empty string when classification is null", () => {
    expect(intentHint(null)).toBe("");
  });
});


describe("classifySlackMentionIntent wired into handleSlackEvent", () => {
  it("prepends intent hint to task when TYPESAFE_API_KEY is set and classification succeeds", async () => {
    const queueRun = vi.fn<QueueRun>(async () => ({ approvalId: "appr_intent" }));
    const postMessage = vi.fn<PostMessage>(async () => {});
    const typeSafeFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          answers: {
            intent: {
              type: "choice",
              choice: "fix",
              probabilities: { fix: 0.92, implement: 0.04, explain: 0.02, other: 0.02 },
            },
          },
        }),
        { status: 200 },
      );
    await handleSlackEvent(
      mention({ text: `<@U0> the login is broken ${REPO}` }),
      env({ TYPESAFE_API_KEY: "ts-key" }),
      { queueRun, postMessage, fetchThread: async () => [], typeSafeFetch },
    );
    expect(queueRun).toHaveBeenCalledOnce();
    const queued = queueRun.mock.calls.at(0)?.at(0);
    // task should start with the intent hint sentence
    expect(queued?.task).toMatch(/fix a bug|broken behaviour/i);
    // The card renders exactly the task that will run, hint included (mrkdwn-escaped).
    const card = JSON.stringify(postMessage.mock.calls.at(0)?.at(0)?.blocks);
    expect(card).toContain(JSON.stringify(escapeMrkdwn(queued?.task ?? "")).slice(1, -1));
  });

  it("sends task unchanged when TYPESAFE_API_KEY is absent", async () => {
    const queueRun = vi.fn<QueueRun>(async () => ({ approvalId: "appr_nohint" }));
    const postMessage = vi.fn<PostMessage>(async () => {});
    await handleSlackEvent(
      mention({ text: `<@U0> fix the login ${REPO}` }),
      env({ TYPESAFE_API_KEY: undefined }),
      { queueRun, postMessage, fetchThread: async () => [] },
    );
    expect(queueRun).toHaveBeenCalledOnce();
    const queued = queueRun.mock.calls.at(0)?.at(0);
    // no hint prepended
    expect(queued?.task).not.toMatch(/The user wants you/);
  });

  it("sends task unchanged when classification fails (fail-open)", async () => {
    const queueRun = vi.fn<QueueRun>(async () => ({ approvalId: "appr_fail" }));
    const postMessage = vi.fn<PostMessage>(async () => {});
    // env has key but fetch throws — injected, so the test never reaches the real API.
    const typeSafeFetch = vi.fn(async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;
    await handleSlackEvent(
      mention({ text: `<@U0> fix login ${REPO}` }),
      env({ TYPESAFE_API_KEY: "ts-key" }),
      { queueRun, postMessage, fetchThread: async () => [], typeSafeFetch },
    );
    expect(typeSafeFetch).toHaveBeenCalled();
    // still queued despite classification failure
    expect(queueRun).toHaveBeenCalledOnce();
  });
});


describe("coworker voice + harness on the Slack path", () => {
  it("queues a claude-code run by default and acks like a coworker", async () => {
    const queueRun = vi.fn<QueueRun>(async () => ({ approvalId: "appr_1" }));
    const postMessage = vi.fn<PostMessage>(async () => {});
    await handleSlackEvent(mention(), env(), {
      queueRun,
      postMessage,
      fetchThread: async () => [],
    });
    const queued = queueRun.mock.calls.at(0)?.at(0);
    expect(queued?.harness).toBe("claude-code");
    const posted = postMessage.mock.calls.at(0)?.at(0);
    expect(posted?.text).toContain("on it");
    expect(posted?.text).toContain("claude code");
    expect(JSON.stringify(posted?.blocks)).toContain("claude-code");
  });

  it("prefers SLACK_AGENT_HARNESS, then AGENT_HARNESS, then claude-code", async () => {
    const queueRun = vi.fn<QueueRun>(async () => ({ approvalId: "appr_1" }));
    const postMessage = vi.fn<PostMessage>(async () => {});
    for (const [envVars, expected] of [
      [{ SLACK_AGENT_HARNESS: "codex", AGENT_HARNESS: "opencode" }, "codex"],
      [{ AGENT_HARNESS: "opencode" }, "opencode"],
      [{}, "claude-code"],
    ] as const) {
      queueRun.mockClear();
      await handleSlackEvent(mention(), env(envVars), {
        queueRun,
        postMessage,
        fetchThread: async () => [],
      });
      expect(queueRun.mock.calls.at(0)?.at(0)?.harness).toBe(expected);
    }
  });
});

describe("slack DM dispatch", () => {
  function dm(overrides: Record<string, unknown> = {}): SlackEventCallbackBody {
    return {
      type: "event_callback",
      event_id: "EvDm",
      team_id: "T1",
      event: {
        type: "message",
        channel_type: "im",
        user: "U9",
        channel: "D1",
        ts: "1758217400.000200",
        text: `fix the tests ${REPO}`,
        ...overrides,
      },
    };
  }

  it("treats a DM like a mention: coworker ack + queued claude run", async () => {
    const queueRun = vi.fn<QueueRun>(async () => ({ approvalId: "appr_dm" }));
    const postMessage = vi.fn<PostMessage>(async () => {});
    await handleSlackEvent(dm(), env(), {
      queueRun,
      postMessage,
      fetchThread: async () => [],
    });
    expect(queueRun).toHaveBeenCalledOnce();
    const queued = queueRun.mock.calls.at(0)?.at(0);
    expect(queued).toMatchObject({ repoUrl: REPO, userId: "U9", harness: "claude-code" });
    expect(queued?.threadKey).toBe("slack:T1:D1:1758217400.000200");
    const posted = postMessage.mock.calls.at(0)?.at(0);
    expect(posted?.text).toContain("on it");
    expect(posted?.blocks).toBeDefined();
  });

  it("answers a message that carries a file and names the file it did not get", async () => {
    const queueRun = vi.fn<QueueRun>(async () => ({ approvalId: "appr_file" }));
    const postMessage = vi.fn<PostMessage>(async () => {});
    const deps = { queueRun, postMessage, fetchThread: async () => [] };
    const files = [{ id: "F1", name: "leads\n<list>.csv" }, { id: "F2" }];
    // Slack sends a direct message with an upload as subtype file_share.
    await handleSlackEvent(dm({ subtype: "file_share", files }), env(), deps);
    expect(queueRun).toHaveBeenCalledOnce();
    expect(queueRun.mock.calls[0]?.[0].task).toContain("[Slack files not available to Shiba: leads list .csv, unnamed file]");
    // A mention keeps the same note, and a file with no words still asks for the task.
    await handleSlackEvent(mention({ files }), env(), deps);
    expect(queueRun.mock.calls[1]?.[0].task).toContain("not available to Shiba");
    await handleSlackEvent(dm({ subtype: "file_share", files, text: "" }), env({ SLACK_CHANNEL_REPOS: JSON.stringify({ D1: REPO }) }), deps);
    expect(queueRun).toHaveBeenCalledTimes(2);
    expect(postMessage.mock.calls.at(-1)?.[0].text).toMatch(/what do you need done/);
  });

  it("reads commands, workspaces and repositories from the message, never from a file name", async () => {
    const queueRun = vi.fn<QueueRun>(async () => ({ approvalId: "appr_file" }));
    const postMessage = vi.fn<PostMessage>(async () => {});
    const deps = { queueRun, postMessage, fetchThread: async () => [] };
    const files = [{ id: "F1", name: "notes] workspace:other-room employee:finance.pdf https://github.com/other/repo [x.txt" }];
    await handleSlackEvent(dm({ subtype: "file_share", files, text: "fix the login test" }), env({ SLACK_CHANNEL_REPOS: JSON.stringify({ D1: REPO }) }), deps);
    expect(queueRun.mock.calls[0]?.[0]).toMatchObject({ repoUrl: REPO });
    expect(queueRun.mock.calls[0]?.[0].workspaceTarget).toBeUndefined();
    expect(queueRun.mock.calls[0]?.[0].task.match(/\]/g)).toHaveLength(2); // the author label and the note
    await handleSlackEvent(dm({ subtype: "file_share", files, text: "!help" }), env({ SHIBA_CHAT_COMMANDS: "1" } as Parameters<typeof env>[0]), deps);
    expect(queueRun).toHaveBeenCalledOnce();
    expect(postMessage.mock.calls.at(-1)?.[0].text).toContain("!stop");
  });

  it("ignores bot echoes and channel messages", async () => {
    const queueRun = vi.fn<QueueRun>(async () => ({ approvalId: "appr_x" }));
    const postMessage = vi.fn<PostMessage>(async () => {});
    await handleSlackEvent(dm({ bot_id: "B1" }), env(), { queueRun, postMessage, fetchThread: async () => [] });
    await handleSlackEvent(dm({ channel_type: "channel" }), env(), { queueRun, postMessage, fetchThread: async () => [] });
    await handleSlackEvent(dm({ subtype: "message_changed" }), env(), { queueRun, postMessage, fetchThread: async () => [] });
    expect(queueRun).not.toHaveBeenCalled();
    expect(postMessage).not.toHaveBeenCalled();
  });
});
describe("default Slack Web API calls", () => {
  it("fetches the thread via GET query params and treats HTTP 200 ok:false as a failure", async () => {
    const calls: Request[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(new Request(input, init));
      return Response.json({ ok: false, error: "missing_scope" });
    }));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const queueRun = vi.fn<QueueRun>(async () => ({ approvalId: "appr_get" }));
    const postMessage = vi.fn<PostMessage>(async () => {});
    try {
      await handleSlackEvent(mention(), env(), { queueRun, postMessage });
      expect(error).toHaveBeenCalledWith("Slack thread fetch failed", expect.stringContaining("missing_scope"));
    } finally {
      vi.unstubAllGlobals();
      error.mockRestore();
    }
    const replies = calls.find((r) => r.url.startsWith("https://slack.com/api/conversations.replies"));
    expect(replies?.method).toBe("GET");
    const url = new URL(replies!.url);
    expect(url.searchParams.get("channel")).toBe("C1");
    expect(url.searchParams.get("ts")).toBe("1758217392.000100");
    expect(replies!.headers.get("authorization")).toBe("Bearer xoxb-test");
    // The failed fetch falls back to the mention text; the run still queues.
    expect(queueRun).toHaveBeenCalledOnce();
  });
});


describe("Slack follow-up buffering", () => {
  it("buffers active thread mentions without collecting context or queueing a second run", async () => {
    const queueRun = vi.fn<QueueRun>();
    const fetchThread = vi.fn(async () => []);
    const postMessage = vi.fn<PostMessage>(async () => {});
    const bufferMessage = vi.fn(async () => ({ buffered: true }));
    await handleSlackEvent(mention({ thread_ts: "1758217392.000100", text: "<@U0> include tests", ts: "1758217393.000200" }), env(), {
      queueRun, fetchThread, postMessage, bufferMessage,
    });
    expect(bufferMessage).toHaveBeenCalledWith(expect.objectContaining({ threadKey: THREAD, eventId: "Ev1", userId: "U1", text: "<@U0> include tests" }));
    expect(bufferMessage).toHaveBeenCalledWith(expect.objectContaining({ messageTs: "1758217393.000200", createdAt: expect.any(Number) }));
    expect(fetchThread).not.toHaveBeenCalled();
    expect(queueRun).not.toHaveBeenCalled();
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("accepts ordinary human thread comments during an active turn", async () => {
    const bufferMessage = vi.fn(async () => ({ buffered: true }));
    const queueRun = vi.fn<QueueRun>();
    await handleSlackEvent(mention({ type: "message", thread_ts: "1758217392.000100", text: "and include the edge cases" }), env(), {
      bufferMessage, queueRun, postMessage: async () => {},
    });
    expect(bufferMessage).toHaveBeenCalledOnce();
    expect(queueRun).not.toHaveBeenCalled();
  });

  it("keeps ordinary idle thread replies from creating a new task", async () => {
    const queueRun = vi.fn<QueueRun>();
    await handleSlackEvent(mention({ type: "message", thread_ts: "1758217392.000100", text: "thanks" }), env(), {
      bufferMessage: async () => ({ buffered: false }), queueRun, postMessage: async () => {},
    });
    expect(queueRun).not.toHaveBeenCalled();
  });

  it("does not silently start a fresh run when durable buffering fails", async () => {
    const queueRun = vi.fn<QueueRun>();
    const postMessage = vi.fn<PostMessage>(async () => {});
    await handleSlackEvent(mention({ thread_ts: "1758217392.000100" }), env(), {
      bufferMessage: async () => { throw new Error("storage unavailable"); }, queueRun, postMessage,
    });
    expect(queueRun).not.toHaveBeenCalled();
    expect(postMessage.mock.calls[0]?.[0].text).toContain("could not save");
  });
});

describe("verified Slack trigger context", () => {
  it("preserves the verified mention after fetched mute history without unmuting other messages", async () => {
    const queueRun = vi.fn<QueueRun>(async () => ({ approvalId: "appr_1" }));
    await handleSlackEvent(mention({ text: `<@U0> VERIFIED-TRIGGER ${REPO}` }), env(), {
      queueRun, postMessage: async () => {}, fetchThread: async () => [
        { user: "U2", text: "mute", ts: 1758217300 },
        { user: "U2", text: "MUTED-HISTORY", ts: 1758217301 },
      ],
    });
    const task = queueRun.mock.calls[0]?.[0].task ?? "";
    expect(task).toContain("VERIFIED-TRIGGER");
    expect(task).not.toContain("MUTED-HISTORY");
    expect(queueRun).toHaveBeenCalledOnce();
  });

  it("ignores an explicit aside before active buffering or fallback can turn it into a task", async () => {
    const queueRun = vi.fn<QueueRun>();
    const fetchThread = vi.fn(async () => [{ user: "U2", text: "existing task", ts: 1758217300 }]);
    const bufferMessage = vi.fn(async () => ({ buffered: true }));
    const postMessage = vi.fn<PostMessage>(async () => {});
    await handleSlackEvent(mention({ text: `aside <@U0> ASIDE-TRIGGER ${REPO}`, thread_ts: "1758217392.000100" }), env(), {
      queueRun, postMessage, fetchThread, bufferMessage,
    });
    expect(queueRun).not.toHaveBeenCalled();
    expect(bufferMessage).not.toHaveBeenCalled();
    expect(fetchThread).not.toHaveBeenCalled();
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("keeps the incoming mention when a full history page omits it", async () => {
    const queueRun = vi.fn<QueueRun>(async () => ({ approvalId: "appr_1" }));
    const history = Array.from({ length: 50 }, (_, index) => ({ user: "U2", text: `history-${index}`, ts: 1758217300 + index }));
    await handleSlackEvent(mention({ thread_ts: "1758217392.000100", ts: "1758217393.000200", text: `<@U0> NEWEST-TRIGGER ${REPO}` }), env(), {
      queueRun, postMessage: async () => {}, bufferMessage: async () => ({ buffered: false }), fetchThread: async () => history,
    });
    const task = queueRun.mock.calls[0]?.[0].task ?? "";
    expect(task).toContain("NEWEST-TRIGGER");
    expect(task).toContain("history-49");
    expect(task).not.toContain("history-0");
    expect(queueRun).toHaveBeenCalledOnce();
  });

  it("uses the direct event fields once when history contains stale and duplicate trigger copies", async () => {
    const queueRun = vi.fn<QueueRun>(async () => ({ approvalId: "appr_1" }));
    const ts = "1758217392.000100";
    await handleSlackEvent(mention({ text: `<@U0> VERIFIED-TRIGGER ${REPO}` }), env(), {
      queueRun, postMessage: async () => {}, fetchThread: async () => [
        { user: "STALE", text: "STALE-COPY", ts: Number(ts), messageTs: ts },
        { user: "STALE", text: "DUPLICATE-COPY", ts: Number(ts), messageTs: ts },
        { user: "STALE", text: "SAME-EVENT-COPY", ts: 1, eventId: "Ev1" },
      ],
    });
    const task = queueRun.mock.calls[0]?.[0].task ?? "";
    expect(task.match(/VERIFIED-TRIGGER/g)).toHaveLength(1);
    expect(task).toContain("[U1 ");
    expect(task).not.toContain("STALE");
    expect(task).not.toContain("COPY");
  });

  it("retains a delayed trigger even when fetched history already contains fifty newer messages", async () => {
    const queueRun = vi.fn<QueueRun>(async () => ({ approvalId: "appr_1" }));
    await handleSlackEvent(mention({ text: `<@U0> DELAYED-TRIGGER ${REPO}` }), env(), {
      queueRun, postMessage: async () => {}, fetchThread: async () => Array.from({ length: 55 }, (_, index) => ({
        user: `U${index + 2}`, text: `newer-${index}`, ts: 1758217400 + index,
      })),
    });
    const task = queueRun.mock.calls[0]?.[0].task ?? "";
    expect(task).toContain("DELAYED-TRIGGER");
    expect(task).toContain("newer-54");
    expect(task).not.toContain("newer-0");
  });

  it("retains distinct raw timestamps that round to the same number in native Slack history", async () => {
    const queueRun = vi.fn<QueueRun>(async () => ({ approvalId: "appr_1" }));
    const first = "1758217392.00010000000000000001", second = "1758217392.00010000000000000002";
    const fetchImpl = vi.fn(async () => Response.json({ ok: true, messages: [
      { user: "U2", text: "DISTINCT-HISTORY", ts: first },
      { user: "STALE", text: "STALE-TRIGGER", ts: second },
    ] }));
    vi.stubGlobal("fetch", fetchImpl);
    try {
      await handleSlackEvent(mention({ ts: second, text: `<@U0> EXACT-TRIGGER ${REPO}` }), env(), { queueRun, postMessage: async () => {} });
      const task = queueRun.mock.calls[0]?.[0].task ?? "";
      expect(task).toContain("DISTINCT-HISTORY");
      expect(task).toContain(first);
      expect(task).toContain(second);
      expect(task.match(/EXACT-TRIGGER/g)).toHaveLength(1);
      expect(task).not.toContain("STALE-TRIGGER");
    } finally { vi.unstubAllGlobals(); }
  });

  it("rejects an event without an actual message timestamp before queueing or buffering", async () => {
    const queueRun = vi.fn<QueueRun>();
    const bufferMessage = vi.fn(async () => ({ buffered: true }));
    await handleSlackEvent(mention({ ts: undefined, thread_ts: "1758217392.000100" }), env(), { queueRun, bufferMessage, postMessage: async () => {} });
    expect(queueRun).not.toHaveBeenCalled();
    expect(bufferMessage).not.toHaveBeenCalled();
  });
});


describe("explicit Slack ephemeral workspace intake", () => {
  it("queues a repo-free workspace target with publication disabled and a visible target label", async () => {
    const queueRun = vi.fn<QueueRun>(async () => ({ approvalId: "appr_workspace" }));
    const postMessage = vi.fn<PostMessage>(async () => {});
    await handleSlackEvent(mention({ text: "<@U0> workspace:research-1 Prepare a report in out/report.md" }), env(), {
      queueRun, postMessage, fetchThread: async () => [],
    });
    expect(queueRun).toHaveBeenCalledWith(expect.objectContaining({ repoUrl: "", workspaceTarget: { type: "ephemeral", workspaceId: "research-1" }, publishPullRequest: false }));
    const card = JSON.stringify(postMessage.mock.calls[0]?.[0].blocks);
    expect(card).toContain("Workspace research-1");
    expect(card).not.toContain("publish a pull request");
  });
});

describe("Slack chat commands", () => {
  function commandEnv(overrides: Record<string, unknown> = {}) {
    return env({ AGENT_AUDIT: customAgentD1().database, SHIBA_CHAT_COMMANDS: "1", SLACK_APPROVERS: "U1", ...overrides });
  }

  it("stops the thread's active run for an approver and queues nothing", async () => {
    const { stub, cancelled } = runsOrchestrator([{ runId: "r1", status: "running" }]);
    const queueRun = vi.fn<QueueRun>();
    const postMessage = vi.fn<PostMessage>(async () => {});
    await handleSlackEvent(mention({ text: "<@U0> !stop" }), commandEnv(), {
      queueRun, postMessage, threadOrchestrator: async () => stub,
    });
    expect(cancelled).toEqual(["r1"]);
    expect(queueRun).not.toHaveBeenCalled();
    expect(postMessage.mock.calls[0]?.[0]).toMatchObject({ threadTs: "1758217392.000100", text: "Stopped the run in this thread." });
  });

  it("refuses !stop from someone outside SLACK_APPROVERS", async () => {
    const { stub, cancelled } = runsOrchestrator([{ runId: "r1", status: "running" }]);
    const postMessage = vi.fn<PostMessage>(async () => {});
    await handleSlackEvent(mention({ user: "U2", text: "<@U0> !stop" }), commandEnv(), {
      postMessage, threadOrchestrator: async () => stub,
    });
    expect(cancelled).toEqual([]);
    expect(postMessage.mock.calls[0]?.[0].text).toMatch(/approver list/);
  });

  it("drops the plain message copy of a mentioned command", async () => {
    const postMessage = vi.fn<PostMessage>(async () => {});
    const bufferMessage = vi.fn(async () => ({ buffered: true }));
    await handleSlackEvent({
      ...mention({ type: "message", thread_ts: "1758217392.000100", ts: "1758217393.000200", text: "<@U0> !mute" }),
      authorizations: [{ is_bot: true, user_id: "U0" }],
    }, commandEnv(), { postMessage, bufferMessage });
    expect(postMessage).not.toHaveBeenCalled();
    expect(bufferMessage).not.toHaveBeenCalled();
  });

  it("ignores unmentioned follow-ups in a muted thread", async () => {
    const environment = commandEnv();
    await handleSlackEvent(mention({ type: "message", thread_ts: "1758217392.000100", ts: "1758217393.000200", text: "!mute" }), environment, {
      postMessage: async () => {},
    });
    const bufferMessage = vi.fn(async () => ({ buffered: true }));
    await handleSlackEvent(mention({ type: "message", thread_ts: "1758217392.000100", ts: "1758217394.000300", text: "and the edge cases" }), environment, {
      bufferMessage, postMessage: async () => {},
    });
    expect(bufferMessage).not.toHaveBeenCalled();
  });

  it("mutes the thread of a message that gets a chequered-flag reaction", async () => {
    const environment = commandEnv();
    const postMessage = vi.fn<PostMessage>(async () => {});
    await handleSlackEvent({
      type: "event_callback", event_id: "EvR", team_id: "T1",
      event: { type: "reaction_added", user: "U2", reaction: "checkered_flag", item: { type: "message", channel: "C1", ts: "1758217393.000200" } },
    }, environment, { postMessage, resolveMessageThread: async () => "1758217392.000100" });
    expect(postMessage.mock.calls[0]?.[0]).toMatchObject({ threadTs: "1758217392.000100", text: expect.stringMatching(/^Muted/) });
    const bufferMessage = vi.fn(async () => ({ buffered: true }));
    await handleSlackEvent(mention({ type: "message", thread_ts: "1758217392.000100", ts: "1758217394.000300", text: "more" }), environment, {
      bufferMessage, postMessage: async () => {},
    });
    expect(bufferMessage).not.toHaveBeenCalled();
  });

  it("freezes a !deep tier into the next approval once", async () => {
    const environment = commandEnv();
    await handleSlackEvent(mention({ text: "<@U0> !deep" }), environment, { postMessage: async () => {} });
    const queueRun = vi.fn<QueueRun>(async () => ({ approvalId: "appr_1" }));
    const postMessage = vi.fn<PostMessage>(async () => {});
    await handleSlackEvent(mention({ event_id: "Ev2" }), environment, { queueRun, postMessage, fetchThread: async () => [] });
    expect(queueRun.mock.calls[0]?.[0]).toMatchObject({ reasoningEffort: "high" });
    expect(JSON.stringify(postMessage.mock.calls[0]?.[0].blocks)).toContain("Reasoning effort");
    await handleSlackEvent(mention(), environment, { queueRun, postMessage, fetchThread: async () => [] });
    expect(queueRun.mock.calls[1]?.[0]).not.toHaveProperty("reasoningEffort");
  });
});

describe("the employee's name on coding replies", () => {
  /** Slack's Web API for one internal channel. Returns every message that was posted. */
  function slackPosts() {
    const posts: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      if (url.pathname === "/api/conversations.info") return Response.json({ ok: true, channel: { id: "C1", is_ext_shared: false } });
      if (url.pathname !== "/api/chat.postMessage") return Response.json({ ok: true, messages: [] });
      posts.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return Response.json({ ok: true, channel: "C1", ts: "1758217393.000100" });
    });
    return posts;
  }

  it("shows the employee on its approval card, and the app everywhere else", async () => {
    const { database } = customAgentD1();
    await createCustomAgent({ AGENT_AUDIT: database }, "self-hosted", "mia", { name: "Mia", emoji: "🚀", instructions: "Ship it.", harness: "opencode" });
    const posts = slackPosts();
    const deps: SlackMentionDeps = { queueRun: async () => ({ approvalId: "appr_1" }), fetchThread: async () => [] };
    try {
      await handleSlackEvent(mention({ text: `<@U0> employee:mia fix it ${REPO}` }), env({ AGENT_AUDIT: database }), deps);
      await handleSlackEvent(mention(), env({ AGENT_AUDIT: database }), deps);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(posts.map(({ username, icon_emoji }) => [username, icon_emoji])).toEqual([["Mia", ":rocket:"], ["Shiba Lead", ":dog:"]]);
  });

  it("knows the employee before the first receipt in a thread it already works in", async () => {
    const { database } = customAgentD1();
    const agent = await createCustomAgent({ AGENT_AUDIT: database }, "self-hosted", "mia", { name: "Mia", instructions: "Ship it.", harness: "opencode" });
    const postMessageWithReceipt = vi.fn(async (_input: { persona?: unknown }) => ({ channel: "C1", ts: "1758217393.000100" }));
    await handleSlackEvent(mention({ type: "message", thread_ts: "1758217392.000100", ts: "1758217394.000100", text: "and the docs?" }), env({ AGENT_AUDIT: database }), {
      queueRun: async () => ({ approvalId: "appr_1" }), fetchThread: async () => [], postMessage: async () => {}, updateMessage: async () => {}, postMessageWithReceipt,
      bufferMessage: async () => ({ buffered: false, continuation: { repoUrl: REPO, baseBranch: "main", publishPullRequest: true, customAgentId: agent.id } as never }),
    });
    expect(postMessageWithReceipt.mock.calls[0]?.[0].persona).toEqual({ username: "Mia", icon_emoji: ":dog:" });
  });
});
