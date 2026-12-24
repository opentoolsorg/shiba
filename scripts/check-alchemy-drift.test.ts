import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

function check(edit: (source: string) => string) {
  const dir = mkdtempSync(join(tmpdir(), "alchemy-drift-"));
  try {
    const file = join(dir, "alchemy.run.ts");
    const source = readFileSync("alchemy.run.ts", "utf8");
    const edited = edit(source);
    assert.notEqual(edited, source, "the edit must change the file");
    writeFileSync(file, edited);
    return spawnSync("node", ["scripts/check-alchemy-drift.ts", `--alchemy=${file}`], { encoding: "utf8" }).stderr;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the committed stack mirrors wrangler.jsonc", () => {
  const result = spawnSync("node", ["scripts/check-alchemy-drift.ts"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

test("a queue with no Alchemy consumer is drift", () => {
  const stderr = check((source) => source.replace("queueId: ingest.queueId", "queueId: other.queueId"));
  assert.match(stderr, /queue "shiba-ingest": wrangler\.jsonc has a consumer but alchemy\.run\.ts has none/);
});

test("a different consumer limit is drift", () => {
  const stderr = check((source) => source.replace("retryDelay: 120", "retryDelay: 5"));
  assert.match(stderr, /queue "shiba-ingest": retry_delay is 120 in wrangler\.jsonc but 5 in alchemy\.run\.ts/);
});
