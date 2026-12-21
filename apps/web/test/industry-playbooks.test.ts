import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { INDUSTRY_PLAYBOOKS } from '../src/data/industry-playbooks.ts';
import { INDUSTRIES } from '../src/data/marketing-catalogs.ts';

const publicRoot = new URL('../public', import.meta.url).pathname;

test('every industry detail page has a Rerun-style playbook with real local integration marks', () => {
  for (const industry of INDUSTRIES) {
    const playbook = INDUSTRY_PLAYBOOKS[industry.slug];
    assert.ok(playbook, `${industry.slug} playbook exists`);
    assert.equal(playbook.cards.length, 6, `${industry.slug} has six workflow cards`);
    assert.equal(playbook.painPoints.length, 3, `${industry.slug} has three pain points`);
    assert.match(playbook.lead, /human|approval|review|outside the template/i, `${industry.slug} keeps a control boundary`);
    for (const card of playbook.cards) {
      assert.ok(card.title.length > 8, `${industry.slug} card title`);
      assert.ok(card.description.length > 60, `${industry.slug} card description`);
      assert.equal(card.logos.length, 3, `${industry.slug} logo count`);
      for (const logo of card.logos) assert.ok(existsSync(join(publicRoot, logo.src)), `${logo.label} logo exists`);
    }
  }
});

test('homepage leads with outcomes and gives visitors a path to the sample work', () => {
  const page = readFileSync(new URL('../src/pages/index.astro', import.meta.url), 'utf8');
  const examples = readFileSync(new URL('../src/components/landing/WorkExamples.astro', import.meta.url), 'utf8');
  assert.match(page, /href="#work-examples"/);
  assert.ok(page.indexOf('<WorkExamples />') < page.indexOf('<EmployeeCast />'));
  assert.ok(page.indexOf('<WorkExamples />') < page.indexOf('<ThemedScreenshot />'));
  assert.match(examples, /type="radio" name="shiba-home-example"/);
  assert.match(examples, /No Shopify connection or store changes/);
  assert.match(examples, /@supports selector\(:has\(\*\)\)/);
});

test('playbook integration names and captions remain available to screen readers', () => {
  const detail = readFileSync(new URL('../src/components/marketing/DetailPage.astro', import.meta.url), 'utf8');
  assert.equal(detail.includes('class="playbook-visual" aria-hidden="true"'), false);
  assert.match(detail, /alt=\{itemLogo\.label\}/);
  assert.match(detail, /class="mock-window"/);
  assert.match(detail, /No external action/);
  assert.equal(detail.includes('class="playbook-art"'), false);
});

test('playbook mock layout reserves space for context badges and footers', () => {
  const detail = readFileSync(new URL('../src/components/marketing/DetailPage.astro', import.meta.url), 'utf8');
  assert.equal(detail.includes('.mock-sources { position: absolute'), false);
  assert.match(detail, /\.mock-body \{[^}]*min-height: 0;[^}]*overflow: hidden/);
  assert.match(detail, /\.mock-window \{[^}]*min-height: 0/);
  assert.match(detail, /\.playbook-caption \{[^}]*align-self: flex-start/);
  assert.match(detail, /\.playbook-visual \{[^}]*height: 320px/);
});
