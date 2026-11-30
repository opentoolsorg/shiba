import {
  base64UrlDecode,
  base64UrlEncode,
  bytesToBase64,
  randomBase64Url,
  utf8,
} from "./crypto.ts";
import { InstallerError, sanitizeErrorText } from "./errors.ts";

export const CLOUDFLARE_OAUTH_DEFAULTS = Object.freeze({
  issuer: "https://dash.cloudflare.com",
  authorizeUrl: "https://dash.cloudflare.com/oauth2/auth",
  tokenUrl: "https://dash.cloudflare.com/oauth2/token",
  revokeUrl: "https://dash.cloudflare.com/oauth2/revoke",
  jwksUrl: "https://dash.cloudflare.com/.well-known/jwks.json",
});

// Self-managed Cloudflare OAuth clients use catalog scope ids, not Wrangler's
// first-party colon shorthand. The catalog remains authoritative; operators can
// replace this list with CLOUDFLARE_OAUTH_SCOPES after reading
// GET /client/v4/oauth/scopes for their account/client.
export const DEFAULT_OAUTH_SCOPES = Object.freeze([
  "offline_access",
  "user-details.read",
  "account-settings.read",
  "workers-scripts.write",
  "workers-kv-storage.write",
  "workers-r2.write",
  "workers-routes.write",
  "d1.write",
  "vectorize.write",
  "queues.write",
  "aig.write",
  "access-app.write",
  "access-policy.write",
  "zone.read",
]);

export interface OAuthConfig {
  clientId: string;
  clientSecret?: string;
  tokenEndpointAuthMethod?: "client_secret_basic" | "client_secret_post" | "none";
  redirectUri: string;
  scopes: string[];
  issuer: string;
  authorizeUrl: string;
  tokenUrl: string;
  revokeUrl: string;
  jwksUrl: string;
}

export interface PkcePair {
  verifier: string;
  challenge: string;
}

export interface OAuthTokenBundle {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  tokenType: string;
  scope?: string;
}

export async function generatePkce(): Promise<PkcePair> {
  const verifier = randomBase64Url(32);
  const challenge = base64UrlEncode(
    new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(verifier))),
  );
  return { verifier, challenge };
}

export function generateOAuthState(): string {
  return randomBase64Url(32);
}

export function generateOAuthNonce(): string {
  return randomBase64Url(32);
}

