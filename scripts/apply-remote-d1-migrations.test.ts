import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  applyRemoteD1Migrations,
  parseD1List,
  replaceD1DatabaseId,
} from "./apply-remote-d1-migrations.ts";

test("replaceD1DatabaseId rewrites only the named database entry", () => {
  const config = `{
  "d1_databases": [
    { "binding": "AGENT_AUDIT", "database_name": "shiba-audit", "database_id": "a426d79d-295d-4875-ae93-90b8679aa466", "migrations_dir": "migrations" },
    { "binding": "OTHER", "database_name": "other", "database_id": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" },
  ],
}`;
  const next = replaceD1DatabaseId(config, "shiba-audit", "cccccccc-cccc-cccc-cccc-cccccccccccc");
  assert.match(next, /shiba-audit", "database_id": "cccccccc-cccc-cccc-cccc-cccccccccccc"/);
  assert.match(next, /other", "database_id": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"/);
  assert.throws(
    () => replaceD1DatabaseId(config, "missing", "cccccccc-cccc-cccc-cccc-cccccccccccc"),
    /no d1_databases entry/,
  );
});

test("parseD1List requires exactly one matching database and accepts uuid or id", () => {
  assert.equal(
    parseD1List(JSON.stringify([{ name: "shiba-audit", uuid: "u-1" }]), "shiba-audit"),
    "u-1",
  );
  assert.equal(
    parseD1List(JSON.stringify([{ name: "shiba-audit", id: "i-1" }]), "shiba-audit"),
    "i-1",
  );
  assert.throws(() => parseD1List("[]", "shiba-audit"), /not found/);
  assert.throws(
    () =>
      parseD1List(
        JSON.stringify([
          { name: "shiba-audit", uuid: "1" },
          { name: "shiba-audit", uuid: "2" },
        ]),
        "shiba-audit",
      ),
    /multiple/,
  );
  assert.throws(() => parseD1List("not json", "shiba-audit"), /authenticate/);
});

test("applyRemoteD1Migrations resolves the account id, invokes apply, and removes the temporary config", () => {
  const dir = mkdtempSync(join(tmpdir(), "shiba-d1-test-"));
  try {
    mkdirSync(join(dir, "apps/backend"), { recursive: true });
    writeFileSync(
      join(dir, "apps/backend/wrangler.jsonc"),
      `{
      "d1_databases": [
        { "binding": "AGENT_AUDIT", "database_name": "shiba-audit", "database_id": "a426d79d-295d-4875-ae93-90b8679aa466", "migrations_dir": "migrations" },
      ],
    }`,
    );
    const calls: { cmd: string; args: string[]; env: NodeJS.ProcessEnv }[] = [];
    const result = applyRemoteD1Migrations({
      cwd: dir,
      runner: () =>
        JSON.stringify([{ name: "shiba-audit", uuid: "cccccccc-cccc-cccc-cccc-cccccccccccc" }]),
      applyRunner: (cmd, args, options) => calls.push({ cmd, args, env: options.env }),
      env: {},
    });
    assert.equal(result.databaseId, "cccccccc-cccc-cccc-cccc-cccccccccccc");
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0]!.args.slice(0, 5), ["exec", "wrangler", "d1", "migrations", "apply"]);
    assert.equal(calls[0]!.env.CI, "1");
    assert.equal(existsSync(result.config), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
