import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const readDoc = (name: string) => readFile(new URL(`../src/content/docs/docs/${name}`, import.meta.url), 'utf8');
const readSource = (path: string) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

const guides = [
  { file: 'desktop.md', route: '/docs/desktop/' },
  { file: 'work-review.md', route: '/docs/work-review/' },
  { file: 'collaboration.md', route: '/docs/collaboration/' },
  { file: 'settings.md', route: '/docs/settings/' },
  { file: 'custom-apis.md', route: '/docs/custom-apis/' },
];

test('every user guide has a title, a description, and a sidebar entry', async () => {
  const config = await readSource('astro.config.ts');
  for (const { file, route } of guides) {
    const source = await readDoc(file);
    assert.match(source, /^---\ntitle: .+\ndescription: .+\n---/, `${file} frontmatter`);
    assert.ok(config.includes(`link: '${route}'`), `${file} is not in the sidebar`);
  }
});

test('desktop guide states the unsigned GitHub release and what Gatekeeper does', async () => {
  const desktop = await readDoc('desktop.md');
  assert.match(desktop, /unsigned GitHub release/i);
  assert.match(desktop, /no Apple Developer ID/i);
  assert.match(desktop, /notarize/i);
  assert.match(desktop, /Open Anyway/);
  assert.match(desktop, /xattr -dr com\.apple\.quarantine/);
  assert.match(desktop, /cannot pair itself|does not shortcut it/i);
  assert.match(desktop, /Another daemon is running/);
});

test('docs pages use the shared site header and footer, and keep search, theme and the page list', async () => {
  const header = await readSource('src/components/Header.astro');
  assert.match(header, /<SiteHeader [^>]*><ThemeToggle slot="actions"/);
  assert.match(header, /<SearchTrigger \/>/);
  assert.match(header, /data-menu-btn aria-label="Open the list of pages"/);
  assert.match(await readSource('src/layouts/BaseLayout.astro'), /<SiteFooter \/>/);
});

test('desktop guide names the shortcuts the app actually registers', async () => {
  const guide = await readDoc('desktop.md');
  const actions = await readFile(new URL('../../desktop/src/user-actions.ts', import.meta.url), 'utf8');
  const accelerators = [...actions.matchAll(/"CommandOrControl\+Shift\+Space"|"Alt\+Shift\+[DS]"/g)].map((match) => match[0]);
  assert.deepEqual(accelerators.sort(), ['"Alt+Shift+D"', '"Alt+Shift+S"', '"CommandOrControl+Shift+Space"']);
  for (const keys of ['Ctrl+Shift+Space', 'Alt+Shift+D', 'Alt+Shift+S']) assert.ok(guide.includes(`**${keys}**`), keys);
  assert.match(guide, /Quick Panel/);
  assert.match(guide, /Take Screenshot…/);
});
