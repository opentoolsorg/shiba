import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const root = process.cwd();
const repoRoot = join(root, "..", "..");
const tokensPath = join(repoRoot, "packages", "theme", "tokens.css");
const designPath = join(repoRoot, "design.md");
const tokens = readFileSync(tokensPath, "utf8");
const design = readFileSync(designPath, "utf8");

test("canonical theme tokens match the design contract", () => {
  for (const value of [
    "#3b32e8",
    "#2a1aa8",
    "#b1a6ff",
    "#cfc6ff",
    "#f0127f",
    "#7CB342",
    "#f59e0b",
    "#d97757",
    "#07070a",
    "#050507",
    "#17171d",
    "#f3f4f8",
  ]) {
    assert.ok(tokens.includes(value), `tokens.css contains ${value}`);
    assert.ok(design.includes(value), `design.md contains ${value}`);
  }
  assert.match(tokens, /--radius-control: 0\.45rem/);
  assert.match(tokens, /--radius-card-lg: 1\.5rem/);
  assert.match(tokens, /--radius-full: 9999px/);
  assert.match(tokens, /--overlay-blur: 6px/);
  assert.match(tokens, /--dur-med: 220ms/);
  assert.match(tokens, /@keyframes shiba-shimmer/);
});

test("one generated theme serves web attribute theming and dashboard class theming", () => {
  assert.ok(tokens.includes(":root[data-theme='dark']"));
  assert.ok(tokens.includes(":root[data-mode='dark']"));
  assert.ok(tokens.includes(".dark, html.dark"));
  assert.ok(tokens.includes("prefers-reduced-motion"));
});

test("explicit light selections suppress the system dark fallback", () => {
  assert.ok(
    tokens.includes(":root:not([data-theme='light']):not([data-mode='light']):not(.light)"),
    "media fallback excludes every explicit light selector",
  );
  const docsLayout = readFileSync(join(root, "src", "layouts", "BaseLayout.astro"), "utf8");
  assert.ok(
    docsLayout.includes('root.setAttribute("data-mode", mode)'),
    "docs emit data-mode for resolved light as well as dark",
  );
  const dashboardBoot = readFileSync(join(repoRoot, "apps", "frontend", "public", "assets", "theme-bootstrap.js"), "utf8");
  assert.ok(dashboardBoot.includes("root.classList.toggle('light', !dark)"));
});

test("pending approval states do not use continuous progress shimmer", () => {
  const screenshot = readFileSync(join(root, "src", "components", "landing", "ThemedScreenshot.astro"), "utf8");
  assert.ok(screenshot.includes("Awaiting approval"));
  assert.ok(!screenshot.includes("shimmer-text"), "blocked approval state is static");
});


test("dashboard shell compatibility tokens consume the canonical system", () => {
  const frontend = readFileSync(join(repoRoot, "apps", "frontend", "src", "styles.css"), "utf8");
  assert.ok(frontend.includes("--shiba-shell-bg: var(--background)"));
  assert.ok(frontend.includes("--shiba-status-review: var(--accent)"));
  assert.ok(frontend.includes("--shiba-elev-1: var(--shadow-card)"));
  assert.ok(!frontend.includes("--muted-light: #71717a"), "canonical dark muted token is not overwritten");
  assert.ok(!frontend.includes("--sidebar-surface: #18181b"), "canonical dark sidebar token is not overwritten");
  assert.ok(tokens.includes("--overlay: var(--scrim)"), "overlay alias stays token indirection");
});

test("legacy web aliases remain indirection rather than new color systems", () => {
  const landing = readFileSync(join(root, "src", "styles", "landing.css"), "utf8");
  for (const line of landing.split("\n")) {
    if (!/^\s*--lp-[^:]+:\s*/.test(line) || line.includes("--lp-gutter")) continue;
    assert.match(line, /var\(--[a-z0-9-]+\)/, `landing alias is token indirection: ${line.trim()}`);
  }
  const marketing = readFileSync(join(root, "src", "layouts", "MarketingPage.astro"), "utf8");
  assert.ok(!marketing.includes("--accent: #"), "marketing does not hardcode the accent");
});

function* sourceFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === "dist") continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* sourceFiles(path);
    else if (/\.(css|astro|tsx|ts)$/.test(entry)) yield path;
  }
}

test("legacy paper, navy, and teal brand literals do not re-enter web source", () => {
  const forbidden = /#fbf8f1|#131209|#f6f4ed|#0000a8|#000078|#9cbce2|#b8d0ee|#0b9f95|#2dd4bf/i;
  for (const file of sourceFiles(join(root, "src"))) {
    const content = readFileSync(file, "utf8");
    assert.equal(forbidden.test(content), false, `${file} contains a superseded brand literal`);
  }
});
