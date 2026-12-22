import { approvalPresentation } from "@shiba/shared";
import { describe, expect, it, vi } from "vitest";
import { createCustomAgent } from "../src/custom-agents-store.js";
import { requestEmployeeActionApproval } from "../src/employee-tool-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";
import type { Env } from "../src/env.js";
import {
  SLACK_INTERACT_PATH,
  approvalCardText,
  buildApprovalBlocks,
  buildApprovalValue,
  buildEmployeeToolApprovalValue,
  handleSlackInteract,
  isApprover,
  parseApprovalValue,
  parseApproverAllowlist,
  type ApprovalPointer,
} from "../src/slack-approval.js";

const SECRET = "test-interact-signing-secret";

async function sign(secret: string, timestamp: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`v0:${timestamp}:${body}`),
  );
  const hex = Array.from(new Uint8Array(mac))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `v0=${hex}`;
}

function slackHeaders(timestamp: string, signature: string): Record<string, string> {
  return {
    "x-slack-request-timestamp": timestamp,
    "x-slack-signature": signature,
  };
}

function testDeps(overrides: Partial<{ pending: boolean }> = {}) {
  const pending = overrides.pending ?? true;
  return {
    dispatchApprove: vi.fn(async (_pointer: ApprovalPointer, _userId: string): Promise<{ result: string }> => ({
      result: "approved",
    })),
    dispatchReject: vi.fn(async (_pointer: ApprovalPointer, _userId: string): Promise<{ result: string }> => ({
      result: "rejected",
    })),
    respond: vi.fn(async (_responseUrl: string, _text: string): Promise<void> => {}),
    replaceCard: vi.fn(async (_responseUrl: string, _body: Record<string, unknown>): Promise<void> => {}),
    isUnresolved: vi.fn(async (_pointer: ApprovalPointer): Promise<boolean> => pending),
  };
}

function routeEnv(approvers: string | undefined) {
  return {
    SLACK_SIGNING_SECRET: SECRET,
    ...(approvers === undefined ? {} : { SLACK_APPROVERS: approvers }),
    WorkOrchestrator: {},
  } as never;
}

/** Build a signed block_actions request carrying an approve/reject button. */
async function signedInteractRequest(args: {
  userId: string;
  actionId: "approve" | "reject" | "employee_approve" | "unknown_action";
  chatContext?: { team: { id: string }; channel: { id: string }; message: { thread_ts: string } };
  threadKey: string;
  approvalId: string;
  responseUrl?: string;
  secret?: string;
  rawValue?: string;
  blocks?: unknown[];
}): Promise<Request> {
  const value =
    args.rawValue ?? buildApprovalValue({ threadKey: args.threadKey, approvalId: args.approvalId });
  const payload = {
    type: "block_actions",
    user: { id: args.userId },
    actions: [{ action_id: args.actionId, value }],
    response_url: args.responseUrl ?? "https://hooks.slack.com/actions/T/B/XXXX",
    ...(args.blocks ? { message: { blocks: args.blocks } } : {}),
    ...((args.actionId === "approve" || args.actionId === "reject") && args.threadKey.startsWith("slack:") ? (() => {
      const [, team, channel, ...timestamp] = args.threadKey.split(":");
      return { team: { id: team }, channel: { id: channel }, message: { blocks: args.blocks ?? [], thread_ts: timestamp.join(":") } };
    })() : {}),
    ...(args.threadKey.startsWith("slack-command:") ? (() => {
      const [, team, channel] = args.threadKey.split(":");
      return { team: { id: team }, channel: { id: channel } };
    })() : {}),
    ...args.chatContext,
  };
  const body = new URLSearchParams({ payload: JSON.stringify(payload) }).toString();
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = await sign(args.secret ?? SECRET, timestamp, body);
  return new Request(`https://example.com${SLACK_INTERACT_PATH}`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      ...slackHeaders(timestamp, signature),
    },
    body,
  });
}

