import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import {
  listNotificationEndpoints,
  registerNotificationEndpoint,
  revokeNotificationEndpoint,
} from "../src/notifications/channel-fanout.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

describe("notification endpoint storage", () => {
  it("encrypts endpoint material and returns only redacted previews", async () => {
    const db = customAgentD1();
    const env = { AGENT_AUDIT: db.database, MODEL_CREDENTIAL_KEY: "ab".repeat(32) } as Env;
    const endpoint = "https://push.example.test/subscriptions/secret-endpoint-material";
    const registered = await registerNotificationEndpoint(env, "owner@example.test", {
      channel: "webpush",
      endpoint,
      keys: { auth: "auth-secret-material", p256dh: "p256dh-secret-material" },
    });
    expect(registered.endpoint).not.toContain("secret-endpoint-material");
    expect(registered.endpoint.startsWith("…")).toBe(true);
    const listed = await listNotificationEndpoints(env, "owner@example.test");
    expect(listed).toHaveLength(1);
    expect(JSON.stringify(listed)).not.toContain("secret-endpoint-material");
    expect(JSON.stringify(listed)).not.toContain("auth-secret-material");
    const raw = db.sqlite
      .prepare("SELECT endpoint_cipher,keys_cipher FROM notification_endpoints WHERE endpoint_id=?")
      .get(registered.endpointId) as { endpoint_cipher: string; keys_cipher: string };
    expect(raw.endpoint_cipher).not.toContain(endpoint);
    expect(raw.keys_cipher).not.toContain("auth-secret-material");
    expect(await revokeNotificationEndpoint(env, "owner@example.test", registered.endpointId)).toBe(
      true,
    );
    expect(await listNotificationEndpoints(env, "owner@example.test")).toEqual([]);
  });
});
