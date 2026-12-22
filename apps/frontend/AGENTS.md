# `apps/frontend`

Root `AGENTS.md` applies first; this file adds local rules.

The React dashboard (Vite + TanStack Router, served by the Worker at `/app`).
It renders; it does not call provider APIs — the Worker proxies everything,
so no credential reaches this bundle.

## Where things live

- `src/components/` — the views; a new view registers in `AppNavRail.tsx`
  and is backed by an authenticated route in `apps/backend/src/index.ts`.
- `src/icons.tsx` — the icon shim: every `lucide-react` import is aliased
  here via `resolve.alias` in `vite.config.ts`; glyphs are Hugeicons. Add a
  mapping in `src/icon-sets/`, never a new icon library: `dashboard.tsx` holds
  the icons of the start code, `conversation.tsx` those a conversation adds, and
  `views.tsx` the rest.
- `src/styles.css` — app-specific visual rules layered over the canonical
  tokens in `design.md` and `@shiba/theme/tokens.css`. Read `design.md` before
  adding any color; never invent a third name for an existing one.
- `BrowserPanel.tsx` / computer panel components — human take-over and live
  frames; the human channel (`browser-routes.ts`) is separate from the
  agent's tool path. See `docs/architecture/browser.md`.

## Rules

- Visual polish goes through `.agents/skills/shiba-ui-polish/` guidance:
  smallest useful change, keep identity tokens, label icon-only controls,
  ≥44px targets.
- Tailwind CSS 4 via `@tailwindcss/vite`. The theme extension lives in
  `tailwind.config.ts`, loaded with `@config` in `src/styles.css`: the canonical
  tokens already own names such as `--radius-md`, so a CSS `@theme` block would
  reference itself. Element-level defaults in `styles.css` (body, headings, the
  global focus ring) belong in `@layer base`; unlayered rules beat every
  utility, so a utility such as `focus-visible:outline-hidden` would lose.
- Shared types come from `@shiba/shared` (`workspace:*`); do not import
  `apps/backend` source.
