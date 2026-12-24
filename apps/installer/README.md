# Shiba Deploy-to-Cloudflare installer

This directory is a standalone, production-oriented installer Worker. It is a vertical slice: it demonstrates the complete browser-driven installation path against raw Cloudflare APIs, with a per-session Durable Object, encrypted OAuth token storage, digest-pinned artifact loading, lock-first upload ordering, Access setup, publishing, health verification, resume, and fail-closed manual prerequisites.

It is not yet a complete replacement for the repository deployment CLI. Read **Limitations** before relying on it.

## What the installer does

The browser flow is intentionally small:

1. Start a signed, expiring, HttpOnly installer session.
2. Save a target account id, Worker name, hostname, workers.dev subdomain when applicable, and owner email addresses.
3. Connect Cloudflare with authorization-code OAuth and PKCE.
4. Run seven ordered steps:
   - authenticate and verify the account;
   - create or adopt the AI Gateway;
   - create or adopt KV, D1, R2, Vectorize, and queue resources declared by the artifact;
   - upload the **locked** Worker artifact, then create/adopt the dashboard and machine-caller Access applications;
   - upload the **open** Worker artifact only after the dashboard Access AUD exists;
   - publish the workers.dev or custom hostname and cron schedules;
   - wake `/internal/health` and require HTTP 200 plus `{ "ok": true }` without the locked-bootstrap header.
5. Resume at the first incomplete step after failure. `Start over` resets installer state but never deletes Cloudflare resources.

Existing resources are adopted by deterministic name. Detected incompatible drift, such as a Vectorize index with different dimensions or an Access application with different destinations, fails closed with a manual remediation message rather than overwriting it.

## Security model

- OAuth access and refresh tokens are encrypted before Durable Object storage with AES-256-GCM. The key is derived with HKDF from `INSTALLER_TOKEN_KEY`; encryption and cookie signing use separate derived keys.
- Token plaintext is never returned in a snapshot, log, error, or browser response. Error strings pass through explicit token/secret redaction.
- Browser sessions use a signed `HttpOnly; Secure; SameSite=Lax` cookie. Mutating endpoints require a per-session CSRF token.
- The PKCE verifier is itself encrypted while the OAuth redirect is in flight. OAuth callback state is compared in constant time.
- The default scope list intentionally does **not** include `openid`; Cloudflare dashboard OAuth clients may not permit it. If an operator explicitly configures an OpenID scope and Cloudflare returns an ID token, the installer validates issuer, audience, expiry, nonce, and RS256 signature against the dashboard JWKS.
- Static UI responses use restrictive security headers, including a self-only Content Security Policy. No third-party browser dependency is loaded.

## Prerequisites

### 1. Install repository dependencies

From the repository root:

```bash
pnpm install
```

The installer is workspace package `@shiba/installer`. Its tests use Node's built-in test runner and do not require live Cloudflare access.

### 2. Create a Cloudflare OAuth client

Create a Cloudflare dashboard OAuth client for authorization-code flow. Register the callback URL for the installer Worker exactly:

```text
https://<installer-worker>.<your-workers-subdomain>.workers.dev/oauth/callback
```

Use a confidential client with `client_secret_basic` when Cloudflare offers it. A public PKCE client is also supported when Cloudflare offers `none` as the token endpoint authentication method. The client secret is server-side installer configuration only; it is never sent to the browser.

Cloudflare's scope catalog is authoritative and changes over time. Verify the ids before creating or editing the client:

```bash
curl "https://api.cloudflare.com/client/v4/oauth/scopes" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $BOOTSTRAP_CLOUDFLARE_API_TOKEN"
```

The bootstrap token used for this one-time catalog read is operator-held and is not entered into the installer. The default `CLOUDFLARE_OAUTH_SCOPES` value in `wrangler.jsonc` is a starting point, not a guarantee that those ids are valid for every Cloudflare account or date. Replace it with exact catalog ids if the catalog differs.

Required capability areas are:

- account settings read;
- Workers scripts write, including subdomain, schedules, and domains;
- Workers KV storage write;
- Workers R2 write;
- D1 write;
- Queues write;
- Vectorize write;
- AI Gateway write;
- Access app and policy write;
- zone read when a custom hostname is used;
- `offline_access` when refresh tokens are desired.

### 3. Configure installer secrets and vars

Generate 32 random bytes and store them as a Worker secret:

```bash
openssl rand -hex 32
cd apps/installer
pnpm exec wrangler secret put INSTALLER_TOKEN_KEY --config wrangler.jsonc
```

Set non-secret vars in `wrangler.jsonc` or the Cloudflare dashboard:

- `CLOUDFLARE_OAUTH_CLIENT_ID` — required.
- `CLOUDFLARE_OAUTH_CLIENT_SECRET` — secret, required only for a confidential client.
- `CLOUDFLARE_OAUTH_TOKEN_AUTH_METHOD` — `client_secret_basic`, `client_secret_post`, or `none`.
- `CLOUDFLARE_OAUTH_SCOPES` — exact verified scope ids.
- `INSTALLER_ARTIFACT_MANIFEST_URL` — required for installation; empty means fail closed.
- `INSTALLER_ARTIFACT_URL_ALLOWLIST` — optional comma-separated exact module hosts beyond the manifest host.

Do not put owner tokens, model tokens, or application secrets in installer vars.

### 4. Deploy the installer

```bash
cd apps/installer
pnpm exec wrangler deploy --config wrangler.jsonc
```

Then open the workers.dev URL in a browser. Preview URLs are disabled in `wrangler.jsonc` because OAuth state and artifact pinning belong to the canonical installer host.

## Artifact provider boundary

The installer never fabricates a backend artifact. `loadArtifact` is an injected provider boundary. If no provider is configured, the installer blocks before any create/update mutation and prints exact manual prerequisites.

The built-in HTTP provider expects an HTTPS JSON manifest. Redirects are refused. The manifest host is the only module host unless additional exact hosts are explicitly allowlisted. The manifest and each module have size limits.

Schema version 1 shape:

```json
{
  "schemaVersion": 1,
  "id": "shiba-backend",
  "version": "2026.11.30",
  "locked": {
    "metadata": { "compatibilityDate": "2026-01-01" },
    "modules": [
      {
        "name": "index.js",
        "contentType": "application/javascript+module",
        "sha256": "<64 lowercase hex chars>",
        "url": "https://artifacts.example.com/locked/index.js"
      }
    ]
  },
  "open": {
    "metadata": {
      "compatibilityDate": "2026-01-01",
      "crons": ["*/5 * * * *"],
      "vars": { "APP_ORIGIN": "{betterAuthUrl}" }
    },
    "modules": [
      {
        "name": "index.js",
        "contentType": "application/javascript+module",
        "sha256": "<64 lowercase hex chars>",
        "contentBase64": "<base64 module bytes>"
      }
    ]
  },
  "resources": {
    "aiGateway": { "key": "ai-gateway", "authentication": true },
    "kv": [{ "binding": "AGENT_TOKENS", "key": "agent-tokens" }],
    "d1": [{ "binding": "AUDIT_DB", "key": "audit" }],
    "r2": [{ "binding": "ARTIFACTS", "key": "artifacts" }],
    "vectorize": [{
      "binding": "MEMORY",
      "key": "memory",
      "dimensions": 768,
      "metric": "cosine",
      "metadataIndexes": [
        { "propertyName": "agent", "indexType": "string" },
        { "propertyName": "workspace", "indexType": "string" },
        { "propertyName": "kind", "indexType": "string" }
      ]
    }],
    "queues": [{
      "binding": "INGEST_QUEUE",
      "key": "ingest",
      "deadLetterKey": "ingest-dlq",
      "consumer": { "batchSize": 10, "maxRetries": 5 }
    }]
  },
  "requirements": {},
  "secretNames": []
}
```

Every module body is downloaded or decoded independently and its SHA-256 digest must match the manifest. The artifact identity is then pinned in session state. If the provider serves a different artifact after installation starts, the installer refuses to mix versions and requires `Start over`.

Supported variable placeholders are `{workerName}`, `{workerHost}`, `{betterAuthUrl}`, `{gatewayId}`, and `{accessAud}`. Open uploads automatically receive `WORKER_HOSTNAME`, `BETTER_AUTH_URL`, `GATEWAY_ID`, `REQUIRE_ACCESS`, and `ACCESS_AUD` plain-text bindings.

`metadata.migrations` may contain the Wrangler-style Durable Object migration array (`tag`, `new_classes`, `new_sqlite_classes`, `renamed_classes`, `transferred_classes`, and `deleted_classes`). The installer validates those entries and converts them to the upload API's `{ new_tag, steps }` or `{ old_tag, new_tag, steps }` object after reading the current Worker service migration tag. It does not invent migrations when the artifact omits them.