describe("parseApproverAllowlist", () => {
  it("splits on commas, trims, and drops empties", () => {
    expect(parseApproverAllowlist("U1, U2 ,,U3")).toEqual(["U1", "U2", "U3"]);
  });

  it("empty or unset allowlist means nobody", () => {
    expect(parseApproverAllowlist("")).toEqual([]);
    expect(parseApproverAllowlist(undefined)).toEqual([]);
  });
});

describe("isApprover", () => {
  it("matches exact Slack user ids only", () => {
    expect(isApprover("U1", ["U1", "U2"])).toBe(true);
    expect(isApprover("U9", ["U1", "U2"])).toBe(false);
    expect(isApprover("U1", [])).toBe(false);
  });
});

describe("approval pointer value", () => {
  it("round-trips threadKey and approvalId", () => {
    const pointer = { threadKey: "slack:T:C:123.456", approvalId: "appr_1" };
    expect(parseApprovalValue(buildApprovalValue(pointer))).toEqual(pointer);
  });

  it("rejects values that are not a pointer (never a capability)", () => {
    expect(() => parseApprovalValue("not-json")).toThrow();
    expect(() => parseApprovalValue(JSON.stringify({ repoUrl: "x" }))).toThrow();
    expect(() => parseApprovalValue(JSON.stringify({ threadKey: "", approvalId: "a" }))).toThrow();
  });
});

