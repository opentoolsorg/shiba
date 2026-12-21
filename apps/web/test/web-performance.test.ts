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

test('blog covers are drawn in code, so listings and articles load no cover pictures', () => {
  const read = (...path: string[]) => readFileSync(join(root, 'src', ...path), 'utf8');
  for (const name of ['PostCard', 'FeaturedPost', 'ArticleFrame']) assert.match(read('components', 'blog', `${name}.astro`), /<PostCover id=\{id\} category=\{(?:data\.)?category\} \/>/);
  const cover = read('components', 'blog', 'PostCover.astro');
  assert.equal(cover.includes('<img'), false);
  assert.match(cover, /aria-hidden="true"/);
  // The picture that opens each Markdown file is taken out of the page.
  assert.match(read('lib', 'journal.ts'), /html\.replace\(\/\^\\s\*<p>\\s\*<img/);
  // Every post has its own drawing, so no two covers look the same.
  const picks = new Map([...read('lib', 'blog-covers.ts').matchAll(/^\t'([a-z0-9-]+)': \['\w+', '\w+', '(\w+)'/gm)].map((match) => [match[1], match[2]]));
  for (const file of readdirSync(join(root, 'src', 'content', 'journal'))) assert.ok(picks.has(file.replace(/\.md$/, '')), `${file} has a cover in src/lib/blog-covers.ts`);
  assert.equal(new Set(picks.values()).size, picks.size);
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

test('the home page paintings load late and keep their space', () => {
  const night = readFileSync(join(root, 'src', 'components', 'home', 'HomeNight.astro'), 'utf8');
  const pictures = night.match(/<img [^>]*>/g) ?? [];
  assert.equal(pictures.length, 2);
  for (const picture of pictures) assert.match(picture, /width="1920" height="1200" loading="lazy" decoding="async"/);
});

test('blog styles are loaded by blog surfaces rather than every marketing page', () => {
  const layout = readFileSync(join(root, 'src', 'layouts', 'MarketingPage.astro'), 'utf8');
  const listing = readFileSync(join(root, 'src', 'components', 'blog', 'BlogListing.astro'), 'utf8');
  const article = readFileSync(join(root, 'src', 'layouts', 'JournalArticle.astro'), 'utf8');
  assert.equal(layout.includes("import '../styles/blog.css'"), false);
  assert.match(listing, /import '\.\.\/\.\.\/styles\/blog\.css'/);
  assert.match(article, /import '\.\.\/styles\/blog\.css'/);
});
