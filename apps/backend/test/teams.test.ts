import { beforeEach, describe, expect, it, vi } from "vitest";
import { postTeamsPublicationApproval, teamsTaskOutputAdapter } from "../src/channels/teams/connection.js";
import { completeTeamsFileConsent, TEAMS_FILE_CONSENT_PREFIX } from "../src/channels/teams/files.js";
import { createTeamsAdapter, teamsTransport } from "../src/channels/teams/index.js";
import type { OrchestratorStub } from "../src/chat-lane.js";
import type { Env } from "../src/env.js";
import type { ChannelAdapter, ChannelEditInput, ChannelPostInput, ChannelTransport } from "../src/ports/channel/index.js";
import { clearSeenTeamsActivities, handleTeamsMessages, TEAMS_MESSAGES_PATH, type TeamsDeps } from "../src/teams.js";
import { createCustomAgent } from "../src/custom-agents-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";
import { runsOrchestrator } from "./helpers/runs-orchestrator.js";

const APPROVAL_ID = "11111111-2222-4333-8444-555555555555";
const CONVERSATION = "19:abc@thread.tacv2";
const REPO = "https://github.com/acme/app";
const APP = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const TENANT = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const WORKSPACE = "ws_cccccccccccccccccccccccc";
let env: Env;
let fixture: ReturnType<typeof customAgentD1>;

const acceptAll: ChannelTransport = { ...teamsTransport, verify: async () => ({ ok: true }) };

function activity(extra: Record<string, unknown>) {
  return {
    type: "message",
    id: "act-1",
    serviceUrl: "https://smba.trafficmanager.net/teams/",
    channelId: "msteams",
    from: { id: "29:ana", aadObjectId: "aad-ana", name: "Ana" },
    conversation: { id: CONVERSATION, conversationType: "channel", tenantId: TENANT },
    recipient: { id: "28:bot", name: "Shiba" },
    ...extra,
  };
}

const mention = (text: string) => ({
  text: `<at>Shiba</at> ${text}`,
  entities: [{ type: "mention", text: "<at>Shiba</at>", mentioned: { id: "28:bot" } }],
});

function makeDeps(overrides: Partial<TeamsDeps> = {}) {
  const posts: ChannelPostInput[] = [];
  const edits: ChannelEditInput[] = [];
  const adapter = {
    channel: "teams",
    capabilities: new Set(["post", "edit"]),
    post: vi.fn(async (input: ChannelPostInput) => {
      posts.push(input);
      return { placeId: input.placeId, messageId: "act-2" };
    }),
    edit: vi.fn(async (input: ChannelEditInput) => {
      edits.push(input);
    }),
  } as unknown as ChannelAdapter;
  const runBodies: Record<string, unknown>[] = [];
  const approvalBodies: Record<string, unknown>[] = [];
  let lastThreadKey = "";
  const stub: OrchestratorStub = {
    fetch: async (request: Request) => {
      if (request.method === "GET" && request.url.endsWith(`/api/approvals/${APPROVAL_ID}`)) {
        return Response.json({ approval: { threadKey: lastThreadKey || `teams:task-fixture`, approvalId: APPROVAL_ID, repoUrl: REPO, task: "fix it", status: "pending", createdAt: 1 } });
      }
      const body = (await request.json()) as Record<string, unknown>;
      if (request.url.endsWith("/api/runs")) {
        runBodies.push(body);
        lastThreadKey = typeof body.threadKey === "string" ? body.threadKey : lastThreadKey;
        return Response.json({ ok: true, approvalId: APPROVAL_ID });
      }
      approvalBodies.push(body);
      return Response.json({ result: (body.approved as boolean) ? "approved" : "rejected" });
    },
  };
  const resolveOrchestrator = vi.fn(async () => stub);
  return {
    posts,
    edits,
    runBodies,
    approvalBodies,
    resolveOrchestrator,
    deps: { adapter, transport: acceptAll, resolveOrchestrator, ...overrides } satisfies TeamsDeps,
  };
}

const post = (body: unknown, path = TEAMS_MESSAGES_PATH) =>
  new Request(`https://shiba.example${path}`, { method: "POST", body: JSON.stringify(body) });

