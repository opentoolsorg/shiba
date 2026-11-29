import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { deploymentConfig } from "../deploy-config.ts";

const account = "0".repeat(32);
const preview = { isLiveStage: false, workerName: "shiba-ai-coworker-pr-162", liveHost: "app.example.com" };
const env = { CLOUDFLARE_ACCOUNT_ID: account, ALCHEMY_STAGE: "pr-162", WORKERS_SUBDOMAIN: "example", ACCESS_EMAILS: "owner@example.com" };
const host = "shiba-ai-coworker-pr-162.example.workers.dev";

test("preview uses its own hostname and managed Access", () => {
  assert.deepEqual(deploymentConfig(env, preview), {
    workerHost: host, accessEnabled: true, accessEmails: ["owner@example.com"], openDashboard: false, usesWorkersDev: true, deployPhase: "open",
  });
});

test("preview without an identity lane is open, while live still requires one", () => {
  const open = deploymentConfig({ ...env, ACCESS_EMAILS: "" }, preview);
  assert.equal(open.openDashboard, true);
  assert.equal(open.accessEnabled, false);
  assert.throws(() => deploymentConfig({ ...env, ALCHEMY_STAGE: "live", WORKER_HOSTNAME: "app.example.com", ACCESS_EMAILS: "" }, { ...preview, isLiveStage: true }), /Public stages require/);
});

test("public previews support the existing built-in auth lane with either bootstrap gate", () => {
  for (const bootstrap of [{ BETTER_AUTH_OWNER_EMAIL: "owner@example.com" }, { BETTER_AUTH_BOOTSTRAP_TOKEN: "setup-token" }]) {
    const config = deploymentConfig({ ...env, ACCESS_EMAILS: "", BETTER_AUTH_SECRET: "s".repeat(32), ...bootstrap }, preview);
    assert.equal(config.accessEnabled, false);
    assert.equal(config.openDashboard, false);
  }
});

test("reject unsafe account, host, auth and inherited production overrides", () => {
  for (const override of [
    { CLOUDFLARE_ACCOUNT_ID: undefined },
    { CLOUDFLARE_ACCOUNT_ID: "wrong" },
    { SANDBOX_IMAGE: `registry.cloudflare.com/${"1".repeat(32)}/sandbox:latest` },
    { SANDBOX_IMAGE: `registry.cloudflare.com/${account}.evil/sandbox:latest` },
    { WORKERS_SUBDOMAIN: undefined },
    { WORKERS_SUBDOMAIN: "example.workers.dev" },
    { WORKERS_SUBDOMAIN: "example/path" },
    { WORKER_HOSTNAME: "app.example.com" },
    { BETTER_AUTH_URL: "https://app.example.com" },
    { BETTER_AUTH_URL: `https://${host}/` },
    { ACCESS_AUD: "inherited-audience" },
    { REQUIRE_ACCESS: "0" },
    { ACCESS_EMAILS: "", REQUIRE_ACCESS: "1" },
    { BETTER_AUTH_SECRET: "short" },
    { ACCESS_EMAILS: "not-an-email" },
    { BETTER_AUTH_OWNER_EMAIL: "not-an-email" },
    { ALCHEMY_STAGE: "" },
    { ALCHEMY_STAGE: "live_backup" },
  ]) assert.throws(() => deploymentConfig({ ...env, ...override }, preview));
});

test("live requires explicit custom host and puts Access on that host", () => {
  const live = { ...preview, isLiveStage: true, workerName: "shiba-ai-coworker" };
  assert.throws(() => deploymentConfig({ ...env, ALCHEMY_STAGE: "live" }, live), /explicit WORKER_HOSTNAME/);
  assert.equal(deploymentConfig({ ...env, ALCHEMY_STAGE: "live", WORKER_HOSTNAME: "app.example.com", WORKERS_SUBDOMAIN: undefined }, live).workerHost, "app.example.com");
  assert.equal(deploymentConfig({ ...env, SANDBOX_IMAGE: `registry.cloudflare.com/${account}/sandbox:latest` }, preview).workerHost, host);
});