export function buildAuthorizeUrl(
  config: OAuthConfig,
  input: { state: string; nonce: string; challenge: string },
): string {
  const url = new URL(config.authorizeUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("scope", config.scopes.join(" "));
  url.searchParams.set("state", input.state);
  url.searchParams.set("nonce", input.nonce);
  url.searchParams.set("code_challenge", input.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

interface TokenResponse {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_in?: unknown;
  token_type?: unknown;
  scope?: unknown;
  id_token?: unknown;
}

function formEncode(fields: Record<string, string | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) params.set(key, value);
  }
  return params.toString();
}

function parseTokenResponse(
  payload: TokenResponse,
  now: number,
): { bundle: OAuthTokenBundle; idToken?: string } {
  if (typeof payload.access_token !== "string" || payload.access_token.length < 8) {
    throw new InstallerError(
      "oauth_token_invalid",
      "Cloudflare OAuth token response did not contain an access token",
    );
  }
  const expiresIn =
    typeof payload.expires_in === "number" && Number.isFinite(payload.expires_in)
      ? payload.expires_in
      : 3600;
  return {
    bundle: {
      accessToken: payload.access_token,
      ...(typeof payload.refresh_token === "string" && payload.refresh_token
        ? { refreshToken: payload.refresh_token }
        : {}),
      expiresAt: now + Math.max(30, Math.floor(expiresIn)) * 1000,
      tokenType:
        typeof payload.token_type === "string" && payload.token_type
          ? payload.token_type
          : "Bearer",
      ...(typeof payload.scope === "string" && payload.scope ? { scope: payload.scope } : {}),
    },
    ...(typeof payload.id_token === "string" && payload.id_token
      ? { idToken: payload.id_token }
      : {}),
  };
}

function decodeJwtPart<T>(part: string, label: string): T {
  try {
    return JSON.parse(new TextDecoder().decode(base64UrlDecode(part))) as T;
  } catch {
    throw new InstallerError(
      "oauth_id_token_invalid",
      `Cloudflare OAuth ID token has malformed ${label}`,
    );
  }
}

export class OAuthClient {
  readonly config: OAuthConfig;
  readonly #fetchImpl: typeof fetch;
  #jwks: Promise<unknown> | null = null;

  constructor(config: OAuthConfig, fetchImpl: typeof fetch = fetch) {
    this.config = config;
    this.#fetchImpl = fetchImpl;
  }

  #authHeaders(): Headers {
    const headers = new Headers({
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    });
    const method = this.config.clientSecret
      ? (this.config.tokenEndpointAuthMethod ?? "client_secret_basic")
      : "none";
    if (method === "client_secret_basic" && this.config.clientSecret) {
      headers.set(
        "Authorization",
        `Basic ${bytesToBase64(utf8(`${this.config.clientId}:${this.config.clientSecret}`))}`,
      );
    }
    return headers;
  }

  async #tokenRequest(fields: Record<string, string | undefined>): Promise<TokenResponse> {
    const method = this.config.clientSecret
      ? (this.config.tokenEndpointAuthMethod ?? "client_secret_basic")
      : "none";
    if (method === "client_secret_post" && this.config.clientSecret)
      fields.client_secret = this.config.clientSecret;
    let response: Response;
    try {
      response = await this.#fetchImpl(this.config.tokenUrl, {
        method: "POST",
        headers: this.#authHeaders(),
        body: formEncode(fields),
      });
    } catch (error) {
      throw new InstallerError(
        "oauth_token_request_failed",
        `Cloudflare OAuth token request failed: ${sanitizeErrorText(error)}`,
      );
    }
    const text = await response.text();
    let payload: TokenResponse & { error?: string; error_description?: string };
    try {
      payload = JSON.parse(text) as TokenResponse;
    } catch {
      throw new InstallerError(
        "oauth_token_invalid",
        `Cloudflare OAuth token endpoint returned HTTP ${response.status} with a non-JSON response`,
      );
    }
    if (!response.ok || payload.error) {
      const detail = sanitizeErrorText(
        payload.error_description ?? payload.error ?? `HTTP ${response.status}`,
      );
      throw new InstallerError(
        "oauth_token_rejected",
        `Cloudflare OAuth token exchange failed (${detail})`,
      );
    }
    return payload;
  }

  async #getJwks(): Promise<unknown> {
    this.#jwks ??= this.#fetchImpl(this.config.jwksUrl, { headers: { Accept: "application/json" } })
      .then(async (response) => {
        if (!response.ok)
          throw new InstallerError(
            "oauth_jwks_unavailable",
            `Cloudflare OAuth JWKS endpoint returned HTTP ${response.status}`,
          );
        return response.json();
      })
      .catch((error) => {
        this.#jwks = null;
        throw error;
      });
    return this.#jwks;
  }

  async validateIdToken(idToken: string, expectedNonce: string, now = Date.now()): Promise<void> {
    const parts = idToken.split(".");
    if (parts.length !== 3)
      throw new InstallerError(
        "oauth_id_token_invalid",
        "Cloudflare OAuth ID token is not a compact JWT",
      );
    const header = decodeJwtPart<{ alg?: string; kid?: string }>(parts[0]!, "header");
    const payload = decodeJwtPart<{
      iss?: string;
      aud?: string | string[];
      exp?: number;
      nbf?: number;
      nonce?: string;
    }>(parts[1]!, "payload");
    if (header.alg !== "RS256" || typeof header.kid !== "string") {
      throw new InstallerError(
        "oauth_id_token_invalid",
        "Cloudflare OAuth ID token uses an unsupported signing algorithm",
      );
    }
    if (payload.iss !== this.config.issuer)
      throw new InstallerError(
        "oauth_id_token_invalid",
        "Cloudflare OAuth ID token issuer did not match",
      );
    const audiences = Array.isArray(payload.aud)
      ? payload.aud
      : typeof payload.aud === "string"
        ? [payload.aud]
        : [];
    if (!audiences.includes(this.config.clientId))
      throw new InstallerError(
        "oauth_id_token_invalid",
        "Cloudflare OAuth ID token audience did not match",
      );
    if (typeof payload.exp !== "number" || payload.exp * 1000 <= now - 30_000) {
      throw new InstallerError(
        "oauth_id_token_invalid",
        "Cloudflare OAuth ID token is expired or missing expiry",
      );
    }
    if (typeof payload.nbf === "number" && payload.nbf * 1000 > now + 30_000) {
      throw new InstallerError(
        "oauth_id_token_invalid",
        "Cloudflare OAuth ID token is not valid yet",
      );
    }
    if (payload.nonce !== expectedNonce)
      throw new InstallerError(
        "oauth_nonce_mismatch",
        "Cloudflare OAuth ID token nonce did not match",
      );

    const jwks = (await this.#getJwks()) as {
      keys?: Array<JsonWebKey & { kid?: string; alg?: string; use?: string }>;
    };
    const jwk = jwks.keys?.find((key) => key.kid === header.kid && key.kty === "RSA");
    if (!jwk)
      throw new InstallerError(
        "oauth_id_token_invalid",
        "Cloudflare OAuth JWKS did not contain the ID token signing key",
      );
    const key = await crypto.subtle.importKey(
      "jwk",
      { ...jwk, ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      base64UrlDecode(parts[2]!),
      utf8(`${parts[0]!}.${parts[1]!}`),
    );
    if (!valid)
      throw new InstallerError(
        "oauth_id_token_invalid",
        "Cloudflare OAuth ID token signature did not verify",
      );
  }

  async exchangeAuthorizationCode(input: {
    code: string;
    verifier: string;
    nonce: string;
    now?: number;
  }): Promise<OAuthTokenBundle> {
    const payload = await this.#tokenRequest({
      grant_type: "authorization_code",
      client_id: this.config.clientId,
      code: input.code,
      redirect_uri: this.config.redirectUri,
      code_verifier: input.verifier,
    });
    const parsed = parseTokenResponse(payload, input.now ?? Date.now());
    if (this.config.scopes.includes("openid")) {
      if (!parsed.idToken)
        throw new InstallerError(
          "oauth_id_token_missing",
          "Cloudflare OAuth did not return an ID token for the openid scope",
        );
      await this.validateIdToken(parsed.idToken, input.nonce, input.now ?? Date.now());
    }
    // RFC 6749 permits omission when the grant is identical to the request. When
    // a scope string is present (the task-based consent flow can narrow it), every
    // dot-delimited permission requested by the installer must be present before
    // any token is stored or cloud mutation is attempted.
    if (parsed.bundle.scope) {
      const granted = new Set(parsed.bundle.scope.split(/\s+/u).filter(Boolean));
      const missing = this.config.scopes.filter(
        (scope) => scope.includes(".") && !granted.has(scope),
      );
      if (missing.length > 0) {
        throw new InstallerError(
          "oauth_scope_missing",
          `Cloudflare authorization omitted required scope(s): ${missing.join(", ")}; reconnect and approve every installer permission`,
        );
      }
    }
    return parsed.bundle;
  }

  async refresh(refreshToken: string, now = Date.now()): Promise<OAuthTokenBundle> {
    const payload = await this.#tokenRequest({
      grant_type: "refresh_token",
      client_id: this.config.clientId,
      refresh_token: refreshToken,
    });
    const parsed = parseTokenResponse(payload, now);
    return { ...parsed.bundle, refreshToken: parsed.bundle.refreshToken ?? refreshToken };
  }

  async revoke(
    token: string,
    tokenTypeHint: "access_token" | "refresh_token" = "access_token",
  ): Promise<void> {
    const response = await this.#fetchImpl(this.config.revokeUrl, {
      method: "POST",
      headers: this.#authHeaders(),
      body: formEncode({
        client_id: this.config.clientId,
        token,
        token_type_hint: tokenTypeHint,
      }),
    });
    if (!response.ok)
      throw new InstallerError(
        "oauth_revoke_failed",
        `Cloudflare OAuth token revocation returned HTTP ${response.status}`,
      );
  }
}

