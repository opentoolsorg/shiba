import { describe, expect, it } from "vitest";
import { verifySlackDestinationAuthority } from "../src/notifications/slack-destination.js";

const TOKEN = "xoxb-test-token";

function slackMock(routes: Record<string, (url: URL) => unknown>): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    const method = url.pathname.replace("/api/", "");
    const handler = routes[method];
    if (!handler) throw new Error("unexpected slack call: " + method);
    const body = handler(url);
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
}

const lookupHit = { ok: true, user: { id: "U123", deleted: false } };
const env = { SLACK_BOT_TOKEN: TOKEN };

describe("verifySlackDestinationAuthority", () => {
  it("passes when the email's slack user is a channel member", async () => {
    const fetchImpl = slackMock({
      "users.lookupByEmail": () => lookupHit,
      "conversations.members": () => ({ ok: true, members: ["U999", "U123"], response_metadata: { next_cursor: "" } }),
    });
    const verdict = await verifySlackDestinationAuthority(env, "owner@example.test", "C12345", fetchImpl);
    expect(verdict).toEqual({ ok: true, slackUserId: "U123" });
  });

  it("passes for an IM channel owned by the resolved user", async () => {
    const fetchImpl = slackMock({
      "users.lookupByEmail": () => lookupHit,
      "conversations.info": () => ({ ok: true, channel: { is_im: true, user: "U123" } }),
    });
    const verdict = await verifySlackDestinationAuthority(env, "owner@example.test", "D12345", fetchImpl);
    expect(verdict.ok).toBe(true);
  });

  it("refuses a non-member even though the email resolves", async () => {
    const fetchImpl = slackMock({
      "users.lookupByEmail": () => lookupHit,
      "conversations.members": () => ({ ok: true, members: ["U999"], response_metadata: { next_cursor: "" } }),
    });
    const verdict = await verifySlackDestinationAuthority(env, "owner@example.test", "C12345", fetchImpl);
    expect(verdict).toEqual({ ok: false, error: "slack_destination_not_member" });
  });

  it("refuses an IM channel owned by somebody else", async () => {
    const fetchImpl = slackMock({
      "users.lookupByEmail": () => lookupHit,
      "conversations.info": () => ({ ok: true, channel: { is_im: true, user: "U999" } }),
    });
    const verdict = await verifySlackDestinationAuthority(env, "owner@example.test", "D12345", fetchImpl);
    expect(verdict).toEqual({ ok: false, error: "slack_destination_not_member" });
  });

  it("fails closed when the email does not resolve to a slack user", async () => {
    const fetchImpl = slackMock({
      "users.lookupByEmail": () => ({ ok: false, error: "users_not_found" }),
    });
    const verdict = await verifySlackDestinationAuthority(env, "ghost@example.test", "C12345", fetchImpl);
    expect(verdict).toEqual({ ok: false, error: "slack_user_not_found" });
  });

  it("fails closed when the token is missing entirely", async () => {
    const fetchImpl = slackMock({});
    const verdict = await verifySlackDestinationAuthority({}, "owner@example.test", "C12345", fetchImpl);
    expect(verdict).toEqual({ ok: false, error: "slack_verification_unavailable" });
  });

  it("fails closed when scopes are missing (membership undecidable)", async () => {
    const fetchImpl = slackMock({
      "users.lookupByEmail": () => lookupHit,
      "conversations.members": () => ({ ok: false, error: "missing_scope" }),
    });
    const verdict = await verifySlackDestinationAuthority(env, "owner@example.test", "C12345", fetchImpl);
    expect(verdict).toEqual({ ok: false, error: "slack_verification_unavailable" });
  });

  it("fails closed for deleted slack users", async () => {
    const fetchImpl = slackMock({
      "users.lookupByEmail": () => ({ ok: true, user: { id: "U123", deleted: true } }),
    });
    const verdict = await verifySlackDestinationAuthority(env, "owner@example.test", "C12345", fetchImpl);
    expect(verdict.ok).toBe(false);
  });

  it("fails closed for non-email principals without any slack call", async () => {
    let called = false;
    const fetchImpl = ((async () => { called = true; return new Response("{}"); }) as unknown) as typeof fetch;
    const verdict = await verifySlackDestinationAuthority(env, "test", "C12345", fetchImpl);
    expect(verdict).toEqual({ ok: false, error: "slack_identity_not_email" });
    expect(called).toBe(false);
  });

  it("follows membership pagination until the user is found", async () => {
    let pages = 0;
    const fetchImpl = slackMock({
      "users.lookupByEmail": () => lookupHit,
      "conversations.members": (url) => {
        pages += 1;
        if (!url.searchParams.get("cursor")) {
          return { ok: true, members: ["U999"], response_metadata: { next_cursor: "page2" } };
        }
        return { ok: true, members: ["U123"], response_metadata: { next_cursor: "" } };
      },
    });
    const verdict = await verifySlackDestinationAuthority(env, "owner@example.test", "C12345", fetchImpl);
    expect(verdict.ok).toBe(true);
    expect(pages).toBe(2);
  });
});
