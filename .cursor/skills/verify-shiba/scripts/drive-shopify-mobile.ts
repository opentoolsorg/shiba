#!/usr/bin/env node
/** Render the real built marketing site at phone sizes; never contact a live store or submit a demo. */
import assert from "node:assert/strict";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const dist = await realpath(resolve(root, "apps/web/dist"));
const output = resolve(root, ".verify/evidence/shopify-mobile");
await mkdir(output, { recursive: true });

const solution = "/solutions/shopify/";
const recipe = "/employee-packs/shopify-launch-reviewer.json";
const demo = "/demo/?job=shopify-launch-reviewer";
const sampleSummary = "4 products · 5 data rows · 4 findings";
const variantSummary = "1 products · 3 data rows · 2 findings";
const modernHeader = "URL handle,Title,SKU,Price,Product image URL,Image position,Image alt text,Option1 name,Option1 value";
const legacyHeader = "Handle,Title,Variant SKU,Variant Price,Image Src,Image Position,Image Alt Text,Option1 Name,Option1 Value";
const syntheticRows = [
  "shirt,Shirt,S-1,12.00,https://example.test/front.png,1,Front,Size,S",
  "shirt,,,,https://example.test/back.png,2,Back,,",
  "shirt,,,,https://example.test/side.png,3,Side,Size,M",
].join("\n");
const mime = new Map([
  [".html", "text/html; charset=utf-8"], [".css", "text/css"], [".js", "application/javascript"],
  [".json", "application/json"], [".woff2", "font/woff2"], [".woff", "font/woff"],
  [".svg", "image/svg+xml"], [".png", "image/png"], [".jpg", "image/jpeg"], [".jpeg", "image/jpeg"],
  [".webp", "image/webp"], [".ico", "image/x-icon"], [".txt", "text/plain"], [".xml", "application/xml"],
]);

// A read-only loopback fixture serves the actual Astro build, never the Worker or a live service.
const server = createServer(async (request, response) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405).end();
    return;
  }
  try {
    const pathname = decodeURIComponent(new URL(request.url ?? "/", "http://127.0.0.1").pathname);
    const file = resolve(dist, "." + pathname, ...(pathname.endsWith("/") ? ["index.html"] : []));
    if (!file.startsWith(dist + sep)) {
      response.writeHead(404).end();
      return;
    }
    const resolved = await realpath(file);
    if (!resolved.startsWith(dist + sep)) {
      response.writeHead(404).end();
      return;
    }
    const content = await readFile(resolved);
    response.writeHead(200, { "Content-Type": mime.get(extname(resolved)) ?? "application/octet-stream" });
    response.end(request.method === "HEAD" ? undefined : content);
  } catch {
    response.writeHead(404).end();
  }
});

const results: Array<Record<string, unknown>> = [];
let status = "FAIL";
let errorMessage: string | undefined;

async function setTheme(page: Page, theme: "light" | "dark") {
  const html = page.locator("html");
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  if (await html.getAttribute("data-theme") !== theme) {
    await menu.tap();
    await page.getByRole("button", { name: "Switch to " + theme + " theme" }).tap();
    await menu.tap();
  }
  assert.equal(await html.getAttribute("data-theme"), theme);
  assert.equal(await menu.getAttribute("aria-expanded"), "false");
}

async function assertLayout(page: Page, width: number) {
  await page.evaluate(() => document.fonts.ready);
  const layout = await page.evaluate(() => {
    const rect = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error("Missing layout element: " + selector);
      const { left, right, top, bottom } = element.getBoundingClientRect();
      return { left, right, top, bottom, columns: getComputedStyle(element).gridTemplateColumns };
    };
    return {
      viewport: document.documentElement.clientWidth,
      root: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
      review: rect(".review-board"),
      input: rect("#launch-csv"),
      report: rect(".report-head"),
      pilot: rect(".pilot"),
    };
  });
  assert.equal(layout.viewport, width);
  assert.ok(layout.root <= width + 1 && layout.body <= width + 1, "Page overflows horizontally");
  for (const [name, rect] of Object.entries({
    review: layout.review, input: layout.input, report: layout.report, pilot: layout.pilot,
  })) {
    assert.ok(rect.left >= -1 && rect.right <= width + 1, name + " exceeds viewport");
  }
  assert.ok(layout.report.top >= layout.input.bottom, "Findings must stack below the CSV input");
  assert.equal(layout.review.columns.trim().split(/\s+/).length, 1, "Review board is not a single column");
  assert.equal(layout.pilot.columns.trim().split(/\s+/).length, 1, "Pilot section is not a single column");
  return layout;
}

