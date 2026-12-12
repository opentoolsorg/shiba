import { describe, expect, it } from "vitest";
import { ChatGptAuth } from "../src/chatgpt-auth-do.js";

function stub(env: Record<string, unknown>): ChatGptAuth {
  const ctx = { id: { name: "user-a" }, storage: { get: async () => undefined, put: async () => {}, delete: async () => {} } };
  return new ChatGptAuth(ctx as never, env as never);
}

describe("ChatGPT sign-in storage readiness", () => {
  it.each([
    ["/begin", undefined],
    ["/complete", JSON.stringify({ callbackUrl: "http://127.0.0.1:1/auth/callback?state=s&code=c" })],
  ])("%s names the missing MODEL_CREDENTIAL_KEY instead of a generic failure", async (path, body) => {
    const response = await stub({}).fetch(new Request(`https://do${path}`, { method: "POST", ...(body ? { body } : {}) }));
    expect(response.status).toBe(503);
    expect(((await response.json()) as { error: string }).error).toContain("MODEL_CREDENTIAL_KEY");
  });

  it("keeps status readable as not connected without the key", async () => {
    const response = await stub({}).fetch(new Request("https://do/status"));
    expect(await response.json()).toEqual({ connected: false });
  });
});