describe("buildApprovalBlocks", () => {
  it("escapes thread and approval identifiers in context mrkdwn", () => {
    const blocks = buildApprovalBlocks({
      repoUrl: "https://github.com/o/r",
      task: "t",
      threadKey: "evil` · <!channel>",
      approvalId: "appr`<!here>",
    });
    const context = JSON.stringify(blocks[1]);
    expect(context).not.toContain("<!channel>");
    expect(context).toContain("&lt;!channel&gt;");
  });

  it("renders the canonical approval fields and hash-bound pointer", () => {
    const inputHash = "a".repeat(64);
    const expiresAt = Date.UTC(2026, 11, 4, 12, 0, 0);
    const input = {
      threadKey: "slack:T:C:123.456",
      approvalId: "appr_hash",
      repoUrl: "https://github.com/owner/repo",
      workspaceLabel: "https://github.com/owner/repo · main",
      task: "Fix the login bug",
      actor: "requester@example.com",
      inputHash,
      expiresAt,
    };
    const expected = approvalPresentation({
      actor: input.actor,
      target: input.workspaceLabel,
      action: input.task,
      inputHash,
      expiresAt,
    });
    const section = buildApprovalBlocks(input)[0] as { text: { text: string } };
    for (const field of expected.fields) {
      expect(section.text.text).toContain(`*${field.label}:* ${field.value}`);
    }
    expect(section.text.text).not.toContain(inputHash);
    const buttons = (buildApprovalBlocks(input)[2] as { elements: { value: string }[] }).elements;
    expect(parseApprovalValue(buttons[0]!.value).inputHash).toBe(inputHash);
  });

  it("renders the exact structured input and pointer-valued buttons", () => {
    const pointer = { threadKey: "slack:T:C:123.456", approvalId: "appr_1" };
    const blocks = buildApprovalBlocks({
      repoUrl: "https://github.com/owner/repo",
      task: "Fix the login bug",
      ...pointer,
    });
    const text = JSON.stringify(blocks);
    expect(text).toContain("https://github.com/owner/repo");
    expect(text).toContain("Fix the login bug");
    // Both buttons carry the pointer value, not the decision payload itself.
    const expectedValue = buildApprovalValue(pointer);
    const buttons = (blocks[2] as { elements: { action_id: string; value: string }[] }).elements;
    expect(buttons.map((b) => b.action_id).sort()).toEqual(["approve", "reject"]);
    expect(buttons.map((b) => b.value)).toEqual([expectedValue, expectedValue]);
    expect(parseApprovalValue(buttons[0]!.value)).toEqual(pointer);
  });

  it("shows the approved test command and escapes Slack mrkdwn", () => {
    const input = {
      repoUrl: "https://github.com/owner/repo",
      task: "Fix the login bug",
      threadKey: "default",
      approvalId: "appr_1",
      harness: "opencode",
      testCommand: ["pnpm", "test <@U1> &"],
    } as Parameters<typeof buildApprovalBlocks>[0] & { testCommand: string[] };
    const blocks = JSON.stringify(buildApprovalBlocks(input));
    expect(blocks).toContain("*Agent:* opencode");
    expect(blocks).toContain("*Tests:* pnpm test &lt;@U1&gt; &amp;");
    expect(approvalCardText(input)).toContain("Tests: pnpm test &lt;@U1&gt; &amp;");
  });

  it("escapes run-card task text so thread prose cannot ping <!channel>, and fits Slack's section limit", () => {
    const blocks = buildApprovalBlocks({
      repoUrl: "https://github.com/owner/repo",
      task: `ping <!channel> ${"x".repeat(4000)}`,
      threadKey: "default",
      approvalId: "appr_3",
    });
    const headline = (blocks[0] as { text: { text: string } }).text.text;
    expect(headline).not.toContain("<!channel>");
    expect(headline).toContain("&lt;!channel&gt;");
    expect(headline.length).toBeLessThan(3000);
  });

  it("renders the megaplan's email-kind copy — agent requests the send", () => {
    const blocks = buildApprovalBlocks({
      threadKey: "default",
      approvalId: "appr_2",
      repoUrl: "agent-a@shiba.dev",
      task: "email send to person@example.com: Status update",
      kind: "email_send",
    });
    const text = JSON.stringify(blocks[0]);
    expect(text).toContain("*Actor:* agent-a@shiba.dev");
    expect(text).toContain("*Action:* email send to person@example.com: Status update");
    expect(text).not.toContain("*Repo:*");
    expect(text).not.toContain("Send email to");

    const labeled = buildApprovalBlocks({
      threadKey: "default",
      approvalId: "appr_3",
      repoUrl: "agent-a@shiba.dev",
      task: "email send to person@example.com: Status update",
      kind: "email_send",
      agent: "deploy-bot",
    });
    expect(JSON.stringify(labeled[0])).toContain("deploy-bot");
  });

  it("escapes mrkdwn in email-kind fields — an inbound subject cannot broadcast", () => {
    // The email headline interpolates to_addr/subject, which an outside
    // sender controls. Raw mrkdwn would let `<!channel>`/`<@U…>` post a
    // broadcast mention to the approvals channel, and `*`/`<...>` would
    // mangle the card.
    const hostile = "email send to evil@x.com: <!channel> <@U1> <https://x|y> &gt; *bold*";
    const blocks = buildApprovalBlocks({
      threadKey: "default",
      approvalId: "appr_evil",
      repoUrl: "agent-a@shiba.dev",
      task: hostile,
      kind: "email_send",
      agent: "agent<a>&b",
    });
    const text = JSON.stringify(blocks[0]);
    // `&`, `<`, `>` are entity-escaped so Slack renders them literally.
    expect(text).toContain("&lt;!channel&gt;");
    expect(text).toContain("&lt;@U1&gt;");
    expect(text).toContain("agent&lt;a&gt;&amp;b");
    // No raw mention syntax survives anywhere in the headline.
    expect(text).not.toContain("<!channel>");
    expect(text).not.toContain("<@U1>");

    // The plain-text mirror escapes the same way — Slack parses
    // `<…>` syntax in the `text` field too.
    expect(approvalCardText({
      threadKey: "default",
      approvalId: "appr_evil",
      repoUrl: "agent-a@shiba.dev",
      task: hostile,
      kind: "email_send",
    })).toContain("&lt;!channel&gt;");
  });
});

