import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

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

  // By class, because example screens on a page may hold their own header and footer elements.
  const part = (html: string, tag: "header" | "footer") =>
    html.split(`<${tag} class="site${tag.slice(0, 4)}"`)[1]?.split(`</${tag}>`)[0] ?? "";

  it("renders the shared menu with disclosure metadata", () => {
    const header = part(page("index.html"), "header");
    for (const id of ["product", "agents", "resources"]) {
      expect(header).toContain(`aria-controls="pane-${id}"`);
      expect(header).toContain(`id="pane-${id}"`);
    }
    expect(header.match(/data-menu[^>]*aria-expanded="false"/g) ?? []).toHaveLength(3);
    for (const href of ["/how-it-works/", "/agents/", "/marketplace/", "/for-teams/", "/pricing/", "/docs/", "/blog/", "/research/", "/waitlist/", "/demo/"]) {
      expect(header).toContain(`href="${href}"`);
    }
    expect(header).not.toContain('href="/integrations/"');
  });

  it("resolves every header and footer destination and fragment", () => {
    const html = page("index.html");
    const hrefs = [...new Set([...(part(html, "header") + part(html, "footer")).matchAll(/href="(\/[^"]*)"/g)].map((match) => match[1] ?? ""))];
    expect(hrefs.length).toBeGreaterThan(20);
    const missing = hrefs.filter((href) => {
      const { pathname, searchParams, hash } = new URL(href, "https://tryshiba.dev");
      const fragment = hash ? hash.slice(1) : undefined;
      const file = join(root, pathname, "index.html");
      // A link to one group of agents needs that group on the page.
      const group = searchParams.get("group");
      if (group && !readFileSync(file, "utf8").includes(`data-group="${group}"`)) return true;
      return !existsSync(file) || (fragment !== undefined && !readFileSync(file, "utf8").includes(`id="${fragment}"`));
    });
    expect(missing).toEqual([]);
  });

  it("shows the canonical GitHub stars link in the shared header", () => {
    for (const route of [
      "index.html",
      "why-shiba/index.html",
      "marketplace/index.html",
      "waitlist/index.html",
      "blog/index.html",
    ]) {
      const header = part(page(route), "header");
      const footer = part(page(route), "footer");
      expect(header).toContain("data-github-stars");
      expect(header).toContain('href="https://github.com/opentoolsorg/shiba"');
      expect(header).toContain('aria-label="Star Shiba on GitHub"');
      expect(header).toMatch(/data-github-stars-count[^>]*>Star<\/span>/);
      // No fabricated build-time star count: the client enhances this useful link.
      expect(header).not.toMatch(/data-github-stars-count[^>]*>\d/);
      expect(footer).not.toContain("data-github-stars");
      expect(footer).toContain('href="/docs/self-hosting/"');
    }
  });

  it("keeps the old links to the employees and the use cases", () => {
    for (const old of ["employees", "use-cases"]) expect(page(`${old}/index.html`)).toContain('url=/agents/"');
    for (const role of ["marketing", "operations", "research", "engineering", "sales", "support", "design", "product", "qa-testing"]) {
      expect(page("agents/index.html")).toContain(`id="${role}"`);
    }
  });

  it("redirects the retired integrations page and serves the planned prices", () => {
    expect(page("integrations/index.html")).toContain('url=/marketplace/?type=integration"');
    const pricing = page("pricing/index.html");
    expect(pricing).toContain('rel="canonical" href="https://tryshiba.dev/pricing/"');
    expect(pricing).toContain("not on sale yet");
    expect(pricing).not.toContain('http-equiv="refresh"');
  });

  it("publishes distinct, canonical and indexable story and signup pages with light and dark theme support", () => {
    const why = page("why-shiba/index.html");
    const essay = page("blog/why-i-built-shiba/index.html");
    const waitlist = page("waitlist/index.html");
    expect(why).toContain('href="https://tryshiba.dev/why-shiba/"');
    expect(waitlist).toContain('href="https://tryshiba.dev/waitlist/"');
    expect(why).toContain("AI employees that stay yours.");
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

  it("publishes the for-teams page without prices", () => {
    const teams = page("for-teams/index.html");
    expect(teams).toContain('rel="canonical" href="https://tryshiba.dev/for-teams/"');
    expect(teams).toContain("AGPL-3.0-only");
    expect(teams).toContain('href="/security/"');
    expect(teams).toContain('href="/pricing/"');
    expect(teams).toContain('href="/demo/"');
    const main = teams.split("<main")[1]?.split("</main>")[0] ?? "";
    expect(main).not.toMatch(/\$\d/);
  });
});
