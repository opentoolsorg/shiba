import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { accountChoices, bootstrapAccessChoice, chooseAccount, collectBootstrapTarget, inspectBootstrapWorker, defaultWorkerHostname, FEATURE_PROMPTS, lockFirstWithoutAsking, MONITORING_DEFAULTS, pickAccountAnswer, subdomainOf } from "./setup-defaults.ts";

const a = "a".repeat(32);
const b = "b".repeat(32);

test("one Cloudflare account is picked without a question", () => {
  assert.deepEqual(chooseAccount([{ id: a, name: "Acme" }]), { account: { id: a, name: "Acme" } });
});

test("several accounts, or none, need the person", () => {
  assert.deepEqual(chooseAccount([{ id: a, name: "Acme" }, { id: b, name: "" }]), { choices: [{ id: a, name: "Acme" }, { id: b, name: b }] });
  assert.deepEqual(chooseAccount([]), { choices: [] });
});

test("rows without a valid account id are ignored", () => {
  assert.deepEqual(accountChoices([null, "x", { id: "ABC" }, { id: a.toUpperCase() }, { id: a, name: 7 }]), [{ id: a, name: a }]);
});

test("an account answer is a list number or an id", () => {
  const choices = [{ id: a, name: "Acme" }, { id: b, name: "Beta" }];
  assert.equal(pickAccountAnswer("2", choices), b);
  assert.equal(pickAccountAnswer(` ${a.toUpperCase()} `, choices), a);
  assert.equal(pickAccountAnswer("3", choices), undefined);
  assert.equal(pickAccountAnswer("0", choices), undefined);
  assert.equal(pickAccountAnswer("", choices), undefined);
});

test("the workers.dev subdomain names the default hostname", () => {
  assert.equal(subdomainOf({ subdomain: "Acme-Co" }), "acme-co");
  assert.equal(subdomainOf({ subdomain: "bad.value" }), undefined);
  assert.equal(subdomainOf(null), undefined);
  assert.equal(defaultWorkerHostname("acme-co"), "shiba-ai-coworker.acme-co.workers.dev");
});

test("lock-first is automatic only for a new Worker behind Access", () => {
  assert.equal(lockFirstWithoutAsking({ usesAccess: true, workerExists: false }), true);
  assert.equal(lockFirstWithoutAsking({ usesAccess: true, workerExists: true }), false);
  assert.equal(lockFirstWithoutAsking({ usesAccess: false, workerExists: false }), false);
});

test("optional prompts never ask for a secret value", () => {
  for (const [name] of [...FEATURE_PROMPTS, ...MONITORING_DEFAULTS]) {
    assert.doesNotMatch(name, /TOKEN|SECRET|KEY$|PASSWORD/, name);
  }
});

const fakeApi = (overrides: Partial<Parameters<typeof collectBootstrapTarget>[0]["api"]> = {}) => ({
  listAccounts: async () => [{ id: a, name: "Acme" }],
  getWorkerService: async () => null,
  request: async () => ({ subdomain: "acme" }),
  ...overrides,
});
const noPrompt = async (): Promise<never> => { throw new Error("unexpected prompt"); };
const args = { saved: {}, processEnv: {}, advanced: false, api: fakeApi(), ask: noPrompt, choose: noPrompt, notice: () => undefined };

test("discover an exact consistent account and host without prompting", async () => {
  assert.deepEqual(await collectBootstrapTarget(args), {
    CLOUDFLARE_ACCOUNT_ID: a, WORKERS_SUBDOMAIN: "acme", WORKER_HOSTNAME: "shiba-ai-coworker.acme.workers.dev",
  });
});

test("exported account cannot accidentally deploy a saved installation and its secrets to another account", async () => {
  let requests = 0;
  const api = fakeApi({ request: async () => { requests++; return { subdomain: "beta" }; } });
  await assert.rejects(collectBootstrapTarget({ ...args, api, saved: { CLOUDFLARE_ACCOUNT_ID: a, WORKERS_SUBDOMAIN: "acme" }, processEnv: { CLOUDFLARE_ACCOUNT_ID: b } }), /differs from the saved/);
  await assert.rejects(collectBootstrapTarget({ ...args, api, advanced: true, saved: { CLOUDFLARE_ACCOUNT_ID: a }, ask: async () => b }), /differs from the saved/);
  assert.equal(requests, 0);
});

test("advanced never prompts for exported target values, and a changed subdomain replaces the generated host", async () => {
  const saved = { CLOUDFLARE_ACCOUNT_ID: a, WORKERS_SUBDOMAIN: "acme", WORKER_HOSTNAME: defaultWorkerHostname("acme") };
  const processEnv = { CLOUDFLARE_ACCOUNT_ID: a, WORKERS_SUBDOMAIN: "new-acme" };
  const asked: string[] = [];
  const target = await collectBootstrapTarget({ ...args, saved, processEnv, advanced: true, ask: async (name, _hint, fallback) => { asked.push(name); return fallback; } });
  assert.deepEqual(asked, ["WORKER_HOSTNAME"]);
  assert.equal(target.WORKER_HOSTNAME, defaultWorkerHostname("new-acme"));
  const custom = await collectBootstrapTarget({ ...args, saved: { ...saved, WORKER_HOSTNAME: "shiba.example.com" }, processEnv });
  assert.equal(custom.WORKER_HOSTNAME, "shiba.example.com");
  await assert.rejects(collectBootstrapTarget({ ...args, saved, processEnv: { ...processEnv, WORKER_HOSTNAME: saved.WORKER_HOSTNAME } }), /does not match/);
});