Queue entries may declare a typed same-Worker `consumer` with `batchSize`, `maxConcurrency` (`null` for platform automatic), `maxRetries`, `maxWaitTimeMs`, and `retryDelay`. Consumers are attached only after the open Worker script upload because the script must exist first. Existing consumers for another Worker, duplicate worker consumers, malformed API responses, or setting drift that cannot be reconciled through the documented update endpoint fail closed. Raw, untyped `requirements.queueConsumers` entries remain blocked.

The artifact must not contain `secret_text` bindings or secret-looking plain-text variables. It declares required secret names in `secretNames` so an operator can provision them separately, but this vertical slice does not upload secret values.

## Fail-closed capability boundary

The installer refuses an artifact before mutation when it declares capabilities whose raw API shape is uncertain or unsafe to fake:

- containers;
- Workers static asset upload JWTs or retained assets;
- workflows;
- raw or untyped queue-consumer requirements outside the typed per-queue `consumer` schema;
- embedded `secret_text` bindings;
- secret-looking plain-text variables;
- unrecognized binding types.

The error includes manual prerequisites. For current full Shiba backend deployments, use the complementary repository deployment path for those capabilities rather than treating this installer as feature-complete.

## Operational behavior

- **Retry** re-enters the state machine at the first incomplete step. Completed steps are not repeated. Partial work inside an incomplete step is reconciled by listing and adopting existing resources.
- **Start over** clears local progress, artifact pinning, OAuth state, target lock, and resource inventory. It does not delete anything in Cloudflare.
- **Disconnect** destroys encrypted token material and makes a best-effort Cloudflare token revocation request.
- **Custom hostnames are canonical.** Publishing a custom host also disables the Worker's workers.dev route and custom-domain preview routing. A workers.dev target is published with preview routing disabled.
- Transient Cloudflare errors, network failures, and health propagation failures schedule a Durable Object alarm retry. Non-retryable conflicts stop visibly instead of looping forever.
- The health wake is strict: redirects, 401/403, non-JSON, missing `{ ok: true }`, or the locked-bootstrap header are not success.

## Validation

Run everything locally from this directory:

```bash
pnpm run check
```

This currently means:

```bash
pnpm run typecheck
pnpm test
pnpm run build:public   # strips types from browser/app.ts into public/app.js
node --check public/app.js
```

The tests use mocked Cloudflare/API responses only. They cover PKCE, encrypted token round trips and leakage resistance, narrowed OAuth grants, cookie signatures, error redaction, artifact digest validation, absent-provider fail-closed behavior, unsupported capability refusal, CSRF, lock-first ordering, adoption after partial failure, idempotent retry, Durable Object migration translation, publishing and canonical-host drift reconciliation, same-Worker queue consumer wiring, wake, and OAuth state mismatch.

## Limitations and unverified areas

1. **No live Cloudflare validation has been performed in this slice.** Mocked tests verify orchestration logic, not the current production behavior of every Cloudflare endpoint.
2. **Secrets are not provisioned.** `secretNames` is an operator checklist, not secret upload.
3. **D1 migrations are not executed.** The database is created/adopted only.
4. **Containers, workflows, static assets, and unrecognized bindings are blocked.** They require the repository CLI or dashboard path.
5. **OAuth scopes are account/catalog dependent.** The catalog endpoint is authoritative; blank or incorrect scope configuration fails rather than silently downgrading permissions.
6. **No destructive reverse operation exists.** Resources are intentionally not deleted by disconnect, retry, or start-over.
7. **Access policy drift is conservative.** Unmanaged or mismatched policies require manual cleanup so the installer never weakens an existing access posture.
8. **Vectorize dimensions/metric are immutable in practice.** Drift requires a new index name or manual remediation.
9. **The artifact schema is versioned but not yet produced by the repository build.** An artifact producer still needs to emit this exact manifest for the backend.

## Attribution

The browser-driven Cloudflare OAuth/PKCE installer shape was informed by the MIT-licensed [`fayazara/coworkers`](https://github.com/fayazara/coworkers) installer patterns. No Cloudflare credentials, artifact bytes, or implementation details are vendored from that project here; this implementation uses the repository's own state machine, artifact contract, lock-first ordering, and fail-closed policy.