describe("handleTeamsMessages", () => {
  beforeEach(() => {
    clearSeenTeamsActivities();
    fixture = customAgentD1();
    fixture.sqlite.prepare("INSERT INTO teams_connections VALUES (?, ?, ?, 'fixture-generation')").run(WORKSPACE, APP, TENANT);
    env = { AGENT_AUDIT: fixture.database, TEAMS_APP_ID: APP, TEAMS_APP_PASSWORD: "pw", TEAMS_APP_TENANT_ID: TENANT, TEAMS_WORKSPACE_ID: WORKSPACE, TEAMS_APPROVERS: "aad-ana" } as Env;
  });

  it("ignores other paths and methods", async () => {
    expect(await handleTeamsMessages(post({}, "/api/other"), env)).toBeNull();
    expect(await handleTeamsMessages(new Request(`https://shiba.example${TEAMS_MESSAGES_PATH}`), env)).toBeNull();
  });

  it("refuses unauthenticated activities with the real transport", async () => {
    const response = await handleTeamsMessages(post(activity(mention(`${REPO} fix it`))), env);
    expect(response?.status).toBe(401);
    expect((await handleTeamsMessages(post(activity({})), {} as Env))?.status).toBe(503);
  });

  it("queues on the conversation orchestrator and replies with an approval card", async () => {
    const { deps, posts, runBodies, resolveOrchestrator } = makeDeps();
    const response = await handleTeamsMessages(post(activity(mention(`${REPO} fix the build`))), env, undefined, deps);
    expect(response?.status).toBe(200);
    expect(resolveOrchestrator).toHaveBeenCalledWith(expect.stringMatching(/^teams:task-[0-9a-f]{64}$/));
    expect(runBodies[0]).toMatchObject({ repoUrl: REPO, task: "fix the build", source: "teams", publishPullRequest: true });
    const card = posts[0]!;
    expect(card.replyToMessageId).toBe("act-1");
    const native = card.native as { attachments: Array<{ content: { body: Array<{ text: string }>; actions: Array<{ title: string; data: { shiba: string } }> } }> };
    expect(native.attachments[0]?.content.body[0]?.text).toContain("Publication requested. A separate approval is required after the changes are ready.");
    const actions = native.attachments[0]?.content.actions ?? [];
    expect(actions.map((a) => [a.title, a.data.shiba])).toEqual([["Approve", `approve:${APPROVAL_ID}`], ["Reject", `reject:${APPROVAL_ID}`]]);
  });

  it("lists workspace employees without queueing a run", async () => {
    await createCustomAgent({ AGENT_AUDIT: fixture.database } as never, `team:${WORKSPACE}`, "qa", { name: "QA", instructions: "Test carefully.", harness: "opencode" });
    const { deps, posts, runBodies } = makeDeps();
    await handleTeamsMessages(post(activity(mention("employees"))), env, undefined, deps);
    expect(runBodies).toEqual([]);
    expect(posts[0]?.text).toContain("employee:qa");
    expect(posts[0]?.text).toContain("Nothing runs before approval");
  });

  it("routes a Teams task to the selected workspace employee and labels the approval", async () => {
    const agent = await createCustomAgent({ AGENT_AUDIT: fixture.database } as never, `team:${WORKSPACE}`, "designer", {
      name: "Designer",
      instructions: "Design clearly.",
      harness: "opencode",
      defaultRepoUrl: REPO,
    });
    const { deps, posts, runBodies } = makeDeps();
    await handleTeamsMessages(post(activity(mention("employee:designer refresh the empty state"))), env, undefined, deps);
    expect(runBodies[0]).toMatchObject({
      repoUrl: REPO,
      source: "teams",
      orgId: `team:${WORKSPACE}`,
      customAgentId: agent.id,
      customAgentVersion: agent.version,
      harness: "opencode",
    });
    expect(String(runBodies[0]?.task)).toContain("Design clearly.");
    expect(String(runBodies[0]?.task)).toContain("refresh the empty state");
    const native = posts[0]?.native as { attachments: Array<{ content: { body: Array<{ text: string }> } }> };
    expect(native.attachments[0]?.content.body[0]?.text).toContain("Bot: Designer");
    expect(native.attachments[0]?.content.body[0]?.text).toContain("Approval requested");
  });

  it("applies a mapped channel to its threads and lets an exact thread entry win", async () => {
    const thread = `${CONVERSATION};messageid=1700000000001`;
    env.TEAMS_CHANNEL_REPOS = JSON.stringify({ [CONVERSATION]: REPO, [thread]: "https://github.com/acme/docs" });
    const { deps, runBodies } = makeDeps();
    const ask = (id: string, conversationId: string) => handleTeamsMessages(post(activity({
      id, conversation: { id: conversationId, conversationType: "channel", tenantId: TENANT }, ...mention("tidy the readme"),
    })), env, undefined, deps);
    await ask("map-1", `${CONVERSATION};messageid=1700000000002`);
    await ask("map-2", thread);
    await ask("map-3", "19:other@thread.tacv2;messageid=1700000000002");
    expect(runBodies.map((body) => body.repoUrl)).toEqual([REPO, "https://github.com/acme/docs"]);
  });

  it("keeps a mentioned colleague's name in the task and drops only the bot's", async () => {
    const { deps, runBodies } = makeDeps();
    await handleTeamsMessages(post(activity({
      text: `<at>Shiba</at> ${REPO} ask <at>Priya Rao</at> to review the plan`,
      entities: [
        { type: "mention", text: "<at>Shiba</at>", mentioned: { id: "28:bot", name: "Shiba" } },
        { type: "mention", text: "<at>Priya Rao</at>", mentioned: { id: "29:priya", name: "Priya Rao" } },
      ],
    })), env, undefined, deps);
    expect(runBodies[0]?.task).toBe("ask Priya Rao to review the plan");
  });

  it("still runs a command that also mentions a colleague", async () => {
    env.SHIBA_CHAT_COMMANDS = "1";
    const { deps, posts, runBodies } = makeDeps();
    await handleTeamsMessages(post(activity({
      text: "<at>Shiba</at> !help <at>Priya Rao</at>",
      entities: [
        { type: "mention", text: "<at>Shiba</at>", mentioned: { id: "28:bot", name: "Shiba" } },
        { type: "mention", text: "<at>Priya Rao</at>", mentioned: { id: "29:priya", name: "Priya Rao" } },
      ],
    })), env, undefined, deps);
    expect(posts[0]?.text).toContain("Chat commands.");
    expect(runBodies).toHaveLength(0);
  });

  it("ignores channel chatter that does not address the bot", async () => {
    const { deps, posts, runBodies } = makeDeps();
    await handleTeamsMessages(post(activity({ text: `${REPO} fix it` })), env, undefined, deps);
    expect(posts).toEqual([]);
    expect(runBodies).toEqual([]);
  });

  it("dedupes redelivered activities", async () => {
    const { deps, runBodies } = makeDeps();
    const body = activity(mention(`${REPO} fix it`));
    await handleTeamsMessages(post(body), env, undefined, deps);
    await handleTeamsMessages(post(body), env, undefined, deps);
    expect(runBodies).toHaveLength(1);
  });

  it("skips an activity the durable dedupe backend already recorded", async () => {
    const { deps, posts, runBodies } = makeDeps({ dedupe: async () => true });
    const response = await handleTeamsMessages(post(activity(mention(`${REPO} fix it`))), env, undefined, deps);
    expect(response?.status).toBe(200);
    expect(runBodies).toEqual([]);
    expect(posts).toEqual([]);
  });

  it("fails closed with a retryable 503 when durable dedupe is unavailable", async () => {
    const failing = makeDeps({
      dedupe: async () => {
        throw new Error("kv down");
      },
    });
    const body = activity(mention(`${REPO} fix it`));
    const response = await handleTeamsMessages(post(body), env, undefined, failing.deps);
    expect(response?.status).toBe(503);
    expect(failing.runBodies).toEqual([]);
    expect(failing.posts).toEqual([]);

    const healthy = makeDeps({ dedupe: async () => false });
    const retry = await handleTeamsMessages(post(body), env, undefined, healthy.deps);
    expect(retry?.status).toBe(200);
    expect(healthy.runBodies).toHaveLength(1);
  });

  it("lets an approver decide and updates the card", async () => {
    const { deps, approvalBodies, edits } = makeDeps();
    await handleTeamsMessages(post(activity(mention(`${REPO} fix it`))), env, undefined, deps);
    await handleTeamsMessages(post(activity({ id: "act-3", replyToId: "act-2", value: { shiba: `approve:${APPROVAL_ID}`, card: "Approval requested" } })), env, undefined, deps);
    expect(approvalBodies[0]).toMatchObject({ approvalId: APPROVAL_ID, approved: true, decidedBy: "teams:aad-ana" });
    expect(edits[0]).toMatchObject({ ref: { placeId: CONVERSATION, messageId: "act-2" } });
    expect(edits[0]!.text).toContain("Approved by Ana");
  });

  it("posts a publication approval and repoints the conversation approval pointer", async () => {
    const posts: ChannelPostInput[] = [];
    const adapter = {
      channel: "teams",
      capabilities: new Set(["post"]),
      post: vi.fn(async (input: ChannelPostInput) => {
        posts.push(input);
        return { placeId: input.placeId, messageId: "publication-card-1" };
      }),
    } as unknown as ChannelAdapter;
    const threadKey = "teams:task-publication-fixture";
    fixture.sqlite.prepare(`INSERT INTO teams_task_replies
      (thread_key,generation,conversation_id,activity_id,service_url,bot_id,recipient_id,approval_id,card_activity_id)
      VALUES (?,?,?,?,?,?,?,?,?)`)
      .run(threadKey, "fixture-generation", CONVERSATION, "source-activity", "https://smba.trafficmanager.net/teams/", "28:bot", "29:ana", "initial-approval", "initial-card");

    const posted = await postTeamsPublicationApproval(env, threadKey, "Publish pull request: fix the build", "pr-publish:run-1", { adapter });

    expect(posted).toBe(true);
    expect(posts[0]).toMatchObject({ placeId: CONVERSATION, replyToMessageId: "source-activity", text: "" });
    const native = posts[0]!.native as { attachments: Array<{ content: { actions: Array<{ title: string; data: { shiba: string } }> } }> };
    expect(native.attachments[0]?.content.actions.map((action) => [action.title, action.data.shiba])).toEqual([
      ["Approve", "approve:pr-publish:run-1"],
      ["Reject", "reject:pr-publish:run-1"],
    ]);
    const row = fixture.sqlite.prepare("SELECT approval_id, card_activity_id FROM teams_task_replies WHERE thread_key=?").get(threadKey) as { approval_id: string; card_activity_id: string };
    expect(row).toEqual({ approval_id: "pr-publish:run-1", card_activity_id: "publication-card-1" });
  });

  it("stops the runs of this conversation's tasks for an approver without queueing", async () => {
    env.SHIBA_CHAT_COMMANDS = "1";
    fixture.sqlite.prepare(`INSERT INTO teams_task_replies
      (thread_key,generation,conversation_id,activity_id,service_url,bot_id,recipient_id,approval_id,card_activity_id)
      VALUES (?,?,?,?,?,?,?,?,?)`)
      .run("teams:task-running", "fixture-generation", CONVERSATION, "source-activity", "https://smba.trafficmanager.net/teams/", "28:bot", "29:ana", "approval-1", "card-1");
    const { stub, cancelled } = runsOrchestrator([{ runId: "run-1", status: "running" }]);
    const resolveOrchestrator = vi.fn(async () => stub);
    const { deps, posts, runBodies } = makeDeps({ resolveOrchestrator });
    await handleTeamsMessages(post(activity(mention("!stop"))), env, undefined, deps);
    expect(resolveOrchestrator).toHaveBeenCalledWith("teams:task-running");
    expect(cancelled).toEqual(["run-1"]);
    expect(runBodies).toEqual([]);
    expect(posts[0]?.text).toBe("Stopped the run in this thread.");
  });

  it("applies a deep tier from the shiba command word to the next queued task only", async () => {
    env.SHIBA_CHAT_COMMANDS = "1";
    const { deps, posts, runBodies } = makeDeps();
    await handleTeamsMessages(post(activity(mention("shiba deep"))), env, undefined, deps);
    expect(posts[0]?.text).toContain("high reasoning effort");
    await handleTeamsMessages(post(activity({ id: "act-5", ...mention(`${REPO} fix the build`) })), env, undefined, deps);
    expect(runBodies[0]?.reasoningEffort).toBe("high");
    const control = fixture.sqlite.prepare("SELECT next_tier FROM chat_thread_controls WHERE control_key=?").get(`teams:conversation:${CONVERSATION}`) as { next_tier: string | null };
    expect(control.next_tier).toBeNull();
  });

  it("refuses a decision from someone off the approver list", async () => {
    const { deps, approvalBodies, posts } = makeDeps();
    await handleTeamsMessages(post(activity({
      id: "act-4",
      from: { id: "29:eve", aadObjectId: "aad-eve" },
      value: { shiba: `approve:${APPROVAL_ID}` },
    })), env, undefined, deps);
    expect(approvalBodies).toEqual([]);
    expect(posts[0]!.text).toBe("You are not on the approver list.");
  });
});

