import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AGENT_TEMPLATES, CURATED_MCP_VENDORS, INTEGRATION_CATALOG } from "@shiba/shared";
import { describe, expect, it } from "vitest";
import { SKILL_LIBRARY } from "../src/skill-library/index.js";

// These read apps/web's *built* output — they only have meaning after
// `pnpm build`. CI runs them via `pnpm test:built` as a post-build step;
// the skip keeps `pnpm test` (which runs before dist exists) green
// locally instead of failing on a stale or absent build.
const root = join(import.meta.dirname, "..", "..", "web", "dist");
// Only `pnpm test:built` sets this; the normal unit-test shard must not race the self-building landing test.
const built =
  process.env.SHIBA_TEST_BUILT_MARKETING === "1" &&
  existsSync(join(root, "waitlist", "index.html"));

describe.skipIf(!built)("new marketing pages", () => {
  const page = (path: string) => readFileSync(join(root, path), "utf8");

  it("renders grouped mega navigation with disclosure metadata", () => {
    const html = page("index.html");
    const header = html.split("<header")[1]?.split("</header>")[0] ?? "";
    for (const id of ["features", "employees", "industries", "integrations", "resources"]) {
      expect(header).toContain(`aria-controls="${id}-menu"`);
      expect(header).toContain(`id="${id}-menu"`);
      expect(header).toContain(`aria-labelledby="${id}-trigger"`);
    }
    expect(header).toContain("Approval gates");
    expect(header).toContain("App catalog");
    expect(header).toContain("Preview of the Shiba approval queue");
    expect(header.match(/data-nav-dropdown/g) ?? []).toHaveLength(5);
  });

  it("resolves every mega-navigation destination and fragment", () => {
    const source = readFileSync(join(import.meta.dirname, "..", "..", "web", "src", "data", "marketing-navigation.ts"), "utf8");
    const hrefs = [...new Set([...source.matchAll(/href: '([^']+)'/g)].map((match) => match[1]).filter((href): href is string => Boolean(href)))];
    expect(hrefs.length).toBeGreaterThan(40);
    for (const href of hrefs) {
      const [path = "", fragment] = href.split("#");
      const route = path === "/" ? "index.html" : join(path.replace(/^\/+/, ""), "index.html");
      const file = join(root, route);
      if (!existsSync(file)) throw new Error("Missing mega-nav route " + href);
      if (fragment) {
        const html = readFileSync(file, "utf8");
        if (!html.includes('id="' + fragment + '"')) throw new Error("Missing mega-nav fragment " + href);
      }
    }
  });

  it("replaces the shared header self-host CTA with the canonical GitHub stars link", () => {
    for (const route of [
      "index.html",
      "why-shiba/index.html",
      "integrations/index.html",
      "waitlist/index.html",
      "blog/index.html",
    ]) {
      const html = page(route);
      const header = html.split("<header")[1]?.split("</header>")[0] ?? "";
      expect(header).toContain("data-github-stars");
      expect(header).toContain('href="https://github.com/opentoolsorg/shiba"');
      expect(header).toContain('aria-label="Star Shiba on GitHub"');
      expect(header).toMatch(/data-github-stars-count[^>]*>Star<\/span>/);
      expect(header).not.toMatch(/>\s*Self-host\s*</);
      // No fabricated build-time star count: the client enhances this useful link.
      expect(header).not.toMatch(/data-github-stars-count[^>]*>\d/);
      expect(html).toContain('href="/docs/self-hosting/"');
    }
  });

  it("lists the app catalog, MCP presets and skill library without claiming connected accounts", () => {
    const html = page("integrations/index.html");
    for (const entry of [...INTEGRATION_CATALOG, ...CURATED_MCP_VENDORS, ...SKILL_LIBRARY]) {
      expect(html).toContain(entry.name.replaceAll("&", "&amp;"));
    }
    for (const section of ["app-catalog", "mcp-presets", "skill-templates"]) {
      expect(html).toContain(`href="#${section}"`);
      expect(html).toContain(`id="${section}"`);
    }
    expect(html).toContain(`${INTEGRATION_CATALOG.length} app entries`);
    expect(html).toContain(`${CURATED_MCP_VENDORS.length} MCP presets`);
    expect(html).toContain(`${SKILL_LIBRARY.length} skill templates`);
    expect(html).toContain("Catalog entries, not connected accounts.");
    expect(html).toContain("Skills do not connect accounts.");
    expect(html).toContain("No automatic execution or publishing.");
    expect(html).toContain("A marketplace of capabilities.");
    expect(html).toContain("No automatic authority.");
    expect(html).toContain(`${AGENT_TEMPLATES.length} role briefs`);
    for (const fragment of ["marketplace-employee-templates", "marketplace-plugin-packages", "marketplace-memory-sources"]) {
      expect(html).toContain(`id="${fragment}"`);
    }
    for (const copy of [
      "Agent package imports",
      "Memory and private sources",
      "Nothing is installed, connected, executed, or granted before review.",
      "Memory is inspectable and forgettable; it is not a marketplace plugin yet.",
    ]) {
      expect(html).toContain(copy);
    }
    expect(html).toContain('id="catalog-filter"');
    expect(html).toContain("Showing all catalog entries.");
    expect(html).toContain("Same marketplace.");
    expect(html).toContain("Same deployment boundary.");
    expect(html).toContain("A local self-hosted installation and a cloud deployment use the same authenticated APIs");
    expect(html).toContain("grant only scoped employee access");
  });

  it("publishes distinct, canonical and indexable story and signup pages with light and dark theme support", () => {
    const why = page("why-shiba/index.html");
    const essay = page("blog/why-i-built-shiba/index.html");
    const waitlist = page("waitlist/index.html");
    expect(why).toContain('href="https://tryshiba.dev/why-shiba/"');
    expect(waitlist).toContain('href="https://tryshiba.dev/waitlist/"');
    expect(why).toContain("AI employees without surrendering the company.");
    expect(why).toContain("Three claims you can inspect");
    expect(essay).toContain("Choosing a tool");
    expect(essay).toContain("I wanted background execution");
    expect(why).not.toMatch(/cloudroom/i);
    expect(waitlist).toContain('id="waitlist-form"');
    expect(waitlist).toContain('name="consent"');
    expect(waitlist).toContain('name="interest"');
    expect(waitlist).toContain("/api/waitlist");
    // Theme toggle support
    expect(waitlist).toContain("theme-toggle-btn");
    expect(why).toContain("theme-toggle-btn");
    expect(waitlist).toContain("shiba-theme");
    // Founder-voice narrative body copy lives on the blog essay; the buyer page keeps the licence claim.
    expect(essay).toContain("I wanted background execution");
    expect(why).toContain("AGPL-3.0-only");
  });
});
