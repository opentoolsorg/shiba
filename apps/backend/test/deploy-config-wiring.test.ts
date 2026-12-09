import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CURATED_MCP_VENDORS } from "@shiba/shared";
import { deploymentOAuthClientEnvKey } from "../src/external-mcp-oauth.js";
import { parseSandboxProviderConfig } from "@shiba/sandbox";
import { DEFAULT_INSTANCE_TYPE, resolveInstanceType } from "../src/instance-type.js";
import { SANDBOX_RESOURCES } from "../src/sandbox-metering.js";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const WRANGLER = read("../wrangler.jsonc");
const ALCHEMY = read("../../../alchemy.run.ts");
const SCHEMA = read("../../../.env.schema");
const ENV_EXAMPLE = read("../../../.env.example");
const ENV_TYPES = read("../src/env.ts");
const WORKER_SECRETS = JSON.parse(read("../worker-secrets.json")) as { secrets: string[] };
const NOROUTES_WRANGLER = read("../wrangler.noroutes.tmp.jsonc");
const DOGFOOD_WRANGLER = read("../wrangler.dogfood.jsonc");

function parseJsonc(text: string): { vars?: { INSTANCE_TYPE?: string }; containers?: Array<{ instance_type?: string }> } {
  const uncommented = text.replace(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m) => (m.startsWith('"') ? m : ""));
  return JSON.parse(uncommented.replace(/"(?:[^"\\]|\\.)*"|,(\s*[}\]])/g, (m, tail?: string) => tail ?? m)) as {
    vars?: { INSTANCE_TYPE?: string };
    containers?: Array<{ instance_type?: string }>;
  };
}

function block(source: string, start: string): string {
  const from = source.indexOf(start);
  expect(from, `${start} not found`).toBeGreaterThan(-1);
  return source.slice(from, source.indexOf("])", from));
}