test("explicit self-host live deploys may use their workers.dev host or a custom host", () => {
  const live = { ...preview, isLiveStage: true, workerName: "shiba-ai-coworker" };
  const base = { ...env, ALCHEMY_STAGE: "live", SHIBA_SELF_HOST: "1" };
  const workersHost = "shiba-ai-coworker.example.workers.dev";
  const workers = deploymentConfig({ ...base, WORKER_HOSTNAME: workersHost }, live);
  assert.equal(workers.workerHost, workersHost);
  assert.equal(workers.usesWorkersDev, true);
  const custom = deploymentConfig({ ...base, WORKER_HOSTNAME: "shiba.example.com" }, live);
  assert.equal(custom.workerHost, "shiba.example.com");
  assert.equal(custom.usesWorkersDev, false);
  assert.throws(() => deploymentConfig({ ...base, WORKER_HOSTNAME: "other.example.workers.dev" }, live), /workers\.dev/);
  assert.throws(() => deploymentConfig({ ...base, WORKER_HOSTNAME: "Bad.Host" }, live), /lowercase DNS/);
});

test("lock-first deploy phases are explicit and validated", () => {
  for (const phase of ["locked", "access", "open"]) {
    assert.equal(deploymentConfig({ ...env, SHIBA_DEPLOY_PHASE: phase }, preview).deployPhase, phase);
  }
  assert.throws(() => deploymentConfig({ ...env, SHIBA_DEPLOY_PHASE: "unlock" }, preview), /SHIBA_DEPLOY_PHASE/);
});

test("Alchemy protects validated stage origins from override spreads", () => {
  const stack = readFileSync(new URL("../alchemy.run.ts", import.meta.url), "utf8");
  const configVars = stack.match(/\.\.\.configVars\(\[([\s\S]*?)\]\)/)?.[1];
  assert.ok(configVars);
  for (const name of ["BETTER_AUTH_URL", "WORKER_HOSTNAME", "REQUIRE_ACCESS", "ACCESS_AUD"]) {
    assert.ok(!configVars.includes(`"${name}"`), `${name} must not override validation`);
  }
  assert.ok(stack.includes("BETTER_AUTH_URL: workerOrigin"));
  assert.ok(stack.includes("WORKER_HOSTNAME: workerHost"));
  assert.match(stack, /main: deployPhase === "open"[\s\S]*installer-lock\.ts/);
  assert.match(stack, /const manageAccess = accessEnabled && deployPhase !== "locked"/);
  assert.match(stack, /const workerOrigin = `https:\/\/\$\{workerHost\}`/);
  assert.match(stack, /const LIVE_STAGE = \/\^live\$\//);
  assert.match(stack, /uri: workerHost as string/);
  assert.match(stack, /enabled: true, previewsEnabled: false/);
  assert.ok(stack.indexOf("= deploymentConfig(") < stack.indexOf('Cloudflare.Access.Application("'));
});

test("signed archive downloads reach Worker authentication without bypassing artifact or canvas APIs", () => {
  const stack = readFileSync(new URL("../alchemy.run.ts", import.meta.url), "utf8");
  const source = stack.match(/export const ACCESS_BYPASS_PATHS = \[([\s\S]*?)\];/)?.[1];
  assert.ok(source);
  const paths = [...source.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  assert.ok(paths.includes("/api/artifacts/download"));
  assert.ok(!paths.some((path) => path !== "/api/artifacts/download" && path.startsWith("/api/artifacts")));
  assert.ok(!paths.some((path) => path.startsWith("/api/slack-canvas") || path.startsWith("/slack-canvas")));
  assert.ok(!paths.includes("/api/*"));
});

test("normal deploy paths bind the canonical connector selector", () => {
  const stack = readFileSync(new URL("../alchemy.run.ts", import.meta.url), "utf8");
  const configVars = stack.match(/\.\.\.configVars\(\[([\s\S]*?)\]\)/)?.[1];
  assert.match(configVars ?? "", /"CONNECTOR_PROVIDER"/);
  assert.match(stack, /\bCONNECTOR_PROVIDER: "openconnector"/);
  for (const path of ["wrangler.jsonc", "wrangler.dogfood.jsonc"]) {
    const config = readFileSync(new URL(`../apps/backend/${path}`, import.meta.url), "utf8");
    assert.match(config, /"CONNECTOR_PROVIDER": "openconnector"/);
  }
});
