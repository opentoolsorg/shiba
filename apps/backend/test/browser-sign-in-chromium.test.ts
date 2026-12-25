import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer, { type Browser } from "@cloudflare/puppeteer";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { normalizeBrowserProfileState } from "../src/tools/browser-profiles.js";
import { captureBrowserRefs } from "../src/tools/browser-page.js";
import { submitBrowserLogin } from "../src/tools/browser-sign-in.js";
import { browserGuardrails, browserSite } from "../src/tools/browser-url.js";

const chrome = [
  process.env.SHIBA_TEST_CHROME,
  "/home/ubuntu/.local/bin/google-chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path): path is string => Boolean(path && existsSync(path)));
const chromiumTest = chrome ? test : test.skip;
let server: Server | undefined;
let port = 0;
let proc: ChildProcess | undefined;
let dir = "";
let browser: Browser | undefined;
let posts: { path: string; host: string; body: string }[] = [];
const form = (action: string, fields: string) =>
  `<html><body><form method="post" action="${action}">${fields}<button>Next</button></form></body></html>`;
const pages: Record<string, string> = {
  "/email": form("/email", `<input name="identifier" type="text">`),
  "/email-auto": form("/email", `<input name="email" type="email" autocomplete="username">`),
  "/password": form("/password", `<input name="shown" value="operator" readonly><input name="password" type="password">`),
  "/code": form("/code", `<input name="otp" autocomplete="one-time-code">`),
  "/one-page": form("/one-page", `<input name="email" type="email"><input name="password" type="password">`),
  "/newsletter": form("/subscribe", `<input name="email" type="email">`),
  "/sign-in": form("/sign-in", `<input name="email" type="email">`),
  "/evil-step": form("/evil-step", `<input name="username">`),
  "/evil-password": form("http://evil.example.org/steal", `<input name="password" type="password">`),
  "/home": "<html><body>Welcome</body></html>",
};
const next: Record<string, string> = { "/email": "/password", "/password": "/code", "/one-page": "/home", "/evil-step": "/evil-password" };

beforeAll(async () => {
  if (!chrome) return;
  const local = createServer((request, response) => {
    const path = request.url ?? "";
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      if (request.method === "POST") {
        posts.push({ path, host: request.headers.host ?? "", body });
        const to = path === "/code" ? (body.includes("otp=287082") ? "/home" : "/code") : (next[path] ?? "/home");
        response.writeHead(303, { location: to, "set-cookie": "sid=abc; Domain=example.test; Path=/" });
        return response.end();
      }
      response.setHeader("content-type", "text/html");
      if (path === "/cookies") return response.end(request.headers.cookie ?? "none");
      response.end(pages[path] ?? "missing");
    });
  });
  await new Promise<void>((resolve) => local.listen(0, "127.0.0.1", resolve));
  server = local;
  port = (local.address() as AddressInfo).port;
  dir = mkdtempSync(join(tmpdir(), "shiba-signin-"));
  const child = spawn(chrome, ["--headless", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--host-resolver-rules=MAP * 127.0.0.1", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  proc = child;
  const endpoint = await new Promise<string>((resolve, reject) => {
    let out = "";
    child.stderr.on("data", (chunk: Buffer) => {
      out += chunk;
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(out);
      if (match?.[1]) resolve(match[1]);
    });
    child.once("exit", () => reject(new Error(out)));
  });
  browser = await puppeteer.connect({ browserWSEndpoint: endpoint });
}, 60_000);
afterAll(async () => {
  await browser?.close().catch(() => undefined);
  proc?.kill();
  server?.close();
  if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});
beforeEach(() => { posts = []; });

const at = (host: string) => `http://${host}.example.test:${port}`;
async function signIn(path: string, code: string | null) {
  const page = await browser!.newPage();
  const origin = at("login");
  await page.goto(origin + path);
  const outcome = await submitBrowserLogin(page, { origin, username: "operator", password: "hunter-2", code });
  const url = new URL(page.url()).pathname;
  await page.close();
  return { outcome, url };
}

chromiumTest.each(["/email", "/email-auto"])("signs in when %s asks for the username, password and code one by one", async (path) => {
  expect(await signIn(path, "287082")).toEqual({ outcome: "signed-in", url: "/home" });
  expect(posts.map((post) => post.path)).toEqual(["/email", "/password", "/code"]);
  expect(posts[0]!.body).toContain("operator");
  expect(posts[0]!.body).not.toContain("hunter-2");
  expect(posts[1]!.body).toContain("hunter-2");
  expect(posts[2]!.body).not.toContain("hunter-2");
});
chromiumTest("reports a rejected code as not signed in, and sends it once", async () => {
  expect((await signIn("/email", "000000")).outcome).toBe("failed");
  expect(posts.filter((post) => post.path === "/code")).toHaveLength(1);
});
chromiumTest("without a saved code it says that a code is needed", async () => {
  expect(await signIn("/email", null)).toEqual({ outcome: "needs-code", url: "/code" });
});
chromiumTest("knows a sign-in page that asks only for the username, but not a newsletter form", async () => {
  const page = await browser!.newPage();
  const asks = async (path: string) => {
    await page.goto(at("login") + path);
    return (await captureBrowserRefs(page, 1)).asksForUsername;
  };
  expect(await asks("/email-auto")).toBe(true);
  expect(await asks("/sign-in")).toBe(true);
  expect(await asks("/newsletter")).toBe(false);
  await page.close();
});
chromiumTest("still signs in on a page with both fields", async () => {
  expect(await signIn("/one-page", null)).toEqual({ outcome: "signed-in", url: "/home" });
  expect(posts).toHaveLength(1);
});
chromiumTest("never fills a newsletter form or a password form that posts to another site", async () => {
  expect((await signIn("/newsletter", null)).outcome).toBe("failed");
  expect(posts).toEqual([]);
  expect((await signIn("/evil-step", null)).outcome).toBe("failed");
  expect(posts.map((post) => post.path)).toEqual(["/evil-step"]);
  expect(JSON.stringify(posts)).not.toContain("hunter-2");
});
chromiumTest("a restored sign-in also reaches a sibling host, and a host-only cookie does not", async () => {
  const context = await browser!.createBrowserContext();
  const page = await context.newPage();
  await page.goto(`${at("app")}/home`);
  await page.setCookie({ name: "sid", value: "abc", domain: ".example.test" }, { name: "own", value: "1", url: at("app") });
  const state = normalizeBrowserProfileState(at("app"), await page.cookies(at("app")));
  await context.close();
  const fresh = await browser!.createBrowserContext();
  const restored = await fresh.newPage();
  await restored.setCookie(...state!.cookies);
  const seen = async (host: string) => {
    await restored.goto(`${at(host)}/cookies`);
    return restored.evaluate(() => document.body.textContent ?? "");
  };
  expect((await seen("app")).split("; ").sort()).toEqual(["own=1", "sid=abc"]);
  expect(await seen("api")).toBe("sid=abc");
  await fresh.close();
});
test("allows the whole site of a page, but never a shared domain", () => {
  const hosts = (host: string) => browserGuardrails(host).allowedDomains.slice(0, 2);
  expect(hosts("app.example.com")).toEqual(["example.com", "*.example.com"]);
  expect(hosts("www.shop.co.uk")).toEqual(["shop.co.uk", "*.shop.co.uk"]);
  expect(hosts("www.gov.uk")).toEqual(["www.gov.uk", "*.www.gov.uk"]);
  expect(hosts("alice.github.io")).toEqual(["alice.github.io", "*.alice.github.io"]);
  expect(hosts("shop.myshopify.com")).toEqual(["shop.myshopify.com", "*.shop.myshopify.com"]);
  expect(browserGuardrails("github.io").allowedDomains).not.toContain("*.github.io");
  expect(browserGuardrails("8.8.8.8").allowedDomains[0]).toBe("8.8.8.8");
  expect(browserGuardrails("8.8.8.8").allowedDomains.some((host) => host.endsWith("8.8"))).toBe(true);
  expect(browserSite("accounts.google.com")).not.toBe(browserSite("app.example.com"));
  expect(browserSite("bob.github.io")).not.toBe(browserSite("alice.github.io"));
});
