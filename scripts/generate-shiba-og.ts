#!/usr/bin/env node
import { readFileSync, copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Generate the deterministic Shiba share card without a browser. ImageMagick is
// an authoring dependency; the checked-in PNG remains the runtime asset.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const filename = 'shiba-employees-v2.png';
const sourceDirectory = resolve(root, 'apps/web/public/assets/og');
mkdirSync(sourceDirectory, { recursive: true });
const source = resolve(sourceDirectory, filename);

const annotate = (x: number, y: number, text: string) => ['-annotate', `+${x}+${y}`, text];
const font = (name: string, size: number, fill: string) => ['-font', name, '-pointsize', String(size), '-fill', fill];
const args = [
  '-size', '2400x1260', 'xc:#F5F1E8',
  '-fill', '#0D1B2E', '-draw', 'rectangle 0,0 38,1260',
  '-fill', 'none', '-stroke', '#D9D2C5', '-strokewidth', '2', '-draw', 'line 150,190 2250,190',
  ...font('DejaVu-Sans-Bold', 32, '#4C5A68'), ...annotate(150, 140, 'THE WORKSPACE FOR YOUR AI EMPLOYEES.'),
  ...font('DejaVu-Sans-Bold', 104, '#111820'), ...annotate(150, 390, 'Hire AI employees you own.'),
  ...annotate(150, 525, 'Approve every move.'),
  ...font('DejaVu-Sans-Bold', 48, '#C85B36'), ...annotate(150, 620, 'Every run leaves a receipt.'),
  '-fill', '#FFFDF8', '-stroke', '#DDD5C7', '-strokewidth', '2',
  '-draw', 'roundrectangle 150,760 720,1110 34,34',
  '-draw', 'roundrectangle 780,760 1350,1110 34,34',
  '-draw', 'roundrectangle 1410,760 2250,1110 34,34',
  '-stroke', 'none',
  ...font('DejaVu-Sans-Bold', 34, '#0D1B2E'), ...annotate(200, 850, 'Approval before execution'),
  ...font('DejaVu-Sans', 30, '#4C5A68'), ...annotate(200, 910, 'Exact input. Human decision.'),
  ...font('DejaVu-Sans-Bold', 34, '#0D1B2E'), ...annotate(830, 850, 'Receipts you can inspect'),
  ...font('DejaVu-Sans', 30, '#4C5A68'), ...annotate(830, 910, 'Authority. Output. Gaps.'),
  ...font('DejaVu-Sans-Bold', 34, '#0D1B2E'), ...annotate(1460, 850, 'Open and self-hosted'),
  ...font('DejaVu-Sans', 30, '#4C5A68'), ...annotate(1460, 910, 'AGPL code. Your infrastructure.'),
  '-fill', '#C85B36', '-stroke', 'none',
  '-draw', 'circle 250,1010 250,960',
  '-draw', 'circle 880,1010 880,960',
  '-draw', 'circle 1510,1010 1510,960',
  source,
];

try {
  execFileSync('convert', args, { stdio: ['ignore', 'ignore', 'pipe'] });
} catch (error) {
  throw new Error('ImageMagick convert is required to regenerate the Shiba OG card. Install imagemagick and rerun node scripts/generate-og.ts.');
}

const png = readFileSync(source);
if (png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('Share card must be a PNG');
const width = png.readUInt32BE(16);
const height = png.readUInt32BE(20);
if (width !== 2400 || height !== 1260) throw new Error('Image dimensions must match MarketingPage metadata');
if (png.length > 5_000_000) throw new Error('Share card exceeds 5 MB');

// Older direct image links also receive the current artwork.
copyFileSync(source, resolve(sourceDirectory, 'shiba-og.png'));
for (const output of ['apps/web/dist', 'public', 'app-public', 'apps/frontend/dist/client']) {
  const base = resolve(root, output);
  if (!existsSync(base)) continue;
  const directory = resolve(base, 'assets/og');
  mkdirSync(directory, { recursive: true });
  for (const name of [filename, 'shiba-og.png']) copyFileSync(source, resolve(directory, name));
}
console.log(`Share card ready: ${width}x${height}, ${png.length.toLocaleString()} bytes - ${source}`);
