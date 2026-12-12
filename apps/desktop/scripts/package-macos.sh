#!/bin/sh
# Package the unsigned macOS app and prove the artifacts before anything
# uploads them. The release channel uses the ad-hoc identity only: no Developer
# ID, no notarization, no Apple credential. Used by .github/workflows/desktop.yml
# for pull requests and by .github/workflows/release.yml for a GitHub release.
#
#   apps/desktop/scripts/package-macos.sh [version]
#
# The version defaults to apps/desktop/package.json. Requires a finished
# `pnpm --filter @shiba/desktop build` and a macOS host for the DMG step.
set -eu

desktop_dir=$(cd "$(dirname "$0")/.." && pwd)
cd "$desktop_dir"

version=${1:-$(node -p "require('./package.json').version")}
case "$version" in
  *[!0-9A-Za-z.-]* | "") echo "invalid version: $version" >&2; exit 1 ;;
esac

[ "$(uname -s)" = Darwin ] || { echo "macOS artifacts need a macOS host for the DMG step" >&2; exit 1; }
[ -f dist/main.js ] || { echo "dist/main.js is missing; run pnpm --filter @shiba/desktop build first" >&2; exit 1; }

# The packaged app carries the release version, so the About window and the
# artifact name agree with the tag the files are attached to.
node -e '
const fs = require("node:fs");
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
pkg.version = process.argv[1];
fs.writeFileSync("package.json", `${JSON.stringify(pkg, null, 2)}\n`);
' "$version"

# The macOS config pins `identity: "-"` (ad-hoc), so no keychain, certificate,
# or signing secret is consulted here. electron-builder skips every macOS
# signature on pull-request builds unless this flag is set; with no identity to
# discover, setting it exposes no credential and lets a pull request prove the
# same packaging the release uses.
CSC_FOR_PULL_REQUEST=true pnpm exec electron-builder --mac --x64 --arm64 --publish never

apps=
for app in release/mac*/*.app; do
  [ -d "$app" ] || continue
  signature=$(codesign -dv "$app" 2>&1 || true)
  case "$signature" in
    *"Signature=adhoc"*) ;;
    *) echo "expected an ad-hoc signature on $app:" >&2; printf '%s\n' "$signature" >&2; exit 1 ;;
  esac
  case "$signature" in
    *Authority=*) echo "$app carries a certificate authority; this channel ships ad-hoc builds only" >&2; exit 1 ;;
  esac
  codesign --verify --strict "$app"
  for bundle in "$app" "$app"/Contents/Frameworks/*.app; do
    [ -d "$bundle" ] || continue
    entitlements=$(codesign -d --entitlements :- "$bundle")
    printf 'Signed entitlements: %s\n%s\n' "$bundle" "$entitlements"
    printf '%s\n' "$entitlements" | plutil -convert json -o - - |
      node -e '
        const entitlements = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
        if (entitlements["com.apple.security.device.audio-input"] !== true) {
          console.error(`Missing audio-input entitlement: ${process.argv[1]}`);
          process.exit(1);
        }
      ' "$bundle"
  done
  apps="$apps $app"
done
[ -n "$apps" ] || { echo "electron-builder produced no macOS app bundle" >&2; exit 1; }

for arch in arm64 x64; do
  for ext in dmg zip; do
    artifact="release/Shiba-$version-$arch.$ext"
    [ -f "$artifact" ] || { echo "missing expected artifact: $artifact" >&2; ls -l release >&2; exit 1; }
  done
done

ls -l release/Shiba-"$version"-arm64.dmg release/Shiba-"$version"-x64.dmg \
  release/Shiba-"$version"-arm64.zip release/Shiba-"$version"-x64.zip
printf 'packaged unsigned macOS artifacts for %s:%s\n' "$version" "$apps"
