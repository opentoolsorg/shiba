import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PROOF, proofProblems, proofReady, type Proof } from '../src/data/proof.ts';

const run = {
	date: '2026-12-01',
	title: 'A bug fix, from ask to pull request',
	summary: 'One approved run in a real repository.',
	video: { src: '/assets/proof/run.webm', poster: '/assets/proof/run.jpg' },
	receipt: 'https://github.com/opentoolsorg/shiba/blob/main/docs/verification/run.md',
};
const quote = { quote: 'It asked before it acted.', name: 'Ada Example', role: 'Head of operations', company: 'Example Co' };

test('the shipped config is empty, so the home page shows no proof section', () => {
	assert.equal(PROOF.run, null);
	assert.deepEqual(PROOF.quotes, []);
	assert.deepEqual(proofProblems(PROOF), []);
	assert.equal(proofReady(PROOF), false);
});

test('a valid run or quote is ready to render', () => {
	assert.equal(proofReady({ run, quotes: [] }), true);
	assert.equal(proofReady({ run: null, quotes: [quote] }), true);
	assert.equal(proofReady({ run, quotes: [{ ...quote, link: 'https://example.com/post' }] }), true);
});

test('the run needs a real ISO date', () => {
	for (const date of ['2026-13-01', '2026-02-30', '01/12/2026', '2026-12-1', '']) {
		const proof: Proof = { run: { ...run, date }, quotes: [] };
		assert.equal(proofReady(proof), false, date);
		assert.ok(proofProblems(proof).some((p) => p.startsWith('run.date')), date);
	}
});

test('every text field must be filled', () => {
	assert.deepEqual(proofProblems({ run: { ...run, title: ' ' }, quotes: [] }), ['run.title is empty']);
	assert.deepEqual(proofProblems({ run: { ...run, summary: '' }, quotes: [] }), ['run.summary is empty']);
	for (const key of ['quote', 'name', 'role', 'company'] as const) {
		assert.deepEqual(proofProblems({ run: null, quotes: [{ ...quote, [key]: '' }] }), [`quotes[0].${key} is empty`]);
	}
});

test('links must be https or site-relative', () => {
	for (const bad of ['http://example.com/a', 'javascript:alert(1)', '//example.com/a', 'assets/run.webm']) {
		assert.equal(proofReady({ run: { ...run, receipt: bad }, quotes: [] }), false, bad);
		assert.equal(proofReady({ run: { ...run, video: { ...run.video, src: bad } }, quotes: [] }), false, bad);
		assert.equal(proofReady({ run: null, quotes: [{ ...quote, link: bad }] }), false, bad);
	}
});
