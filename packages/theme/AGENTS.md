# `packages/theme`

Root `AGENTS.md` applies first.

This package is the runtime delivery artifact for the visual contract in
`design.md`. Do not hand-edit `tokens.css`. Change the YAML tokens or token
rules in `design.md`, run `pnpm theme:generate`, and commit both files. New
visual rules belong in `design.md`; app compatibility aliases must map to
canonical semantic tokens with `var()` rather than introduce new literals.
