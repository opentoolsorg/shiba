---
version: alpha
name: Shiba workspace
description: Canonical neutral and indigo visual system for Shiba dashboard, docs, and marketing surfaces.
colors:
  light:
    background: "#f3f4f8"
    canvas-deep: "#e7e9f0"
    foreground: "#0a0a0a"
    muted: "#4a4d60"
    muted-light: "#585c6e"
    muted-faint: "#636879"
    border: "#dfe2ea"
    border-strong: "#c7ccd9"
    surface-elevated: "#ffffff"
    surface-muted: "#eceef4"
    surface-subtle: "#f7f8fb"
    sidebar-surface: "#eceef4"
    button-primary-bg: "#3b32e8"
    button-primary-hover: "#2a1aa8"
    button-primary-text: "#ffffff"
    input-background: "#ffffff"
    input-border: "#767c8f"
    accent: "#3b32e8"
    accent-hover: "#2a1aa8"
    accent-contrast: "#ffffff"
    accent-deep: "#2a1aa8"
    accent-tint: "#b1a6ff"
    accent-tint-strong: "#cfc6ff"
    accent-soft: "rgba(59, 50, 232, 0.1)"
    spot: "#f0127f"
    success: "#059669"
    success-fg: "#047857"
    warning: "#f59e0b"
    warning-fg: "#a1480a"
    danger: "#ef4444"
    danger-fg: "#b91c1c"
    provider-claude: "#d97757"
    scrim: "rgba(0, 0, 0, 0.48)"
    scrim-strong: "rgba(0, 0, 0, 0.92)"
    scrim-foreground: "#ffffff"
  dark:
    background: "#09090b"
    canvas-deep: "#060607"
    foreground: "#f5f5f5"
    muted: "#a1a1aa"
    muted-light: "#93939d"
    muted-faint: "#83838d"
    border: "#27272a"
    border-strong: "#3f3f46"
    surface-elevated: "#111113"
    surface-muted: "#151518"
    surface-subtle: "#1c1c20"
    sidebar-surface: "#111113"
    button-primary-bg: "#4a41f0"
    button-primary-hover: "#5a52f2"
    button-primary-text: "#ffffff"
    input-background: "#111113"
    input-border: "#62626d"
    accent: "#b1a6ff"
    accent-hover: "#cfc6ff"
    accent-contrast: "#050507"
    accent-deep: "#2a1aa8"
    accent-tint: "#b1a6ff"
    accent-tint-strong: "#cfc6ff"
    accent-soft: "rgba(177, 166, 255, 0.14)"
    spot: "#f0127f"
    success: "#10b981"
    success-fg: "#34d399"
    warning: "#f59e0b"
    warning-fg: "#fbbf24"
    danger: "#ef4444"
    danger-fg: "#f87171"
    provider-claude: "#d97757"
    scrim: "rgba(0, 0, 0, 0.48)"
    scrim-strong: "rgba(0, 0, 0, 0.92)"
    scrim-foreground: "#ffffff"
elevation:
  light:
    card: "0 1px 3px 0 rgba(5, 5, 7, 0.1), 0 1px 2px -1px rgba(5, 5, 7, 0.1)"
    overlay: "0 10px 15px -3px rgba(5, 5, 7, 0.1), 0 4px 6px -4px rgba(5, 5, 7, 0.1)"
    overlayBlur: 6px
  dark:
    card: "0 1px 3px 0 rgba(0, 0, 0, 0.4), 0 1px 2px -1px rgba(0, 0, 0, 0.4)"
    overlay: "0 10px 15px -3px rgba(0, 0, 0, 0.5), 0 4px 6px -4px rgba(0, 0, 0, 0.5)"
    overlayBlur: 6px
typography:
  display:
    fontFamily: Geist
    fontSize: 24px
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: -0.02em
  agentDisplay:
    fontFamily: '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif'
    fontSize: 32px
    fontWeight: 400
    lineHeight: 1.2
    letterSpacing: -0.01em
  body:
    fontFamily: Geist
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: Geist Mono
    fontSize: 12px
    fontWeight: 500
    lineHeight: 1.25
rounded:
  control: 0.45rem
  card-sm: 0.75rem
  card: 1rem
  card-lg: 1.5rem
  full: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
  xxl: 32px
motion:
  color:
    duration: 150ms
    timingFunction: cubic-bezier(0.16, 1, 0.3, 1)
  panel:
    duration: 220ms
    timingFunction: cubic-bezier(0.16, 1, 0.3, 1)
  reveal:
    duration: 420ms
    timingFunction: cubic-bezier(0.22, 1, 0.36, 1)
components:
  button-primary:
    backgroundColor: "{colors.light.button-primary-bg}"
    textColor: "{colors.light.button-primary-text}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "{spacing.sm}"
    height: 36px
  button-secondary:
    backgroundColor: "{colors.light.surface-muted}"
    textColor: "{colors.light.foreground}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "{spacing.sm}"
    height: 36px
  input-field:
    backgroundColor: "{colors.light.input-background}"
    textColor: "{colors.light.foreground}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "{spacing.sm}"
    height: 44px
  card:
    backgroundColor: "{colors.light.surface-elevated}"
    textColor: "{colors.light.foreground}"
    rounded: "{rounded.card-sm}"
    padding: "{spacing.lg}"
  sidebar:
    backgroundColor: "{colors.light.sidebar-surface}"
    textColor: "{colors.light.foreground}"
    rounded: "{rounded.card-sm}"
    padding: "{spacing.md}"
  chip:
    backgroundColor: "{colors.light.surface-muted}"
    textColor: "{colors.light.foreground}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    padding: "{spacing.xs}"
