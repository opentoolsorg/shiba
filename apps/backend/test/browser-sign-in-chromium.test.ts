import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer, { type Browser } from "@cloudflare/puppeteer";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { Env } from "../src/env.js";
import { normalizeBrowserProfileState } from "../src/tools/browser-profiles.js";
import { activeFieldSensitivity, captureBrowserRefs } from "../src/tools/browser-page.js";
import { BrowserSession } from "../src/tools/browser-session-do.js";
import type { BrowserCommand } from "../src/tools/browser-sessions.js";
import { submitBrowserLogin } from "../src/tools/browser-sign-in.js";
import { browserGuardrails, browserSite } from "../src/tools/browser-url.js";

/** The session asks the binding for a browser. Here its id is the address of a local Chrome. */
vi.mock("@cloudflare/puppeteer", async (original) => {
  const { default: real } = await original<typeof import("@cloudflare/puppeteer")>();
  return {
    default: {
      acquire: async (binding: { endpoint: string }) => ({ sessionId: binding.endpoint }),
      connect: (options: object, id?: string) => real.connect((id ? { browserWSEndpoint: id } : options) as never),
    },
  };
});

const chrome = [
  process.env.SHIBA_TEST_CHROME,
  "/home/ubuntu/.local/bin/google-chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path): path is string => Boolean(path && existsSync(path)));
const chromiumTest = chrome ? test : test.skip;
let server: Server | undefined;
let port = 0;
const started: { proc: ChildProcess; dir: string }[] = [];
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
  "/email-again": form("/email-again", `<input name="identifier" type="text">`),
  "/password-again": form("/password-again", `<input name="password" type="password">`),
  "/dialogs": `<title>Before</title><script>alert("load")</script><button style="width:200px;height:90px" onclick="alert('x');document.title=confirm('Sure?')?'yes':'no'">Ask</button>`,
  "/fields": `<form onsubmit="document.title='sent';return false">
    <input id="name"><input id="pw" type="password"><input id="code" autocomplete="one-time-code">
    <input id="flips" onfocus="this.type='password'"><label id="tag" for="pw">Key</label>
    <button id="go"><span id="inner">Go</span></button></form><a id="gift" href="#gift">Gift cards</a>`,
  "/stuck": `<button onclick="for(;;){}">Loop</button>`,
  "/dead-link": `<a href="http://dead.example.test:1/" style="display:block;width:200px;height:90px">Report</a>`,
  // Pages that need no person.
  "/badge": `<h1>Shop</h1><script>window.x = "grecaptcha.execute()";</script><div class="grecaptcha-badge"><iframe src="/recaptcha/api2/anchor?size=invisible"></iframe></div><footer>This site is protected by reCAPTCHA and the Google Privacy Policy.</footer>`,
  "/captcha-news": `<title>How a CAPTCHA works</title><main><h1>What is a CAPTCHA?</h1><p>Sites ask you to complete the CAPTCHA to prove that you are human.</p></main>`,
  "/captcha-article": `<article><h1>Human checks</h1><p>Verify you are human. That is what a page says.</p></article>`,
  "/gift-cards": `<h1>Shop</h1><input name="q" placeholder="Search gift cards">`,
  "/postcard": `<h1>Order</h1><input name="postcard_note" placeholder="Your note">`,
  "/drafts": `<h1>Mail</h1><label><input type="checkbox" name="discard_drafts"> Discard drafts</label>`,
  "/header-form": `<header><form><input name="user" autocomplete="username"><input name="pw" type="password"></form></header><main><h1>News</h1><p>Today.</p></main>`,
  "/hidden-frame": `<h1>Shop</h1><iframe src="/password-again" style="display:none"></iframe>`,
  // Pages that need a person.
  "/code-label": `<h1>One more step</h1><label>Verification code <input name="code"></label>`,
  "/code-token": `<input name="answer" autocomplete="one-time-code">`,
  "/code-otc": `<input name="otc" type="tel">`,
  "/code-otp": `<input name="user_otp">`,
  "/phone": `<h1>Sign in</h1><p>Approve the request on your phone.</p>`,
  "/framed": `<h1>Portal</h1><iframe src="/password-again" width="300" height="200"></iframe>`,
  "/waiting": `<title>Just a moment...</title><p>Enable JavaScript and cookies to continue</p>`,
  "/widget": `<h1>Shop</h1><iframe src="/recaptcha/api2/anchor?k=1" width="300" height="80"></iframe>`,
};
const next: Record<string, string> = { "/email": "/password", "/password": "/code", "/one-page": "/home", "/evil-step": "/evil-password", "/email-again": "/password-again", "/password-again": "/email-again?error=1" };

