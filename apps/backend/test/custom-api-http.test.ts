import { describe, expect, it, vi } from "vitest";
import type { CustomApiAuthConfig, CustomApiAuthScheme } from "@shiba/shared";
import { buildCustomApiRequest, CustomApiRequestError, sendCustomApiRequest, validateCustomApiBaseUrl } from "../src/custom-api-http.js";

const target = (authScheme: CustomApiAuthScheme, authConfig: CustomApiAuthConfig = {}) => ({ baseUrl: "https://api.example.com/v1", authScheme, authConfig });

function recordingFetch(response: () => Response = () => Response.json({ ok: true })) {
  return vi.fn<typeof fetch>(async () => response());
}

async function sent(scheme: CustomApiAuthScheme, config: CustomApiAuthConfig, secret: string | null, body?: unknown) {
  const api = target(scheme, config);
  const built = buildCustomApiRequest(api, { method: body === undefined ? "GET" : "POST", pathTemplate: "/items" },
    body === undefined ? { q: "a b" } : { body });
  const fetchImpl = recordingFetch();
  await sendCustomApiRequest(api, built, secret, fetchImpl);
  const [url, init] = fetchImpl.mock.calls[0]!;
  return { built, url: String(url), headers: new Headers(init?.headers), init };
}

async function expectedHmac(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

describe("custom API auth schemes", () => {
  it("adds a bearer token in the Worker, never in the preview", async () => {
    const { built, headers, init } = await sent("bearer", {}, "tok_secret");
    expect(headers.get("authorization")).toBe("Bearer tok_secret");
    expect(JSON.stringify(built.preview)).not.toContain("tok_secret");
    expect(init?.redirect).toBe("manual");
  });

  it("adds an API key in the chosen header", async () => {
    const { headers } = await sent("api_key_header", { headerName: "X-Shop-Key" }, "key_123");
    expect(headers.get("x-shop-key")).toBe("key_123");
  });

  it("adds an API key as the chosen query parameter, keeping it out of the preview", async () => {
    const { built, url } = await sent("api_key_query", { queryName: "token" }, "key_456");
    expect(new URL(url).searchParams.get("token")).toBe("key_456");
    expect(new URL(url).searchParams.get("q")).toBe("a b");
    expect(built.preview.url).toBe("https://api.example.com/v1/items?q=a+b");
  });

  it("refuses an argument that would set the API key query parameter", () => {
    expect(() => buildCustomApiRequest(target("api_key_query", { queryName: "token" }), { method: "GET", pathTemplate: "/items" }, { token: "mine" }))
      .toThrow(CustomApiRequestError);
  });

  it("sends basic auth from the saved user name and password", async () => {
    const { headers } = await sent("basic", { username: "shop" }, "p@ss");
    expect(headers.get("authorization")).toBe(`Basic ${btoa("shop:p@ss")}`);
  });

  it("signs the exact JSON body with HMAC-SHA256", async () => {
    const { headers, init } = await sent("hmac_body", { signatureHeader: "X-Hub-Signature" }, "hook_secret", { sku: "A1" });
    expect(init?.body).toBe('{"sku":"A1"}');
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("x-hub-signature")).toBe(await expectedHmac("hook_secret", '{"sku":"A1"}'));
  });

  it("sends nothing when the credential is missing", async () => {
    const api = target("bearer");
    const fetchImpl = recordingFetch();
    await expect(sendCustomApiRequest(api, buildCustomApiRequest(api, { method: "GET", pathTemplate: "/items" }, {}), null, fetchImpl))
      .rejects.toMatchObject({ code: "credential_missing" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("custom API outbound guard", () => {
  it.each([
    "http://api.example.com",
    "https://127.0.0.1",
    "https://10.0.0.8/v1",
    "https://169.254.169.254/latest",
    "https://[::1]/",
    "https://localhost/v1",
    "https://user:pw@api.example.com",
    "https://api.example.com:22",
  ])("refuses the base URL %s", (url) => {
    expect(() => validateCustomApiBaseUrl(url)).toThrow();
  });

  it("keeps path arguments inside the registered base path", () => {
    const api = target("none");
    const built = buildCustomApiRequest(api, { method: "GET", pathTemplate: "/items/{id}" }, { id: "a b?x=1#y" });
    expect(built.url.href).toBe("https://api.example.com/v1/items/a%20b%3Fx%3D1%23y");
    expect(() => buildCustomApiRequest(api, { method: "GET", pathTemplate: "/items/{id}" }, { id: "../../admin" }))
      .toThrow(expect.objectContaining({ code: "destination_not_allowed" }));
    expect(() => buildCustomApiRequest(api, { method: "GET", pathTemplate: "/items/{id}" }, { id: ".." })).toThrow(CustomApiRequestError);
  });

  it("refuses a redirect instead of following it", async () => {
    const api = target("bearer");
    const fetchImpl = recordingFetch(() => new Response(null, { status: 302, headers: { location: "https://169.254.169.254/" } }));
    await expect(sendCustomApiRequest(api, buildCustomApiRequest(api, { method: "GET", pathTemplate: "/items" }, {}), "tok", fetchImpl))
      .rejects.toMatchObject({ code: "redirect_rejected" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("caps the response body at 64 KB", async () => {
    const api = target("none");
    const fetchImpl = recordingFetch(() => new Response("x".repeat(70 * 1024), { headers: { "content-type": "text/plain" } }));
    const result = await sendCustomApiRequest(api, buildCustomApiRequest(api, { method: "GET", pathTemplate: "/items" }, {}), null, fetchImpl);
    expect(result).toMatchObject({ status: 200, contentType: "text/plain", truncated: true });
    expect(result.body).toHaveLength(64 * 1024);
  });

  it("reports a timeout from the request's abort signal", async () => {
    const api = target("none");
    const fetchImpl = vi.fn<typeof fetch>(async (_url, init) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      throw new DOMException("The operation timed out.", "TimeoutError");
    });
    await expect(sendCustomApiRequest(api, buildCustomApiRequest(api, { method: "GET", pathTemplate: "/items" }, {}), null, fetchImpl))
      .rejects.toMatchObject({ code: "timeout" });
  });
});