describe("handleSlackInteract", () => {
  const THREAD = "slack:T1:C1:123.456";

  it("approve by an allowlisted user resolves the pending call (200, dispatch)", async () => {
    const deps = testDeps();
    const request = await signedInteractRequest({
      userId: "U1",
      actionId: "approve",
      threadKey: THREAD,
      approvalId: "appr_1",
    });
    const response = await handleSlackInteract(request, routeEnv("U1,U2"), deps);
    expect(response?.status).toBe(200);
    expect(deps.isUnresolved).toHaveBeenCalledOnce();
    expect(deps.dispatchApprove).toHaveBeenCalledOnce();
    expect(deps.dispatchApprove).toHaveBeenCalledWith(
      { threadKey: THREAD, approvalId: "appr_1" },
      "U1",
    );
    expect(deps.dispatchReject).not.toHaveBeenCalled();
  });

  it("non-allowlisted user is refused and no run starts", async () => {
    const deps = testDeps();
    const request = await signedInteractRequest({
      userId: "U9",
      actionId: "approve",
      threadKey: THREAD,
      approvalId: "appr_1",
    });
    const response = await handleSlackInteract(request, routeEnv("U1,U2"), deps);
    expect(response?.status).toBe(200);
    expect(deps.dispatchApprove).not.toHaveBeenCalled();
    expect(deps.dispatchReject).not.toHaveBeenCalled();
    expect(deps.isUnresolved).not.toHaveBeenCalled();
    expect(deps.respond).toHaveBeenCalledOnce();
    const [, text] = deps.respond.mock.calls[0] as [string, string];
    expect(text).toBe("Unauthorized. You cannot approve this run.");
  });

  it("empty allowlist refuses everyone", async () => {
    const deps = testDeps();
    const request = await signedInteractRequest({
      userId: "U1",
      actionId: "approve",
      threadKey: THREAD,
      approvalId: "appr_1",
    });
    const response = await handleSlackInteract(request, routeEnv(""), deps);
    expect(response?.status).toBe(200);
    expect(deps.dispatchApprove).not.toHaveBeenCalled();
    expect(deps.respond).toHaveBeenCalledOnce();
  });

  it("replayed click on a resolved card starts nothing", async () => {
    const deps = testDeps({ pending: false });
    const request = await signedInteractRequest({
      userId: "U1",
      actionId: "approve",
      threadKey: THREAD,
      approvalId: "appr_1",
    });
    const response = await handleSlackInteract(request, routeEnv("U1"), deps);
    expect(response?.status).toBe(200);
    expect(deps.dispatchApprove).not.toHaveBeenCalled();
    expect(deps.dispatchReject).not.toHaveBeenCalled();
    expect(deps.respond).toHaveBeenCalledOnce();
  });

  it("bad signature returns 401 and dispatches nothing", async () => {
    const deps = testDeps();
    const request = await signedInteractRequest({
      userId: "U1",
      actionId: "approve",
      threadKey: THREAD,
      approvalId: "appr_1",
      secret: "wrong-secret",
    });
    const response = await handleSlackInteract(request, routeEnv("U1"), deps);
    expect(response?.status).toBe(401);
    expect(deps.dispatchApprove).not.toHaveBeenCalled();
    expect(deps.dispatchReject).not.toHaveBeenCalled();
  });

  it("reject starts no container but records the rejection", async () => {
    const deps = testDeps();
    const request = await signedInteractRequest({
      userId: "U1",
      actionId: "reject",
      threadKey: THREAD,
      approvalId: "appr_1",
    });
    const response = await handleSlackInteract(request, routeEnv("U1"), deps);
    expect(response?.status).toBe(200);
    expect(deps.dispatchApprove).not.toHaveBeenCalled();
    expect(deps.dispatchReject).toHaveBeenCalledOnce();
    expect(deps.dispatchReject).toHaveBeenCalledWith(
      { threadKey: THREAD, approvalId: "appr_1" },
      "U1",
    );
  });

  it("orchestratorStub dispatch posts the approval pointer to the DO route", async () => {
    const fetchMock = vi.fn(
      async (_req: Request) => new Response(JSON.stringify({ result: "approved" }), { status: 200 }),
    );
    const request = await signedInteractRequest({
      userId: "U1",
      actionId: "approve",
      threadKey: THREAD,
      approvalId: "appr_1",
    });
    const response = await handleSlackInteract(request, routeEnv("U1"), {
      orchestratorStub: { fetch: fetchMock },
      replaceCard: async () => {},
    });
    expect(response?.status).toBe(200);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    const forwarded = fetchMock.mock.calls[0]![0] as unknown as Request;
    const payload = (await forwarded.json()) as Record<string, unknown>;
    expect(payload).toMatchObject({
      threadKey: THREAD,
      approvalId: "appr_1",
      approved: true,
      decidedBy: "U1",
    });
    expect(payload).not.toHaveProperty("expectedInputHash");
    expect(forwarded.url).toBe("https://internal/api/approvals");
  });

  it("orchestratorStub dispatch sends expectedInputHash only for hash-bound cards", async () => {
    const fetchMock = vi.fn(
      async (_req: Request) => new Response(JSON.stringify({ result: "approved" }), { status: 200 }),
    );
    const inputHash = "c".repeat(64);
    const request = await signedInteractRequest({
      userId: "U1",
      actionId: "approve",
      threadKey: THREAD,
      approvalId: "appr_hash",
      rawValue: buildApprovalValue({ threadKey: THREAD, approvalId: "appr_hash", inputHash }),
    });
    const response = await handleSlackInteract(request, routeEnv("U1"), {
      orchestratorStub: { fetch: fetchMock },
      replaceCard: async () => {},
    });
    expect(response?.status).toBe(200);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    const forwarded = fetchMock.mock.calls[0]?.[0] as unknown as Request;
    const payload = (await forwarded.json()) as Record<string, unknown>;
    expect(payload).toMatchObject({ approvalId: "appr_hash", expectedInputHash: inputHash });
  });

  it("resolveOrchestrator routes the click to the pointer threadKey", async () => {
    const fetchMock = vi.fn(
      async (_req: Request) => new Response(JSON.stringify({ result: "approved" }), { status: 200 }),
    );
    const resolveOrchestrator = vi.fn(async (threadKey: string) => {
      expect(threadKey).toBe(THREAD);
      return { fetch: fetchMock };
    });
    const request = await signedInteractRequest({
      userId: "U1",
      actionId: "approve",
      threadKey: THREAD,
      approvalId: "appr_1",
    });
    const response = await handleSlackInteract(request, routeEnv("U1"), {
      resolveOrchestrator,
      replaceCard: async () => {},
    });
    expect(response?.status).toBe(200);
    await vi.waitFor(() => expect(resolveOrchestrator).toHaveBeenCalledWith(THREAD));
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("orchestratorStub dispatch failure surfaces an ephemeral error, acks 200", async () => {
    const respond = vi.fn(async (_url: string, text: string): Promise<void> => {
      void text;
    });
    const fetchMock = vi.fn(async (_req: Request) => new Response(null, { status: 500 }));
    const request = await signedInteractRequest({
      userId: "U1",
      actionId: "approve",
      threadKey: THREAD,
      approvalId: "appr_1",
    });
    const response = await handleSlackInteract(request, routeEnv("U1"), {
      orchestratorStub: { fetch: fetchMock },
      respond,
    });
    expect(response?.status).toBe(200);
    await vi.waitFor(() => expect(respond).toHaveBeenCalledOnce());
    expect(respond.mock.calls[0]![1]).toContain("could not be recorded");
  });

  it("records the orchestrator outcome on the card, not the clicked button when they differ", async () => {
    const deps = testDeps();
    deps.dispatchApprove.mockResolvedValueOnce({ result: "rejected" });
    const blocks = buildApprovalBlocks({ threadKey: THREAD, approvalId: "appr_1", repoUrl: "https://github.com/o/r", task: "fix it" });
    const request = await signedInteractRequest({
      userId: "U1",
      actionId: "approve",
      threadKey: THREAD,
      approvalId: "appr_1",
      blocks,
    });
    await handleSlackInteract(request, routeEnv("U1"), deps);
    expect(deps.replaceCard).toHaveBeenCalledOnce();
    const body = deps.replaceCard.mock.calls[0]![1] as { blocks: unknown[] };
    expect(JSON.stringify(body.blocks)).toContain("*Rejected*");
    expect(JSON.stringify(body.blocks)).not.toContain("*Approved* by");
  });

  it("approve replaces the card: buttons gone, approver and running status shown", async () => {
    const deps = testDeps();
    const blocks = buildApprovalBlocks({ threadKey: THREAD, approvalId: "appr_1", repoUrl: "https://github.com/o/r", task: "fix it" });
    const request = await signedInteractRequest({
      userId: "U1",
      actionId: "approve",
      threadKey: THREAD,
      approvalId: "appr_1",
      blocks,
    });
    await handleSlackInteract(request, routeEnv("U1"), deps);
    expect(deps.replaceCard).toHaveBeenCalledOnce();
    const [url, body] = deps.replaceCard.mock.calls[0]! as [string, { replace_original?: boolean; blocks: Array<{ type: string }> }];
    expect(url).toBe("https://hooks.slack.com/actions/T/B/XXXX");
    expect(body.replace_original).toBe(true);
    expect(body.blocks.some((b) => b.type === "actions")).toBe(false);
    expect(JSON.stringify(body.blocks)).toContain("fix it");
    expect(JSON.stringify(body.blocks)).toContain("*Approved* by <@U1>. run starting");
  });

  it("a failed dispatch leaves the card clickable and reports the error", async () => {
    const deps = testDeps();
    deps.dispatchApprove.mockRejectedValueOnce(new Error("do down"));
    const request = await signedInteractRequest({
      userId: "U1",
      actionId: "approve",
      threadKey: THREAD,
      approvalId: "appr_1",
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await handleSlackInteract(request, routeEnv("U1"), deps);
    } finally {
      error.mockRestore();
    }
    expect(deps.replaceCard).not.toHaveBeenCalled();
    expect(deps.respond.mock.calls[0]![1]).toContain("could not be recorded");
  });

  it("ignores non-interact paths", async () => {
    const request = new Request("https://example.com/api/runs", { method: "GET" });
    const response = await handleSlackInteract(request, routeEnv("U1"), testDeps());
    expect(response).toBeNull();
  });
});


describe("Slack employee approval thread provenance", () => {
  it.each([undefined, { team: { id: "T" }, channel: { id: "other" }, message: { thread_ts: "123.456" } }])(
    "refuses a pointer without matching authenticated chat metadata", async (chatContext) => {
      const deps = testDeps();
      const request = await signedInteractRequest({
        userId: "U1", actionId: "employee_approve", threadKey: "slack:T:C:123.456", approvalId: "appr_1", chatContext,
        rawValue: buildEmployeeToolApprovalValue({ kind: "employee_tool", threadKey: "slack:T:C:123.456", approvalId: "appr_1", employeeId: "employee-1", orgId: "self-hosted" }),
      });
      const response = await handleSlackInteract(request, routeEnv("U1"), deps);
      expect(response?.status).toBe(400);
      expect(deps.replaceCard).not.toHaveBeenCalled();
      expect(deps.dispatchApprove).not.toHaveBeenCalled();
    },
  );
});


it.each(["slack:T:C:123.456", "slack:T:other:123.456"])("binds signed Slack employee decisions to stored thread %s", async (executionContextId) => {
  const { database, sqlite } = customAgentD1();
  const env = { SLACK_SIGNING_SECRET: SECRET, SLACK_APPROVERS: "U1", AGENT_AUDIT: database } as Env;
  const agent = await createCustomAgent(env, "self-hosted", "writer", { name: "Writer", instructions: "Write.", harness: "opencode" });
  const pending = await requestEmployeeActionApproval(env, {
    orgId: "self-hosted", employeeId: agent.id, employeeVersion: agent.version,
    actorId: "owner@example.test", connectionId: "conn-1", connectionGeneration: 1,
    capability: { kind: "mcp", id: "mcp:shiba:send_email" }, action: "send_email",
    argumentDigest: "abc", payload: { subject: "Hi" }, policyVersion: "current",
    expiresAt: Date.now() + 60_000, executionContextId,
  });
  const deps = testDeps();
  const response = await handleSlackInteract(await signedInteractRequest({
    userId: "U1", actionId: "employee_approve", threadKey: "slack:T:C:123.456", approvalId: pending.approvalId,
    chatContext: { team: { id: "T" }, channel: { id: "C" }, message: { thread_ts: "123.456" } },
    rawValue: buildEmployeeToolApprovalValue({ kind: "employee_tool", threadKey: "slack:T:C:123.456", approvalId: pending.approvalId, employeeId: agent.id, orgId: "self-hosted" }),
  }), env, deps);
  expect(response?.status).toBe(200);
  const matching = executionContextId === "slack:T:C:123.456";
  expect(sqlite.prepare("SELECT status FROM employee_tool_approvals WHERE approval_id = ?").get(pending.approvalId)).toMatchObject({ status: matching ? "approved" : "pending" });
  expect(deps.replaceCard).toHaveBeenCalledTimes(matching ? 1 : 0);
  if (matching) {
    // The click starts no run, so the receipt says what happens next instead.
    const receipt = JSON.stringify(vi.mocked(deps.replaceCard!).mock.calls[0]?.[1]);
    expect(receipt).toContain("nothing runs until the employee asks for it again");
    expect(receipt).not.toContain("run starting");
  }
  expect(deps.respond).toHaveBeenCalledTimes(matching ? 0 : 1);
}, 15_000);


describe("Slack approval stale-hash fencing", () => {
  it("passes the frozen input hash from the card pointer to the approval decision", async () => {
    const deps = testDeps();
    const inputHash = "b".repeat(64);
    const threadKey = "slack:T1:C1:123.456";
    const request = await signedInteractRequest({
      userId: "U1",
      actionId: "approve",
      threadKey,
      approvalId: "appr_hash",
      rawValue: buildApprovalValue({ threadKey, approvalId: "appr_hash", inputHash }),
    });
    expect((await handleSlackInteract(request, routeEnv("U1"), deps))?.status).toBe(200);
    expect(deps.dispatchApprove).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ threadKey, approvalId: "appr_hash", inputHash }),
      "U1",
    );
  });
});

