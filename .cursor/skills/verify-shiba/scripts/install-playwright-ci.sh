#!/usr/bin/env bash
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../../../.." && pwd)
cd "$ROOT"
SKILL="$ROOT/.cursor/skills/verify-shiba"
export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$ROOT/.verify/playwright-browsers}"
mkdir -p "$PLAYWRIGHT_BROWSERS_PATH" "$ROOT/.verify"

npm install --prefix "$SKILL" --no-save --package-lock=false
PW=(npx --prefix "$SKILL" playwright)
"${PW[@]}" install chromium

SMOKE="$ROOT/.verify/playwright-smoke.png"
if ! "${PW[@]}" screenshot about:blank "$SMOKE"; then
  echo "Chromium smoke failed; installing Playwright OS dependencies and retrying" >&2
  "${PW[@]}" install-deps chromium
  "${PW[@]}" screenshot about:blank "$SMOKE"
fi
rm -f "$SMOKE"
