import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { automaticSlackApprover, automaticSlackContentHash, renderAutomaticSlackReport } from "../src/founder/founder-automatic-slack-store.js";
import type { WorkspaceNativeMember } from "../src/workspace-native-authority.js";

describe("shared rules of the automatic Slack reports", () => {
  it.each([
    ["a listed admin", "admin", "admin@example.test", true],
    ["a listed owner", "owner", "admin@example.test", true],
    ["a listed member", "member", "admin@example.test", false],
    ["an admin when the list is empty", "admin", "", false],
    ["an admin when the list names another person", "admin", "other@example.test", false],
  ])("decides whether %s can approve", (_name, role, approvers, allowed) => {
    expect(automaticSlackApprover({ DASHBOARD_APPROVERS: approvers } as Env, { userId: "admin@example.test", role } as WorkspaceNativeMember)).toBe(allowed);
  });

  it("escapes Slack control text", () => {
    expect(renderAutomaticSlackReport("<!channel> & details")).toContain("&lt;!channel&gt; &amp; details");
  });

  it.each([["an empty report", " "], ["a hidden control byte", "a\u0000b"], ["a secret", `key sk_live_${"a".repeat(40)}`]])("refuses %s", (_name, text) => {
    expect(() => renderAutomaticSlackReport(text)).toThrow("automatic_slack_content_unreviewable");
  });

  it("hashes the exact UTF-8 bytes that Slack receives", async () => {
    expect(await automaticSlackContentHash("狗🐕")).toBe(createHash("sha256").update("狗🐕").digest("hex"));
  });
});
