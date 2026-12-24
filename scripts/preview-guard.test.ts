import assert from "node:assert/strict";
import { test } from "node:test";
import { validateContext } from "./preview-guard.ts";

const account = "a".repeat(32), head = "b".repeat(40), stage = "pr-277";
const context = () => ({ stage, account, expectedAccount: account, head, checkout: head,
  repository: "owner/repo", operation: "deploy", pr: { number: 277, state: "OPEN", labels: [{ name: "preview:deploy" }], headRefOid: head, headRepository: { nameWithOwner: "owner/repo" } } });

test("any positive PR number has an isolated stage and exact open head", () => {
  for (const number of [1, 188, 277, 99999]) {
    const c = context(); c.stage = `pr-${number}`; c.pr.number = number;
    validateContext(c);
  }
});
for (const [name, mutate] of [
  ["unknown account", (c) => { c.account = "c".repeat(32); }],
  ["missing account allowlist", (c) => { delete c.expectedAccount; }],
  ["live stage", (c) => { c.stage = "live"; }],
  ["dogfood stage", (c) => { c.stage = "dogfood"; }],
  ["different PR stage", (c) => { c.stage = "pr-188"; }],
  ["malformed stage", (c) => { c.stage = "pr-277;rm"; }],
  ["fork", (c) => { c.pr.headRepository.nameWithOwner = "fork/repo"; }],
  ["removed opt-in label", (c) => { c.pr.labels = []; }],
  ["closed PR deployment", (c) => { c.pr.state = "CLOSED"; }],
  ["changed PR head", (c) => { c.pr.headRefOid = "c".repeat(40); }],
  ["wrong checkout", (c) => { c.checkout = "c".repeat(40); }],
]) test(`context refuses ${name}`, () => { const c = context(); mutate(c); assert.throws(() => validateContext(c)); });

test("teardown requires closed same-repo PR, not checkout of its untrusted head", () => {
  const c = context(); c.operation = "destroy"; c.pr.state = "CLOSED"; c.checkout = "default-branch";
  validateContext(c);
  c.pr.state = "MERGED"; validateContext(c);
  c.pr.state = "OPEN"; assert.throws(() => validateContext(c));
});