class MemoryR2 {
  readonly objects = new Map<string, { data: Uint8Array; customMetadata: Record<string, string> }>();
  async put(key: string, value: Uint8Array, options?: R2PutOptions) {
    this.objects.set(key, { data: new Uint8Array(value), customMetadata: { ...options?.customMetadata } });
    return { key };
  }
  async get(key: string) {
    const object = this.objects.get(key);
    return object ? { customMetadata: object.customMetadata, arrayBuffer: async () => object.data.slice().buffer } : null;
  }
  async delete(key: string) {
    this.objects.delete(key);
  }
}

const PERSONAL = "a:1personal";
const GROUP_CHAT = "19:group@thread.v2";
const UPLOAD_URL = "https://contoso-my.sharepoint.com/personal/ana/upload?token=fixture";
const CONTENT_URL = "https://contoso-my.sharepoint.com/personal/ana/Documents/report.pdf";

/** Token endpoint, Connector posts and Graph reads answered from one place, with every call recorded. */
function teamsFetch(graph: Record<string, unknown> = {}) {
  const calls: Array<{ url: string; method: string; body: string }> = [];
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url);
    calls.push({ url: href, method: init?.method ?? "GET", body: typeof init?.body === "string" ? init.body : "" });
    if (href.startsWith("https://login.microsoftonline.com/")) return Response.json({ access_token: "token-fixture", expires_in: 3600 });
    if (href.startsWith("https://graph.microsoft.com/v1.0/")) {
      const path = href.slice("https://graph.microsoft.com/v1.0/".length);
      return path in graph ? Response.json(graph[path]) : new Response("", { status: 404 });
    }
    return Response.json({ id: "act-posted" });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