try {
  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", ok);
  });
  const address = server.address();
  assert(address && typeof address === "object");
  const origin = "http://127.0.0.1:" + address.port;
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.VERIFY_BROWSER_EXECUTABLE_PATH ? { executablePath: process.env.VERIFY_BROWSER_EXECUTABLE_PATH } : {}),
  });
  try {
    for (const width of [375, 390]) {
      for (const theme of ["light", "dark"] as const) {
        const context = await browser.newContext({
          viewport: { width, height: 844 }, isMobile: true, hasTouch: true,
          deviceScaleFactor: 1, acceptDownloads: true, serviceWorkers: "block",
        });
        const blockedWrites: string[] = [];
        const pageErrors: string[] = [];
        // Abort all non-fixture traffic, including analytics and any accidental submit.
        await context.route("**/*", (route) => {
          const request = route.request();
          if (request.method() !== "GET" && request.method() !== "HEAD") {
            blockedWrites.push(request.method());
            return route.abort();
          }
          if (new URL(request.url()).origin !== origin) return route.abort();
          return route.continue();
        });
        const page = await context.newPage();
        page.setDefaultTimeout(10_000);
        page.on("pageerror", (error) => pageErrors.push(error.message));
        try {
          const response = await page.goto(origin + solution);
          assert.equal(response?.status(), 200, "Built solution page is missing");
          const run = page.getByRole("button", { name: "Check the export", exact: true });
          await run.waitFor();
          const summary = page.locator("#review-summary");
          await page.waitForFunction(() => !(document.querySelector<HTMLButtonElement>("#run-review")?.disabled ?? true));
          await setTheme(page, theme);
          const layout = await assertLayout(page, width);
          assert.equal(await summary.innerText(), sampleSummary);

          const field = page.getByRole("textbox", { name: "Product export (up to 1 MB, 5,000 rows)" });
          const findings = page.locator("#review-findings li");
          for (const header of [modernHeader, legacyHeader]) {
            await field.fill(header + "\n" + syntheticRows);
            await run.tap();
            assert.equal(await summary.innerText(), variantSummary);
            assert.equal(await findings.count(), 2);
            assert.equal(await findings.filter({ hasText: "CSV row 4 · shirt" }).count(), 2);
            assert.equal(await findings.filter({ hasText: "Variant SKU needs confirmation" }).count(), 1);
            assert.equal(await findings.filter({ hasText: "Missing or invalid variant price" }).count(), 1);
          }

          await field.fill("Handle,URL handle,Title,SKU,Price,Product image URL\nshirt,other,Shirt,S-1,12,https://example.test/front.png");
          await run.tap();
          assert.match(await page.getByRole("alert").innerText(), /Duplicate CSV headers/);
          assert.equal(await summary.innerText(), "Review not completed.");
          assert.equal(await findings.count(), 0);

          await page.getByRole("button", { name: "Load sample", exact: true }).tap();
          assert.equal(await summary.innerText(), sampleSummary);
          assert.equal(await findings.count(), 4);
          assert.equal(await page.locator("#review-error").isVisible(), false);
          await page.screenshot({ path: resolve(output, width + "-" + theme + ".png"), fullPage: true });

          const recipeLink = page.getByRole("link", { name: "Download employee recipe", exact: true });
          assert.equal(await recipeLink.getAttribute("href"), recipe);
          const downloadPromise = page.waitForEvent("download");
          await recipeLink.tap();
          const download = await downloadPromise;
          const file = await download.path();
          const bundle = JSON.parse(await readFile(file, "utf8"));
          assert.equal(bundle.format, "shiba.employee-bundle.v2");
          assert.equal(bundle.audience, "personal");
          assert.deepEqual(bundle.toolGrants, []);
          assert.deepEqual(bundle.requirements, []);
          assert.ok(bundle.routines.length > 0 && bundle.routines.every((routine: { enabled: boolean }) => routine.enabled === false));

          await page.getByRole("link", { name: "Request a pilot", exact: true }).tap();
          await page.waitForURL(origin + demo);
          const job = page.getByRole("textbox", { name: "Which job do you want to give to an AI employee?" });
          await job.waitFor();
          await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('textarea[name="job"]')?.value === "Shopify launch reviewer pilot: review a product export against our checklist.");
          assert.equal(await job.inputValue(), "Shopify launch reviewer pilot: review a product export against our checklist.");
          assert.equal(await page.getByRole("textbox", { name: "Work email" }).inputValue(), "");
          assert.deepEqual(blockedWrites, [], "The read-only journey attempted a write");
          assert.deepEqual(pageErrors, [], "Unexpected browser JavaScript failure");
          results.push({ width, theme, layout, checker: "PASS", aliasCollision: "PASS", reset: "PASS", inactiveRecipe: "PASS", pilotPrefill: "PASS" });
          console.log("Shopify mobile PASS: " + width + "px " + theme + " — layout, checker, collision, reset, recipe, pilot prefill");
        } catch (error) {
          await page.screenshot({ path: resolve(output, width + "-" + theme + "-failure.png"), fullPage: true }).catch(() => {});
          throw error;
        } finally {
          await context.close();
        }
      }
    }
    assert.equal(results.length, 4);
    status = "PASS";
  } finally {
    await browser.close();
  }
} catch (error) {
  errorMessage = error instanceof Error ? error.stack ?? error.message : String(error);
  process.exitCode = 1;
} finally {
  if (server.listening) await new Promise<void>((ok) => server.close(() => ok()));
  const report = { status, fixture: "local Astro build only", liveStoreActions: false, demoSubmitted: false, results, error: errorMessage };
  await writeFile(resolve(output, "result.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
}
