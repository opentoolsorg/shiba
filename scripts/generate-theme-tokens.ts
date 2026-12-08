#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';

type ThemeMode = 'light' | 'dark';
type TokenGroup = Record<string, string | number>;

interface ThemeDesign {
  colors: Record<ThemeMode, TokenGroup>;
  elevation: Record<ThemeMode, { card: string; overlay: string; overlayBlur: string }>;
  rounded: TokenGroup;
  spacing: TokenGroup;
  motion: Record<'color' | 'panel' | 'reveal', { duration: string; timingFunction: string }>;
  typography: { agentDisplay: { fontFamily: string } };
}

const root = process.cwd();
const designPath = join(root, 'design.md');
const outputPath = join(root, 'packages/theme/tokens.css');
const check = process.argv.includes('--check');

const markdown = readFileSync(designPath, 'utf8');
const match = markdown.match(/^---\n([\s\S]*?)\n---\n/);
if (!match) throw new Error('design.md is missing YAML frontmatter');
const design = YAML.parse(match[1]!) as ThemeDesign;

const kebab = (key: string) => key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
const entries = (object: TokenGroup) => Object.entries(object).map(([key, value]) => `  --${kebab(key)}: ${value};`).join('\n');

function colorAliases() {
  return `  --paper: var(--background);
  --bg: var(--background);
  --chrome: var(--background);
  --ink: var(--foreground);
  --fg: var(--foreground);
  --text: var(--foreground);
  --ink-2: var(--muted);
  --muted-foreground-1: var(--muted);
  --muted-foreground-2: var(--muted-light);
  --muted-foreground-3: var(--muted-faint);
  --icon-muted: var(--muted);
  --knowledge-muted: var(--muted);
  --line: var(--border);
  --line-2: var(--border-strong);
  --border-1: var(--border);
  --border-2: var(--border);
  --border-3: var(--border-strong);
  --input-line: var(--input-border);
  --card: var(--surface-elevated);
  --popover: var(--surface-elevated);
  --input: var(--input-background);
  --button: var(--surface-elevated);
  --panel: var(--surface-muted);
  --panel-2: var(--surface-muted);
  --section: var(--surface-muted);
  --secondary: var(--surface-muted);
  --raised: var(--surface-subtle);
  --surface: var(--surface-elevated);
  --card-hover: var(--surface-muted);
  --popover-hover: var(--surface-muted);
  --button-hover: var(--surface-muted);
  --secondary-hover: var(--border);
  --inverse: var(--foreground);
  --inverse-hover: color-mix(in oklch, var(--foreground) 88%, var(--background));
  --inverse-text: var(--background);
  --navy: var(--button-primary-bg);
  --navy-2: var(--button-primary-hover);
  --teal: var(--accent);
  --accent-border: var(--accent);
  --on-accent: var(--accent-contrast);
  --paper-title: var(--accent);
  --paper-title-fg: var(--accent-contrast);
  --primary: var(--button-primary-bg);
  --primary-soft: color-mix(in oklch, var(--button-primary-bg) 14%, transparent);
  --primary-soft-hover: color-mix(in oklch, var(--button-primary-hover) 22%, transparent);
  --primary-text: var(--button-primary-text);
  --ring: var(--accent);
  --text-link: var(--accent);
  --info: var(--accent);
  --inline-code-bg: var(--accent-soft);
  --inline-code-fg: var(--accent);
  --complete: var(--accent-tint);
  --attention: var(--warning-fg);
  --progress: var(--warning);
  --ok: var(--success-fg);
  --pending: var(--warning-fg);
  --destructive: var(--danger-fg);
  --destructive-fg: var(--danger-fg);
  --destructive-soft: color-mix(in oklch, var(--danger) 10%, transparent);
  --destructive-soft-hover: color-mix(in oklch, var(--danger) 16%, transparent);
  --destructive-text: var(--accent-contrast);
  --warning-subtle: color-mix(in oklch, var(--warning) 10%, transparent);
  --success-subtle: color-mix(in oklch, var(--success) 10%, transparent);
  --hairline: var(--border);
  --shadow-hard: var(--shadow-card);
  --shadow-accent: var(--shadow-card);
  --shadow-soft: var(--shadow-card);
  --sh-card: var(--shadow-card);
  --sh-overlay: var(--shadow-overlay);
  --sh-composer: var(--shadow-card);
  --sh-sheet: var(--shadow-overlay);
  --overlay: var(--scrim);
  --overlay-media: var(--scrim-strong);
  --overlay-fg: var(--scrim-foreground);
  --radius-xs: 4px;
  --radius-sm: var(--radius-control);
  --radius-md: var(--radius-control);
  --radius-lg: var(--radius-card-sm);
  --radius: var(--radius-control);
  --radius-inner: var(--radius-control);
  --radius-button: var(--radius-control);
  --radius-kbd: 4px;
  --radius-overlay: var(--radius-card-sm);
  --radius-panel: var(--radius-card-sm);
  --r-sm: var(--radius-control);
  --r-md: var(--radius-card-sm);
  --r-lg: var(--radius-card);
  --font-display: var(--font-sans);
  --font-body: var(--font-sans);
  --focus: 2px solid var(--ring);`;
}

