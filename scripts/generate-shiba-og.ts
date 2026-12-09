#!/usr/bin/env node
import { readFileSync, copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Render the Shiba share card from scripts/og/shiba-share-card.html. A browser is
// an authoring dependency only; the checked-in PNG remains the runtime asset.
// playwright-core comes from apps/desktop, the one workspace that already ships it.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const filename = 'shiba-employees-v3.png';
// Older share URLs that scrapers or posts may still point at.
const aliases = ['shiba-employees-v2.png', 'shiba-og.png'];
const template = resolve(root, 'scripts/og/shiba-share-card.html');
const sourceDirectory = resolve(root, 'apps/web/public/assets/og');
mkdirSync(sourceDirectory, { recursive: true });
const source = resolve(sourceDirectory, filename);

const requireFromDesktop = createRequire(resolve(root, 'apps/desktop/package.json'));
type Page = {
  goto(url: string): Promise<unknown>;
  evaluate(fn: () => unknown): Promise<unknown>;
  screenshot(options: { path: string; type: 'png' }): Promise<unknown>;
};
type Browser = {
  newPage(options: { viewport: { width: number; height: number }; deviceScaleFactor: number }): Promise<Page>;
  close(): Promise<void>;
};
const { chromium } = requireFromDesktop('playwright-core') as {
  chromium: { launch(options: { executablePath?: string; headless: boolean }): Promise<Browser> };
};
const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const executablePath = process.env.SHIBA_OG_CHROME || (existsSync(macChrome) ? macChrome : undefined);

const browser = await chromium.launch({ executablePath, headless: true }).catch((error: unknown) => {
  throw new Error(`A Chromium browser is required to render the share card. Set SHIBA_OG_CHROME to its path. ${String(error)}`);
});
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 2 });
  await page.goto(pathToFileURL(template).href);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: source, type: 'png' });
} finally {
  await browser.close();
}

const png = readFileSync(source);
if (png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('Share card must be a PNG');
const width = png.readUInt32BE(16);
const height = png.readUInt32BE(20);
if (width !== 2400 || height !== 1260) throw new Error('Image dimensions must match MarketingPage metadata');
if (png.length > 5_000_000) throw new Error('Share card exceeds 5 MB');

// Older direct image links also receive the current artwork.
for (const name of aliases) copyFileSync(source, resolve(sourceDirectory, name));
for (const output of ['apps/web/dist', 'public', 'app-public', 'apps/frontend/dist/client']) {
  const base = resolve(root, output);
  if (!existsSync(base)) continue;
  const directory = resolve(base, 'assets/og');
  mkdirSync(directory, { recursive: true });
  for (const name of [filename, ...aliases]) copyFileSync(source, resolve(directory, name));
}
console.log(`Share card ready: ${width}x${height}, ${png.length.toLocaleString()} bytes - ${source}`);
