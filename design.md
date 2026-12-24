---
version: alpha
name: Shiba workspace
description: Canonical warm neutral and sky blue visual system for the Shiba dashboard, and the shared base for the website's own look.
colors:
  light:
    background: "#ffffff"
    canvas-deep: "#efebe6"
    foreground: "#1d1513"
    muted: "#6a5f59"
    muted-light: "#6f645d"
    muted-faint: "#726760"
    border: "#e8e3dd"
    border-strong: "#d5cdc4"
    surface-elevated: "#ffffff"
    surface-muted: "#f6f4f1"
    surface-subtle: "#faf8f6"
    sidebar-surface: "#f6f4f1"
    button-primary-bg: "#2f6fed"
    button-primary-hover: "#1f5cd6"
    button-primary-text: "#ffffff"
    input-background: "#ffffff"
    input-border: "#8a7d74"
    accent: "#2f6fed"
    accent-hover: "#1f5cd6"
    accent-contrast: "#ffffff"
    accent-deep: "#1d52bf"
    accent-tint: "#a9c6ff"
    accent-tint-strong: "#cddfff"
    accent-soft: "#e3ecff"
    link: "#1d52bf"
    spot: "#f0127f"
    success: "#059669"
    success-fg: "#0f7a4f"
    success-soft: "#dcf4e8"
    warning: "#f59e0b"
    warning-fg: "#8a5200"
    warning-soft: "#ffefcf"
    danger: "#ef4444"
    danger-fg: "#b91c1c"
    provider-claude: "#d97757"
    scrim: "rgba(0, 0, 0, 0.48)"
    scrim-strong: "rgba(0, 0, 0, 0.92)"
    scrim-foreground: "#ffffff"
  dark:
    background: "#101113"
    canvas-deep: "#0b0c0e"
    foreground: "#f4f5f7"
    muted: "#abb1bb"
    muted-light: "#a0a7b2"
    muted-faint: "#979eaa"
    border: "#30343b"
    border-strong: "#484d57"
    surface-elevated: "#191b1f"
    surface-muted: "#24272c"
    surface-subtle: "#1f2226"
    sidebar-surface: "#16181b"
    button-primary-bg: "#2f6fed"
    button-primary-hover: "#2560d3"
    button-primary-text: "#ffffff"
    input-background: "#191b1f"
    input-border: "#7c838f"
    accent: "#78a6ff"
    accent-hover: "#97bbff"
    accent-contrast: "#0a1a3a"
    accent-deep: "#1d52bf"
    accent-tint: "#a9c6ff"
    accent-tint-strong: "#cddfff"
    accent-soft: "#1b2a4b"
    link: "#9dbfff"
    spot: "#f0127f"
    success: "#10b981"
    success-fg: "#6fdca8"
    success-soft: "#143528"
    warning: "#f59e0b"
    warning-fg: "#ffcb7d"
    warning-soft: "#352c18"
    danger: "#ef4444"
    danger-fg: "#ff8f85"
    provider-claude: "#d97757"
    scrim: "rgba(0, 0, 0, 0.48)"
    scrim-strong: "rgba(0, 0, 0, 0.92)"
    scrim-foreground: "#ffffff"
elevation:
  light:
    card: "0 1px 3px 0 rgba(29, 21, 19, 0.1), 0 1px 2px -1px rgba(29, 21, 19, 0.1)"
    overlay: "0 10px 15px -3px rgba(29, 21, 19, 0.1), 0 4px 6px -4px rgba(29, 21, 19, 0.1)"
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