test("process Access override drives the sign-in check, including explicit empty built-in sign-in", () => {
  assert.deepEqual(bootstrapAccessChoice({ ACCESS_EMAILS: "old@example.test" }, { ACCESS_EMAILS: "" }, false, ""), { emails: "", ask: false, requiresToken: false });
  assert.deepEqual(bootstrapAccessChoice({}, { ACCESS_EMAILS: "owner@example.test" }, false, ""), { emails: "owner@example.test", ask: false, requiresToken: true });
  assert.deepEqual(bootstrapAccessChoice({}, {}, true, "owner@example.test"), { emails: "owner@example.test", ask: true, requiresToken: false });
});

test("preserve actual remote secret names and fail closed on unavailable or malformed inspection", async () => {
  const minted = ["MODEL_CREDENTIAL_KEY", "BETTER_AUTH_SECRET", "BETTER_AUTH_BOOTSTRAP_TOKEN"];
  assert.deepEqual(await inspectBootstrapWorker(fakeApi(), a, minted), { workerExists: false, kept: [] });
  const existing = fakeApi({ getWorkerService: async () => ({ id: "worker" }), request: async () => ({
    bindings: [{ type: "secret_text", name: "MODEL_CREDENTIAL_KEY" }, { type: "secret_text", name: "BETTER_AUTH_BOOTSTRAP_TOKEN" }],
  }) });
  assert.deepEqual(await inspectBootstrapWorker(existing, a, minted), { workerExists: true, kept: ["MODEL_CREDENTIAL_KEY"] });
  await assert.rejects(inspectBootstrapWorker(fakeApi({ getWorkerService: async () => { throw new Error("denied"); } }), a, minted), /denied/);
  await assert.rejects(inspectBootstrapWorker(fakeApi({ getWorkerService: async () => undefined }), a, minted), /invalid Worker/);
  await assert.rejects(inspectBootstrapWorker({ ...existing, request: async () => ({}) }, a, minted), /invalid Worker secret/);
});

// A real setup entry point with fake Wrangler, Docker, Cloudflare HTTP, and deploy child.
// The child sees only a marker command, so it cannot make a deploy or another API call.
test("bootstrap orchestrates a new Access install under the checked target and lock-first", () => {
  const dir = mkdtempSync(join(tmpdir(), "shiba-bootstrap-fake-"));
  try {
    const preload = join(dir, "fake-cloudflare.mjs");
    writeFileSync(preload, `
      globalThis.fetch = async (url, init) => {
        if (init?.method !== "GET") throw new Error("fake Cloudflare must be read-only");
        const path = new URL(url).pathname;
        if (path === "/client/v4/accounts") return Response.json({ success: true, result: [{ id: "${a}", name: "Acme" }] });
        if (path.endsWith("/workers/subdomain")) return Response.json({ success: true, result: { subdomain: "acme" } });
        if (path.endsWith("/workers/services/shiba-ai-coworker")) return Response.json({ success: false }, { status: 404 });
        throw new Error("unexpected fake API path: " + path);
      };
    `);
    writeFileSync(join(dir, "docker"), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
    writeFileSync(join(dir, "npx"), "#!/bin/sh\nprintf 'associated with the email owner@example.test \\n'\n", { mode: 0o700 });
    writeFileSync(join(dir, "node"), [
      "#!/bin/sh",
      'printf "%s\\n" "$*" "$CLOUDFLARE_ACCOUNT_ID" "$WORKER_HOSTNAME" "$ACCESS_EMAILS" "$SHIBA_SELF_HOST" > fake-deploy',
      "exit 0",
    ].join("\n") + "\n", { mode: 0o700 });
    // Use a minimal synthetic environment; do not forward any real deployment credentials.
    const result = spawnSync(process.execPath, ["--import", preload, fileURLToPath(new URL("./setup.ts", import.meta.url))], {
      cwd: dir, encoding: "utf8", input: "\n",
      env: { PATH: `${dir}${delimiter}/usr/bin${delimiter}/bin`, CLOUDFLARE_API_TOKEN: "synthetic-token-only" },
      timeout: 30_000,
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const args = readFileSync(join(dir, "fake-deploy"), "utf8").trim().split("\n");
    assert.deepEqual(args, ["scripts/deploy.ts --stage=prod --lock-first", a, defaultWorkerHostname("acme"), "owner@example.test", "1"]);
    assert.equal(statSync(join(dir, ".env")).mode & 0o777, 0o600);
    assert.doesNotMatch(result.stdout + result.stderr, /synthetic-token-only/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
