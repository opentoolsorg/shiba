# Shiba brand mark

The mark is the orange face of the Shiba crew, the same character as on the
website. The shapes and colors are in `packages/shared/src/crew-art.ts`. Do not
draw a second version. Sources:

- `shiba-mark.svg` — the face alone, a copy of `apps/web/public/shiba-mark.svg`.
  `apps/frontend/src/components/ShibaMark.tsx` draws the same face inline.
- `shiba-mark-tile.svg` — the app-icon plate: light blue `#dfeaff` with round
  corners, and the face at 78% of the plate.

For 24 px and less, use the simple face in `../app/favicon.svg`: a thicker line,
larger eyes and no brows. `ShibaMark` draws it when `small` is set.

Palette (do not add colors): coat `#f58549`, cream `#fff3e2`, line `#2a1a1c`,
visor `#17131a`, eyes `#fffaf0`, plate `#dfeaff`.

Files in `apps/frontend/public/app/`:

- Copies from `apps/web/public/`: `favicon.svg`, `favicon.ico`,
  `favicon-32x32.png` and `apple-touch-icon.png` (180, a full square, because iOS
  cuts the corners). When the website files change, copy them again.
- `icon-192.png` and `icon-512.png`: the tile.
- `icon-maskable-512.png`: a full square with the face at 60%, so the face stays
  in the safe circle when a phone cuts the icon.

Desktop files in `apps/desktop/assets/`: `icon.png` (1024, the tile with clear
space around it), `icon.icns`, `trayTemplate.png` and `@2x` (black shape for the
macOS menu bar), and `tray.png` and `@2x` (the simple face for Windows and
Linux). `apps/desktop/src/setup.html` has the mark inline.

AI employees are other members of the crew, with their own coats and things to
wear. See `apps/frontend/src/components/AgentMascot.tsx`.
