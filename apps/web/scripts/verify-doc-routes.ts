import { readdir, readFile, access } from 'node:fs/promises';
import { join, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const content = fileURLToPath(new URL('../src/content/docs/', import.meta.url));
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
async function verifyPages(dir: any) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await verifyPages(path);
    else if (/\.mdx?$/.test(entry.name) && entry.name !== '404.md') {
      const slug = relative(content, path).slice(0, -extname(path).length);
      await access(join(dist, slug, 'index.html'));
      await access(join(dist, slug, 'index.md'));
    }
  }
}
await verifyPages(content);
for (const file of ['index.html', 'docs/overview/index.html', 'reference/api/index.html', 'reference/api/get/threads/index.md', 'llms.txt', 'pagefind/pagefind.js']) await access(join(dist, file));
const landing = await readFile(join(dist, 'index.html'), 'utf8');
if (!landing.includes('Hire AI')) throw new Error('Landing page is missing its title');
if (landing.includes('Illustrative workflow · approval stays in Shiba')) throw new Error('Landing page still embeds lazy chat surfaces');
for (const surface of ['slack', 'discord', 'teams']) {
  const fragment = await readFile(join(dist, 'preview-surfaces', surface, 'index.html'), 'utf8');
  if (!fragment.includes(`data-surface-panel="${surface}"`)) throw new Error(`Preview surface fragment is missing ${surface}`);
}
await access(join(dist, 'employees/index.html'));
await access(join(dist, 'features/index.html'));
await access(join(dist, 'features/approval-gates/index.html'));
await access(join(dist, 'industries/index.html'));
await access(join(dist, 'industries/agencies/index.html'));
await access(join(dist, 'research/index.html'));
await access(join(dist, 'research/approval-first-ai/index.html'));
await access(join(dist, 'blog/index.html'));
await access(join(dist, 'blog/approval-gate/index.html'));
await access(join(dist, 'blog/rss.xml'));
const blog = await readFile(join(dist, 'blog/index.html'), 'utf8');
if (!blog.includes('<title>Approvals, self-hosting and AI employee guides | Shiba Blog</title>')) {
  throw new Error('Blog index is missing its distinct SEO title');
}
if (!blog.includes('<h1>Blog</h1>')) {
  throw new Error('Blog index is missing its reader-facing heading');
}
if (!blog.includes('>Blog</a>') || blog.includes('>Journal</a>')) {
  throw new Error('Marketing navigation does not use the Blog label');
}
if (!blog.includes('-card.webp 800w')) throw new Error('Blog grid cards are missing generated 800px candidates');
const categoryLinks = [...blog.matchAll(/href="(\/blog\/category\/[^\"]+\/)"/g)].map((match) => match[1]);
for (const route of categoryLinks) {
  const category = await readFile(join(dist, route, 'index.html'), 'utf8');
  if (category.includes('<meta name="robots" content="noindex')) {
    throw new Error(`Blog index links to a noindex topic archive: ${route}`);
  }
}
const article = await readFile(join(dist, 'blog/approval-gate/index.html'), 'utf8');
if (!article.includes('"@type":"BlogPosting"') || !article.includes('"dateModified"')) {
  throw new Error('Blog article is missing its structured article metadata');
}
const rss = await readFile(join(dist, 'blog/rss.xml'), 'utf8');
if (!rss.includes('<title>Shiba Blog</title>')) throw new Error('RSS feed is missing its Blog title');
const sitemap = await readFile(join(dist, 'sitemap.xml'), 'utf8');
for (const route of ['/employees/', '/features/approval-gates/', '/industries/agencies/', '/research/approval-first-ai/']) {
  if (!sitemap.includes(`https://tryshiba.dev${route}`)) throw new Error(`Sitemap is missing ${route}`);
}
console.log('Existing docs URLs, agent Markdown, API reference, search, landing, and marketing catalogs are present.');
