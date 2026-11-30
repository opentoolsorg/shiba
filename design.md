---
version: alpha
name: Shiba workspace
description: Neutral workspace visual system for Shiba dashboard, docs, and marketing surfaces.
colors:
  light:
    background: "#fafafa"
    foreground: "#0a0a0a"
    muted: "#71717a"
    muted-light: "#a1a1aa"
    border: "#e4e4e7"
    surface-elevated: "#ffffff"
    surface-muted: "#f5f5f5"
    surface-subtle: "#f0f0f0"
    sidebar-surface: "#f5f5f5"
    button-primary-bg: "#dcdce1"
    button-primary-hover: "#ccccd3"
    button-primary-text: "#27272a"
    input-background: "#ffffff"
    input-border: "#e4e4e7"
    accent: "#0000a8"
    accent-hover: "#000078"
    accent-contrast: "#ffffff"
    accent-soft: "rgba(0, 0, 168, 0.1)"
    success: "#10b981"
    warning: "#f59e0b"
    danger: "#ef4444"
  dark:
    background: "#09090b"
    foreground: "#f5f5f5"
    muted: "#a1a1aa"
    muted-light: "#71717a"
    border: "#27272a"
    surface-elevated: "#111113"
    surface-muted: "#151518"
    surface-subtle: "#1c1c20"
    sidebar-surface: "#111113"
    button-primary-bg: "#3b3b42"
    button-primary-hover: "#484850"
    button-primary-text: "#ededf0"
    input-background: "#111113"
    input-border: "#27272a"
    accent: "#9cbce2"
    accent-hover: "#b8d0ee"
    accent-contrast: "#111111"
    accent-soft: "rgba(156, 188, 226, 0.14)"
    success: "#34d399"
    warning: "#fbbf24"
    danger: "#f87171"
typography:
  display:
    fontFamily: Geist
    fontSize: 24px
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: -0.02em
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
  sm: 6px
  md: 8px
  lg: 12px
  xl: 16px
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
components:
  button-primary:
    backgroundColor: "{colors.light.button-primary-bg}"
    textColor: "{colors.light.button-primary-text}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "{spacing.sm}"
    height: 36px
  button-secondary:
    backgroundColor: "{colors.light.surface-muted}"
    textColor: "{colors.light.foreground}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "{spacing.sm}"
    height: 36px
  input-field:
    backgroundColor: "{colors.light.input-background}"
    textColor: "{colors.light.foreground}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "{spacing.sm}"
    height: 44px
  card:
    backgroundColor: "{colors.light.surface-elevated}"
    textColor: "{colors.light.foreground}"
    rounded: "{rounded.lg}"
    padding: "{spacing.lg}"
  sidebar:
    backgroundColor: "{colors.light.sidebar-surface}"
    textColor: "{colors.light.foreground}"
    rounded: "{rounded.lg}"
    padding: "{spacing.md}"
---

## Overview

Shiba uses a quiet, modern workspace design: neutral surfaces, compact type,
rounded panels, flat controls, and little decoration. The product should feel
fast and obvious. Visual structure comes from spacing, fill, hierarchy, and
alignment rather than heavy borders or brand effects.

This file follows the Google `DESIGN.md` format. The YAML tokens are the
machine-readable contract. The prose explains how agents should apply them.
CSS custom properties remain the runtime delivery mechanism.

This is the target contract, not a measured snapshot. Current implementation
status:

| Surface | Status |
| --- | --- |
| `apps/frontend` | Closest to this direction because it already uses neutral workspace tokens, rounded radii, and soft elevation. |
| `apps/web` | Marketing uses the warm-paper/navy Shiba palette with editorial catalog composition: large centered heroes, visible product or employee catalog in the first viewport, rounded cards, workspace grids, and finite entrance motion. Docs may still carry migration debt. |

## Colors

Use semantic tokens, not page-specific colors. Light and dark themes change
values, not token names.

- `background` is the page fill.
- `surface-elevated` is the main card, dialog, popover, and composer fill.
- `surface-muted` and `surface-subtle` separate nested regions without heavy
  borders.