const credentials = { appId: APP, appPassword: "pw", tenantId: TENANT };
const pdf = new TextEncoder().encode("%PDF-");

describe("Teams file delivery", () => {
  it("holds personal-chat bytes in R2 and posts a consent card instead of the file", async () => {
    const files = new MemoryR2();
    const { fetch, calls } = teamsFetch();
    const adapter = createTeamsAdapter({ ...credentials, fetch, uploads: true, files: files as unknown as R2Bucket, now: () => 1_000 });
    expect(adapter.capabilities.has("upload")).toBe(true);
    await adapter.upload({ placeId: PERSONAL, filename: "report.pdf", contentType: "application/pdf", data: pdf });
    const [key, held] = [...files.objects][0]!;
    expect(key.startsWith(TEAMS_FILE_CONSENT_PREFIX)).toBe(true);
    expect(held.customMetadata).toMatchObject({ conversationId: PERSONAL, filename: "report.pdf", expiresAt: String(1_000 + 86_400_000) });
    const card = JSON.parse(calls.at(-1)!.body).attachments[0];
    expect(card).toMatchObject({ contentType: "application/vnd.microsoft.teams.card.file.consent", name: "report.pdf",
      content: { sizeInBytes: 5, acceptContext: { shibaFile: key.slice(TEAMS_FILE_CONSENT_PREFIX.length) } } });
  });

  it("posts a sign-in link card in channels, where bots cannot send files", async () => {
    const files = new MemoryR2();
    const { fetch, calls } = teamsFetch();
    const adapter = createTeamsAdapter({ ...credentials, fetch, uploads: true, files: files as unknown as R2Bucket });
    await adapter.upload({ placeId: CONVERSATION, threadId: "act-1", filename: "report.pdf", contentType: "application/pdf", data: pdf,
      comment: "Output: report.pdf\nOpen in Shiba: https://shiba.example/work/" });
    expect(files.objects.size).toBe(0);
    const sent = calls.at(-1)!;
    expect(sent.url).toContain(`${encodeURIComponent(CONVERSATION)}/activities/act-1`);
    const card = JSON.parse(sent.body).attachments[0];
    expect(card.contentType).toBe("application/vnd.microsoft.card.adaptive");
    expect(card.content.actions).toEqual([{ type: "Action.OpenUrl", title: "Open in Shiba", url: "https://shiba.example/work/" }]);
  });

  async function pending(files: MemoryR2, conversationId = PERSONAL, now = 1_000) {
    const adapter = createTeamsAdapter({ ...credentials, fetch: teamsFetch().fetch, uploads: true, files: files as unknown as R2Bucket, now: () => now });
    await adapter.upload({ placeId: conversationId, filename: "report.pdf", contentType: "application/pdf", data: pdf });
    return [...files.objects.keys()][0]!.slice(TEAMS_FILE_CONSENT_PREFIX.length);
  }
  const accept = (id: string, uploadUrl = UPLOAD_URL) => ({
    type: "fileUpload", action: "accept", context: { shibaFile: id },
    uploadInfo: { uploadUrl, contentUrl: CONTENT_URL, name: "report.pdf", uniqueId: "unique-1", fileType: "pdf" },
  });

  it("uploads once on Allow and posts the file card", async () => {
    const files = new MemoryR2();
    const id = await pending(files);
    const post = vi.fn(async () => ({ placeId: PERSONAL, messageId: "act-3" }));
    const put = vi.fn(async () => new Response("", { status: 201 }));
    const answer = { bucket: files as unknown as R2Bucket, value: accept(id), conversationId: PERSONAL, replyToId: "card-1",
      adapter: { post }, native: { conversation: { id: PERSONAL } }, fetch: put as unknown as typeof fetch, now: 2_000 };
    expect(await completeTeamsFileConsent(answer)).toBe("uploaded");
    expect(put).toHaveBeenCalledExactlyOnceWith(UPLOAD_URL, expect.objectContaining({
      method: "PUT", headers: expect.objectContaining({ "Content-Range": "bytes 0-4/5" }),
    }));
    expect(post).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ replyToMessageId: "card-1", native: expect.objectContaining({
      attachments: [expect.objectContaining({ contentType: "application/vnd.microsoft.teams.card.file.info", contentUrl: CONTENT_URL })],
    }) }));
    expect(await completeTeamsFileConsent(answer)).toBe("ignored");
    expect(put).toHaveBeenCalledOnce();
  });

  it("ignores a consent answer from another conversation and keeps the bytes", async () => {
    const files = new MemoryR2();
    const id = await pending(files);
    const post = vi.fn();
    expect(await completeTeamsFileConsent({ bucket: files as unknown as R2Bucket, value: accept(id), conversationId: "a:1other",
      adapter: { post }, native: {}, fetch: vi.fn() as unknown as typeof fetch, now: 2_000 })).toBe("ignored");
    expect(files.objects.size).toBe(1);
    expect(post).not.toHaveBeenCalled();
  });

  it("drops the bytes on Decline or expiry and never uploads", async () => {
    const files = new MemoryR2();
    const put = vi.fn();
    const base = { bucket: files as unknown as R2Bucket, conversationId: PERSONAL, adapter: { post: vi.fn() }, native: {}, fetch: put as unknown as typeof fetch };
    const declined = await pending(files);
    expect(await completeTeamsFileConsent({ ...base, value: { type: "fileUpload", action: "decline", context: { shibaFile: declined } }, now: 2_000 })).toBe("declined");
    const late = await pending(files);
    expect(await completeTeamsFileConsent({ ...base, value: accept(late), now: 1_000 + 86_400_001 })).toBe("expired");
    expect(files.objects.size).toBe(0);
    expect(put).not.toHaveBeenCalled();
  });

  it("refuses an upload URL outside OneDrive and SharePoint", async () => {
    const files = new MemoryR2();
    const id = await pending(files);
    const put = vi.fn();
    expect(await completeTeamsFileConsent({ bucket: files as unknown as R2Bucket, value: accept(id, "https://attacker.example/upload"),
      conversationId: PERSONAL, adapter: { post: vi.fn() }, native: {}, fetch: put as unknown as typeof fetch, now: 2_000 })).toBe("ignored");
    expect(put).not.toHaveBeenCalled();
  });

  it("tells the user when OneDrive refuses the upload", async () => {
    const files = new MemoryR2();
    const id = await pending(files);
    const post = vi.fn(async () => ({ placeId: PERSONAL, messageId: "act-3" }));
    expect(await completeTeamsFileConsent({ bucket: files as unknown as R2Bucket, value: accept(id), conversationId: PERSONAL,
      adapter: { post }, native: {}, fetch: vi.fn(async () => new Response("", { status: 403 })) as unknown as typeof fetch, now: 2_000 })).toBe("failed");
    expect(post).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: expect.stringContaining("could not save report.pdf") }));
  });

  it("routes a fileConsent invoke to the upload only while the flag is on", async () => {
    clearSeenTeamsActivities();
    fixture = customAgentD1();
    fixture.sqlite.prepare("INSERT INTO teams_connections VALUES (?, ?, ?, 'fixture-generation')").run(WORKSPACE, APP, TENANT);
    const files = new MemoryR2();
    const id = await pending(files, PERSONAL, Date.now());
    const put = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("", { status: 201 }));
    try {
      const invoke = (activityId: string) => post(activity({ type: "invoke", name: "fileConsent/invoke", id: activityId, replyToId: "card-1",
        conversation: { id: PERSONAL, conversationType: "personal", tenantId: TENANT }, value: accept(id) }));
      const base = { AGENT_AUDIT: fixture.database, ATTACHMENTS: files, TEAMS_APP_ID: APP, TEAMS_APP_PASSWORD: "pw", TEAMS_APP_TENANT_ID: TENANT, TEAMS_WORKSPACE_ID: WORKSPACE } as unknown as Env;
      const off = makeDeps();
      expect((await handleTeamsMessages(invoke("inv-1"), base, undefined, off.deps))?.status).toBe(200);
      expect(off.posts).toEqual([]);
      expect(files.objects.size).toBe(1);
      const on = makeDeps();
      expect((await handleTeamsMessages(invoke("inv-2"), { ...base, SHIBA_TEAMS_FILE_UPLOAD: "1" }, undefined, on.deps))?.status).toBe(200);
      expect(on.runBodies).toEqual([]);
      expect(put).toHaveBeenCalledExactlyOnceWith(UPLOAD_URL, expect.objectContaining({ method: "PUT" }));
      expect(on.posts[0]).toMatchObject({ placeId: PERSONAL, replyToMessageId: "card-1" });
      expect(files.objects.size).toBe(0);
    } finally {
      put.mockRestore();
    }
  });

  it("delivers task outputs to the saved reply address only while the flag is on", async () => {
    fixture = customAgentD1();
    fixture.sqlite.prepare("INSERT INTO teams_connections VALUES (?, ?, ?, 'fixture-generation')").run(WORKSPACE, APP, TENANT);
    fixture.sqlite.prepare(`INSERT INTO teams_task_replies (thread_key, generation, conversation_id, activity_id, service_url, bot_id, recipient_id)
      VALUES ('teams:task-abc', 'fixture-generation', ?, 'act-1', 'https://smba.trafficmanager.net/teams/', '28:bot', '29:ana')`).run(CONVERSATION);
    const base = { AGENT_AUDIT: fixture.database, TEAMS_APP_ID: APP, TEAMS_APP_PASSWORD: "pw", TEAMS_APP_TENANT_ID: TENANT, TEAMS_WORKSPACE_ID: WORKSPACE } as unknown as Env;
    expect(await teamsTaskOutputAdapter(base, "teams:task-abc")).toBeNull();
    const enabled = { ...base, SHIBA_TEAMS_FILE_UPLOAD: "1" } as Env;
    expect(await teamsTaskOutputAdapter(enabled, "teams:task-missing")).toBeNull();
    const { fetch, calls } = teamsFetch();
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(fetch);
    try {
      const output = await teamsTaskOutputAdapter(enabled, "teams:task-abc");
      const ref = await output!.upload({ placeId: "teams:task-abc", filename: "report.pdf", contentType: "application/pdf", data: pdf,
        comment: "Open in Shiba: https://shiba.example/work/" });
      expect(ref).toEqual({ placeId: "teams:task-abc", messageId: "act-posted" });
      const sent = calls.at(-1)!;
      expect(sent.url).toBe(`https://smba.trafficmanager.net/teams/v3/conversations/${encodeURIComponent(CONVERSATION)}/activities/act-1`);
      expect(JSON.parse(sent.body)).toMatchObject({ conversation: { id: CONVERSATION }, from: { id: "28:bot" } });
    } finally {
      spy.mockRestore();
    }
  });
});

