import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { effectiveDeploymentEnv, isSensitiveEnvName, mintOperationalSecret, parseDeploymentEnvText, patchEnvText, selectWorkerHost, serializeEnvAssignment, writeEnvFileAtomic } from "./env-file-lib.mjs";

test("env patching preserves comments, order, unknown lines and untouched values", () => {
  const original = "# operator notes\nGITHUB_TOKEN=keep-me\nEMPTY=\nexport NOT_SIMPLE=x\nCLOUDFLARE_ACCOUNT_ID=old\n";
  const next = patchEnvText(original, {
    CLOUDFLARE_ACCOUNT_ID: "new",
    GITHUB_TOKEN: "keep-me",
    INTERNAL_SIGNING_KEY: "minted",
    SKIPPED: "",
  });
  assert.equal(next, "# operator notes\nGITHUB_TOKEN=keep-me\nEMPTY=\nexport NOT_SIMPLE=x\nCLOUDFLARE_ACCOUNT_ID=new\nINTERNAL_SIGNING_KEY=minted\n");
  assert.deepEqual(parseDeploymentEnvText(next), {
    GITHUB_TOKEN: "keep-me",
    EMPTY: "",
    NOT_SIMPLE: "x",
    CLOUDFLARE_ACCOUNT_ID: "new",
    INTERNAL_SIGNING_KEY: "minted",
  });
});

test("generated operational secrets match their consumer formats", () => {
  assert.match(mintOperationalSecret("MODEL_CREDENTIAL_KEY"), /^[0-9a-f]{64}$/);
  assert.ok(mintOperationalSecret("BETTER_AUTH_SECRET", 48).length >= 32);
});

test("deployment env parsing uses dotenv semantics for quotes, comments, and multiline values", () => {
  assert.deepEqual(parseDeploymentEnvText('A="hello world" # comment\nB=plain # tail\nC="line1\\nline2"\n'), {
    A: "hello world",
    B: "plain",
    C: "line1\nline2",
  });
});

test("credential-bearing variable names are masked as sensitive", () => {
  assert.equal(isSensitiveEnvName("CODEX_SUBSCRIPTION_AUTH_JSON"), true);
  assert.equal(isSensitiveEnvName("TELEGRAM_BOT_TOKEN"), true);
  assert.equal(isSensitiveEnvName("ACP_REGISTRY_JSON"), false);
});

test("export assignments stay untouched when valid, while rewrites become canonical", () => {
  const original = "export HOOK=\"hook#secret\" # operator comment\n";
  assert.equal(patchEnvText(original, { HOOK: "hook#secret" }), original);
  assert.equal(patchEnvText("export HOOK=old\n", { HOOK: "new" }), "HOOK=new\n");
  assert.equal(patchEnvText("\uFEFFHOOK=old\n", { HOOK: "new" }), "HOOK=new\n");
  assert.equal(patchEnvText("export\tHOOK=old\n", { HOOK: "new" }), "HOOK=new\n");
  assert.deepEqual(parseDeploymentEnvText("export A=1\n"), { A: "1" });
  assert.deepEqual(parseDeploymentEnvText("  export A=1\n"), { A: "1" });
  const indented = "  export HOOK=\"hook#secret\" # operator comment\n";
  assert.equal(patchEnvText(indented, { HOOK: "hook#secret" }), indented);
  const mixed = "both\\\"quotes'\nnewline";
  const serialized = serializeEnvAssignment("A", mixed);
  assert.equal(serialized, `\`${mixed}\``);
  assert.equal(parseDeploymentEnvText(`A=${serialized}\n`).A, mixed);
});

test("an unmatched quote never consumes or drops following physical lines", () => {
  const original = "BROKEN=\"unterminated\nKEEP=old\nTRAILING=keep\n";
  const next = patchEnvText(original, { KEEP: "new" });
  assert.equal(next, "BROKEN=\"unterminated\nKEEP=new\nTRAILING=keep\n");
});