describe("Slack approval workspace binding", () => {
  it("blocks a validly signed click copied into another Slack workspace with zero decision side effects", async () => {
    const deps = testDeps();
    const request = await signedInteractRequest({
      userId: "U1", actionId: "approve", threadKey: "slack:T1:C1:123.456", approvalId: "appr_1",
      chatContext: { team: { id: "T2" }, channel: { id: "C1" }, message: { thread_ts: "123.456" } },
    });
    expect((await handleSlackInteract(request, routeEnv("U1"), deps))?.status).toBe(400);
    expect(deps.dispatchApprove).not.toHaveBeenCalled();
    expect(deps.dispatchReject).not.toHaveBeenCalled();
    expect(deps.isUnresolved).not.toHaveBeenCalled();
    expect(deps.replaceCard).not.toHaveBeenCalled();
  });

  it("includes the target workspace and labels the safe dashboard home link accurately", () => {
    const input = { threadKey: "default", approvalId: "appr_1", repoUrl: "", workspaceLabel: "Workspace report-1", task: "Generate report", canvasUrl: "https://shiba.example/app/" };
    const blocks = JSON.stringify(buildApprovalBlocks(input));
    expect(blocks).toContain("*Target:*");
    expect(blocks).toContain("Workspace report-1");
    expect(blocks).toContain("https://shiba.example/app/|Open Shiba");
    expect(approvalCardText(input)).toContain("Open Shiba: https://shiba.example/app/");
    expect(blocks).not.toContain("Live Web Canvas");
    expect(blocks).toContain("Approve");
    expect(JSON.stringify(buildApprovalBlocks({ threadKey: "default", approvalId: "appr_1", repoUrl: "", task: "Generate report", canvasUrl: "javascript:alert(1)" }))).not.toContain("javascript:");
  });
});