describe("Teams rate limits", () => {
  /** Answers the Connector with these responses in order, then accepts. */
  function limitedFetch(responses: Response[]) {
    const posts: string[] = [];
    const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).startsWith("https://login.microsoftonline.com/")) return Response.json({ access_token: "token-fixture", expires_in: 3600 });
      posts.push(String(init?.body));
      return responses.shift() ?? Response.json({ id: "act-posted" });
    }) as unknown as typeof globalThis.fetch;
    return { posts, adapter: createTeamsAdapter({ ...credentials, fetch }) };
  }
  const limited = (retryAfter: string) => new Response("{}", { status: 429, headers: { "Retry-After": retryAfter } });

  it("repeats a rate-limited post until Microsoft accepts it", async () => {
    const { adapter, posts } = limitedFetch([limited("0"), limited("0")]);
    expect((await adapter.post({ placeId: CONVERSATION, text: "hello" })).messageId).toBe("act-posted");
    expect(posts).toHaveLength(3);
    expect(new Set(posts).size).toBe(1);
  });

  it("gives up after two repeats, on a long wait, and on any other failure", async () => {
    for (const [responses, status, tries] of [
      [[limited("0"), limited("0"), limited("0")], 429, 3],
      [[limited("60")], 429, 1],
      [[new Response("{}", { status: 502 })], 502, 1],
    ] as const) {
      const { adapter, posts } = limitedFetch([...responses]);
      await expect(adapter.post({ placeId: CONVERSATION, text: "hello" })).rejects.toThrow(`Teams post failed (${status}).`);
      expect(posts).toHaveLength(tries);
    }
  });
});

