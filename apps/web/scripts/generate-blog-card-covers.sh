#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

if ! command -v convert >/dev/null 2>&1; then
  echo "ImageMagick convert is required to generate blog card covers." >&2
  exit 1
fi

for source in public/blog/*.webp; do
  case "$source" in
    *-card.webp) continue ;;
  esac
  target="${source%.webp}-card.webp"
  convert "$source" -resize 800x420 -quality 84 "$target"
done