async function startChrome(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "shiba-signin-"));
  const child = spawn(chrome!, ["--headless", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--host-resolver-rules=MAP * 127.0.0.1", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  started.push({ proc: child, dir });
  return new Promise<string>((resolve, reject) => {
    let out = "";
    child.stderr.on("data", (chunk: Buffer) => {
      out += chunk;
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(out);
      if (match?.[1]) resolve(match[1]);
    });
    child.once("exit", () => reject(new Error(out)));
  });
}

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
      if (path === "/framed-elsewhere") return response.end(`<h1>Portal</h1><iframe src="http://login.other.test:${port}/widget" width="400" height="300"></iframe>`);
      response.end(pages[path.replace(/\?.*/, "")] ?? "missing");
    });
  });
  await new Promise<void>((resolve) => local.listen(0, "127.0.0.1", resolve));
  server = local;
  port = (local.address() as AddressInfo).port;
  browser = await puppeteer.connect({ browserWSEndpoint: await startChrome() });
}, 60_000);
afterAll(async () => {
  await browser?.close().catch(() => undefined);
  server?.close();
  for (const { proc, dir } of started) {
    if (proc.exitCode === null && proc.signalCode === null) {
      const exited = new Promise((resolve) => proc.once("exit", resolve));
      proc.kill();
      await exited;
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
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
chromiumTest("a wrong password is not a sign-in when the site goes back to the username page", async () => {
  expect((await signIn("/email-again", null)).outcome).toBe("failed");
  expect(posts.map((post) => post.path)).toEqual(["/email-again", "/password-again"]);
});
chromiumTest("asks for a person only when the page needs one", async () => {
  const { send, control, endpoint } = await openSession("/home");
  const own = await puppeteer.connect({ browserWSEndpoint: endpoint });
  const page = (await own.pages())[0]!;
  const asks = async (path: string) => {
    await page.goto(at("app") + path);
    const { snapshot } = (await send({ kind: "snapshot" })).body as { snapshot: { needsPerson?: string } };
    return snapshot.needsPerson ?? "nobody";
  };
  const expected = {
    nobody: ["/home", "/badge", "/captcha-news", "/captcha-article", "/gift-cards", "/postcard", "/drafts", "/header-form", "/hidden-frame", "/newsletter"],
    "sign-in": ["/one-page", "/password", "/code-label", "/code-token", "/code-otc", "/code-otp", "/phone", "/framed", "/sign-in"],
    "human check": ["/waiting", "/widget", "/framed-elsewhere"],
  };
  for (const [answer, paths] of Object.entries(expected))
    for (const path of paths) expect.soft([path, await asks(path)]).toEqual([path, answer]);
  await control({ action: "stop" });
});
chromiumTest("masks each field that asks for a person, and still masks the fields it masked before", async () => {
  const page = await browser!.newPage();
  for (const path of ["/code-label", "/code-token", "/code-otc", "/code-otp", "/password-again", "/gift-cards", "/postcard"]) {
    await page.goto(at("shop") + path);
    const { refs } = await captureBrowserRefs(page, 1);
    expect.soft([path, Object.values(refs.targets).find((target) => target.tag === "input")?.sensitive]).toEqual([path, true]);
    await page.focus("input");
    expect.soft([path, (await activeFieldSensitivity(page)).sensitive]).toEqual([path, true]);
  }
  await page.close();
});

async function openSession(path: string) {
  const table = new Map<string, unknown>();
  const storage = {
    get: async (key: string) => structuredClone(table.get(key)),
    put: async (key: string, value: unknown) => { table.set(key, structuredClone(value)); },
    delete: async (key: string) => table.delete(key),
    setAlarm: async () => {},
  };
  const endpoint = await startChrome();
  const session = new BrowserSession({ storage } as never, { BROWSER: { endpoint } } as unknown as Env);
  const send = async (command: BrowserCommand) => {
    const response = await session.fetch(new Request("https://browser-session.internal/command", { method: "POST", body: JSON.stringify(command) }));
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  };
  const control = (control: Extract<BrowserCommand, { kind: "control" }>["control"]) => send({ kind: "control", actor: "me", runId: "run", control });
  expect((await send({ kind: "open", runId: "run", url: at("app") + path, profile: { orgId: "org", employeeId: "employee" } })).status).toBe(200);
  return { send, control, endpoint };
}
chromiumTest("a page dialog does not block the browser", async () => {
  const { send, control } = await openSession("/dialogs");
  const clicked = await send({ kind: "click", selector: "button" });
  expect(clicked).toMatchObject({ status: 200, body: { snapshot: { title: "no" } } });
  expect((await control({ action: "stop" })).body).toMatchObject({ state: "closed" });
});
chromiumTest("checks the real element behind a selector, also after an approval", async () => {
  const { send, control, endpoint } = await openSession("/fields");
  const own = await puppeteer.connect({ browserWSEndpoint: endpoint });
  const page = (await own.pages())[0]!;
  const values = () => page.evaluate(() => Array.from(document.querySelectorAll("input"), (field) => field.value));
  const credential = { status: 409, body: { error: "Credential fields require saved sign-in or direct human takeover." } };
  for (const selector of ["#pw", "#code", "#flips"])
    expect.soft([selector, await send({ kind: "type", selector, text: "hunter-2", approved: true })]).toEqual([selector, credential]);
  for (const selector of ["#pw", "#code"])
    expect.soft([selector, await send({ kind: "click", selector, approved: true })]).toEqual([selector, credential]);
  expect.soft((await send({ kind: "type", selector: "#tag", text: "hunter-2", approved: true })).status).toBe(409);
  expect(await values()).toEqual(["", "", "", ""]);

  expect((await send({ kind: "type", selector: "#name", text: "Ada", approved: true })).status).toBe(200);
  expect(await values()).toEqual(["Ada", "", "", ""]);
  expect((await send({ kind: "click", selector: "#gift" })).status).toBe(200);
  for (const selector of ["#go", "#inner"])
    expect.soft((await send({ kind: "click", selector })).body.error).toMatch(/require human approval/);
  expect(await page.title()).not.toBe("sent");
  expect((await send({ kind: "click", selector: "#go", approved: true })).status).toBe(200);
  expect(await page.title()).toBe("sent");
  await control({ action: "stop" });
});
chromiumTest("Stop closes the browser while a page holds a command", async () => {
  const { send, control } = await openSession("/stuck");
  const stuck = send({ kind: "click", selector: "button" });
  // The page answers nothing once the loop runs, so the next command waits behind it.
  const waiting = send({ kind: "read" });
  expect(await Promise.race([stuck, waiting, new Promise((resolve) => setTimeout(resolve, 1500, "held"))])).toBe("held");
  const before = Date.now();
  expect((await control({ action: "stop" })).body).toMatchObject({ state: "closed" });
  expect((await stuck).status).toBe(409);
  expect((await waiting).status).toBe(409);
  expect(Date.now() - before).toBeLessThan(10_000);
  expect((await send({ kind: "frame", actor: "me" })).body).toEqual({ state: "closed" });
});
chromiumTest("a link to a dead host still gives the person a picture and Hand back", async () => {
  const { send, control } = await openSession("/dead-link");
  await control({ action: "takeover" });
  await control({ action: "input", input: { kind: "click", x: 50, y: 50 } });
  await vi.waitFor(async () => {
    const { status, body } = await send({ kind: "frame", actor: "me" });
    expect({ status, ...body, image: Boolean(body.image) }).toEqual({ status: 200, state: "paused", controlling: true, url: "", image: true, width: 800, height: 600 });
  }, 10_000);
  expect((await control({ action: "handback" })).body).toEqual({ state: "live" }, 15_000);
  await control({ action: "stop" }, 15_000);
}, 15_000);
chromiumTest("knows a sign-in page that asks only for the username, but not a newsletter form", async () => {
  const page = await browser!.newPage();
  const asks = async (path: string) => {
    await page.goto(at("login") + path);
    return (await captureBrowserRefs(page, 1)).person.signIn;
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