describe("approval card external action disclosure", () => {
  it("requires a separate action approval for publication after a run", () => {
    const input = { threadKey: "default", approvalId: "appr_1", repoUrl: "https://github.com/o/r", task: "Fix it", publishPullRequest: true };
    expect(approvalCardText(input)).toContain("A separate approval is required");
    expect(JSON.stringify(buildApprovalBlocks({ ...input, kind: "pr_publish" }))).toContain("External Action");
  });

  it("bounds the escaped task when untrusted text expands into markup entities", () => {
    const input = { threadKey: "default", approvalId: "appr_1", repoUrl: "https://github.com/o/r", task: "&<>".repeat(1500) };
    const section = buildApprovalBlocks(input)[0] as { text: { text: string } };
    expect(section.text.text.length).toBeLessThan(3000);
    expect(section.text.text).toContain("full task on the dashboard");
    expect(section.text.text).not.toContain("&<>");
  });
});


describe("Slack approval action validation", () => {
  it("does not reinterpret an unknown signed action as a rejection", async () => {
    const deps = testDeps();
    const request = await signedInteractRequest({ userId: "U1", actionId: "unknown_action", threadKey: "default", approvalId: "appr_1" });
    expect((await handleSlackInteract(request, routeEnv("U1"), deps))?.status).toBe(400);
    expect(deps.dispatchApprove).not.toHaveBeenCalled();
    expect(deps.dispatchReject).not.toHaveBeenCalled();
    expect(deps.isUnresolved).not.toHaveBeenCalled();
  });
});