The website (`apps/web`, marketing and docs) has its own look on top of these
tokens. See [Website look](#website-look). Rules in the other sections are for
the dashboard, and the website follows them only where that section is silent.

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
| `apps/web` | Marketing and docs use the shared tokens for shape and names, and `src/styles/site-tokens.css` for colour: sky blue, warm white and the crew's coats. One shared header and footer. |

## Colors

Use semantic tokens, not page-specific colors. Light and dark themes change
values, not token names.

The dashboard applies the saved theme with a blocking document-head script
before first paint. The mounted theme provider handles changes without adding
another script.

- `background` is the page fill: white in light theme, neutral near-black in
  dark theme. Never use a brown-black or a blue-black. `canvas-deep` is the
  darkest recessed canvas used inside product frames and high-depth marketing
  moments.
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
- `accent` is the one brand accent, sky blue: `#2f6fed` in light theme and
  `#78a6ff` in dark theme, for borders, marks, and active states. It is not a
  text color: on a panel it stays below 4.5:1. `link` (`#1d52bf`, dark
  `#9dbfff`) is the accent for text, icons, and focus rings.
- `button-primary-bg` is `#2f6fed` with white text in both themes. Hover uses
  `button-primary-hover`, never a soft tint, so the white label stays readable.
- `accent-soft` marks a selected row, a chip, and a soft notice. `accent-deep`,
  `accent-tint`, and `accent-tint-strong` are the only other accent extensions.
- `spot` is magenta reserved for rare emphasis moments, never chrome or large
  fills.
- `success`, `warning`, and `danger` carry status only. `success-soft` and
  `warning-soft` are the fills behind status text. Use the paired `-fg`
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

Do not reintroduce indigo, violet, navy, paper texture, hard offset shadows,
pixelated chrome, or dot grids. The colors match the website: white pages, warm
grey panels, and one sky blue. The dark theme is neutral grey, so the crew's
coats and the blue stand out.

## Typography

Use Geist for interface and display text. Use Geist Mono for paths, machine
facts, keyboard hints, compact labels, timestamps, and status metadata. Shiba
keeps Geist rather than adopting another product's typeface; the Rerun-inspired
part of the system is its hierarchy, spacing, card structure, and motion
discipline. Employee names in conversation empty states and employee detail
heroes may use the system-serif `agentDisplay` face as a quiet conversational
voice; body copy, controls, navigation, and metadata remain Geist.

Use only weights 400, 500, and 600. Headings are compact and never heavier than
600. The website uses a larger scale and its own weights.

## Layout

Use a workspace shell with clear navigation, a focused content column, and
contextual detail panels where the workflow needs them. Keep an 8px rhythm for
controls and small gaps, with 16px and 24px for section spacing.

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

Dashboard inputs, lists and icon buttons use `radius-control` (`0.45rem`). A
button with text is a full pill. Take it from `ui/button-classes.ts`. The same
file has `fieldClass` for text boxes and lists, and `dangerButtonClass`.
A box with a border always has a radius; `control-style.test.ts` checks this.
Cards use the `0.75rem` to `1.5rem` card radius range. Chips, status pills, and
small selection pills use `radius-full`.
Do not mix sharp retro chrome with this system.

## Motion & Micro-interaction

Motion is short, finite, and functional. Use about 150ms for hover and color
changes, 220ms for panels and menus, and up to 420ms for one-shot
reveals. Respect reduced motion. In the dashboard, do not add decorative
parallax, glows, or continuous animation. The single sanctioned continuous treatment is the shimmer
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

## Website look

Shiba sells employees that you talk to, so the website shows them as
characters and shows the product at work. The dashboard stays quiet because
people work in it all day.

**Colour.** `apps/web/src/styles/site-tokens.css` sets the values, light and
dark, and maps the shared names to them. Do not write a hex colour in a page.
The painted night scene on the home page and the film stage are the exceptions.

- White page, warm grey panels, near-black text.
- Sky blue `#2f6fed` is the one action colour, in both themes.
  Text links and focus rings use `--link`, which has more contrast.
- All other colour comes from the crew's coats and their `--tint-*` panels.
- `--accent` is not a text colour on panels or tints. Text on a tint is `--ink`
  or `--tint-ink`. Each text and background pair in use is at least 4.5:1.
- No gradients, glows, coloured shadows or grid patterns.

**Type and shape.** Geist, big titles at weight 550 to 560 with tight tracking,
short lines and much space. Panels have a radius of 20px to 36px. Buttons are
full pills, at least 44px high. No eyebrow labels and no 01, 02, 03 numbering.

**The crew.** One character, seven coats, five states (`idle`, `thinking`,
`asking`, `done`, `love`), drawn in `packages/shared/src/crew-art.ts`. Each job
has a coat and one thing to wear, so nobody has to read the colour.
`/mascot-preview/` shows them all. The dashboard draws the same heads for AI
employees (`AgentMascot.tsx`), and a job has the same coat and headwear there. The state must fit the words beside it.

**Motion.** The crew may move in a loop. Interface motion stays under 300ms.
Only transform and opacity move, and hover motion runs only on devices that
hover. Everything stops, and stays complete, with `prefers-reduced-motion`.
No content waits for a script to become visible.

**Films.** Short films in `src/data/films.ts` show one job on made-up screens.
Say once that the job is an example. Each film has named steps to jump to, runs
only on screen, and shows one finished picture with motion off. Approval steps
stay visible: Shiba asks, then a person says yes.

**Pages.** `MarketingPage.astro` with `fresh` gives the shared header, footer
and `src/styles/site.css`. Start with `PageTop`, and end a marketing page with
`PageEnd`. Styles for one page stay in that page. Catalog and detail pages stay
data-driven, with visible FAQs, internal links and indexable metadata. Do not
copy another product's code, text, images, logos or brand assets.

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

- Invent page-specific colors or another accent system. The dashboard
  and the website share one sky blue.
- Use heavy borders where a fill change is enough.
- Add glassy color washes, decorative gradients, glows, paper texture, dot
  grids, hard offset shadows, or retro window chrome.
- Copy external product code or assets wholesale; adopt the design principles
  and token discipline, not another product's brand or identity.
- Treat the older `apps/web` paper-OS implementation as the target for new work.

## Notes for AI

- Website colours are in `apps/web/src/styles/site-tokens.css`. Dashboard colours are in `packages/theme/tokens.css`. Do not mix them.
- All rules in `apps/web/src/styles/site.css` sit inside `.site`. Check for a class name clash before you add a class.
- Films are drawn from one clock in `apps/web/src/lib/film.ts`. A new film needs a poster time, a slim size and a finished frame for reduced motion.
- The four screens at the top of the home page are films in `apps/web/src/lib/scenes/`. Their words copy what the backend posts in Slack, Teams and Discord. After a change to an approval card or a reply, change the film too.
- The people in all four screens are the same made-up team, and the page says so. Do not add real names, photos or customers.
- The state of an app on `/connectors/` comes from the shared integration catalog. Do not type a state by hand.
- Every header menu has named groups in `apps/web/src/data/site-navigation.ts`. Keep each line short enough for one row at 1280px.
- The header menu sits in the exact middle of the page. If the buttons on the right get wider, it moves to the left, so keep them short.
- The dark theme is neutral grey on the website and in the dashboard. The website's values are in `site-tokens.css`, and the dashboard's are in the YAML above. Change both together, and check each text and background pair again.
- **Book a demo** is the main button of a marketing page, and **Get early access** is the second. Take both from `TALK` in `apps/web/src/data/custom-agents.ts` and `EARLY` in `site-navigation.ts`.
- The choices on `/waitlist/` must be values that `apps/backend/src/waitlist.ts` accepts, and `/privacy/` lists them.
- The run time on `/pricing/` uses the rates in `apps/backend/src/sandbox-metering.ts`. Change both together. Move a row out of "Not ready yet" only when the product status page says that it works for a team.
- The booking link and the setup price are in `apps/web/src/data/custom-agents.ts`. While `BOOKING_URL` is empty, the demo page shows no calendar. Do not type a price or a booking link in a page.
- Keep the limits on `/company-brain/` true to `docs/architecture/company-brain.md`. Remove the early access mark only after the feature is on for customers.
- Set `stage` in `apps/web/src/data/use-cases.ts` to `live` only after that agent passes its live test.
- Edit API words in `apps/backend/src/v1/openapi-words.json`, then run `pnpm openapi:generate` and `pnpm -C packages/sdk generate:types`.
- `.md` docs pages do not render `:::` boxes. Use a quote with a bold first word.
