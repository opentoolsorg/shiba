import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const dist = join(import.meta.dirname, "..", "..", "web", "dist");
// Only `pnpm test:built` sets this; the normal unit-test shard must not race the self-building landing test.
const built = process.env.SHIBA_TEST_BUILT_MARKETING === "1" && existsSync(join(dist, "index.html"));

function walkHtml(dir: string, prefix = ""): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.name.startsWith("_") || entry.name === "pagefind") continue;
		const path = join(dir, entry.name);
		if (entry.isDirectory()) out.push(...walkHtml(path, `${prefix}${entry.name}/`));
		else if (entry.name === "index.html") out.push(`/${prefix}`);
	}
	return out;
}

describe.skipIf(!built)("marketing SEO (built dist)", () => {
	const page = (rel: string) => readFileSync(join(dist, rel), "utf8");

	it("robots.txt points at sitemap.xml and blocks app/api", () => {
		const robots = readFileSync(join(dist, "robots.txt"), "utf8");
		expect(robots).toContain("Sitemap: https://tryshiba.dev/sitemap.xml");
		expect(robots).toMatch(/Disallow: \/api\//);
		expect(robots).toMatch(/Disallow: \/app\//);
	});

	it("robots.txt blocks no page that the sitemap lists", () => {
		const blocked = [...page("robots.txt").matchAll(/^Disallow: (\S+)$/gm)].map((match) => match[1] ?? "");
		const listed = [...page("sitemap.xml").matchAll(/<loc>https:\/\/tryshiba\.dev([^<]*)<\/loc>/g)].map((match) => match[1] ?? "");
		expect(blocked).toContain("/app/");
		expect(listed).toContain("/agents/");
		expect(listed.filter((path) => blocked.some((rule) => path.startsWith(rule)))).toEqual([]);
	});

	it("custom sitemap lists public HTML pages except API operations, with trailing-slash canonicals", () => {
		const sitemap = page("sitemap.xml");
		const locs = [...sitemap.matchAll(/<loc>https:\/\/tryshiba\.dev([^<]*)<\/loc>/g)].flatMap((match) => match[1] ? [match[1]] : []);
		// Redirects and private design previews are deliberately noindex; preview
		// surfaces are fetch-only fragments, not standalone crawlable documents.
		const htmlPaths = walkHtml(dist).filter((path) => {
			if (path.startsWith("/preview-surfaces/")) return false;
			const html = page(join(path.slice(1), "index.html"));
			return !/<meta\b[^>]*name="robots"[^>]*content="[^"]*\bnoindex\b/i.test(html);
		});
		// API operations stay public and indexable, but only the API home
		// belongs in the discovery sitemap. Do not exempt other public pages.
		const apiHome = "/reference/api/";
		const isApiOperation = (path: string) => path.startsWith(apiHome) && path !== apiHome;
		const missing = htmlPaths.filter((path) => !isApiOperation(path) && !locs.includes(path));
		expect(missing).toEqual([]);
		expect(htmlPaths).toContain("/reference/api/approvals/listApprovals/");
		expect(locs).toContain(apiHome);
		expect(locs.filter(isApiOperation)).toEqual([]);
		expect(locs.filter((path) => !htmlPaths.includes(path))).toEqual([]);
		expect(locs.some((path) => path.startsWith("/preview-surfaces/"))).toBe(false);
		for (const loc of locs) {
			expect(loc).toBeDefined();
			if (loc && loc !== "/") expect(loc.endsWith("/")).toBe(true);
			expect(page(join(loc.slice(1), "index.html"))).toContain(`rel="canonical" href="https://tryshiba.dev${loc}"`);
		}
	});

	it("homepage omits BreadcrumbList; docs overview includes it", () => {
		const home = page("index.html");
		expect(home).not.toContain('"@type":"BreadcrumbList"');
		const overview = page("docs/overview/index.html");
		expect(overview).toContain('"@type":"BreadcrumbList"');
		const schemas = [...overview.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)]
			.map((match) => JSON.parse(match[1] ?? "null"));
		const breadcrumb = schemas.find((schema) => schema?.["@type"] === "BreadcrumbList");
		expect(breadcrumb?.itemListElement).toEqual([
			{ "@type": "ListItem", position: 1, name: "Home", item: "https://tryshiba.dev/" },
			{ "@type": "ListItem", position: 2, name: "Docs", item: "https://tryshiba.dev/docs/" },
			{ "@type": "ListItem", position: 3, name: "AI employees for your work", item: "https://tryshiba.dev/docs/overview/" },
		]);
		expect(overview).toContain("og:image");
		expect(overview).toContain("twitter:image");
	});

	it("llms.txt links key marketing and legal pages", () => {
		const llms = page("llms.txt");
		expect(llms).toContain("https://tryshiba.dev/privacy/");
		expect(llms).toContain("https://tryshiba.dev/terms/");
		expect(llms).toContain("https://tryshiba.dev/why-shiba/");
		expect(llms).toContain("https://tryshiba.dev/for-teams/");
	});
});