describe("deploy config wiring", () => {
  it("keeps the dedicated OAuth issuance limiter in sync", () => {
    expect(WRANGLER).toContain('{ "name": "OAUTH_RATE_LIMIT", "namespace_id": "1004", "simple": { "limit": 10, "period": 60 } }');
    expect(ALCHEMY).toMatch(/OAUTH_RATE_LIMIT: Cloudflare\.RateLimit\("OAUTH_RATE_LIMIT", \{\s*namespaceId: "1004",\s*simple: \{ limit: 10, period: 60 \}/);
    expect(ENV_TYPES).toContain("OAUTH_RATE_LIMIT?: RateLimit;");
  });

  // P7 #3: unprovisioned DASHBOARD_APPROVERS = no surface can approve shared runs.
  it("provisions DASHBOARD_APPROVERS like SLACK_APPROVERS", () => {
    expect(block(ALCHEMY, "...secrets([")).toContain('"DASHBOARD_APPROVERS"');
    expect(SCHEMA).toMatch(/^DASHBOARD_APPROVERS=$/m);
    expect(WRANGLER).toContain("DASHBOARD_APPROVERS");
  });

  // P7 #6: without keep_vars every wrangler deploy deletes dashboard-set vars.
  it("keeps dashboard-set vars across wrangler deploys", () => {
    expect(WRANGLER).toMatch(/^\s*"keep_vars": true,$/m);
  });

  it("adopts the existing production sandbox container application name", () => {
    // The live Sandbox namespace is already attached to this exact application.
    // Wrangler refuses to finish a deploy when the configured name differs, and
    // Alchemy cannot adopt a mismatched application either.
    const productionContainerName = "shiba-ai-coworker-sandbox-do";
    expect(WRANGLER).toContain(`"name": "${productionContainerName}"`);
    expect(WRANGLER).toContain(`"container": "${productionContainerName}"`);
    expect(NOROUTES_WRANGLER).toContain(`"name": "${productionContainerName}"`);
    expect(ALCHEMY).toContain(`isLiveStage ? "${productionContainerName}"`);
  });

  it("locks the sandbox instance disk to metering and the image headroom floor", () => {
    // 2026-12-02 measurement: the current image unpacks to about 12.6 GB of
    // layer content. The configured disk must keep at least 2 GB free for the
    // repository, package installation, and runtime scratch space.
    const measuredUnpackedImageGb = 12.6;
    const minimumHeadroomGb = 2;
    const wrangler = parseJsonc(WRANGLER);
    const instance = resolveInstanceType(wrangler.vars?.INSTANCE_TYPE);
    expect(instance).toBe("standard-3");
    expect(instance).toBe(DEFAULT_INSTANCE_TYPE);
    expect(SANDBOX_RESOURCES[instance].disk).toBe(16);
    expect(SANDBOX_RESOURCES[instance].disk - measuredUnpackedImageGb).toBeGreaterThanOrEqual(minimumHeadroomGb);
    expect(SANDBOX_RESOURCES["standard-2"].disk - measuredUnpackedImageGb).toBeLessThan(minimumHeadroomGb);

    for (const source of [DOGFOOD_WRANGLER, NOROUTES_WRANGLER]) {
      const config = parseJsonc(source);
      expect(resolveInstanceType(config.vars?.INSTANCE_TYPE)).toBe(instance);
      for (const container of config.containers ?? []) {
        if (container.instance_type !== undefined) expect(container.instance_type).toBe(instance);
      }
    }
    expect(ALCHEMY).toContain(`INSTANCE_TYPE: "${instance}"`);
    expect(ALCHEMY).toContain(`instanceType: "${instance}"`);

    const provider = parseSandboxProviderConfig({}, "cloudflare");
    expect(provider.id).toBe("cloudflare");
    expect("instanceType" in provider.options ? provider.options.instanceType : undefined).toBe(instance);
  });

  it("declares LOADER in wrangler and alchemy (Code Mode)", () => {
    expect(WRANGLER).toContain('"binding": "LOADER"');
    expect(ALCHEMY).toContain('Cloudflare.WorkerLoader("LOADER")');
  });

  it("worker-secrets.json matches alchemy secrets([...])", () => {
    const m = ALCHEMY.match(/\.\.\.secrets\s*\(\s*\[([\s\S]*?)\]\s*\)/);
    const inner = m?.[1];
    if (!inner) throw new Error("secrets([...]) block not found in alchemy.run.ts");
    const fromAlchemy = [...inner.matchAll(/"([A-Z][A-Z0-9_]*)"/g)].map((x) => x[1]);
    expect([...WORKER_SECRETS.secrets].sort()).toEqual([...new Set(fromAlchemy)].sort());
  });

  it("wires an optional operator OAuth client ID for every OAuth-capable curated MCP preset", () => {
    const configured = new Set(WORKER_SECRETS.secrets);
    const secretBlock = block(ALCHEMY, "...secrets([");
    expect(WRANGLER).toContain("MCP_OAUTH_CLIENT_*");
    expect(CURATED_MCP_VENDORS.map((vendor) => vendor.catalogId).sort()).toEqual([
      "figma", "github-readonly", "jira-atlassian", "linear-readonly", "notion", "posthog", "sentry", "stripe",
    ]);
    for (const { catalogId } of CURATED_MCP_VENDORS.filter((vendor) => vendor.connectionMethods.includes("oauth"))) {
      const key = deploymentOAuthClientEnvKey(catalogId);
      expect(secretBlock, `${key} must be bound by Alchemy`).toContain(`"${key}"`);
      expect(configured, `${key} must be available to Wrangler operators`).toContain(key);
      expect(ENV_TYPES, `${key} must be typed on Worker Env`).toMatch(new RegExp(`\\b${key}\\?: string;`));
      expect(SCHEMA, `${key} must be declared in .env.schema`).toMatch(new RegExp(`^${key}=$`, "m"));
      expect(ENV_EXAMPLE, `${key} must be documented in .env.example`).toMatch(new RegExp(`^${key}=$`, "m"));
    }
  });

  it("pins the production verification sender in both deploy paths", () => {
    expect(WRANGLER).toContain('"BETTER_AUTH_VERIFICATION_FROM": "no-reply@tryshiba.dev"');
    expect(ALCHEMY).toContain('BETTER_AUTH_VERIFICATION_FROM: "no-reply@tryshiba.dev"');
    expect(ENV_TYPES).toContain("BETTER_AUTH_VERIFICATION_FROM?: string;");
  });

  // P7 #6: flags missing from wrangler vars are wiped on every wrangler deploy.
  // d301d04 deliberately ships codex-subscription registered: the ROLE_MODEL_MAP
  // orchestrator pin routes through it.
  it("registers SHIBA_CODEX_SUBSCRIPTION enabled in wrangler vars, alchemy env and configVars", () => {
    expect(WRANGLER).toContain(`"SHIBA_CODEX_SUBSCRIPTION": "1"`);
    expect(ALCHEMY).toContain(`SHIBA_CODEX_SUBSCRIPTION: "1"`);
    expect(block(ALCHEMY, "...configVars([")).toContain(`"SHIBA_CODEX_SUBSCRIPTION"`);
    expect(WRANGLER).toMatch(/"ROLE_MODEL_MAP": ".*codex-subscription/);
  });

  it.each([
    "SHIBA_CURSOR_SUBSCRIPTION",
    "SHIBA_ANTIGRAVITY_SUBSCRIPTION",
  ])("registers %s dark in wrangler vars, alchemy env and configVars", (flag) => {
    expect(WRANGLER).toContain(`"${flag}": "0"`);
    expect(ALCHEMY).toContain(`${flag}: "0"`);
    expect(block(ALCHEMY, "...configVars([")).toContain(`"${flag}"`);
  });
});
