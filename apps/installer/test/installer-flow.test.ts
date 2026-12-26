import assert from "node:assert/strict";
import test from "node:test";
import { StaticArtifactProvider } from "../src/artifact.ts";
import { InstallerSession } from "../src/installer-do.ts";
import {
  ACCOUNT_ID,
  MemoryDurableObjectState,
  MockCloudflare,
  WORKER_NAME,
  installerEnv,
  makeArtifact,
  seedSession,
} from "./helpers.ts";

function createInstaller(mock: MockCloudflare, artifact: unknown) {
  const ctx = new MemoryDurableObjectState();
  const session = new InstallerSession(ctx, installerEnv(), {
    fetchImpl: mock.fetchImpl as typeof fetch,
    artifactProvider: new StaticArtifactProvider(artifact),
    maxStepAttempts: 1,
    wakeAttempts: 1,
    retryDelayMs: 1,
  });
  return { ctx, session };
}

async function post(
  session: InstallerSession,
  path: string,
  body: unknown,
  csrf = "test-csrf-token",
) {
  const response = await session.fetch(
    new Request(`https://do${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-installer-csrf": csrf },
      body: JSON.stringify(body),
    }),
  );
  return { response, body: (await response.json()) as Record<string, unknown> };
}

test("lock-first install completes, adopts partial resources on retry, publishes and wakes", async () => {
  const artifact = await makeArtifact();
  const mock = new MockCloudflare();
  const { ctx, session } = createInstaller(mock, artifact);
  const seeded = await seedSession(ctx.storage);
  const storedBeforeRun = JSON.stringify(await ctx.storage.get("installer-session-state:v1"));
  assert.equal(
    storedBeforeRun.includes("cf-access-token-test"),
    false,
    "encrypted storage leaked access token plaintext",
  );
  assert.equal(
    storedBeforeRun.includes("cf-refresh-token-test"),
    false,
    "encrypted storage leaked refresh token plaintext",
  );
  assert.equal(seeded.config?.workerHost, "shiba-test.testsub.workers.dev");

  const r2Create = `POST /accounts/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/r2/buckets`;
  mock.failOnce(
    r2Create,
    400,
    "failure with Bearer cf-access-token-test and access_token=cf-access-token-test",
  );
  const first = await post(session, "/internal/run", { wait: true });
  assert.equal(first.response.status, 200);
  const firstSnapshot = first.body.snapshot as Record<string, unknown>;
  const firstRun = firstSnapshot.run as Record<string, unknown>;
  assert.equal(firstRun.status, "failed");
  const firstSerialized = JSON.stringify(firstSnapshot);
  assert.equal(
    firstSerialized.includes("cf-access-token-test"),
    false,
    "installer state or error leaked token plaintext",
  );
  assert.match(firstSerialized, /\[redacted\]/u);
  assert.equal(
    mock.calls.filter(
      (call) => call === "POST /accounts/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/storage/kv/namespaces",
    ).length,
    1,
  );
  assert.equal(
    mock.calls.filter(
      (call) => call === "POST /accounts/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/d1/database",
    ).length,
    1,
  );

  const second = await post(session, "/internal/run", { wait: true });
  assert.equal(second.response.status, 200);
  const snapshot = second.body.snapshot as Record<string, unknown>;
  const run = snapshot.run as Record<string, unknown>;
  assert.equal(run.status, "complete", JSON.stringify(run));
  const steps = snapshot.steps as Array<Record<string, unknown>>;
  assert.deepEqual(
    steps.map((step) => step.status),
    Array(7).fill("complete"),
  );

  // Retry resumed through the resource inventory rather than duplicating resources created before the failure.
  assert.equal(
    mock.calls.filter(
      (call) => call === "POST /accounts/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/storage/kv/namespaces",
    ).length,
    1,
  );
  assert.equal(
    mock.calls.filter(
      (call) => call === "POST /accounts/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/d1/database",
    ).length,
    1,
  );
  assert.equal(mock.kv.size, 1);
  assert.equal(mock.d1.size, 1);
  assert.equal(mock.r2.size, 1);
  assert.equal(mock.vectorize.size, 1);
  assert.equal(mock.queues.size, 2);

  const scriptUploads = mock.calls
    .map((call, index) => ({ call, index }))
    .filter(
      (entry) =>
        entry.call === "PUT /accounts/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/workers/scripts/shiba-test",
    )
    .map((entry) => entry.index);
  const accessPosts = mock.calls
    .map((call, index) => ({ call, index }))
    .filter((entry) => entry.call === "POST /accounts/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/access/apps")
    .map((entry) => entry.index);
  assert.equal(scriptUploads.length, 2, "expected locked and open artifact uploads");
  assert.equal(accessPosts.length, 2, "expected dashboard and machine Access applications");
  assert.ok(
    scriptUploads[0]! < accessPosts[0]!,
    "locked artifact must upload before Access creation",
  );
  assert.ok(
    Math.max(...accessPosts) < scriptUploads[1]!,
    "open artifact must upload only after Access AUD capture",
  );
  assert.equal(mock.uploads[0]?.phase, "locked");
  assert.equal(mock.uploads[1]?.phase, "open");

  const openBindings = mock.uploads[1]?.metadata.bindings as Array<Record<string, unknown>>;
  for (const name of [
    "AGENT_TOKENS",
    "AUDIT_DB",
    "ARTIFACTS",
    "MEMORY",
    "INGEST_QUEUE",
    "ACCESS_AUD",
    "GATEWAY_ID",
    "REQUIRE_ACCESS",
  ]) {
    assert.ok(
      openBindings.some((binding) => binding.name === name),
      `open metadata missing ${name}`,
    );
  }
  assert.equal(
    openBindings.find((binding) => binding.name === "ACCESS_AUD")?.text,
    "dashboard-aud-test",
  );
  assert.equal(
    openBindings.find((binding) => binding.name === "APP_ORIGIN")?.text,
    "https://shiba-test.testsub.workers.dev",
  );
  assert.equal(
    (mock.uploads[0]?.metadata.bindings as unknown[]).some(
      (binding) => (binding as Record<string, unknown>).name === "AGENT_TOKENS",
    ),
    false,
  );

  assert.deepEqual(mock.schedules, [{ cron: "*/5 * * * *" }]);
  assert.equal(mock.healthCalls, 1);
  const lastCall = mock.calls.at(-1);
  assert.equal(lastCall, "GET https://shiba-test.testsub.workers.dev/internal/health");
  const consumerPosts = mock.calls.filter(
    (call) => call.includes("/consumers") && call.startsWith("POST "),
  );
  assert.equal(consumerPosts.length, 1, "typed queue consumers should be attached exactly once");
  const consumerBody = mock.requestBodies.find(
    (entry) => entry.method === "POST" && entry.path.includes("/consumers"),
  )?.body as Record<string, unknown>;
  assert.equal(consumerBody.type, "worker");
  assert.equal(consumerBody.script_name, "shiba-test");
  assert.equal(consumerBody.dead_letter_queue, "shiba-test-ingest-dlq");
  assert.deepEqual(consumerBody.settings, { batch_size: 10, max_retries: 5 });
  const openUploadIndex = scriptUploads[1]!;
  const consumerIndex = mock.calls.indexOf(consumerPosts[0]!);
  assert.ok(
    consumerIndex > openUploadIndex,
    "queue consumers attach only after the Worker script exists",
  );
  assert.equal(JSON.stringify(snapshot).includes("cf-access-token-test"), false);
});

test("a second complete run is idempotent and does not repeat cloud mutations", async () => {
  const artifact = await makeArtifact();
  const mock = new MockCloudflare();
  const { ctx, session } = createInstaller(mock, artifact);
  await seedSession(ctx.storage);
  await post(session, "/internal/run", { wait: true });
  const mutationCount = mock.calls.filter((call) => !call.startsWith("GET ")).length;
  const repeat = await post(session, "/internal/run", { wait: true });
  const run = (repeat.body.snapshot as Record<string, unknown>).run as Record<string, unknown>;
  assert.equal(run.status, "complete");
  assert.equal(mock.calls.filter((call) => !call.startsWith("GET ")).length, mutationCount);
});

test("unsupported artifact requirements block before cloud mutation", async () => {
  const artifact = await makeArtifact({ requirements: { containers: [{ name: "sandbox" }] } });
  const mock = new MockCloudflare();
  const { ctx, session } = createInstaller(mock, artifact);
  await seedSession(ctx.storage);
  const result = await post(session, "/internal/run", { wait: true });
  const snapshot = result.body.snapshot as Record<string, unknown>;
  const run = snapshot.run as Record<string, unknown>;
  assert.equal(run.status, "blocked");
  const error = run.error as Record<string, unknown>;
  assert.equal(error.code, "manual_prerequisite");
  assert.ok(Array.isArray(error.manualSteps));
  const mutations = mock.calls.filter(
    (call) => call.startsWith("POST ") || call.startsWith("PUT "),
  );
  assert.deepEqual(mutations, []);
});

test("missing artifact provider blocks before cloud mutation", async () => {
  const mock = new MockCloudflare();
  const ctx = new MemoryDurableObjectState();
  const session = new InstallerSession(ctx, installerEnv(), {
    fetchImpl: mock.fetchImpl as typeof fetch,
    maxStepAttempts: 1,
    retryDelayMs: 1,
  });
  await seedSession(ctx.storage);
  const result = await post(session, "/internal/run", { wait: true });
  const snapshot = result.body.snapshot as Record<string, unknown>;
  const run = snapshot.run as Record<string, unknown>;
  assert.equal(run.status, "blocked");
  const error = run.error as Record<string, unknown>;
  assert.equal(error.code, "manual_prerequisite");
  assert.match(String(error.message), /No installer artifact provider/u);
  const mutations = mock.calls.filter(
    (call) => call.startsWith("POST ") || call.startsWith("PUT "),
  );
  assert.deepEqual(mutations, []);
});

test("CSRF is required for installer mutations", async () => {
  const artifact = await makeArtifact();
  const mock = new MockCloudflare();
  const { ctx, session } = createInstaller(mock, artifact);
  await seedSession(ctx.storage);
  const result = await post(session, "/internal/run", { wait: true }, "wrong-token");
  assert.equal(result.response.status, 403);
  assert.deepEqual(mock.calls, []);
});

test("OAuth PKCE callback encrypts tokens and rejects state mismatch", async () => {
  const artifact = await makeArtifact();
  const cloudflare = new MockCloudflare();
  let tokenRequestBody = "";
  const oauthFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "dash.cloudflare.test" && url.pathname === "/oauth2/token") {
      tokenRequestBody = String(init?.body ?? "");
      return new Response(
        JSON.stringify({
          access_token: "cf-oauth-access-secret",
          refresh_token: "cf-oauth-refresh-secret",
          expires_in: 3600,
          token_type: "Bearer",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return cloudflare.fetchImpl(input, init);
  };
  const ctx = new MemoryDurableObjectState();
  const env = installerEnv();
  env.CLOUDFLARE_OAUTH_TOKEN_URL = "https://dash.cloudflare.test/oauth2/token";
  const session = new InstallerSession(ctx, env, {
    fetchImpl: oauthFetch as typeof fetch,
    artifactProvider: new StaticArtifactProvider(artifact),
    maxStepAttempts: 1,
  });
  await seedSession(ctx.storage);
  const stored = await ctx.storage.get<Record<string, unknown>>("installer-session-state:v1");
  stored!.oauth = { status: "not_started" };
  await ctx.storage.put("installer-session-state:v1", stored);

  const start = await post(session, "/internal/oauth/start", { origin: "https://installer.test" });
  assert.equal(start.response.status, 200);
  const authorizationUrl = new URL(String(start.body.authorizationUrl));
  assert.equal(authorizationUrl.searchParams.get("code_challenge_method"), "S256");
  assert.match(authorizationUrl.searchParams.get("code_challenge") ?? "", /^[A-Za-z0-9_-]{43}$/u);
  assert.equal(authorizationUrl.searchParams.has("code_verifier"), false);
  assert.equal(
    JSON.stringify(await ctx.storage.get("installer-session-state:v1")).includes("code_verifier"),
    false,
  );

  const state = authorizationUrl.searchParams.get("state") ?? "";
  const mismatch = await post(
    session,
    "/internal/oauth/callback",
    { code: "code", state: "wrong-state", origin: "https://installer.test" },
    "",
  );
  assert.equal(mismatch.response.status, 500);
  assert.equal(tokenRequestBody, "");
  const forgedError = await post(
    session,
    "/internal/oauth/callback",
    { error: "access_denied", state: "wrong-state", origin: "https://installer.test" },
    "",
  );
  assert.equal(forgedError.response.status, 500);

  const callback = await post(
    session,
    "/internal/oauth/callback",
    { code: "authorization-code", state, origin: "https://installer.test" },
    "",
  );
  assert.equal(callback.response.status, 200);
  const fields = new URLSearchParams(tokenRequestBody);
  assert.equal(fields.get("grant_type"), "authorization_code");
  assert.equal(fields.get("redirect_uri"), "https://installer.test/oauth/callback");
  const verifier = fields.get("code_verifier") ?? "";
  assert.match(verifier, /^[A-Za-z0-9_-]{43}$/u);
  const { pkceChallengeForVerifier } = await import("../src/oauth.ts");
  assert.equal(
    await pkceChallengeForVerifier(verifier),
    authorizationUrl.searchParams.get("code_challenge"),
  );
  const replay = await post(
    session,
    "/internal/oauth/callback",
    { code: "authorization-code", state, origin: "https://installer.test" },
    "",
  );
  assert.equal(replay.response.status, 500);
  const storedAfter = JSON.stringify(await ctx.storage.get("installer-session-state:v1"));
  assert.equal(storedAfter.includes("cf-oauth-access-secret"), false);
  assert.equal(storedAfter.includes("cf-oauth-refresh-secret"), false);
});

test("custom hostnames resolve their active zone before attachment", async () => {
  const artifact = await makeArtifact();
  const mock = new MockCloudflare();
  const { ctx, session } = createInstaller(mock, artifact);
  const { testConfig } = await import("./helpers.ts");
  await seedSession(ctx.storage, testConfig("shiba-test.example.com", undefined));
  const result = await post(session, "/internal/run", { wait: true });
  const run = (result.body.snapshot as Record<string, unknown>).run as Record<string, unknown>;
  assert.equal(run.status, "complete", JSON.stringify(run.error));
  assert.ok(mock.calls.includes("GET /zones"));
  const subdomainUpdate = mock.requestBodies.find(
    (entry) => entry.method === "POST" && entry.path.endsWith("/subdomain"),
  );
  assert.deepEqual(
    subdomainUpdate?.body,
    { enabled: false, previews_enabled: false },
    "custom-host installs must disable workers.dev",
  );
  const attach = mock.requestBodies.find(
    (entry) => entry.method === "PUT" && entry.path.endsWith("/workers/domains"),
  );
  assert.deepEqual(attach?.body, {
    hostname: "shiba-test.example.com",
    service: "shiba-test",
    environment: "production",
    enabled: true,
    previews_enabled: false,
    zone_id: "zone-1",
    zone_name: "example.com",
  });
});

test("wrangler-style Durable Object migrations upload in API form and resume from the current tag", async () => {
  const artifact = await makeArtifact();
  const migrations = [
    { tag: "v1", new_sqlite_classes: ["CodingOrchestrator"] },
    { tag: "v2", new_sqlite_classes: ["Mailbox"] },
  ];
  (artifact.locked.metadata as Record<string, unknown>).migrations = migrations;
  (artifact.open.metadata as Record<string, unknown>).migrations = migrations;
  const mock = new MockCloudflare();
  const { ctx, session } = createInstaller(mock, artifact);
  await seedSession(ctx.storage);
  const result = await post(session, "/internal/run", { wait: true });
  const run = (result.body.snapshot as Record<string, unknown>).run as Record<string, unknown>;
  assert.equal(run.status, "complete", JSON.stringify(run.error));
  assert.deepEqual(mock.uploads[0]?.metadata.migrations, {
    new_tag: "v2",
    steps: [{ new_sqlite_classes: ["CodingOrchestrator"] }, { new_sqlite_classes: ["Mailbox"] }],
  });
  assert.equal(
    mock.uploads[1]?.metadata.migrations,
    undefined,
    "the open upload must not reapply migrations already at the latest tag",
  );
  assert.ok(mock.calls.includes(`GET /accounts/${ACCOUNT_ID}/workers/services/${WORKER_NAME}`));
});

test("custom domain drift is reconciled to enabled production routing with previews disabled", async () => {
  const artifact = await makeArtifact();
  const mock = new MockCloudflare();
  mock.workerDomains.push({
    hostname: "shiba-test.example.com",
    service: WORKER_NAME,
    enabled: false,
    previews_enabled: true,
  });
  const { ctx, session } = createInstaller(mock, artifact);
  const { testConfig } = await import("./helpers.ts");
  await seedSession(ctx.storage, testConfig("shiba-test.example.com", undefined));
  const result = await post(session, "/internal/run", { wait: true });
  const run = (result.body.snapshot as Record<string, unknown>).run as Record<string, unknown>;
  assert.equal(run.status, "complete", JSON.stringify(run.error));
  const attach = mock.requestBodies.find(
    (entry) => entry.method === "PUT" && entry.path.endsWith("/workers/domains"),
  );
  assert.equal(attach?.body && (attach.body as Record<string, unknown>).enabled, true);
  assert.equal(attach?.body && (attach.body as Record<string, unknown>).previews_enabled, false);
});
