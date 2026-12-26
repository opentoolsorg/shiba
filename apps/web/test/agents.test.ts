import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { AGENT_GROUPS } from '../src/data/agents.ts';
import { USE_CASES } from '../src/data/use-cases.ts';
import { groupedAgents, loadAgents } from '../src/lib/agents.ts';
import { readTemplatePacks } from '../src/lib/marketplace.ts';

test('each job and each template is on the Agents page once', () => {
	const slugs = [
		...USE_CASES.map((job) => job.slug),
		...readTemplatePacks().map((pack) => pack.id),
	];
	assert.deepEqual(AGENT_GROUPS.flatMap((group) => group.agents).sort(), slugs.sort());
});

test('a card says what is not ready, and promises an example only where one exists', () => {
	const agents = loadAgents();
	assert.deepEqual(
		{
			note: agents.get('bills')?.note,
			action: agents.get('bills')?.action,
			href: agents.get('bills')?.href,
		},
		{ note: 'Early access', action: 'See an example', href: '/use-cases/bills/' },
	);
	assert.deepEqual(
		{
			note: agents.get('sales-report')?.note,
			action: agents.get('sales-report')?.action,
			href: agents.get('sales-report')?.href,
		},
		{ note: 'Preview', action: 'See how it works', href: '/marketplace/sales-report/' },
	);
	assert.equal(agents.get('client-report-writer')?.note, undefined);
	assert.equal(groupedAgents(agents).flatMap((group) => group.agents).length, agents.size);
});

test('the old Employees and Use cases pages open the Agents page', () => {
	const redirects = readFileSync(new URL('../public/_redirects', import.meta.url), 'utf8').split(
		'\n',
	);
	for (const from of ['/employees', '/employees/', '/use-cases', '/use-cases/'])
		assert.ok(redirects.includes(`${from} /agents/ 301`), from);
});
