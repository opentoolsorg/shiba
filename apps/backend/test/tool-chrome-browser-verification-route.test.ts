import { describe, expect, it } from "vitest";
import { handleChromeBrowserBridge } from "../src/tools/chrome-browser-routes.js";
import type { Env } from "../src/env.js";

describe("Chrome browser verification command seam", () => {
  it("is absent without the loopback stand-in verification mode", async () => {
    const response = await handleChromeBrowserBridge(new Request("http://127.0.0.1/api/chrome-browser/verify-command", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://127.0.0.1" },
      body: JSON.stringify({ input: { action: "read" } }),
    }), {} as Env);
    expect(response?.status).toBe(404);
  });
});