---

## Overview

Shiba uses a quiet, modern workspace design: neutral surfaces, compact type,
rounded panels, soft depth, and little decoration. The product should feel fast
and obvious. Visual structure comes from spacing, fill, hierarchy, and alignment
rather than heavy borders or brand effects.

This file follows the Google `DESIGN.md` format. The YAML tokens are the
machine-readable contract. `packages/theme/tokens.css` is generated from these
tokens and is the shared runtime delivery mechanism for `apps/web` and
`apps/frontend`. Run `pnpm theme:generate` after editing the YAML and commit the
generated CSS. `pnpm theme:check` fails when the generated file is stale.

This is the target contract, not a measured snapshot. Current implementation
status:

| Surface | Status |
| --- | --- |
| `apps/frontend` | Uses the shared neutral workspace shell and consumes the shared accent, status, shape, elevation, and motion tokens. |
| `apps/web` | Marketing and docs use the same neutral and indigo token foundation. Marketing adds stronger editorial composition, bento catalog structure, visible product or employee workspace in the first viewport, and finite entrance motion. |

## Colors

Use semantic tokens, not page-specific colors. Light and dark themes change
values, not token names.

The dashboard applies the saved theme with a blocking document-head script
before first paint. The mounted theme provider handles changes without adding
another script.

- `background` is the page fill. `canvas-deep` is the darkest recessed canvas
  used inside product frames and high-depth marketing moments.
- `surface-elevated` is the main card, dialog, popover, and composer fill.
- `surface-muted` and `surface-subtle` separate nested regions without heavy
  borders.
- `sidebar-surface` is the navigation fill.
- `foreground` is primary text. Three muted levels, each distinct in both
  themes: `muted` is secondary text (`--muted-foreground-1`), `muted-light` is
  tertiary text (`--muted-foreground-2`), and `muted-faint` is the quietest
  readable text: captions, hints, and placeholders (`--muted-foreground-3`).
  All three are at least 4.5:1 on every surface, because the faint level is
  used for small readable text across the dashboard.
- `border` is reserved for inputs, the composer, and rare separation that fill
  cannot communicate.
- `accent` is the one brand accent: indigo `#3b32e8` in light theme and tint
  `#b1a6ff` in dark theme for links, active states, key emphasis, and primary
  calls to action (the dark-theme primary button keeps the indigo family: `#4a41f0` with white text). `accent-deep`, `accent-tint`, and `accent-tint-strong` are
  the only accent family extensions.
- `spot` is magenta reserved for rare emphasis moments, never chrome or large
  fills.
- `success` is a cool emerald green that sits with the indigo accent. `success`, `warning`, and `danger` carry status only. Use the paired `-fg`
  tokens for status text because the raw status fills are not always accessible
  text colors. Status dots and borders use the base token only where it reaches
  3:1 on every surface; light `warning` does not, so its dots and borders use
  `warning-fg`. `--destructive` maps to `danger-fg` so destructive text, badges,
  and filled buttons stay at 4.5:1; filled labels use `--destructive-text`.
- `input-border` reaches 3:1 on every surface. Focus rings use `--ring`, never
  a border token.
- `provider-claude` and future provider colors exist only inside provider marks
  or logos. They must not become UI chrome accents.
- `scrim`, `scrim-strong`, and `scrim-foreground` are overlay chrome only. They
  do not replace surface, text, or status tokens.

Do not reintroduce warm paper, navy, hard offset shadows, pixelated chrome, or
dot grids as the default product language. The warm-paper/navy marketing scheme
is superseded by this neutral and indigo contract.

## Typography

Use Geist for interface and display text. Use Geist Mono for paths, machine
facts, keyboard hints, compact labels, timestamps, and status metadata. Shiba
keeps Geist rather than adopting another product's typeface; the Rerun-inspired
part of the system is its hierarchy, spacing, card structure, and motion
discipline. Employee names in conversation empty states and employee detail
heroes may use the system-serif `agentDisplay` face as a quiet conversational
voice; body copy, controls, navigation, and metadata remain Geist.

Use only weights 400, 500, and 600. Headings are compact and never heavier than
600. Marketing may use stronger scale and spacing, but it must keep the same
palette and restrained voice.

## Layout

Use a workspace shell with clear navigation, a focused content column, and
contextual detail panels where the workflow needs them. Keep an 8px rhythm for
controls and small gaps, with 16px and 24px for section spacing. Marketing may
use a wider editorial grid and asymmetric bento composition.

Headers use the same fill as the surface below them. Do not add divider lines
or backdrop blur by default. Let the content hierarchy separate the header.

## Elevation & Depth

