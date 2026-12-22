import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { findRepoRoot, loadMarketplace, readTemplatePacks } from '../src/lib/marketplace.ts';

const templateDirs = readdirSync(new URL('../../../templates/', import.meta.url), { withFileTypes: true })
	.filter((entry) => entry.isDirectory())
	.map((entry) => entry.name);

test('loads every template pack with its required fields', () => {
	const packs = readTemplatePacks(findRepoRoot());
	assert.equal(packs.length, templateDirs.length);
	assert.deepEqual(packs.map((p) => p.id).sort(), templateDirs.sort());
	for (const pack of packs) {
		for (const field of ['id', 'name', 'description', 'categories', 'skills', 'plugins', 'version'] as const) {
			assert.ok(pack[field] !== undefined && pack[field] !== '', `${pack.id} has ${field}`);
		}
	}
	const templates = loadMarketplace().items.filter((item) => item.type === 'template');
	assert.equal(templates.length, templateDirs.length);
	for (const item of templates) assert.ok(item.status === 'Available' || item.status === 'Preview', item.slug);
});

test('every listing has a unique slug', () => {
	const slugs = loadMarketplace().items.map((item) => item.slug);
	assert.equal(new Set(slugs).size, slugs.length);
});

test('lists the four static plugin package formats as Preview plugins', () => {
	const plugins = loadMarketplace().items.filter((item) => item.type === 'plugin');
	assert.deepEqual(plugins.map((p) => p.name).sort(), [
		'ChatGPT-style package',
		'Grok-style package',
		'Hermes-style package',
		'OpenClaw-style package',
	]);
	for (const plugin of plugins) {
		assert.equal(plugin.status, 'Preview', plugin.slug);
		assert.equal(plugin.install.steps.length, 5, `${plugin.slug} has the five import steps`);
		assert.ok(plugin.accepts?.accepted.length && plugin.accepts.rejected.length, `${plugin.slug} lists accepted and rejected input`);
	}
});
