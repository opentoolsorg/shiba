# Chrome side-panel real-browser evidence (2026-11-30)

Local verification only; no production mutation or external site was used. The
run used the isolated loopback Worker, mock GitHub, a disposable Better Auth
operator, real Chrome for Testing 137, and the unpacked MV3 extension. Twenty-four
checks passed: authenticated dashboard mediation, extension connection,
exact-host approval, automatic continuation of the original command without
retry, grouped-fixture navigation, untrusted read labeling, click/type,
pre-transport password-field refusal, revocation, denial completing the original
command as denied, and Stop cancelling a pending approval. The evidence also
proves Shiba agent tab-group membership. HAR and trace remained local under `.verify/` because browser capture
can include session transport details.

- [Machine evidence](chrome-sidepanel-real-browser-20261130.json)
- ![Exact-host approval](chrome-sidepanel-approval-20261130.png)
- ![Owned fixture tab](chrome-sidepanel-owned-tab-20261130.png)
- ![Panel before revocation](chrome-sidepanel-panel-revoke-20261130.png)

A separate service-worker probe held approval open for 36 seconds before
clicking; the original command still completed successfully. This is local
evidence, not store-review or production acceptance.
