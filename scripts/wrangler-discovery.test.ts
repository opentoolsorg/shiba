import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Workers Builds runs wrangler from the repo root: the deploy step needs both a
// `previews` block in the resolved config and root discovery of the backend
// config via .wrangler/deploy/config.json written by assemble-public.

test("every backend wrangler config declares a previews block", () => {
  for (const name of ["wrangler.jsonc", "wrangler.dogfood.jsonc", "wrangler.noroutes.tmp.jsonc"]) {
    const source = readFileSync(`apps/backend/${name}`, "utf8");
    assert.match(source, /"previews"\s*:\s*\{/, `${name} is missing a previews block`);
  }
});

test("assemble-public writes root wrangler discovery to the backend config", () => {
  const source = readFileSync("scripts/assemble-public.ts", "utf8");
  assert.match(source, /\.wrangler\/deploy\//);
  assert.match(source, /config\.json/);
  assert.match(source, /apps\/backend\/wrangler\.jsonc/);
});

// Share credentials occur in URL paths, where provider redaction is heuristic.
test("every Wrangler config keeps application logs without automatic invocation logs", () => {
  for (const path of [
    "apps/backend/wrangler.jsonc",
    "apps/backend/wrangler.dogfood.jsonc",
    "apps/backend/wrangler.noroutes.tmp.jsonc",
    "apps/installer/wrangler.jsonc",
  ]) {
    const source = readFileSync(path, "utf8");
    assert.match(source, /"observability"\s*:\s*\{\s*"redact_query_string"\s*:\s*true\s*,\s*"logs"\s*:\s*\{\s*"enabled"\s*:\s*true\s*,\s*"invocation_logs"\s*:\s*false\s*\}/, path);
  }
});
