#!/usr/bin/env node
/** Browser QA for the real built Agents page; no external requests or writes. */
import assert from "node:assert/strict";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const dist = await realpath(resolve(root, "apps/web/dist"));
const output = resolve(root, ".verify/evidence/agents-mobile");
await mkdir(output, { recursive: true });
const redirects = new Map<string, string>();
// Exercise the actual built Cloudflare redirect declarations on the local HTTP fixture.
const rules = (await readFile(resolve(dist, "_redirects"), "utf8")).split(/\r?\n/);
for (const source of ["/employees", "/employees/", "/use-cases", "/use-cases/"]) {
  assert.ok(rules.includes(source + " /agents/ 301"), "Missing permanent redirect for " + source);
  redirects.set(source, "/agents/");
}
const mime = new Map([
  [".html", "text/html; charset=utf-8"], [".css", "text/css"], [".js", "application/javascript"],
  [".woff2", "font/woff2"], [".woff", "font/woff"], [".svg", "image/svg+xml"],
  [".png", "image/png"], [".jpg", "image/jpeg"], [".webp", "image/webp"], [".ico", "image/x-icon"],
]);
const server = createServer(async (request, response) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405).end();
    return;
  }
  try {
    const pathname = decodeURIComponent(new URL(request.url ?? "/", "http://127.0.0.1").pathname);
    const redirect = redirects.get(pathname);
    if (redirect) { response.writeHead(301, { Location: redirect }).end(); return; }
    const file = resolve(dist, "." + pathname, ...(pathname.endsWith("/") ? ["index.html"] : []));
    if (!file.startsWith(dist + sep)) { response.writeHead(404).end(); return; }
    const resolved = await realpath(file);
    if (!resolved.startsWith(dist + sep)) { response.writeHead(404).end(); return; }
    const content = await readFile(resolved);
    response.writeHead(200, { "Content-Type": mime.get(extname(resolved)) ?? "application/octet-stream" });
    response.end(request.method === "HEAD" ? undefined : content);
  } catch { response.writeHead(404).end(); }
});

async function open(page: Page, url: string) {
  assert.equal((await page.goto(url))?.status(), 200);
  await page.getByRole("heading", { level: 1 }).waitFor();
}
async function themeFor(page: Page, theme: "light" | "dark") {
  const html = page.locator("html");
  if (await html.getAttribute("data-theme") !== theme) {
    const menu = page.getByRole("button", { name: "Menu", exact: true });
    const mobile = await menu.isVisible();
    if (mobile) await menu.tap();
    await page.getByRole("button", { name: "Switch to " + theme + " theme" }).click();
    if (mobile) await menu.tap();
  }
  assert.equal(await html.getAttribute("data-theme"), theme);
}
async function geometry(page: Page, width: number) {
  await page.evaluate(() => document.fonts.ready);
  const layout = await page.evaluate(() => {
    const visibleGrid = [...document.querySelectorAll<HTMLElement>(".finder .grid")].find((grid) => grid.getBoundingClientRect().width > 0);
    if (!visibleGrid) throw new Error("No visible agent or team grid");
    const nodes = [document.querySelector(".finder"), document.querySelector(".tabs"), document.querySelector(".search"), visibleGrid];
    const edges = nodes.map((node) => {
      if (!node) throw new Error("Missing layout element");
      const rect = node.getBoundingClientRect();
      return { left: rect.left, right: rect.right };
    });
    return { width: document.documentElement.clientWidth, root: document.documentElement.scrollWidth,
      body: document.body.scrollWidth, edges, columns: getComputedStyle(visibleGrid).gridTemplateColumns.trim().split(/\s+/).length };
  });
  assert.equal(layout.width, width);
  assert.ok(layout.root <= width + 1 && layout.body <= width + 1, "Horizontal page overflow");
  for (const edge of layout.edges) assert.ok(edge.left >= -1 && edge.right <= width + 1, "Finder control/grid exceeds viewport");
  assert.equal(layout.columns, width <= 640 ? 1 : 3);
  return layout;
}

