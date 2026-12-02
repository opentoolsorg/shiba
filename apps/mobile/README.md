# @shiba/mobile

Expo React Native scaffold for the Shiba paired-device control plane.

## What works now

- Redeems a single-use pairing code through `POST /api/v1/devices/pair`.
- Accepts a pasted `shiba://pair?code=...` link and registers the `shiba` URL scheme for native deep links.
- Stores the device access/refresh credential family in `expo-secure-store` as one serialized value.
- Rotates the refresh token before authenticated calls. Concurrent calls share one refresh request so a predecessor token is not replayed.
- Uses `@shiba/sdk` plus the DOM-free `@shiba/app-core` approval hook against the existing `/api/v1` facade.
- Lists pending approvals and sends explicit approve/reject decisions. The approval card renders the exact frozen input needed for informed review, including email/publication payloads, while never reintroducing sealed environment ciphertext. Unknown future approval kinds fail closed instead of being guessed.
- Revokes the device server-side before deleting local credentials.
- `pnpm -C apps/mobile build` proves the Android Metro bundle compiles with `expo export`. It is not a signed APK, AAB, IPA, or store artifact.

## What does not work yet

- Native push. The backend implements Web Push, Slack, and email adapters; APNs, FCM, and Expo are reserved channel ids only.
- QR scanning. The pairing QR payload can be opened as a deep link or the code can be pasted manually.
- A dashboard pairing-code minting UI. A code currently has to be created from an authenticated dashboard session through `/api/v1/devices/pairing-codes`.
- Artifact browsing/downloads, thread chat, room views, employee management, and conflict recovery for contested run claims.
- EAS Build, signing, store metadata, device-farm testing, iOS verification, or a production release channel.

## Local development

```sh
pnpm install
pnpm -C apps/mobile start
```

Use the Expo Go or development-build workflow appropriate for the device. The deployment URL must be the Worker origin, not `/api/v1`. HTTPS is required except loopback development origins such as `http://localhost:8788` or Android emulator host alias `http://10.0.2.2:8788`.

Validation used for this scaffold:

```sh
pnpm -C apps/mobile typecheck
pnpm -C apps/mobile lint
pnpm -C apps/mobile test
pnpm -C apps/mobile build
```

## Security boundary

This app never mints authority. Pairing creates a revocable device identity with only short-lived `api:read`/`api:write` access. Approval decisions remain explicit human actions. The app does not accept org API keys for session-owned mobile facade routes, does not auto-approve work, and does not log access or refresh tokens.

Sign-out is a reverse action with real authority: it calls `/api/v1/devices/{deviceId}/revoke` before local cleanup. If that server call fails for a network reason, local credentials are kept so revocation can be retried.
