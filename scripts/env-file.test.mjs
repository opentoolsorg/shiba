import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parseEnvText, patchEnvText, writeEnvFileAtomic } from "./env-file-lib.mjs";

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