- `sidebar-surface` is the navigation fill.
- `foreground` is primary text. `muted` and `muted-light` are secondary text.
- `border` is reserved for inputs, the composer, and rare separation that fill
  cannot communicate.
- Dashboard primary buttons remain neutral filled controls. Marketing primary calls to action may use `accent`; secondary actions stay neutral.
- `accent` is the one brand accent: Shiba navy in light theme and periwinkle in dark theme for links, active states, key marketing emphasis, and marketing primary calls to action. `accent-contrast` is text or iconography directly on that accent, and `accent-soft` is its low-emphasis wash.
- `success`, `warning`, and `danger` carry status only.

Do not reintroduce hard offset shadows or pixelated chrome as the default
product language. Marketing may use the established warm-paper/navy Shiba brand
and subtle workspace-grid backgrounds when they serve the editorial composition.

## Typography

Use Geist for interface and display text. Use Geist Mono for paths, machine
facts, keyboard hints, compact labels, and status metadata.

Headings are semibold and compact. Do not use a serif display face for normal
product UI. Marketing may use stronger scale and spacing, but it must keep the
same neutral palette and restrained voice.

## Layout

Use a workspace shell with clear navigation, a focused content column, and
contextual detail panels where the workflow needs them. Surfaces may be rounded
up to 12px. Keep an 8px rhythm for controls and small gaps, with 16px and 24px
for section spacing.

Headers use the same fill as the surface below them. Do not add divider lines
or backdrop blur by default. Let the content hierarchy separate the header.

## Elevation & Depth

Most in-page surfaces are flat. Use fill changes instead of resting borders.
Use soft shadows only for floating layers: `shadow-md` for menus, popovers, and
tooltips; `shadow-lg` for dialogs and sheets. Focus rings remain visible for
keyboard focus.

## Shapes

Controls use rounded rectangles. Use `rounded.md` for buttons and inputs,
`rounded.lg` for cards and panels, and `rounded.full` only for small status or
selection pills. Do not mix sharp retro chrome with this system.

## Motion & Micro-interaction

Motion is short and functional. Use about 150ms for hover and color changes
and about 220ms for panels and menus. Respect reduced motion. Do not add
decorative parallax, glows, or continuous animation.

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

## Marketing composition

Marketing pages may use stronger editorial composition than the dashboard while
keeping Shiba's warm-paper/navy brand: confident typography with a restrained
color accent, a floating pill navigation shell, compact provider indicators, a
visible product or employee workspace in the first viewport, subtle structural
motifs, rounded catalog cards, and finite staggered entrance motion. Keep
headlines clean and unboxed; avoid oversized filled keyword panels.
Marketing catalogs use reusable data-driven index and detail pages for features,
industries, research, and employee templates. Feature and industry navigation
may use centered mega-dropdown panels with a featured catalog link and concise
detail-page shortcuts. Detail pages pair editorial heroes with workflow proof,
visible FAQs, internal links, and indexable metadata rather than thin landing
copy. The marketing theme uses Shiba
navy (`#0000a8` light) and periwinkle (`#9cbce2` dark) over warm paper and dark
paper surfaces. Docs use the same brand with rounded, low-shadow reading
surfaces while keeping long-form content quiet. Do not import another product's
accent palette, brand assets, glassy color treatment, or continuous decorative
animation. Robot mascots, approval boundaries, and self-hosting copy remain the
Shiba identity.

## Do's and Don'ts

Do:

- Read this file before adding visual rules.
- Use semantic tokens and keep light and dark themes working.
- Update this file in the same commit when a durable visual rule changes.
- Migrate older paper-OS surfaces toward this system when touching them.
- Keep controls keyboard accessible and at least 44px high where touch matters.

Do not:

- Invent page-specific colors or a second accent system.
- Use heavy borders where a fill change is enough.
- Add glass, gradients, glows, paper texture, dot grids, or retro window chrome.
- Copy external product code or assets wholesale; adopt the design principles
  and token discipline, not another product's brand or identity.
- Treat the older `apps/web` paper-OS implementation as the target for new work.
