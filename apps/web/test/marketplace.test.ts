import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { findRepoRoot, loadMarketplace, readTemplatePacks } from '../src/lib/marketplace.ts';

const templateDirs = readdirSync(new URL('../../../templates/', import.meta.url), { withFileTypes: true })
	.filter((entry) => entry.isDirectory())
	.map((entry) => entry.name);

test('loads every template pack with its required fields', () => {
	const packs = readTemplatePacks(findRepoRoot());
	assert.equal(packs.length, 12);
	assert.deepEqual(packs.map((p) => p.id).sort(), templateDirs.sort());
	for (const pack of packs) {
		for (const field of ['id', 'name', 'description', 'categories', 'skills', 'plugins', 'version'] as const) {
			assert.ok(pack[field] !== undefined && pack[field] !== '', `${pack.id} has ${field}`);
		}
	}
	const templates = loadMarketplace().items.filter((item) => item.type === 'template');
	assert.equal(templates.length, 12);
	for (const item of templates) assert.ok(item.status === 'Available' || item.status === 'Preview', item.slug);
});

test('every listing has a unique slug', () => {
	const slugs = loadMarketplace().items.map((item) => item.slug);
	assert.equal(new Set(slugs).size, slugs.length);
});
