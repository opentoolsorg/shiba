/**
 * Guards the custom landing page against a Starlight upgrade reclaiming the
 * index route. Builds the Astro site when `apps/web/dist` is missing or older
 * than the page sources, so `pnpm test` does not depend on a prior `pnpm build`.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, test } from "vitest";

const webRoot = join(import.meta.dirname, "..", "..", "web");
const distRoot = join(webRoot, "dist");
const indexPath = join(distRoot, "index.html");

function newestMtime(dir: string): number {
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".astro") continue;
    const path = join(dir, entry.name);
    newest = Math.max(newest, entry.isDirectory() ? newestMtime(path) : statSync(path).mtimeMs);
  }
  return newest;
}

function landingBuildIsCurrent(): boolean {
  if (!existsSync(indexPath)) return false;
  const builtAt = statSync(indexPath).mtimeMs;
  const config = join(webRoot, "astro.config.ts");
  return builtAt >= newestMtime(join(webRoot, "src")) && builtAt >= statSync(config).mtimeMs;
}

function ensureLandingBuild(): void {
  if (landingBuildIsCurrent()) return;
  const astroBin = join(webRoot, "node_modules", ".bin", process.platform === "win32" ? "astro.cmd" : "astro");
  const astroConfigHome = mkdtempSync(join(tmpdir(), "shiba-marketing-astro-"));
  let result: ReturnType<typeof spawnSync>;
  try {
    result = spawnSync(astroBin, ["build"], {
      cwd: webRoot,
      stdio: "inherit",
      env: {
        ...process.env,
        XDG_CONFIG_HOME: astroConfigHome,
        XDG_CACHE_HOME: astroConfigHome,
        XDG_DATA_HOME: astroConfigHome,
      },
    });
  } finally {
    rmSync(astroConfigHome, { recursive: true, force: true });
  }
  if (result.status !== 0 || !existsSync(indexPath)) {
    throw new Error(`astro build failed (${result.status ?? "no exit"})`);
  }
}

ensureLandingBuild();

describe("marketing landing page", () => {
  const html = () => readFileSync(indexPath, "utf-8");

  test("renders the custom landing page, not the Starlight splash", () => {
    const markup = html();
    expect(markup).toContain("Shiba: AI employees that ask before they act");
    expect(markup).toContain('href="/docs/self-hosting/"');
    expect(markup).toContain('id="home-title"');
    const heading = markup.match(/<h1\b[^>]*id="home-title"[^>]*>([\s\S]*?)<\/h1>/)?.[1]
      ?.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    expect(heading).toBe("AI employees that ask before they act.");
    expect(markup.match(/<h1\b/g)).toHaveLength(1);
    expect(markup).not.toMatch(/approve every move/i);
    expect(markup).toContain('id="jobs"');
    expect(markup).toContain('id="work"');
    // The sample screens say that they are examples, and that no task starts before approval.
    expect(markup).toContain("data-home-board");
    expect(markup).toContain("Example screens with made-up names.");
    expect(markup).toContain("Nothing starts before your yes.");
    expect(markup).not.toContain("manga-panel");
    for (const scheme of ["light", "dark"]) {
      expect(markup).toMatch(new RegExp(`<meta name="theme-color" content="#[0-9a-f]{6}" media="\\(prefers-color-scheme: ${scheme}\\)"`));
    }
    expect(markup).toContain("theme-toggle-btn");
    expect(markup).toContain("AGPL-3.0");
  });

  test("every referenced asset exists in the build output", () => {
    const refs = [...new Set([...html().matchAll(/\/(?:assets|landing|integration-logos)\/[\w/.-]+\.(?:png|webp|svg|jpg)/g)].map((match) => match[0]))];
    expect(refs).toEqual(expect.arrayContaining(["/assets/street/town.jpg", "/assets/street/lights.webp"]));
    const missing = refs.filter((ref) => !existsSync(join(distRoot, ref.replace(/^\//, ""))));
    expect(missing).toEqual([]);
  });

  test("carries no third-party branding or scraped assets", () => {
    expect(html().toLowerCase()).not.toContain("capy");
  });
});
