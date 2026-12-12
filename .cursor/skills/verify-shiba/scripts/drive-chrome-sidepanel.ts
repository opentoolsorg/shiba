#!/usr/bin/env node
import { chromium } from "playwright";
import { createServer } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildExtensions } from "../../../../scripts/build-extensions.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const verifyDir = process.env.VERIFY_DIR || join(root, ".verify");
const outDir = join(verifyDir, "chrome-sidepanel");
const profileDir = join(verifyDir, "chrome-sidepanel-profile");
const port = existsSync(join(verifyDir, "port")) ? readFileSync(join(verifyDir, "port"), "utf8").trim() : process.env.PORT || "8788";
const base = `http://127.0.0.1:${port}`;
const extensionDir = join(root, "extensions/chrome-sidepanel-browser");
buildExtensions();
const manifest = JSON.parse(readFileSync(join(extensionDir, "manifest.json"), "utf8"));
const extensionId = createHash("sha256").update(Buffer.from(manifest.key, "base64")).digest("hex").slice(0, 32).split("").map((c) => "abcdefghijklmnop"[parseInt(c, 16)]).join("");
const executablePath = process.env.VERIFY_BROWSER_EXECUTABLE_PATH || undefined;
mkdirSync(outDir, { recursive: true });
rmSync(profileDir, { recursive: true, force: true });

