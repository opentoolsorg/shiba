#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$SCRIPT_DIR/../../../.." && pwd)
cd "$ROOT"
export VERIFY_GITHUB=${VERIFY_GITHUB:-mock}
export CI=${CI:-true}
export VERIFY_ENABLE_CONTAINERS=${VERIFY_ENABLE_CONTAINERS:-0}
export VERIFY_BETTER_AUTH=1
export PORT=${VERIFY_PORT:-8788}
export GITHUB_STUB_PORT=${GITHUB_STUB_PORT:-8799}
cleanup() { bash "$SCRIPT_DIR/cleanup.sh" >/dev/null 2>&1 || true; }
trap cleanup EXIT
bash "$SCRIPT_DIR/launch.sh"
node "$SCRIPT_DIR/drive-chrome-sidepanel.mjs"
