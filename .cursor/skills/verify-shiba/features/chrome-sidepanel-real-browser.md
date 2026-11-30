# Chrome side-panel real-browser verification

Run after `VERIFY_BETTER_AUTH=1 bash .cursor/skills/verify-shiba/scripts/launch.sh` while the isolated loopback Worker is up (or use `pnpm verify:chrome-sidepanel` for launch, drive, and cleanup):

```bash
VERIFY_BROWSER_EXECUTABLE_PATH=/path/to/chrome \
node .cursor/skills/verify-shiba/scripts/drive-chrome-sidepanel.mjs
```

The driver uses Playwright's persistent real-Chrome context, loads the unpacked
MV3 extension, opens the authenticated loopback dashboard, pins the extension's
loopback dashboard origin in extension storage, and sends commands through the
verification-only stand-in command endpoint. It clicks the real exact-host
approval once and proves that the original command continues without retry. It
then exercises read/click/type and password-field refusal. HAR, tracing,
screenshots, and `evidence.json` are written under `.verify/chrome-sidepanel/`.

The endpoint exists only when `SHIBA_VERIFY_STANDIN=1`, the GitHub base is the
loopback mock, and the request itself is loopback. It does not weaken deployed
auth or give the extension credentials.