test("env serialization round-trips hashes, whitespace, quotes, and multiline values", () => {
  const values = {
    GITHUB_WEBHOOK_SECRET: "hook#secret",
    WORKER_HOSTNAME: "quoted-host.example.workers.dev",
    SLACK_CHANNEL_REPOS: "  spaced value  ",
    CODEX_SUBSCRIPTION_AUTH_JSON: "{\n  \"token\": \"abc\"\n}",
  };
  const patched = patchEnvText("", values);
  assert.deepEqual(parseDeploymentEnvText(patched), values);
  assert.match(patched, /GITHUB_WEBHOOK_SECRET=(?:'hook#secret'|"hook#secret")/);
  assert.equal(serializeEnvAssignment("A", "plain"), "plain");
});

test("multiline env assignments survive repeated patching without duplicated continuation lines", () => {
  const values = { CODEX_SUBSCRIPTION_AUTH_JSON: "{\n  \"token\": \"abc\"\n}" };
  const once = patchEnvText("", values);
  assert.equal(patchEnvText(once, values), once);
  const changed = patchEnvText(once, { CODEX_SUBSCRIPTION_AUTH_JSON: "{\n  \"token\": \"def\"\n}" });
  assert.deepEqual(parseDeploymentEnvText(changed), { CODEX_SUBSCRIPTION_AUTH_JSON: "{\n  \"token\": \"def\"\n}" });
  assert.equal((changed.match(/token/g) ?? []).length, 1);
});

test("env serialization fails loudly when no node:util.parseEnv representation round-trips", () => {
  assert.throws(() => serializeEnvAssignment("A", "both\\\"quotes'`\nnewline"), /cannot be represented losslessly/);
});

test("effective deployment env gives process environment precedence over .env", () => {
  assert.equal(effectiveDeploymentEnv({ WORKER_HOSTNAME: "file.example" }, { WORKER_HOSTNAME: "exported.example" }).WORKER_HOSTNAME, "exported.example");
  assert.equal(effectiveDeploymentEnv({ WORKER_HOSTNAME: "file.example" }, {}).WORKER_HOSTNAME, "file.example");
  assert.equal(effectiveDeploymentEnv({ WORKER_HOSTNAME: "  spaced.example  " }, {}).WORKER_HOSTNAME, "spaced.example");
  assert.equal(effectiveDeploymentEnv({ WORKER_HOSTNAME: "file.example" }, { WORKER_HOSTNAME: "  exported.example  " }).WORKER_HOSTNAME, "exported.example");
  assert.equal("WORKER_HOSTNAME" in effectiveDeploymentEnv({ WORKER_HOSTNAME: "   " }, {}), false);
  const blankExported = effectiveDeploymentEnv({ WORKER_HOSTNAME: "custom.example" }, { WORKER_HOSTNAME: "" });
  assert.equal(blankExported.WORKER_HOSTNAME, "custom.example");
  assert.equal(selectWorkerHost(blankExported), "custom.example");
  assert.equal(selectWorkerHost(effectiveDeploymentEnv({ WORKER_HOSTNAME: "custom.example" }, { WORKER_HOSTNAME: "   " })), "custom.example");
});

test("env patching appends missing keys once and handles an absent file", () => {
  assert.equal(patchEnvText("", { A: "1", B: "2" }), "A=1\nB=2\n");
  assert.equal(patchEnvText("A=old\n", { A: "1", B: "2" }), "A=1\nB=2\n");
});

test("atomic env writes preserve an existing file byte-for-byte when unchanged and keep mode 600", () => {
  const root = mkdtempSync(join(tmpdir(), "shiba-env-file-"));
  try {
    const path = join(root, ".env");
    writeFileSync(path, "A=1\n", { mode: 0o600 });
    chmodSync(path, 0o600);
    writeEnvFileAtomic(path, "A=1\n");
    assert.equal(readFileSync(path, "utf8"), "A=1\n");
    assert.equal(statSync(path).mode & 0o777, 0o600);
    writeEnvFileAtomic(path, "A=2\n");
    assert.equal(readFileSync(path, "utf8"), "A=2\n");
    assert.equal(statSync(path).mode & 0o777, 0o600);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