const evidence = { feature: "chrome-sidepanel-real-browser", base, extensionId, executablePath: executablePath || "playwright-chromium", checks: [], screenshots: [], limitations: [], workspace: null as { url: string; text: string } | null };
function check(name, detail = true) {
  evidence.checks.push({ name, passed: detail === true, detail });
  if (detail !== true) throw new Error(`${name}: ${detail}`);
}
async function shot(page, name) {
  const path = join(outDir, `${name}.png`);
  await page.screenshot({ path, fullPage: true });
  evidence.screenshots.push(path);
}
function writeEvidence() {
  writeFileSync(join(outDir, "evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`);
}

const fixture = createServer((req, res) => {
  if (req.url === "/typed") {
    res.writeHead(200, { "content-type": "text/html" });
    res.end("<!doctype html><title>Typed fixture</title><h1>typed destination</h1>");
    return;
  }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(`<!doctype html><title>Shiba fixture</title><main><h1>Shiba browser fixture</h1><button id="increase" onclick="document.getElementById('count').textContent=String(Number(document.getElementById('count').textContent)+1)">Increase counter</button><output id="count">0</output><input id="ordinary" aria-label="Ordinary field"><input type="password" aria-label="Secret password"></main>`);
});
await new Promise((resolveListen) => fixture.listen(0, "127.0.0.1", resolveListen));
const fixturePort = fixture.address().port;
const fixtureOrigin = `http://127.0.0.1:${fixturePort}`;
let context;
try {
  const launchArgs = [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`];
  context = await chromium.launchPersistentContext(profileDir, {
    headless: process.env.VERIFY_HEADLESS !== "0",
    ...(executablePath ? { executablePath } : {}),
    args: launchArgs,
    recordHar: { path: join(outDir, "session.har") },
  });
  await context.tracing.start({ screenshots: true, snapshots: true });
  const authFile = join(verifyDir, "chrome-sidepanel-operator.json");
  const operator = existsSync(authFile)
    ? JSON.parse(readFileSync(authFile, "utf8"))
    : { name: "Chrome verification fixture", email: `chrome-fixture-${randomUUID()}@example.test`, password: `fixture-${randomUUID()}` };
  const dashboard = context.pages()[0] ?? await context.newPage();
  dashboard.setDefaultTimeout(30_000);
  await dashboard.goto(`${base}/app/`, { waitUntil: "domcontentloaded" });
  const authResult = await dashboard.evaluate(async ({ base: authBase, operator: account }) => {
    const post = async (path, body) => {
      const response = await fetch(`${authBase}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      return { status: response.status, text: await response.text() };
    };
    const signup = await post("/api/auth/sign-up/email", account);
    if (signup.status < 300) return { ok: true, mode: "sign-up", signup };
    const signin = await post("/api/auth/sign-in/email", { email: account.email, password: account.password });
    return { ok: signin.status < 300, mode: "sign-in", signup, signin };
  }, { base, operator });
  check("disposable better-auth operator authenticated in the real dashboard", authResult.ok ? true : JSON.stringify(authResult).slice(0, 500));
  writeFileSync(authFile, JSON.stringify(operator), { mode: 0o600 });
  const whoami = await dashboard.evaluate(async (authBase) => {
    const response = await fetch(`${authBase}/api/whoami`, { cache: "no-store" });
    return { status: response.status, text: await response.text() };
  }, base);
  check("dashboard API accepts the authenticated operator", whoami.status === 200 ? true : `${whoami.status} ${whoami.text}`);
  await dashboard.reload({ waitUntil: "domcontentloaded" });
  await dashboard.waitForTimeout(1_500);
  await shot(dashboard, "01-authenticated-dashboard");
  const chromeApi = await dashboard.evaluate(() => Boolean(globalThis.chrome?.runtime?.sendMessage));
  check("dashboard sees externally connectable Chrome runtime", chromeApi ? true : "chrome.runtime.sendMessage unavailable");

  const workspacePanel = await context.newPage();
  // Configured through the panel's own address field, before any storage write from this harness.
  await workspacePanel.setViewportSize({ width: 460, height: 900 });
  await workspacePanel.goto(`chrome-extension://${extensionId}/panel.html`);
  await workspacePanel.locator("#origin").fill(base);
  await workspacePanel.getByRole("button", { name: "Use this address" }).click();
  await workspacePanel.getByRole("button", { name: "Confirm address" }).click();
  const workspaceFrame = await (async () => {
    const deadline = Date.now() + 30_000;
    for (;;) {
      const frame = workspacePanel.frames().find((candidate) => candidate.url().startsWith(`${base}/threads/`));
      if (frame) return frame;
      if (Date.now() > deadline) return null;
      await workspacePanel.waitForTimeout(100);
    }
  })();
  check("side panel frames the dashboard on its own threads route", workspaceFrame ? true : workspacePanel.frames().map((frame) => frame.url()).join(", "));
  if (workspaceFrame) {
    const session = await workspaceFrame.evaluate(async () => {
      const response = await fetch("/api/whoami", { cache: "no-store" });
      return { status: response.status, body: (await response.text()).slice(0, 200) };
    });
    check("workspace frame carries the browser's signed-in session", session.status === 200 ? true : JSON.stringify(session));
    const shell = await (async () => {
      const deadline = Date.now() + 30_000;
      for (;;) {
        const rendered = await workspaceFrame.evaluate(() => ({
          rail: document.querySelector('nav[aria-label="Workspace areas"]') !== null,
          text: (document.body?.textContent ?? "").slice(0, 400),
        })).catch(() => null);
        if (rendered?.rail) return rendered;
        if (Date.now() > deadline) return rendered;
        await workspacePanel.waitForTimeout(250);
      }
    })();
    check("workspace frame renders the dashboard's own navigation rail", shell?.rail === true ? true : JSON.stringify(shell).slice(0, 300));
    check("workspace frame is not a sign-in form", /sign in|sign-in required/i.test(shell?.text ?? "") ? shell?.text.slice(0, 300) : Boolean(shell?.text?.trim()));
    evidence.workspace = { url: workspaceFrame.url(), text: shell?.text ?? "" };
  }
  await shot(workspacePanel, "05-workspace-panel");
  const invalidAddresses = await workspacePanel.evaluate(async (origin) => {
    const results = [];
    for (const invalid of [`${origin}/threads/`, `${origin}?next=1`, "https://user@shiba.example.test", "http://shiba.example.test"]) {
      const result = await chrome.runtime.sendMessage({ type: "shiba.panel.configure", origin: invalid });
      const stored = await chrome.storage.local.get("dashboardOrigin");
      const state = await chrome.runtime.sendMessage({ type: "shiba.panel.state" });
      results.push(result?.ok === false && stored.dashboardOrigin === origin && state?.origin === origin);
    }
    return results;
  }, base);
  check("background refuses invalid configure messages without changing memory or storage", invalidAddresses.every(Boolean));

  await workspacePanel.getByRole("button", { name: "Change address" }).click();
  await workspacePanel.getByLabel("Shiba address").fill(fixtureOrigin);
  await workspacePanel.getByRole("button", { name: "Use this address" }).click();
  const confirmation = workspacePanel.getByRole("dialog", { name: "Open this workspace?" });
  check("confirmation names the new address", (await confirmation.locator("#confirm-address").textContent()) === fixtureOrigin);
  await shot(workspacePanel, "06-confirm-address");
  check("proposed address is not loaded before confirmation", (await workspacePanel.locator("#workspace").getAttribute("src")) === `${base}/threads/`);
  await confirmation.getByRole("button", { name: "Cancel" }).click();
  check("cancel leaves the configured address intact", (await workspacePanel.evaluate(async () => (await chrome.storage.local.get("dashboardOrigin")).dashboardOrigin)) === base);
  await workspacePanel.getByRole("button", { name: "Use this address" }).click();
  await confirmation.getByRole("button", { name: "Confirm address" }).click();
  await workspacePanel.waitForFunction((origin) => document.querySelector("#workspace")?.getAttribute("src") === `${origin}/threads/`, fixtureOrigin);
  check("confirmed address replaces the workspace");
  await workspacePanel.getByRole("button", { name: "Clear workspace" }).click();
  await workspacePanel.getByLabel("Shiba address").waitFor();
  check("clear restores setup, unloads the frame, and removes the stored address",
    (await workspacePanel.locator("#workspace").isHidden()) &&
    (await workspacePanel.locator("#workspace").getAttribute("src")) === "about:blank" &&
    (await workspacePanel.evaluate(async () => (await chrome.storage.local.get("dashboardOrigin")).dashboardOrigin)) === undefined);
  await shot(workspacePanel, "07-cleared-workspace");
  await workspacePanel.close();

  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/panel.html`);
  await panel.evaluate(async (origin) => chrome.storage.local.set({ dashboardOrigin: origin }), base);
  await panel.close();
  check("extension dashboard origin pinned for loopback verification");

  const connectProbe = await dashboard.evaluate(async (id) => new Promise((resolve) => {
    chrome.runtime.sendMessage(id, { version: 1, type: "shiba.connect", backendStopped: false }, (response) => {
      resolve({ response, lastError: chrome.runtime.lastError?.message ?? null });
    });
    setTimeout(() => resolve({ timeout: true, lastError: chrome.runtime.lastError?.message ?? null }), 5_000);
  }), extensionId);
  evidence.connectProbe = connectProbe;
  check("dashboard connect probe reaches extension", connectProbe.response?.ok === true ? true : JSON.stringify(connectProbe));

  async function sendCommand(input) {
    return dashboard.evaluate(async ({ base: commandBase, input: commandInput }) => {
      const response = await fetch(`${commandBase}/api/chrome-browser/verify-command`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ input: commandInput }),
      });
      return { status: response.status, body: await response.json().catch(() => ({})) };
    }, { base, input });
  }

  await dashboard.waitForTimeout(1_500);
  const targetUrl = `${fixtureOrigin}/?run=${randomUUID()}`;
  const openPromise = sendCommand({ action: "open", url: targetUrl });
  const approvalDeadline = Date.now() + 15_000;
  let approvalPage;
  while (Date.now() < approvalDeadline && !approvalPage) {
    approvalPage = context.pages().find((page) => page.url().startsWith(`chrome-extension://${extensionId}/approval.html`));
    if (!approvalPage) await dashboard.waitForTimeout(100);
  }
  check("exact-host approval tab opened", approvalPage ? true : "no approval tab appeared");
  await shot(approvalPage, "02-exact-host-approval");
  const approve = approvalPage.getByRole("button", { name: "Approve this exact host" });
  await approve.click({ timeout: 10_000 });
  const opened = await openPromise;
  check("original command continued after approval without retry", opened.status === 200 && opened.body.result?.ok === true ? true : JSON.stringify(opened).slice(0, 500));
  check("approved command opened the exact fixture URL", opened.body.result.url === targetUrl ? true : opened.body.result.url);
  const fixturePage = context.pages().find((page) => page.url() === targetUrl);
  check("real Chrome tab loaded the fixture", fixturePage ? true : "fixture tab not found");
  await fixturePage.getByRole("heading", { name: "Shiba browser fixture" }).waitFor();
  const worker = context.serviceWorkers().find((candidate) => candidate.url().includes("/background.js"));
  const groupInfo = worker ? await worker.evaluate(async (url) => {
    const [owned] = await chrome.tabs.query({ url });
    if (!owned || owned.groupId === -1) return null;
    const group = await chrome.tabGroups.get(owned.groupId);
    return { title: group.title, collapsed: group.collapsed };
  }, targetUrl) : null;
  check("fixture tab is in the Shiba agent tab group", groupInfo?.title === "Shiba agent" ? true : JSON.stringify(groupInfo));
  await shot(fixturePage, "03-owned-fixture-tab");

  const read = await sendCommand({ action: "read" });
  check("read result is labeled untrusted", read.body.result?.text?.startsWith("UNTRUSTED PAGE TEXT") ? true : read.body.result?.text?.slice(0, 120));
  check("read result contains fixture text", read.body.result?.text?.includes("Shiba browser fixture") ? true : "fixture text missing");

  const click = await sendCommand({ action: "click", selector: "#increase" });
  check("click action succeeded", click.body.result?.ok === true ? true : JSON.stringify(click.body).slice(0, 300));
  const count = await fixturePage.locator("#count").textContent();
  check("clicked fixture button in real Chrome", count === "1" ? true : count);

  const type = await sendCommand({ action: "type", selector: "#ordinary", text: "human-approved text" });
  check("type action succeeded", type.body.result?.ok === true ? true : JSON.stringify(type.body).slice(0, 300));
  check("typed value reached the page", (await fixturePage.locator("#ordinary").inputValue()) === "human-approved text" ? true : "typed value mismatch");

  const password = await sendCommand({ action: "type", selector: "input[type=password]", text: "do-not-type" });
  const passwordRefused = password.status === 400 && /never interacts with password/i.test(password.body.error ?? "");
  check("password field automation refused before transport", passwordRefused ? true : JSON.stringify({ status: password.status, body: password.body }).slice(0, 300));

  const resetPanel = await context.newPage();
  await resetPanel.goto(`chrome-extension://${extensionId}/panel.html`);
  await resetPanel.getByRole("button", { name: "Clear workspace" }).click();
  await resetPanel.getByLabel("Shiba address").waitFor();
  const approvalKey = `host:${base}:${new URL(targetUrl).host}`;
  check("clear removes the previously granted host approval from storage",
    await resetPanel.evaluate(async (key) => {
      const { hostApprovals } = await chrome.storage.local.get("hostApprovals");
      return !Object.hasOwn(hostApprovals ?? {}, key);
    }, approvalKey));
  await resetPanel.getByLabel("Shiba address").fill(base);
  await resetPanel.getByRole("button", { name: "Use this address" }).click();
  await resetPanel.getByRole("button", { name: "Confirm address" }).click();
  await resetPanel.getByRole("button", { name: "Clear workspace" }).waitFor();
  const freshHostApproval = context.waitForEvent("page", {
    predicate: (page) => page.url().startsWith(`chrome-extension://${extensionId}/approval.html`),
    timeout: 15_000,
  });
  const reopened = sendCommand({ action: "open", url: targetUrl });
  const freshPrompt = await Promise.race([freshHostApproval, reopened.then(() => null)]);
  check("reconnecting the cleared workspace requires fresh approval for a previously approved host",
    freshPrompt ? true : "the browser command finished before an approval tab appeared");
  await freshPrompt?.getByRole("button", { name: "Approve this exact host" }).click();
  check("the previously approved host opens again only after fresh approval", (await reopened).body.result?.ok === true);
  await resetPanel.close();

  const revocationPanel = await context.newPage();
  await revocationPanel.goto(`chrome-extension://${extensionId}/panel.html`);
  const revoke = revocationPanel.getByRole("button", { name: "Revoke" });
  await revoke.waitFor({ timeout: 10_000 });
  await shot(revocationPanel, "04-panel-before-revoke");
  await revoke.click();
  await revocationPanel.close();
  const deniedPromise = sendCommand({ action: "click", selector: "#increase" });
  const denialDeadline = Date.now() + 15_000;
  let denialPage;
  while (Date.now() < denialDeadline && !denialPage) {
    denialPage = context.pages().find((page) => page.url().startsWith(`chrome-extension://${extensionId}/approval.html`));
    if (!denialPage) await dashboard.waitForTimeout(100);
  }
  check("revocation requires a fresh exact-host decision", denialPage ? true : "no fresh approval tab appeared");
  await denialPage.getByRole("button", { name: "Deny" }).click();
  const denied = await deniedPromise;
  check("denial completes the original command as denied", denied.body.result?.ok === false && denied.body.result.approval === "denied" ? true : JSON.stringify(denied.body).slice(0, 300));
  check("approval tab closes after denial", context.pages().some((page) => page.url().startsWith(`chrome-extension://${extensionId}/approval.html`)) ? "approval tab remained open" : true);

  const clearApproval = context.waitForEvent("page", {
    predicate: (page) => page.url().startsWith(`chrome-extension://${extensionId}/approval.html`),
    timeout: 15_000,
  });
  const clearedPromise = sendCommand({ action: "open", url: targetUrl });
  const clearApprovalPage = await clearApproval;
  const clearPanel = await context.newPage();
  await clearPanel.goto(`chrome-extension://${extensionId}/panel.html`);
  await clearPanel.getByRole("button", { name: "Clear workspace" }).click();
  const cleared = await clearedPromise;
  check("clearing the workspace cancels its pending approval", cleared.body.result?.ok === false && clearApprovalPage.isClosed());
  await clearPanel.getByLabel("Shiba address").fill(base);
  await clearPanel.getByRole("button", { name: "Use this address" }).click();
  await clearPanel.getByRole("button", { name: "Confirm address" }).click();
  await clearPanel.getByRole("button", { name: "Clear workspace" }).waitFor();
  await clearPanel.close();

  const stoppedPromise = sendCommand({ action: "open", url: targetUrl });
  const stopApprovalDeadline = Date.now() + 15_000;
  let stopApprovalPage;
  while (Date.now() < stopApprovalDeadline && !stopApprovalPage) {
    stopApprovalPage = context.pages().find((page) => page.url().startsWith(`chrome-extension://${extensionId}/approval.html`));
    if (!stopApprovalPage) await dashboard.waitForTimeout(100);
  }
  check("fresh approval opens before stop cancellation", stopApprovalPage ? true : "no approval tab appeared");
  const stopPanel = await context.newPage();
  await stopPanel.goto(`chrome-extension://${extensionId}/panel.html`);
  await stopPanel.getByRole("button", { name: "Stop now" }).click();
  const stopped = await stoppedPromise;
  const stoppedBody = JSON.stringify(stopped.body);
  check("stop cancels the pending approval command", /stopped|Stopped by the person/i.test(stoppedBody) ? true : stoppedBody.slice(0, 300));
  await dashboard.waitForTimeout(500);
  check("stop closes the approval prompt", context.pages().some((page) => page.url().startsWith(`chrome-extension://${extensionId}/approval.html`)) ? "approval tab remained open" : true);
  await stopPanel.close();

  evidence.fixtureOrigin = fixtureOrigin;
  evidence.commandIds = { opened: opened.body.result, password: password.body.result };
  check("real-Chrome side-panel journey completed");
} catch (error) {
  evidence.error = error instanceof Error ? error.message : String(error);
  writeEvidence();
  throw error;
} finally {
  if (context) {
    await context.tracing.stop({ path: join(outDir, "trace.zip") }).catch(() => undefined);
    await context.close().catch(() => undefined);
  }
  fixture.close();
  rmSync(profileDir, { recursive: true, force: true });
  writeEvidence();
}
console.log(JSON.stringify({ ok: !evidence.error, checks: evidence.checks.length, evidence: join(outDir, "evidence.json") }));
