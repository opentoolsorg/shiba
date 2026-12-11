/**
 * Quick panel, dictation, and screenshot e2e: the built app against a local
 * stand-in for the deployment. Menu clicks stand in for the person; the stub
 * pages record what the bridge hands them.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron as electron, type ElectronApplication, type Page } from "playwright-core";
import { afterAll, beforeAll, expect, test } from "vitest";

let stub: Server;
let stubUrl = "";
const userDataDirs: string[] = [];

const PANEL_PAGE = `<!doctype html><title>panel</title><body>panel<script>
window.__intents = [];
const describe = (bytes) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { size: bytes.length, head: Array.from(bytes.slice(0, 8)), width: view.getUint32(16), height: view.getUint32(20) };
};
window.shibaQuickPanel?.onIntent((intent) => window.__intents.push(
  intent.kind === "attach" ? { kind: intent.kind, name: intent.screenshot.name, type: intent.screenshot.type, ...describe(intent.screenshot.bytes) } : { kind: intent.kind },
));
</script></body>`;

const APP_PAGE = `<!doctype html><title>app</title><body><button id="shot">Screenshot</button><script>
window.__auto = null;
window.__clicked = null;
if (window.shibaDesktop) {
  window.shibaDesktop.captureScreen().then((result) => { window.__auto = result; });
  document.querySelector("#shot").addEventListener("click", () => {
    window.shibaDesktop.captureScreen().then((result) => { window.__clicked = result.ok ? { ok: true } : result; });
  });
}
</script></body>`;

beforeAll(async () => {
  stub = createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(req.url?.startsWith("/quick-panel/") ? PANEL_PAGE : APP_PAGE);
  });
  await new Promise<void>((r) => stub.listen(0, "127.0.0.1", r));
  stubUrl = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((r) => stub.close(r));
  for (const dir of userDataDirs) rmSync(dir, { recursive: true, force: true });
});

const launch = () => {
  const userData = mkdtempSync(path.join(tmpdir(), "shiba-e2e-"));
  userDataDirs.push(userData);
  return electron.launch({
    chromiumSandbox: true,
    args: ["test/electron-bootstrap.cts"],
    env: {
      ...(process.env as Record<string, string>),
      SHIBA_DESKTOP_URL: stubUrl,
      SHIBA_DESKTOP_TEST_USER_DATA: userData,
      SHIBA_LOCAL_RUN_ROOT: path.join(userData, "local"),
      SHELL: "",
    },
  });
};

/** Clicks an app-menu item the way a person would, by its label. */
const clickMenu = (app: ElectronApplication, label: string) =>
  app.evaluate(({ Menu }, wanted) => {
    const stack = [...(Menu.getApplicationMenu()?.items ?? [])];
    for (let item = stack.shift(); item; item = stack.shift()) {
      if (item.label === wanted) {
        item.click();
        return true;
      }
      stack.push(...(item.submenu?.items ?? []));
    }
    return false;
  }, label);

async function pageAt(app: ElectronApplication, match: (url: string) => boolean): Promise<Page> {
  const find = () => app.windows().find((page) => match(page.url()));
  await expect.poll(() => Boolean(find()), { timeout: 15_000 }).toBe(true);
  const found = find();
  if (!found) throw new Error("window closed before it could be used");
  return found;
}

const intents = (page: Page) => page.evaluate(() => (window as unknown as { __intents: Array<Record<string, unknown>> }).__intents);

test("global shortcuts register and the menu opens the quick panel with only the panel bridge", async () => {
  const app = await launch();
  try {
    const main = await app.firstWindow();
    await main.waitForURL(`${stubUrl}/app/**`);
    await expect.poll(() =>
      app.evaluate(({ globalShortcut }) =>
        ["CommandOrControl+Shift+Space", "Alt+Shift+D", "Alt+Shift+S"].map((accelerator) => globalShortcut.isRegistered(accelerator)),
      ),
    ).toEqual([true, true, true]);
    expect(await clickMenu(app, "Quick Panel")).toBe(true);
    const panel = await pageAt(app, (url) => url === `${stubUrl}/quick-panel/`);
    await panel.waitForLoadState("domcontentloaded");
    const bridges = await panel.evaluate(() => {
      const w = window as unknown as { shibaQuickPanel?: Record<string, unknown>; shibaDesktop?: unknown };
      return {
        panel: w.shibaQuickPanel ? Object.keys(w.shibaQuickPanel).sort() : null,
        surface: w.shibaQuickPanel?.surface,
        desktop: w.shibaDesktop === undefined,
      };
    });
    expect(bridges).toEqual({
      panel: ["appVersion", "captureScreen", "hide", "onIntent", "openApp", "platform", "surface"],
      surface: "quick-panel",
      desktop: true,
    });
    const native = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .filter((w) => w.webContents.getURL().endsWith("/quick-panel/"))
        .map((w) => ({ onTop: w.isAlwaysOnTop(), visible: w.isVisible() })),
    );
    expect(native).toEqual([{ onTop: true, visible: true }]);
    // The main window's dashboard never gets the panel bridge.
    expect(await main.evaluate(() => "shibaQuickPanel" in window)).toBe(false);
  } finally {
    await app.close();
  }
});

