import test from "node:test";
import assert from "node:assert/strict";
import { WORKSPACE_PATH, approvalKey, normalizeDashboardOrigin, sensitiveSelector, senderUrlAllowed, validCommand, workspaceFrameUrl } from "../policy.js";

test("dashboard origin normalization requires loopback for http and exact origin form", () => {
  assert.deepEqual(normalizeDashboardOrigin("https://shiba.example.com/"), { ok: true, origin: "https://shiba.example.com" });
  assert.deepEqual(normalizeDashboardOrigin("http://localhost:8787/"), { ok: true, origin: "http://localhost:8787" });
  assert.equal(normalizeDashboardOrigin("http://evil.example/").ok, false);
  assert.equal(normalizeDashboardOrigin("https://shiba.example.com/path").ok, false);
});

test("external sender validation is exact-origin and rejects credentials", () => {
  assert.equal(senderUrlAllowed("https://shiba.example.com/app/thread", "https://shiba.example.com"), true);
  assert.equal(senderUrlAllowed("https://evil.example.com/app/thread", "https://shiba.example.com"), false);
  assert.equal(senderUrlAllowed("https://user:pass@shiba.example.com/app", "https://shiba.example.com"), false);
});

test("sensitive selectors are refused", () => {
  for (const selector of ["input[type=password]", "#otp", "input[autocomplete=cc-number]", "[name=card_number]", "#cvv"]) assert.equal(sensitiveSelector(selector), true);
  assert.equal(sensitiveSelector("button[data-testid=save]"), false);
});

test("command validation rejects malformed, expired-shaped, and sensitive commands", () => {
  const base = { version: 1, id: "a".repeat(32), createdAt: 1, expiresAt: 2, session: "thread-one", input: { action: "open", url: "https://example.com/" } };
  assert.ok(validCommand(base));
  assert.equal(validCommand({ ...base, id: "not-hex" }), null);
  assert.equal(validCommand({ ...base, input: { action: "click", selector: "input[type=password]" } }), null);
});

test("approval keys include dashboard origin and exact host", () => {
  assert.equal(approvalKey("https://a.example", "example.com:443"), "host:https://a.example:example.com:443");
});

test("the workspace frame is the configured origin on the threads route and nothing else", () => {
  assert.equal(WORKSPACE_PATH, "/threads/");
  assert.equal(workspaceFrameUrl("https://shiba.example.com"), "https://shiba.example.com/threads/");
  assert.equal(workspaceFrameUrl("http://localhost:8788/"), "http://localhost:8788/threads/");
  assert.equal(workspaceFrameUrl("http://evil.example"), null);
  assert.equal(workspaceFrameUrl("https://shiba.example.com/threads/"), null);
  assert.equal(workspaceFrameUrl(null), null);
});
