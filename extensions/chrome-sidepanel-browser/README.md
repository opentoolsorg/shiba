# Shiba Chrome browser extension

Unpacked MV3 development extension for direct signed-in human Shiba Chat browser requests.

Run `node scripts/build-extensions.ts` from the repository root, then load `extensions/chrome-sidepanel-browser` in `chrome://extensions` with Developer mode. Open the Shiba dashboard in the same Chrome profile and use browser lookup in Chat. The dashboard mediates commands same-origin; this extension never receives backend cookies or API credentials. The side panel has the stable Stop control and exact-host approval revocation. If the extension reconnects after Stop, the backend resumes only after the person explicitly connects the active Shiba tab again and the open panel supplies a one-time reconnect nonce; a passive service-worker restart or an already-open panel is not enough.

Security contract: broad HTTP(S) scripting capability is required for Chrome page access, but it is not model authority; enforcement is exact-host approval plus agent-owned grouped tabs scoped to their Chat session, exact-host approval on `approval.html`, automatic continuation of the original frozen command after approval, no password/OTP/card automation, first-700ms approval-click protection, `sender.url` validation, and model-visible page text explicitly labelled untrusted.

Packaging groundwork: run `pnpm package:chrome-extension` from the repository root. It validates the reviewed manifest permissions and writes zip hashes plus `dist/chrome-sidepanel-browser/packaging-manifest.json`. The unpacked-development archive keeps the pinned development key; the store-candidate archive omits it. Chrome Web Store upload is manual and outside this repository because store credentials and the first store-key decision are operator-owned.

Durable real-Chrome verification is documented in `.cursor/skills/verify-shiba/features/chrome-sidepanel-real-browser.md`.