describe("slash command approval origin binding", () => {
  const pointer = { threadKey: "slack-command:T1:C1", approvalId: "command-approval-1" };

  it("dispatches a same-origin signed decision on the default DO with the frozen scoped pointer", async () => {
    const stub = { fetch: vi.fn(async (_request: Request) => Response.json({ result: "approved" })) };
    const resolveOrchestrator = vi.fn(async (_name: string) => stub);
    const replaceCard = vi.fn(async () => {});
    const response = await handleSlackInteract(await signedInteractRequest({ userId: "U1", actionId: "approve", ...pointer }), routeEnv("U1"), {
      resolveOrchestrator, replaceCard,
    });
    expect(response?.status).toBe(200);
    expect(resolveOrchestrator).toHaveBeenCalledExactlyOnceWith("default");
    expect(stub.fetch).toHaveBeenCalledOnce();
    const request = stub.fetch.mock.calls[0]?.[0] as Request | undefined;
    expect(request).toBeDefined();
    expect(await request?.json()).toMatchObject({ ...pointer, approved: true, decidedBy: "U1", source: "slack" });
    expect(replaceCard).toHaveBeenCalledOnce();
  });

  it.each([
    { team: { id: "T2" }, channel: { id: "C1" }, message: { thread_ts: "123.456" } },
    { team: { id: "T1" }, channel: { id: "C2" }, message: { thread_ts: "123.456" } },
  ])("blocks copied card from another signed origin %j with zero decision effects", async (chatContext) => {
    const deps = testDeps();
    const resolveOrchestrator = vi.fn(async (_name: string) => ({ fetch: vi.fn() }));
    const response = await handleSlackInteract(await signedInteractRequest({ userId: "U1", actionId: "approve", ...pointer, chatContext }), routeEnv("U1"), { ...deps, resolveOrchestrator });
    expect(response?.status).toBe(400);
    expect(deps.dispatchApprove).not.toHaveBeenCalled();
    expect(deps.dispatchReject).not.toHaveBeenCalled();
    expect(deps.isUnresolved).not.toHaveBeenCalled();
    expect(deps.replaceCard).not.toHaveBeenCalled();
    expect(deps.respond).not.toHaveBeenCalled();
    expect(resolveOrchestrator).not.toHaveBeenCalled();
  });

  it("refuses malformed command scopes instead of falling back to an unbound approval", async () => {
    const deps = testDeps();
    const response = await handleSlackInteract(await signedInteractRequest({ userId: "U1", actionId: "approve", threadKey: "slack-command:T1:C1:extra", approvalId: pointer.approvalId }), routeEnv("U1"), deps);
    expect(response?.status).toBe(400);
    expect(deps.dispatchApprove).not.toHaveBeenCalled();
    expect(deps.isUnresolved).not.toHaveBeenCalled();
  });
});
