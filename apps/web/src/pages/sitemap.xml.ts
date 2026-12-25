import { getCollection } from 'astro:content';
import { entryRouteKey, getCollectionUrl, getVersionStatus, getVisibleEntries, isDiscoverable } from '@cloudflare/nimbus-docs/runtime';
import { getPublishedPosts } from '../lib/journal';
import { pageCount, pageHref } from '../lib/blog-listing';
import { FEATURES, INDUSTRIES, RESEARCH_GUIDES } from '../data/marketing-catalogs';
import { CONNECTORS, connectorPath } from '../data/connectors';
import { USE_CASES } from '../data/use-cases';
import { loadMarketplace } from '../lib/marketplace';

const SITE = 'https://tryshiba.dev';
const day = (d: Date) => d.toISOString().slice(0, 10);
const escapeXml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function GET() {
	const docs = await getCollection('docs');
	const posts = await getPublishedPosts();
	const postDay = (p: (typeof posts)[number]) => day(p.data.updatedDate ?? p.data.pubDate);
	const newest = (ps: typeof posts) => ps.map(postDay).sort().at(-1);

	// Only editorial posts have verified dates. Do not substitute commit or build
	// dates for content modification dates on pages without an explicit date.
	const entries: Array<{ path: string; lastmod?: string }> = [
		{ path: '/' },
		{ path: '/how-it-works/' },
		{ path: '/company-brain/' },
		{ path: '/custom-agents/' },
		{ path: '/connectors/' },
		{ path: '/why-shiba/' },
		{ path: '/licensing/' },
		{ path: '/pricing/' },
		{ path: '/demo/' },
		{ path: '/security/' },
		{ path: '/compare/viktor/' },
		{ path: '/blog/why-i-built-shiba/' },
		{ path: '/about/' },
		{ path: '/waitlist/' },
		{ path: '/network/' },
		{ path: '/marketplace/' },
		{ path: '/employees/' },
		{ path: '/features/' },
		{ path: '/industries/' },
		{ path: '/use-cases/' },
		{ path: '/solutions/shopify/' },
		{ path: '/research/' },
		{ path: '/blog/', lastmod: newest(posts) },
		{ path: '/privacy/' },
		{ path: '/terms/' },
	];

	// Match the category template's noindex threshold for thin archives.
	for (const category of new Set(posts.map((p) => p.data.category))) {
		const categoryPosts = posts.filter((p) => p.data.category === category);
		if (categoryPosts.length < 2) continue;
		entries.push({ path: `/blog/category/${category}/`, lastmod: newest(categoryPosts) });
		for (let page = 2; page <= pageCount(categoryPosts.length); page++) entries.push({ path: pageHref(`/blog/category/${category}`, page) });
	}
	for (let page = 2; page <= pageCount(posts.length); page++) entries.push({ path: pageHref('/blog', page) });
	for (const post of posts) entries.push({ path: `/blog/${post.id}/`, lastmod: postDay(post) });
	for (const item of FEATURES) entries.push({ path: `/features/${item.slug}/` });
	for (const item of INDUSTRIES) entries.push({ path: `/industries/${item.slug}/` });
	for (const entry of USE_CASES) entries.push({ path: `/use-cases/${entry.slug}/` });
	for (const item of RESEARCH_GUIDES) entries.push({ path: `/research/${item.slug}/` });
	// Apps in the "ask" state are noindex: Shiba has nothing real to say about them yet.
	for (const app of CONNECTORS) if (app.state !== 'ask') entries.push({ path: connectorPath(app) });
	// Planned marketplace listings are noindex: they carry only a name and a category.
	const marketplace = loadMarketplace();
	for (const category of marketplace.categories) {
		if (marketplace.items.some((item) => !item.noindex && item.categories.includes(category.slug))) entries.push({ path: `/marketplace/category/${category.slug}/` });
	}
	for (const item of marketplace.items) if (!item.noindex) entries.push({ path: `/marketplace/${item.slug}/` });
	entries.push({ path: '/docs/' });
	for (const d of docs.filter((d) => d.id !== '404' && isDiscoverable(d))) {
		entries.push({
			path: `/${entryRouteKey(d.id)}/`.replace(/\/+/g, '/'),
		});
	}
	const apiRoot = await getCollectionUrl('api');
	for (const entry of await getVisibleEntries(['api'])) {
		const status = entry.data.version ? await getVersionStatus(`api@${entry.data.version}`) : null;
		if (!isDiscoverable(entry) || status?.isHidden) continue;
		entries.push({
			path: `${apiRoot}/${entryRouteKey(entry.id)}/`.replace(/\/+/g, '/'),
		});
	}

	const unique = new Map<string, string | undefined>();
	for (const e of entries) if (!e.path.startsWith('/404') && !unique.has(e.path)) unique.set(e.path, e.lastmod);

	const urls = [...unique]
		.map(([path, lastmod]) => `  <url>\n    <loc>${escapeXml(new URL(path, SITE).href)}</loc>${lastmod ? `\n    <lastmod>${lastmod}</lastmod>` : ''}\n  </url>`)
		.join('\n');

	return new Response(
		`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
		{ headers: { 'Content-Type': 'application/xml; charset=utf-8' } },
	);
}
