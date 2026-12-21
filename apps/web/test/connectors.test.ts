import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { INTEGRATION_CATALOG } from '../../../packages/shared/src/integration-catalog.ts';
import { CURATED_MCP_VENDORS } from '../../../packages/shared/src/curated-mcp-vendors.ts';
import { loadMarketplace } from '../src/lib/marketplace.ts';

// The shared package imports its own files as `.js`. Node runs the `.ts` source here.
registerHooks({
	resolve(specifier, context, next) {
		if (!specifier.startsWith('.') || !specifier.endsWith('.js')) return next(specifier, context);
		return next(specifier.replace(/\.js$/, '.ts'), context);
	},
});
const { CONNECTORS, KIND_JOBS, STATES, connectorState } = await import('../src/data/connectors.ts');
const { FEATURED_INTEGRATIONS } = await import('../../../packages/shared/src/integration-featured-catalog.ts');
const bySlug = (slug: string) => CONNECTORS.find((app) => app.slug === slug);

test('every app has one slug and a logo file, or a letter', () => {
	assert.equal(new Set(CONNECTORS.map((app) => app.slug)).size, CONNECTORS.length);
	for (const app of CONNECTORS) {
		assert.match(app.slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
		if (app.logo) assert.ok(existsSync(new URL(`../public/integration-logos/${app.logo}`, import.meta.url)), app.logo);
		else assert.match(app.name[0]!, /[A-Z]/, app.slug);
		if (app.catalog) assert.ok(INTEGRATION_CATALOG.some((row) => row.id === app.catalog), `${app.slug}: no catalog row ${app.catalog}`);
		if (app.preset) assert.ok(CURATED_MCP_VENDORS.some((vendor) => vendor.catalogId === app.preset), `${app.slug}: no preset ${app.preset}`);
	}
});

test('the state of every app agrees with the product lists', () => {
	for (const app of CONNECTORS) {
		const row = INTEGRATION_CATALOG.find((entry) => entry.id === app.catalog);
		if (app.state === 'built') assert.ok(app.ownGuide || row?.status === 'live', `${app.slug} is not live in the catalog`);
		if (app.through === 'composio') assert.ok(FEATURED_INTEGRATIONS.some((entry) => entry.id === app.slug), `${app.slug} is not a featured app`);
		if (app.through === 'mcp') assert.ok(CURATED_MCP_VENDORS.some((vendor) => vendor.catalogId === app.preset), `${app.slug} has no preset`);
		assert.equal(app.state === 'setup', app.through !== undefined, app.slug);
	}
	// Each live row and each featured app has a page, so the list cannot fall behind the product.
	for (const row of INTEGRATION_CATALOG.filter((entry) => entry.status === 'live')) assert.ok(CONNECTORS.some((app) => app.state === 'built' && app.catalog === row.id), row.id);
	for (const entry of FEATURED_INTEGRATIONS) assert.notEqual(bySlug(entry.id)?.state ?? 'ask', 'ask', entry.id);
});

test('an app without support in the code is never shown as ready', () => {
	assert.deepEqual(connectorState({ slug: 'no-such-app' }), { state: 'ask' });
	assert.equal(connectorState({ slug: 'google-calendar', catalog: 'gmail-calendar' }).state, 'setup', 'Calendar shares a live row with Gmail, but it needs a setup');
	assert.equal(bySlug('figma')?.state, 'ask', 'Figma lets in approved clients only');
	assert.equal(bySlug('shopify')?.state, 'ask');
	for (const app of CONNECTORS.filter((entry) => entry.state === 'ask')) assert.ok(!app.line && !app.guide && !app.market && !app.know, `${app.slug} makes a claim`);
});

test('every ready app has its words, and its links go to pages that exist', () => {
	const listings = new Set(loadMarketplace().items.map((item) => `/marketplace/${item.slug}/`));
	for (const app of CONNECTORS.filter((entry) => entry.state !== 'ask')) {
		assert.ok(app.line && app.know?.length, app.slug);
		assert.ok(app.guide || app.market, `${app.slug} has no guide`);
		assert.equal((app.jobs ?? KIND_JOBS[app.kind]).length, 3, app.slug);
		if (app.market) assert.ok(listings.has(app.market), app.market);
		if (!app.guide) continue;
		const file = ['md', 'mdx'].map((type) => new URL(`../src/content/docs${app.guide!.split('#')[0]!.replace(/\/$/, '')}.${type}`, import.meta.url)).find((url) => existsSync(url));
		assert.ok(file, `${app.guide} has no docs page`);
		const anchor = app.guide.split('#')[1];
		if (anchor) assert.ok(readFileSync(file, 'utf8').toLowerCase().includes(`# ${anchor.replaceAll('-', ' ')}`), `${app.guide} has no such part`);
	}
	assert.deepEqual(Object.keys(STATES), ['built', 'setup', 'ask']);
});