Most in-page surfaces are flat or carry the soft card shadow. Use fill changes
instead of resting borders. Use `shadow-card` (Tailwind `shadow-sm` scale) for cards that need lift and
`shadow-overlay` (Tailwind `shadow-lg` scale) for menus, popovers, dialogs, sheets, and floating navigation.
Floating overlays use exactly `--overlay-blur: 6px`. The canonical pair is `--shadow-card` / `--shadow-overlay`; `--sh-card` and
`--sh-overlay` are aliases kept for older dashboard code. Do not use shadow or
glow as the primary affordance. Focus rings remain visible
for keyboard focus.

## Shapes

Dashboard controls use `radius-control` (`0.45rem`) for buttons and inputs.
Cards use the `0.75rem` to `1.5rem` card radius range. Marketing primary calls
to action, chips, status pills, and small selection pills use `radius-full`.
Do not mix sharp retro chrome with this system.

## Motion & Micro-interaction

Motion is short, finite, and functional. Use about 150ms for hover and color
changes, 220ms for panels and menus, and up to 420ms for one-shot marketing
reveals. Respect reduced motion. Do not add decorative parallax, glows, or
continuous animation. The single sanctioned continuous treatment is the shimmer
gradient for genuinely in-progress text or skeleton state, and it must stop or
simplify under reduced motion.

## Voice & Content Strategy

Use direct, compact product copy. Prefer ordinary words and explicit state.
Approval-gate copy stays visible and specific. Do not hide destructive or
approval-required actions behind playful language.

## Components

Use shared primitives before creating a new control. Buttons, inputs, dialogs,
menus, tabs, switches, cards, and composers should come from the existing Shiba
component patterns where they exist. New reusable behavior belongs in a shared
component, not in a page-local copy.

Chat and run surfaces use one composer pattern: attachments and context controls
on the left, model or execution controls near the submit action, and one clear
submit or stop state. Tool and approval rows stay compact and text-first.

## Marketing colour

Marketing is near-monochrome: one continuous `background` canvas, hierarchy from
`foreground`, `muted` and hairline `border`, and colour only inside product
mock-ups. Primary calls to action on marketing pages are ink (`foreground` fill,
`background` text), not the accent, with an opacity hover and no shadow. The
accent stays on inline links, focus rings, the current navigation item and
checked controls. Eyebrows, numerals, icons, check marks and badges are `muted`.
Marketing surfaces carry no decorative gradients, glows, coloured shadows, halo
rings or grid patterns, and only the sticky header blurs. This overrides the
accent-for-primary-actions rule above on marketing surfaces only.

## Marketing composition

Marketing pages use stronger editorial composition than the dashboard while
sharing the same neutral and indigo tokens: confident typography, a floating
pill navigation shell, compact provider indicators, a visible product or
employee workspace in the first viewport, subtle structural motifs, rounded
catalog and bento cards, proof rows with factual metrics, job cards written as
verbs, coworker anatomy cards, outcome-status lines, and finite staggered
entrance motion. Keep headlines clean and unboxed; avoid oversized filled
keyword panels.

Marketing catalogs use reusable data-driven index and detail pages for features,
industries, research, and employee templates. Feature and industry navigation
may use centered mega-dropdown panels with a featured catalog link and concise
detail-page shortcuts. Detail pages pair editorial heroes with workflow proof,
visible FAQs, internal links, and indexable metadata rather than thin landing
copy. Docs use rounded, low-shadow reading surfaces while keeping long-form
content quiet. Do not copy another product's code, text, images, logos, or brand
assets. Robot mascots, approval boundaries, and self-hosting copy remain the
Shiba identity.

## Legacy token names

`--paper`, `--ink`, `--navy`, `--lp-*`, and `--nb-*` are compatibility aliases,
never canonical tokens. Aliases must map with `var(...)` to canonical semantic
tokens and must not introduce new literal colors. New code uses canonical names.
`--navy` now means `var(--accent)` everywhere it remains; migrate it to
`--accent` when touching the consumer.

Some dashboard components still contain pre-existing hardcoded zinc utility
pairs such as `text-[#71717a] dark:text-zinc-400`. Those are migration debt,
not a parallel theme contract. When touching those surfaces, replace the pair
with one semantic token (`var(--muted)`, `var(--fg)`, `var(--border-1)`,
`var(--card)`, or a more specific canonical token) so light and dark mode stay
synchronized.

## Do's and Don'ts

Do:

- Read this file before adding visual rules.
- Use semantic tokens and keep light and dark themes working.
- Update this file and regenerate `packages/theme/tokens.css` in the same
  commit when a durable visual rule changes.
- Migrate older paper-OS surfaces toward this system when touching them.
- Keep controls keyboard accessible and at least 44px high where touch matters.

Do not:

- Invent page-specific colors or a second accent system.
- Use heavy borders where a fill change is enough.
- Add glassy color washes, decorative gradients, glows, paper texture, dot
  grids, hard offset shadows, or retro window chrome.
- Copy external product code or assets wholesale; adopt the design principles
  and token discipline, not another product's brand or identity.
- Treat the older `apps/web` paper-OS implementation as the target for new work.
