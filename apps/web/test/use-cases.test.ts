import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { USE_APPS, USE_CASES, USE_GROUPS } from '../src/data/use-cases.ts';

const SLUGS = [
	'ads',
	'bills',
	'call-follow-up',
	'chief-of-staff',
	'content',
	'crm',
	'data',
	'leads',
	'market-watch',
	'meeting-prep',
	'seo',
	'store',
	'support',
];

/** Every word that a visitor can read on the page of one job. */
const words = (value: unknown): string[] =>
	typeof value === 'string'
		? [value]
		: value && typeof value === 'object'
			? Object.values(value).flatMap(words)
			: [];

test('all 13 jobs are there once, each with its own title and description', () => {
	assert.deepEqual(USE_CASES.map((entry) => entry.slug).sort(), SLUGS);
	for (const field of ['name', 'title', 'seoTitle', 'seoDescription'] as const) {
		assert.equal(
			new Set(USE_CASES.map((entry) => entry[field])).size,
			SLUGS.length,
			`${field} is unique`,
		);
	}
});

test('no job is marked live before its live test', () => {
	for (const entry of USE_CASES) {
		assert.equal(entry.stage, 'early', entry.slug);
		assert.match(entry.seoDescription, /In early access\.$/, entry.slug);
	}
});

test('each job has what its page needs', () => {
	for (const entry of USE_CASES) {
		assert.ok(
			USE_GROUPS.some((group) => group.id === entry.group),
			`${entry.slug} group`,
		);
		assert.ok(
			words(entry).every((text) => text.trim() !== ''),
			`${entry.slug} has an empty text`,
		);
		assert.equal(entry.does.length, 3, `${entry.slug} does`);
		assert.equal(entry.asks.length, 3, `${entry.slug} asks`);
		assert.ok(entry.limits.length >= 3, `${entry.slug} limits`);
		assert.match(entry.before, /^Before /, `${entry.slug} says what it asks before`);
		assert.ok(
			entry.seoTitle.length <= 60 && entry.seoDescription.length <= 160,
			`${entry.slug} search texts are short enough`,
		);
		if (entry.film === 'data') assert.equal(entry.slug, 'data');
		else
			assert.ok(
				entry.film.kind === 'job' &&
					entry.film.ask &&
					entry.film.plan?.length === 3 &&
					entry.film.flag &&
					entry.film.why,
				`${entry.slug} film`,
			);
		assert.ok(
			entry.apps.length > 0 && entry.apps.every((slug) => slug in USE_APPS),
			`${entry.slug} apps`,
		);
	}
	for (const { name, logo } of Object.values(USE_APPS)) {
		if (logo)
			assert.ok(existsSync(new URL(`../public/integration-logos/${logo}`, import.meta.url)), name);
	}
});

test('the words keep the rules: no banned lines, no contractions, 15 words at most', () => {
	const banned =
		/approve every move|while you sleep|start free trial|automatically|\w'(?:t|s|re|ll|ve)\b/i;
	for (const entry of USE_CASES) {
		for (const text of words(entry)) {
			assert.doesNotMatch(text, banned, `${entry.slug}: ${text}`);
			for (const sentence of text.split(/[.?!]\s/))
				assert.ok(sentence.split(/\s+/).length <= 15, `${entry.slug}: ${sentence}`);
		}
	}
});