function block(mode: ThemeMode, selector: string) {
  const colors = design.colors[mode];
  const elevation = design.elevation[mode];
  const colorLines = entries(colors);
  const radiusLines = entries(design.rounded).replaceAll('--', '--radius-');
  const spacingLines = entries(design.spacing).replaceAll('--', '--space-');
  const motionLines = `  --dur-fast: ${design.motion.color.duration};
  --dur-med: ${design.motion.panel.duration};
  --dur-reveal: ${design.motion.reveal.duration};
  --ease-out: ${design.motion.color.timingFunction};
  --ease-reveal: ${design.motion.reveal.timingFunction};`;
  return `${selector} {
  color-scheme: ${mode};
${colorLines}
  --shadow-card: ${elevation.card};
  --shadow-overlay: ${elevation.overlay};
  --overlay-blur: ${elevation.overlayBlur};
  --font-sans: "Geist", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --font-mono: "Geist Mono", ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace;
  --font-agent-display: ${design.typography.agentDisplay.fontFamily};
${radiusLines}
${spacingLines}
${motionLines}
${colorAliases()}
}`;
}

const css = `/* GENERATED from design.md by scripts/generate-theme-tokens.ts. Do not edit directly. */
${block('light', ':root')}

${block('dark', ":root[data-theme='dark'], :root[data-mode='dark'], .dark, html.dark")}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme='light']):not([data-mode='light']):not(.light) {
    color-scheme: dark;
${entries(design.colors.dark)}
    --shadow-card: ${design.elevation.dark.card};
    --shadow-overlay: ${design.elevation.dark.overlay};
    --overlay-blur: ${design.elevation.dark.overlayBlur};
${colorAliases().replaceAll('\n', '\n  ')}
  }
}

@keyframes shiba-shimmer {
  0% { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}

.shimmer-text,
.shiba-shimmer-text {
  background: linear-gradient(90deg, var(--muted) 20%, var(--foreground) 50%, var(--muted) 80%);
  background-size: 200% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  animation: shiba-shimmer 1.8s linear infinite;
}

@media (prefers-reduced-motion: reduce) {
  .shimmer-text,
  .shiba-shimmer-text {
    animation: none;
    background: none;
    color: var(--muted);
  }
}
`;

if (check) {
  const existing = readFileSync(outputPath, 'utf8');
  if (existing !== css) {
    console.error('packages/theme/tokens.css is stale. Run `pnpm theme:generate`.');
    process.exit(1);
  }
  console.log('theme tokens are up to date');
} else {
  writeFileSync(outputPath, css);
  console.log('generated packages/theme/tokens.css');
}