test("Dictate reaches the panel as an intent, even when the panel is still loading", async () => {
  const app = await launch();
  try {
    await (await app.firstWindow()).waitForURL(`${stubUrl}/app/**`);
    expect(await clickMenu(app, "Dictate")).toBe(true);
    const panel = await pageAt(app, (url) => url === `${stubUrl}/quick-panel/`);
    await expect.poll(() => intents(panel)).toEqual([{ kind: "dictate" }]);
    expect(await clickMenu(app, "Dictate")).toBe(true);
    await expect.poll(() => intents(panel)).toEqual([{ kind: "dictate" }, { kind: "dictate" }]);
  } finally {
    await app.close();
  }
});

test("Take Screenshot opens the overlay; the selected region or screen lands in the panel as a PNG", async () => {
  const app = await launch();
  try {
    await (await app.firstWindow()).waitForURL(`${stubUrl}/app/**`);
    expect(await clickMenu(app, "Take Screenshot…")).toBe(true);
    const overlay = await pageAt(app, (url) => url.startsWith("file:") && url.endsWith("/capture.html"));
    await overlay.waitForSelector("#shot[src^='data:image/jpeg']");
    expect(await overlay.isHidden("#requester")).toBe(true);
    await overlay.mouse.move(100, 120);
    await overlay.mouse.down();
    await overlay.mouse.move(300, 270, { steps: 4 });
    await overlay.mouse.up();
    const panel = await pageAt(app, (url) => url === `${stubUrl}/quick-panel/`);
    await expect.poll(() => intents(panel), { timeout: 15_000 }).toHaveLength(1);
    const [region] = await intents(panel);
    const scale = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().scaleFactor);
    expect(region).toMatchObject({
      kind: "attach",
      type: "image/png",
      head: [137, 80, 78, 71, 13, 10, 26, 10],
      width: Math.round(200 * scale),
      height: Math.round(150 * scale),
    });
    expect(region?.name).toMatch(/^screenshot-\d{8}-\d{6}\.png$/);

    expect(await clickMenu(app, "Take Screenshot…")).toBe(true);
    const second = await pageAt(app, (url) => url.startsWith("file:") && url.endsWith("/capture.html"));
    await second.waitForSelector("#shot[src^='data:image/jpeg']");
    await second.click("#whole-screen");
    await expect.poll(() => intents(panel), { timeout: 15_000 }).toHaveLength(2);
    const display = await app.evaluate(({ screen }) => {
      const { size, scaleFactor } = screen.getPrimaryDisplay();
      return { width: Math.round(size.width * scaleFactor), height: Math.round(size.height * scaleFactor) };
    });
    expect((await intents(panel))[1]).toMatchObject({ kind: "attach", type: "image/png", ...display });
  } finally {
    await app.close();
  }
});

test("a page cannot capture without a click, and a click still needs the person to choose", async () => {
  const app = await launch();
  try {
    const main = await app.firstWindow();
    await main.waitForURL(`${stubUrl}/app/**`);
    await expect.poll(() => main.evaluate(() => (window as unknown as { __auto: unknown }).__auto)).toEqual({
      ok: false,
      code: "needs_user_action",
    });
    expect(app.windows().some((page) => page.url().endsWith("/capture.html"))).toBe(false);

    // A renderer-side gesture with no input from the OS passes the preload but not main.
    const cdp = await main.context().newCDPSession(main);
    const forged = await cdp.send("Runtime.evaluate", {
      expression: "window.shibaDesktop.captureScreen()",
      userGesture: true,
      awaitPromise: true,
      returnByValue: true,
    });
    expect(forged.result.value).toEqual({ ok: false, code: "needs_user_action" });
    expect(app.windows().some((page) => page.url().endsWith("/capture.html"))).toBe(false);

    await main.click("#shot");
    const overlay = await pageAt(app, (url) => url.startsWith("file:") && url.endsWith("/capture.html"));
    await overlay.waitForSelector("#shot[src^='data:image/jpeg']");
    expect(await overlay.textContent("#requester")).toBe("Shiba dashboard is requesting a screenshot.");
    expect(await overlay.isVisible("#requester")).toBe(true);
    // Escape closes the overlay, so the press can outlive its page.
    await overlay.keyboard.press("Escape").catch(() => {});
    await expect.poll(() => main.evaluate(() => (window as unknown as { __clicked: unknown }).__clicked)).toEqual({
      ok: false,
      code: "cancelled",
    });
    await expect.poll(() =>
      app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.webContents.getURL().endsWith("/capture.html"))),
    ).toBe(false);

    await main.evaluate(() => {
      (window as unknown as { __clicked: unknown }).__clicked = null;
    });
    await main.click("#shot");
    await expect.poll(() => main.evaluate(() => (window as unknown as { __clicked: unknown }).__clicked)).toEqual({
      ok: false,
      code: "rate_limited",
    });
    expect(app.windows().some((page) => page.url().endsWith("/capture.html"))).toBe(false);
  } finally {
    await app.close();
  }
});