export function oauthConfigFromEnv(
  env: Record<string, string | undefined>,
  requestOrigin: string,
): OAuthConfig | null {
  const clientId = env.CLOUDFLARE_OAUTH_CLIENT_ID?.trim();
  if (!clientId) return null;
  const scopes = (env.CLOUDFLARE_OAUTH_SCOPES?.trim() || DEFAULT_OAUTH_SCOPES.join(" "))
    .split(/\s+/u)
    .filter(Boolean);
  const redirectUri =
    env.CLOUDFLARE_OAUTH_REDIRECT_URI?.trim() || `${requestOrigin}/oauth/callback`;
  return {
    clientId,
    ...(env.CLOUDFLARE_OAUTH_CLIENT_SECRET
      ? { clientSecret: env.CLOUDFLARE_OAUTH_CLIENT_SECRET }
      : {}),
    ...(env.CLOUDFLARE_OAUTH_TOKEN_AUTH_METHOD === "client_secret_post" ||
    env.CLOUDFLARE_OAUTH_TOKEN_AUTH_METHOD === "none"
      ? { tokenEndpointAuthMethod: env.CLOUDFLARE_OAUTH_TOKEN_AUTH_METHOD }
      : {}),
    redirectUri,
    scopes,
    issuer: env.CLOUDFLARE_OAUTH_ISSUER?.trim() || CLOUDFLARE_OAUTH_DEFAULTS.issuer,
    authorizeUrl:
      env.CLOUDFLARE_OAUTH_AUTHORIZE_URL?.trim() || CLOUDFLARE_OAUTH_DEFAULTS.authorizeUrl,
    tokenUrl: env.CLOUDFLARE_OAUTH_TOKEN_URL?.trim() || CLOUDFLARE_OAUTH_DEFAULTS.tokenUrl,
    revokeUrl: env.CLOUDFLARE_OAUTH_REVOKE_URL?.trim() || CLOUDFLARE_OAUTH_DEFAULTS.revokeUrl,
    jwksUrl: env.CLOUDFLARE_OAUTH_JWKS_URL?.trim() || CLOUDFLARE_OAUTH_DEFAULTS.jwksUrl,
  };
}

export async function pkceChallengeForVerifier(verifier: string): Promise<string> {
  return base64UrlEncode(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(verifier))));
}
