import { sameSitePath } from "@shiba/shared";
import { describe, expect, it, vi } from "vitest";
import { handleBetterAuth } from "../src/better-auth.js";
import type { Env } from "../src/env.js";
import { handleIntegrationProviderRoutes } from "../src/integrations-provider-routes.js";
import type { ConnectorProvider } from "../src/ports/connector/provider.js";

vi.mock("../src/gmail-routes.js", () => ({ gmailOwner: async () => "alice" }));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: async () => true,
}));

const SITE = "https://shiba.example.test";

const BYPASSES = [
  "//evil.example",
  "///evil.example",
  "/\\evil.example",
  "\\evil.example",
  "\\/evil.example",
  "/\\/evil.example",
  "/%2fevil.example",
  "/%2F%2Fevil.example",
  "/%5cevil.example",
  "/%5C/evil.example",
  "/%252f%252fevil.example",
  "/\t/evil.example",
  "/\n/evil.example",
  "/app/\u0000",
  "https://evil.example/app/",
  "https:evil.example",
  "https:/evil.example",
  "http://shiba.example.test/app/",
  "https://shiba.example.test.evil.example/app/",
  "https://shiba.example.test@evil.example/app/",
  "https://user:secret@shiba.example.test/app/",
  "http://localhost:5173/app/",
  "javascript:alert(1)",
  "JavaScript:alert(document.domain)",
  " javascript:alert(1)",
  "java\tscript:alert(1)",
  "data:text/html,<script>alert(1)</script>",
  "evil.example",
  "app/",
  "",
];

describe("sameSitePath", () => {
  it.each([
    ["/app/", "/app/"],
    ["/oauth/authorize?response_type=code&redirect_uri=https%3A%2F%2Fclient.example%2Fcb", "/oauth/authorize?response_type=code&redirect_uri=https%3A%2F%2Fclient.example%2Fcb"],
    ["/app/?email_verified=1#top", "/app/?email_verified=1#top"],
    ["/app/../settings/", "/settings/"],
    [`${SITE}/auth/reset`, "/auth/reset"],
    [`${SITE}/app/?view=work#run`, "/app/?view=work#run"],
  ])("keeps %s on the site as %s", (target, path) => {
    expect(sameSitePath(target, SITE)).toBe(path);
  });

  it.each(BYPASSES)("refuses %j", (target) => {
    expect(sameSitePath(target, SITE)).toBeNull();
  });

  it("refuses non-strings, oversized targets and an opaque origin", () => {
    expect(sameSitePath(undefined, SITE)).toBeNull();
    expect(sameSitePath(["/app/"], SITE)).toBeNull();
    expect(sameSitePath(`/${"a".repeat(2048)}`, SITE)).toBeNull();
    expect(sameSitePath("/app/", "javascript:alert(1)")).toBeNull();
    expect(sameSitePath("/app/", "not a url")).toBeNull();
  });
});

describe("Better Auth return targets", () => {
  const prepare = vi.fn(() => { throw new Error("A refused redirect must not reach auth storage."); });
  const env = { AGENT_AUDIT: { prepare }, BETTER_AUTH_SECRET: "s".repeat(32), BETTER_AUTH_URL: SITE } as unknown as Env;
  const post = (path: string, body: string, type = "application/json") => new Request(`${SITE}/api/auth/${path}`, {
    method: "POST", headers: { origin: SITE, "content-type": type }, body,
  });

  it.each(BYPASSES.filter(Boolean).flatMap((target) => ["callbackURL", "errorCallbackURL", "newUserCallbackURL"].map((key) => [key, target])))(
    "refuses social sign-in %s %j before Better Auth runs",
    async (key, target) => {
      const response = await handleBetterAuth(post("sign-in/social", JSON.stringify({ provider: "google", callbackURL: "/app/", [key]: target })), env);
      expect(response?.status).toBe(403);
      expect(await response?.json()).toMatchObject({ code: "INVALID_REDIRECT_TARGET" });
      expect(prepare).not.toHaveBeenCalled();
    },
  );

  it("refuses a cross-site reset redirect, a form-encoded callback and a query callback", async () => {
    const reset = await handleBetterAuth(post("request-password-reset", JSON.stringify({ email: "owner@example.test", redirectTo: "https://evil.example/auth/reset" })), env);
    const form = await handleBetterAuth(post("sign-in/social", new URLSearchParams({ provider: "google", callbackURL: "/\\evil.example" }).toString(), "application/x-www-form-urlencoded"), env);
    const query = await handleBetterAuth(new Request(`${SITE}/api/auth/verify-email?token=t&callbackURL=${encodeURIComponent("//evil.example")}`), env);
    expect([reset?.status, form?.status, query?.status]).toEqual([403, 403, 403]);
    expect(prepare).not.toHaveBeenCalled();
  });
});

describe("integration provider connect", () => {
  it("builds the provider callback on the request origin, never a caller-supplied one", async () => {
    const beginConnect = vi.fn(async () => ({ ok: true as const, provider: "composio", redirectUrl: "https://connect.example/consent", connectionId: "c1", authorizationFingerprint: "f1" }));
    const provider = { id: "composio", adapterId: "composio", capabilities: { configured: true }, beginConnect } as unknown as ConnectorProvider;
    const response = await handleIntegrationProviderRoutes(new Request(`${SITE}/api/integrations/provider/connect`, {
      method: "POST", headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({ providerKey: "notion", callbackOrigin: "https://evil.example" }),
    }), {} as Env, provider);
    expect(response?.status).toBe(200);
    expect(beginConnect).toHaveBeenCalledWith(expect.objectContaining({ callbackOrigin: SITE }));
  });
});
