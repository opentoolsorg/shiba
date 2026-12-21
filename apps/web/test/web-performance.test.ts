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
