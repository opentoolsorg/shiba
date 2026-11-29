# Shiba Chrome browser extension

Unpacked MV3 development extension for direct signed-in human Shiba Chat browser requests.

Load `extensions/chrome-sidepanel-browser` in `chrome://extensions` with Developer mode. Open the Shiba dashboard in the same Chrome profile and use browser lookup in Chat. The dashboard mediates commands same-origin; this extension never receives backend cookies or API credentials. The side panel has the stable Stop control and exact-host approval revocation. If the extension reconnects after Stop, the backend resumes only after the open panel supplies a one-time reconnect nonce; a passive service-worker restart is not enough.

Security contract: agent-owned grouped tabs only, exact-host approval on `approval.html`, no password/OTP/card automation, first-700ms approval-click protection, `sender.url` validation, and model-visible page text explicitly labelled untrusted.