const results: Array<Record<string, unknown>> = [];
let status = "FAIL", failure: string | undefined;
try {
  await new Promise<void>((done, fail) => { server.once("error", fail); server.listen(0, "127.0.0.1", done); });
  const address = server.address();
  assert(address && typeof address === "object");
  const origin = "http://127.0.0.1:" + address.port;
  const browser = await chromium.launch({ headless: true, ...(process.env.VERIFY_BROWSER_EXECUTABLE_PATH ? { executablePath: process.env.VERIFY_BROWSER_EXECUTABLE_PATH } : {}) });
  try {
    for (const width of [375, 390, 1348]) {
      for (const theme of ["light", "dark"] as const) {
        const mobile = width <= 640;
        const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1, serviceWorkers: "block" });
        const writes: string[] = [], errors: string[] = [];
        await context.route("**/*", (route) => {
          const request = route.request();
          if (request.method() !== "GET" && request.method() !== "HEAD") { writes.push(request.method()); return route.abort(); }
          if (new URL(request.url()).origin !== origin) return route.abort();
          return route.continue();
        });
        const page = await context.newPage();
        page.setDefaultTimeout(10_000);
        page.on("pageerror", (error) => errors.push(error.message));
        try {
          await open(page, origin + "/agents/");
          await themeFor(page, theme);
          const agents = page.locator("#panel-agents");
          const teamPanel = page.locator("#panel-teams");
          const agentsTab = page.getByRole("tab", { name: /^Agents/ });
          const teamsTab = page.getByRole("tab", { name: /^Teams by business/ });
          const cards = agents.locator("[data-find]");
          const visibleCards = agents.locator("[data-find]:visible");
          const teams = teamPanel.locator("[data-find]");
          const visibleTeams = teamPanel.locator("[data-find]:visible");
          const search = page.getByRole("searchbox", { name: "Search agents and teams" });
          const chips = page.locator("[data-chips]");
          const empty = page.locator("[data-empty]");
          const initialCount = await cards.count();
          const teamCount = await teams.count();
          assert.ok(initialCount > 0 && teamCount > 0);
          assert.ok(await visibleCards.count() > 0 && await visibleCards.count() < initialCount, "Grouped default view should collapse extra agents");
          const layout = await geometry(page, width);
          assert.equal(await empty.isVisible(), false);
          await page.locator(".finder .bar").scrollIntoViewIfNeeded();
          await page.screenshot({ path: resolve(output, width + "-" + theme + "-agents.png") });

          await page.locator('button[data-more="sales"]').click();
          assert.equal(new URL(page.url()).searchParams.get("group"), "sales");
          assert.equal(await chips.locator('[data-group="sales"]').getAttribute("aria-pressed"), "true");
          assert.equal(await agents.locator("[data-section]:visible").count(), 1);
          assert.equal(await visibleCards.count(), await agents.locator('[data-section="sales"] [data-find]').count());
          await chips.locator('[data-group=""]').click();
          await search.fill("proposal");
          const matched = await visibleCards.count();
          assert.ok(matched > 0 && matched < initialCount);
          assert.ok(await visibleCards.filter({ has: page.locator('a[href*="proposal"]') }).count() > 0);
          assert.equal(new URL(page.url()).searchParams.get("q"), "proposal");
          await search.fill("no-fixture-match-xyz");
          assert.equal(await empty.isVisible(), true);
          await page.getByRole("button", { name: "Clear the search" }).click();
          assert.equal(await empty.isVisible(), false);
          assert.equal(await search.inputValue(), "");

          await agentsTab.focus();
          await agentsTab.press("ArrowRight");
          assert.equal(await teamsTab.getAttribute("aria-selected"), "true");
          assert.equal(new URL(page.url()).searchParams.get("tab"), "teams");
          assert.equal(await chips.isVisible(), false);
          assert.equal(await visibleTeams.count(), teamCount);
          const teamLayout = await geometry(page, width);
          const teamLink = teamPanel.getByRole("link", { name: /^Use this team:/ }).first();
          assert.equal(await teamLink.getAttribute("href"), "https://app.tryshiba.dev/app/?access=request&team=agencies");
          const word = (await visibleTeams.first().getAttribute("data-find") ?? "").split(/\s+/)[0];
          assert.ok(word);
          await search.fill(word);
          assert.ok(await visibleTeams.count() > 0 && await visibleTeams.count() <= teamCount);
          await search.fill("");
          await page.screenshot({ path: resolve(output, width + "-" + theme + "-teams.png") });

          await open(page, origin + "/agents/?group=sales");
          await page.waitForFunction(() => document.querySelector('[data-chips] [data-group="sales"]')?.getAttribute("aria-pressed") === "true");
          assert.equal(await chips.locator('[data-group="sales"]').getAttribute("aria-pressed"), "true");
          assert.equal(await agents.locator("[data-section]:visible").count(), 1);
          await open(page, origin + "/agents/?tab=teams");
          await page.waitForFunction(() => document.querySelector("#tab-teams")?.getAttribute("aria-selected") === "true");
          assert.equal(await teamsTab.getAttribute("aria-selected"), "true");
          assert.equal(await visibleTeams.count(), teamCount);

          // The HTTP fixture follows built _redirects; the legacy fragment still targets the crew card.
          await open(page, origin + "/employees/#sales");
          assert.equal(new URL(page.url()).pathname, "/agents/");
          assert.equal(new URL(page.url()).hash, "#sales");
          await page.locator("article#sales:target").waitFor();
          assert.equal(await page.locator("article#sales:target").count(), 1);
          await open(page, origin + "/use-cases/");
          assert.equal(new URL(page.url()).pathname, "/agents/");

          // Follow both types of actual links once in desktop. Never click Use this team or submit forms.
          if (!mobile) {
            for (const href of ["/use-cases/call-follow-up/", "/marketplace/proposal-writer/"]) {
              await agents.locator('a[href="' + href + '"]').click();
              await page.waitForURL(origin + href);
              await page.getByRole("heading", { level: 1 }).waitFor();
              await open(page, origin + "/agents/");
            }
            assert.equal(await page.getByRole("link", { name: "For teams", exact: true }).first().getAttribute("href"), "/for-teams/");
          }
          assert.deepEqual(writes, []);
          assert.deepEqual(errors, []);
          results.push({ width, theme, layout, teamLayout, initialCount, teamCount, filters: "PASS", tabs: "PASS", legacyLinks: "PASS", teamAccessLink: "PASS" });
          console.log("Agents browser PASS: " + width + "px " + theme);
        } catch (error) {
          await page.screenshot({ path: resolve(output, width + "-" + theme + "-failure.png"), fullPage: true }).catch(() => {});
          throw error;
        } finally { await context.close(); }
      }
    }
    assert.equal(results.length, 6);
    status = "PASS";
  } finally { await browser.close(); }
} catch (error) {
  failure = error instanceof Error ? error.stack ?? error.message : String(error);
  process.exitCode = 1;
} finally {
  if (server.listening) await new Promise<void>((done) => server.close(() => done()));
  const report = { status, source: "actual local built Astro pages and _redirects fixture", liveAppOrFormActions: false, results, failure };
  await writeFile(resolve(output, "result.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
}
