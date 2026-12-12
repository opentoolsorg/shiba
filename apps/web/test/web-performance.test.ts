import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const root = process.cwd();
const blogAssets = join(root, 'public', 'blog');

test('every generated blog cover has an 800px card candidate', () => {
  const sources = readdirSync(blogAssets).filter((name) => name.endsWith('.webp') && !name.endsWith('-card.webp'));
  assert.ok(sources.length > 0, 'blog cover sources exist');
  for (const name of sources) {
    const card = name.replace(/\.webp$/, '-card.webp');
    assert.ok(existsSync(join(blogAssets, card)), `${card} exists; run apps/web/scripts/generate-blog-card-covers.sh`);
  }
});

test('blog grid cards use card candidates while featured and article heroes keep full covers', () => {
  const postCard = readFileSync(join(root, 'src', 'components', 'blog', 'PostCard.astro'), 'utf8');
  const featuredPost = readFileSync(join(root, 'src', 'components', 'blog', 'FeaturedPost.astro'), 'utf8');
  const cover = readFileSync(join(root, 'src', 'components', 'blog', 'PostCover.astro'), 'utf8');
  assert.match(postCard, /<PostCover post=\{post\} card \/>/);
  assert.match(featuredPost, /<PostCover post=\{post\} eager \/>/);
  assert.match(cover, /800w, \$\{cover\.light\} 1600w/);
  assert.match(cover, /800w, \$\{cover\.dark\} 1600w/);
});

test('stable blog cover assets use the long-lived cache rule', () => {
  const headers = readFileSync(join(root, 'public', '_headers'), 'utf8');
  assert.match(headers, /\/blog\/\*\.webp\n\s+Cache-Control: public, max-age=2592000/);
  assert.match(headers, /\/blog\/\*\.png\n\s+Cache-Control: public, max-age=2592000/);
});

test('above-the-fold landing copy is visible immediately while lower reveals remain animated', () => {
  const page = readFileSync(join(root, 'src', 'pages', 'index.astro'), 'utf8');
  const landing = readFileSync(join(root, 'src', 'styles', 'landing.css'), 'utf8');
  assert.equal(page.includes('data-motion="hero"'), false);
  assert.equal(landing.includes("data-motion='hero'"), false);
  assert.match(landing, /\[data-motion='reveal'\]\.lp-enter/);
});

test('non-default product preview surfaces are fetched only after visitor intent', () => {
  const screenshot = readFileSync(join(root, 'src', 'components', 'landing', 'ThemedScreenshot.astro'), 'utf8');
  const fragment = readFileSync(join(root, 'src', 'pages', 'preview-surfaces', '[surface].astro'), 'utf8');
  assert.match(screenshot, /data-surface-src=\{`\/preview-surfaces\/\$\{surface\.id\}\/`\}/);
  assert.match(screenshot, /fetch\(src\)/);
  assert.match(screenshot, /pointerenter/);
  assert.equal(screenshot.includes('data-surface-panel={surface.id}'), false);
  assert.match(fragment, /<ChatSurface surface=\{surface\} \/>/);
});

test('blog styles are loaded by blog surfaces rather than every marketing page', () => {
  const layout = readFileSync(join(root, 'src', 'layouts', 'MarketingPage.astro'), 'utf8');
  const listing = readFileSync(join(root, 'src', 'components', 'blog', 'BlogListing.astro'), 'utf8');
  const article = readFileSync(join(root, 'src', 'layouts', 'JournalArticle.astro'), 'utf8');
  assert.equal(layout.includes("import '../styles/blog.css'"), false);
  assert.match(listing, /import '\.\.\/\.\.\/styles\/blog\.css'/);
  assert.match(article, /import '\.\.\/styles\/blog\.css'/);
});
