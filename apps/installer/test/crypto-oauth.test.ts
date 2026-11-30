import assert from "node:assert/strict";
import test from "node:test";
import { InstallerCrypto } from "../src/crypto.ts";
import { sanitizeErrorText } from "../src/errors.ts";
import { OAuthClient, generatePkce, pkceChallengeForVerifier } from "../src/oauth.ts";
import { TEST_KEY } from "./helpers.ts";

test("PKCE verifier is high entropy and challenge is the S256 digest", async () => {
  const pair = await generatePkce();
  assert.match(pair.verifier, /^[A-Za-z0-9_-]{43}$/u);
  assert.match(pair.challenge, /^[A-Za-z0-9_-]{43}$/u);
  assert.equal(pair.challenge, await pkceChallengeForVerifier(pair.verifier));
  assert.notEqual(pair.challenge, pair.verifier);

  const rfcExample = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  assert.equal(
    await pkceChallengeForVerifier(rfcExample),
    "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
  );
});

test("encrypted OAuth token round trips without plaintext or key material leakage", async () => {
  const cryptoProvider = new InstallerCrypto(TEST_KEY);
  const plaintext = {
    accessToken: "cf-access-token-should-never-appear",
    refreshToken: "cf-refresh-token-should-never-appear",
    expiresAt: Date.now() + 60_000,
    tokenType: "Bearer",
  };
  const encrypted = await cryptoProvider.encryptJson("test-purpose", "session-a", plaintext);
  const serialized = JSON.stringify(encrypted);
  assert.equal(encrypted.alg, "A256GCM");
  assert.equal(serialized.includes(plaintext.accessToken), false);
  assert.equal(serialized.includes(plaintext.refreshToken), false);
  assert.equal(serialized.includes(TEST_KEY), false);
  assert.deepEqual(
    await cryptoProvider.decryptJson("test-purpose", "session-a", encrypted),
    plaintext,
  );

  const repeat = await cryptoProvider.encryptJson("test-purpose", "session-a", plaintext);
  assert.notEqual(repeat.iv, encrypted.iv);
  assert.notEqual(repeat.ct, encrypted.ct);
});

test("encrypted OAuth material is bound to purpose and session id", async () => {
  const cryptoProvider = new InstallerCrypto(TEST_KEY);
  const encrypted = await cryptoProvider.encryptJson("tokens", "session-a", {
    accessToken: "secret",
  });
  await assert.rejects(() => cryptoProvider.decryptJson("other-purpose", "session-a", encrypted));
  await assert.rejects(() => cryptoProvider.decryptJson("tokens", "session-b", encrypted));
  await assert.rejects(() =>
    new InstallerCrypto(
      "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
    ).decryptJson("tokens", "session-a", encrypted),
  );
});

test("cookie signatures verify and reject tampering", async () => {
  const cryptoProvider = new InstallerCrypto(TEST_KEY);
  const signature = await cryptoProvider.sign("session-a.1893456000");
  assert.equal(await cryptoProvider.verifySignature("session-a.1893456000", signature), true);
  assert.equal(await cryptoProvider.verifySignature("session-b.1893456000", signature), false);
  assert.equal(
    await cryptoProvider.verifySignature("session-a.1893456000", `${signature.slice(0, -1)}x`),
    false,
  );
});

test("error sanitization redacts bearer tokens, OAuth values, cookies and secrets", () => {
  const raw =
    'Bearer abc.def.ghi access_token=token123 refresh_token: refresh456 client_secret="secret789" cookie=sessionabc https://x.test/cb?code=oauthcode&state=oauthstate';
  const sanitized = sanitizeErrorText(raw);
  for (const secret of [
    "abc.def.ghi",
    "token123",
    "refresh456",
    "secret789",
    "sessionabc",
    "oauthcode",
    "oauthstate",
  ]) {
    assert.equal(sanitized.includes(secret), false, `sanitized output leaked ${secret}`);
  }
  assert.match(sanitized, /\[redacted\]/u);
});

test("OAuth exchange refuses a narrowed dot-delimited permission grant", async () => {
  const client = new OAuthClient(
    {
      clientId: "client",
      redirectUri: "https://installer.example/oauth/callback",
      scopes: ["user-details.read", "workers-scripts.write", "zone.read"],
      issuer: "https://issuer.example",
      authorizeUrl: "https://issuer.example/auth",
      tokenUrl: "https://issuer.example/token",
      revokeUrl: "https://issuer.example/revoke",
      jwksUrl: "https://issuer.example/jwks",
    },
    (async () =>
      new Response(
        JSON.stringify({
          access_token: "access-token-test",
          expires_in: 3600,
          scope: "user-details.read zone.read",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )) as typeof fetch,
  );
  await assert.rejects(
    () => client.exchangeAuthorizationCode({ code: "code", verifier: "verifier", nonce: "nonce" }),
    /omitted required scope/u,
  );
});
