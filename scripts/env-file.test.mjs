import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { effectiveDeploymentEnv, mintOperationalSecret, parseDeploymentEnvText, parseEnvText, patchEnvText, serializeEnvAssignment, writeEnvFileAtomic } from "./env-file-lib.mjs";

test("env patching preserves comments, order, unknown lines and untouched values", () => {
  const original = "# operator notes\nGITHUB_TOKEN=keep-me\nEMPTY=\nexport NOT_SIMPLE=x\nCLOUDFLARE_ACCOUNT_ID=old\n";
  const next = patchEnvText(original, {
    CLOUDFLARE_ACCOUNT_ID: "new",
    GITHUB_TOKEN: "keep-me",
    INTERNAL_SIGNING_KEY: "minted",
    SKIPPED: "",
  });
  assert.equal(next, "# operator notes\nGITHUB_TOKEN=keep-me\nEMPTY=\nexport NOT_SIMPLE=x\nCLOUDFLARE_ACCOUNT_ID=new\nINTERNAL_SIGNING_KEY=minted\n");
  assert.deepEqual(parseEnvText(next), {
    GITHUB_TOKEN: "keep-me",
    EMPTY: "",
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

test("env serialization round-trips both quote types through backtick multiline values", () => {
  const value = 'both"quotes' + "'" + "\nnewline";
  const serialized = serializeEnvAssignment("A", value);
  assert.equal(serialized, '`' + value + '`');
  assert.deepEqual(parseDeploymentEnvText(`A=${serialized}\n`), { A: value });
  const once = patchEnvText("", { A: value });
  assert.equal(patchEnvText(once, { A: value }), once);
});

test("env serialization fails loudly when no node:util.parseEnv representation round-trips", () => {
  assert.throws(() => serializeEnvAssignment("A", 'both"quotes' + "'" + '`\nnewline'), /cannot be represented losslessly/);
});

test("effective deployment env gives process environment precedence over .env", () => {
  assert.equal(effectiveDeploymentEnv({ WORKER_HOSTNAME: "file.example" }, { WORKER_HOSTNAME: "exported.example" }).WORKER_HOSTNAME, "exported.example");
  assert.equal(effectiveDeploymentEnv({ WORKER_HOSTNAME: "file.example" }, {}).WORKER_HOSTNAME, "file.example");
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
