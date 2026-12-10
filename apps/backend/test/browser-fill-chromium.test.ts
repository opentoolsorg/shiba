import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _connectToCdpBrowser } from "@cloudflare/puppeteer/internal/cdp/BrowserConnector.js";
import { BrowserWebSocketTransport } from "@cloudflare/puppeteer/internal/common/BrowserWebSocketTransport.js";
import { afterAll, beforeAll, expect, test } from "vitest";
import {
  type BrowserSecretFillTarget,
  fillBrowserSecretTarget,
} from "../src/tools/browser-sign-in.js";

const chrome = [
  process.env.SHIBA_TEST_CHROME,
  "/home/ubuntu/.local/bin/google-chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path): path is string => Boolean(path && existsSync(path)));
const chromiumTest = chrome ? test : test.skip;

let server: Server | undefined;
let origin = "";
let chromeProcess: ChildProcess | undefined;
let profileDir: string | undefined;
let closeBrowser: (() => Promise<void>) | undefined;
let newPage: (() => Promise<import("@cloudflare/puppeteer").Page>) | undefined;

beforeAll(async () => {
  if (!chrome) return;
  server = createServer((_request, response) => {
    response.end(`<html><body>
      <input id=secret type=password placeholder=Password value=old-password>
      <input id=otp type=number placeholder="One-time password" value=111>
      <script>window.events=[];document.querySelector('#secret').addEventListener('keypress',(event)=>window.events.push([event.key,event.keyCode,event.charCode,event.which]));</script>
    </body></html>`);
  });
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server?.address() as AddressInfo).port}`;
  profileDir = mkdtempSync(join(tmpdir(), "shiba-chromium-"));
  chromeProcess = spawn(
    chrome,
    [
      "--headless",
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--remote-debugging-port=0",
      `--user-data-dir=${profileDir}`,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  const endpoint = await new Promise<string>((resolve, reject) => {
    let stderr = "";
    chromeProcess?.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(stderr);
      if (match?.[1]) resolve(match[1]);
    });
    chromeProcess?.once("error", reject);
    chromeProcess?.once("exit", () => reject(new Error(`Chromium exited early: ${stderr}`)));
  });
  const transport = await BrowserWebSocketTransport.create(endpoint, {}, () => undefined);
  const browser = await _connectToCdpBrowser(transport, endpoint, {}, () => undefined);
  closeBrowser = async () => {
    await browser.close().catch(() => undefined);
    const exited = new Promise<void>((resolve) => chromeProcess?.once("exit", () => resolve()));
    chromeProcess?.kill();
    await exited;
    if (profileDir) rmSync(profileDir, { recursive: true, force: true, maxRetries: 5 });
  };
  newPage = () => browser.newPage() as unknown as Promise<import("@cloudflare/puppeteer").Page>;
}, 60_000);

afterAll(async () => {
  await closeBrowser?.();
  if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
});

async function fillInPage(target: Omit<BrowserSecretFillTarget, "origin">, secret: string) {
  const page = await newPage?.();
  if (!page) throw new Error("browser unavailable");
  try {
    await page.goto(`${origin}/fixture`);
    return { page, filled: await fillBrowserSecretTarget(page, { ...target, origin }, secret) };
  } catch (error) {
    await page.close().catch(() => undefined);
    throw error;
  }
}

chromiumTest(
  "real Chromium fills numeric selection-rejecting OTP input with legacy key codes",
  async () => {
    const result = await fillInPage(
      {
        selector: "#otp",
        label: "One-time password",
        tag: "input",
        role: "input",
        sensitive: true,
        submitLike: false,
      },
      "928471",
    );
    expect(result.filled).toBe(true);
    expect(
      await result.page.evaluate(() => (document.querySelector("#otp") as HTMLInputElement).value),
    ).toBe("928471");
    await result.page.close();
  },
);

chromiumTest(
  "real Chromium replaces a pre-filled password and emits legacy key codes",
  async () => {
    const result = await fillInPage(
      {
        selector: "#secret",
        label: "Password",
        tag: "input",
        role: "textbox",
        sensitive: true,
        submitLike: false,
      },
      "9abc",
    );
    expect(result.filled).toBe(true);
    expect(
      await result.page.evaluate(
        () => (document.querySelector("#secret") as HTMLInputElement).value,
      ),
    ).toBe("9abc");
    expect(
      await result.page.evaluate(() => (window as unknown as { events: unknown[] }).events),
    ).toContainEqual(["9", 57, 57, 57]);
    await result.page.close();
  },
);