it("shares one rate-limit wait between the calls of a delivery", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  try {
    let tries = 0;
    const adapter = createTeamsAdapter({ ...credentials, fetch: vi.fn(async (url: string | URL | Request) => {
      if (String(url).startsWith("https://login.microsoftonline.com/")) return Response.json({ access_token: "token-fixture", expires_in: 3600 });
      tries += 1;
      return new Response("{}", { status: 429, headers: { "Retry-After": "8" } });
    }) as unknown as typeof globalThis.fetch });
    const first = expect(adapter.post({ placeId: CONVERSATION, text: "card" })).rejects.toThrow("(429)");
    await vi.advanceTimersByTimeAsync(16_000);
    await first;
    expect(tries).toBe(3);
    // No wait is left, so the fallback message fails at once and the error can be recorded.
    await expect(adapter.post({ placeId: CONVERSATION, text: "fallback" })).rejects.toThrow("(429)");
    expect(tries).toBe(4);
  } finally {
    vi.useRealTimers();
  }
});

describe("Teams Graph history", () => {
  const graphAccess = { tenantId: TENANT, teamIdForChannel: async (id: string) => (id === "19:abc@thread.tacv2" ? "team-1" : null) };
  const message = (id: string, at: string, extra: Record<string, unknown> = {}) => ({
    id, messageType: "message", createdDateTime: at, body: { contentType: "html", content: `<p>${id} &amp; more</p>` },
    from: { user: { id: "user-1" } }, ...extra,
  });

  it("stays unsupported without Graph access", async () => {
    const adapter = createTeamsAdapter({ ...credentials, fetch: teamsFetch().fetch });
    expect(adapter.capabilities.has("history")).toBe(false);
    await expect(adapter.recent(GROUP_CHAT, 5)).rejects.toMatchObject({ name: "ChannelUnsupportedError" });
  });

  it("reads a group chat oldest first with a Graph token from the tenant", async () => {
    const { fetch, calls } = teamsFetch({
      [`chats/${encodeURIComponent(GROUP_CHAT)}/messages?$top=5`]: { value: [
        message("m2", "2026-01-02T00:00:00Z"), message("sys", "2026-01-01T00:00:00Z", { messageType: "systemEventMessage" }),
        message("m1", "2026-01-01T00:00:00Z", { from: { application: { id: "app-1" } } }),
      ] },
    });
    const adapter = createTeamsAdapter({ ...credentials, fetch, graph: graphAccess });
    expect(adapter.capabilities.has("recent")).toBe(true);
    expect(await adapter.recent(GROUP_CHAT, 5)).toEqual([
      { messageId: "m1", authorId: "app-1", text: "m1 & more", isBot: true },
      { messageId: "m2", authorId: "user-1", text: "m2 & more", isBot: false },
    ]);
    expect(calls[0]!.url).toBe(`https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`);
    expect(calls[0]!.body).toContain("graph.microsoft.com");
  });

  it("reads a linked channel thread as its root and replies", async () => {
    const base = "teams/team-1/channels/19%3Aabc%40thread.tacv2/messages/1700";
    const { fetch } = teamsFetch({
      [base]: message("1700", "2026-01-01T00:00:00Z"),
      [`${base}/replies?$top=10`]: { value: [message("1701", "2026-01-02T00:00:00Z", { replyToId: "1700" })] },
    });
    const adapter = createTeamsAdapter({ ...credentials, fetch, graph: graphAccess });
    expect((await adapter.history(`${CONVERSATION};messageid=1700`, "", 10)).map((m) => m.messageId)).toEqual(["1700", "1701"]);
  });

  it("refuses unlinked channels and personal chats", async () => {
    const { fetch, calls } = teamsFetch();
    const adapter = createTeamsAdapter({ ...credentials, fetch, graph: graphAccess });
    await expect(adapter.recent("19:other@thread.tacv2", 5)).rejects.toThrow("teams-sync link");
    await expect(adapter.recent(PERSONAL, 5)).rejects.toMatchObject({ name: "ChannelUnsupportedError" });
    expect(calls).toEqual([]);
  });
});
