/**
 * Built-in dashboard auth — email+password accounts with signed-cookie
 * sessions via Better Auth, the self-hosted alternative to Cloudflare
 * Access. Dark unless `BETTER_AUTH_SECRET` is set (the library requires
 * ≥32 chars; anything shorter reads as "not configured" and the gate fails
 * closed as before). Mounted at `/api/auth/*`; the subscription-connect
 * routes under `/api/auth/<provider>-subscription` keep their own surface
 * gate and are never claimed by this lane.
 *
 * Tables live in the `AGENT_AUDIT` D1 database alongside `audit_log` — the
 * same provisioned store. Apply the backend D1 migrations before serving auth.
 *
 * Sign-up defaults to bootstrap-only. A public deployment will not accept the first
 * account unless `BETTER_AUTH_BOOTSTRAP_TOKEN` is set; an owner email may
 * additionally restrict it. Loopback dev may create the first account without either.
 * Further sign-up requires an injected current-invitation validator, verified
 * email transport and a mounted restricted-member API policy. Invited accounts
 * never inherit the unverified bootstrap identity allowance.
 */
// better-auth loads on first use (see createBetterAuth): evaluating it at
// Worker startup pushed deploys past the startup CPU limit.
import { sameSitePath } from "@shiba/shared";
import { getSsoConfig, isSsoEmailAllowed, type SsoEnv } from "./sso.js";
export { getSsoConfig, isSsoEmailAllowed } from "./sso.js";
import { handleBootstrapVerification, sendBootstrapVerificationLink, type BootstrapVerificationAdapter } from "./bootstrap-verification.js";
export type { BootstrapVerificationAdapter } from "./bootstrap-verification.js";
import {
  readBetterAuthAccountPolicy, readCurrentSession, recordBetterAuthAccountPolicy, removeUnconfirmedAccount,
  type BetterAuthAccountPolicy,
} from "./better-auth-account-policy.js";
export type { BetterAuthAccountPolicy } from "./better-auth-account-policy.js";

/** The Worker owns invitations and transport. This package never imports its application. */
export interface BetterAuthEnrollmentAdapter {
  enabled: boolean;
  unavailableReason?: string;
  validateInvitation(input: { token: string; email: string }): Promise<{ invitationId: string; workspaceId: string } | null>;
  isEnrollmentCurrent(input: { invitationId: string; workspaceId: string; email: string }): Promise<boolean>;
  sendVerificationEmail(input: { email: string; url: string; invitationId: string | null; request?: Request }): Promise<void>;
  sendPasswordResetEmail(input: { email: string; url: string; request?: Request }): Promise<void>;
}
export const BETTER_AUTH_INVITATION_HEADER = "x-shiba-workspace-invitation";

/**
 * The lane reads only these env slots — the worker's `Env` satisfies it,
 * and tests can build the shape directly without the full env surface.
 */
export interface BetterAuthLaneEnv extends SsoEnv {
  AGENT_AUDIT?: D1Database;
  BETTER_AUTH_SECRET?: string;
  BETTER_AUTH_URL?: string;
  BETTER_AUTH_GOOGLE_CLIENT_ID?: string;
  BETTER_AUTH_GOOGLE_CLIENT_SECRET?: string;
  /** Slack OpenID sign-in credentials, separate from Slack app installation. */
  BETTER_AUTH_SLACK_CLIENT_ID?: string;
  BETTER_AUTH_SLACK_CLIENT_SECRET?: string;
  /** Required on a public host before the first account. */
  BETTER_AUTH_BOOTSTRAP_TOKEN?: string;
  /** Allowlisted email for the first account. Compared case-insensitively. */
  BETTER_AUTH_OWNER_EMAIL?: string;
}

/** Callers pass a redactor so package logs never carry secret material. */
export type SecretRedactor = (message: string) => string;

export const BETTER_AUTH_BASE_PATH = "/api/auth";
export const BETTER_AUTH_MIN_SECRET_LENGTH = 32;
/** Sent by the sign-up form. Never logged. */
export const BETTER_AUTH_BOOTSTRAP_HEADER = "x-shiba-bootstrap-token";
/** Bound on the auth handler so a stuck D1 call cannot leave the button spinning. */
export const AUTH_HANDLER_DEADLINE_MS = 12_000;

const AUTH_REDIRECT_KEYS = ["callbackURL", "errorCallbackURL", "newUserCallbackURL", "redirectTo"] as const;
const JSON_CONTENT_TYPE = /^application\/([a-z0-9.+-]*\+)?json/i;

/** `/api/auth/<provider>-subscription*` belongs to the T47–T50 connect lanes. */
const SUBSCRIPTION_AUTH_PATH =
  /^\/api\/auth\/(?:claude|codex|cursor|antigravity)-subscription(?:\/|$)/;

export function isBetterAuthPath(pathname: string): boolean {
  return (
    pathname.startsWith(`${BETTER_AUTH_BASE_PATH}/`) &&
    !SUBSCRIPTION_AUTH_PATH.test(pathname)
  );
}

export function isBetterAuthConfigured(env: {
  BETTER_AUTH_SECRET?: string;
}): boolean {
  return (
    typeof env.BETTER_AUTH_SECRET === "string" &&
    env.BETTER_AUTH_SECRET.length >= BETTER_AUTH_MIN_SECRET_LENGTH
  );
}


/** True when the request might carry a Better Auth session (cookie or bearer). */
export function requestHasBetterAuthSessionCredential(request: Request): boolean {
  const authz = request.headers.get("Authorization")?.trim() ?? "";
  if (authz.toLowerCase().startsWith("bearer ") && authz.length > 8) return true;
  const cookie = request.headers.get("Cookie");
  if (!cookie) return false;
  return /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=/i.test(cookie);
}

/** Verify storage availability; schema and legacy provenance are migration-owned. */
export async function ensureBetterAuthSchema(env: {
  AGENT_AUDIT: D1Database;
}): Promise<void> {
  if (!env.AGENT_AUDIT) throw new Error("Auth storage is unavailable.");
}

/** A pending instance: concurrent first callers share one construction. */
type BetterAuthInstance = ReturnType<typeof createBetterAuth>;
const instances = new WeakMap<BetterAuthLaneEnv, Map<BetterAuthEnrollmentAdapter | undefined, BetterAuthInstance>>();
const AUTH_OPERATION_HEADER = "x-shiba-internal-auth-operation";
const deliveryOperations = new Map<string, { failed: boolean; bootstrapVerification?: BootstrapVerificationAdapter }>();

// Local dev origins: the vite dev server (:5173) proxies /api to wrangler
// (:8788, sometimes :8787), so the browser's Origin differs from the
// request URL — both must be trusted for sign-in CSRF checks.
const DEV_ORIGINS = [
  "http://localhost:5173",
  "http://localhost:8787",
  "http://localhost:8788",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:8787",
  "http://127.0.0.1:8788",
];

function configuredSecret(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

/** Built-in providers only; never reuse integration/app-install credentials. */
function socialProviders(env: BetterAuthLaneEnv) {
  const googleId = configuredSecret(env.BETTER_AUTH_GOOGLE_CLIENT_ID);
  const googleSecret = configuredSecret(env.BETTER_AUTH_GOOGLE_CLIENT_SECRET);
  const slackId = configuredSecret(env.BETTER_AUTH_SLACK_CLIENT_ID);
  const slackSecret = configuredSecret(env.BETTER_AUTH_SLACK_CLIENT_SECRET);
  const policy = { disableSignUp: true, requireEmailVerification: true,
    overrideUserInfoOnSignIn: false };
  return {
    ...(googleId && googleSecret ? { google: { clientId: googleId, clientSecret: googleSecret, ...policy } } : {}),
    ...(slackId && slackSecret ? { slack: { clientId: slackId, clientSecret: slackSecret, ...policy } } : {}),
  };
}

export function enabledBetterAuthProviderIds(env: BetterAuthLaneEnv): string[] {
  return isBetterAuthConfigured(env) ? [...Object.keys(socialProviders(env)), ...(getSsoConfig(env).enabled ? ["sso"] : [])] : [];
}

/**
 * SSO readiness as the request path sees it: the OIDC handler mounts only when
 * the flag and settings are valid and the auth lane itself is configured with
 * its secret and store. Reports setting names, never values.
 */
export function getSsoReadiness(env: BetterAuthLaneEnv) {
  const sso = getSsoConfig(env);
  const lane = [...(isBetterAuthConfigured(env) ? [] : ["BETTER_AUTH_SECRET"]), ...(env.AGENT_AUDIT ? [] : ["AGENT_AUDIT"])];
  return {
    ready: sso.enabled && lane.length === 0,
    preset: sso.preset,
    settings: [...sso.settings, "BETTER_AUTH_SECRET", "AGENT_AUDIT"],
    missing: [...sso.missing, ...lane],
    conflicting: sso.conflicting,
  };
}

export function bootstrapRequirements(env: BetterAuthLaneEnv): {
  requiresToken: boolean;
  requiresOwnerEmail: boolean;
} {
  return {
    requiresToken: configuredSecret(env.BETTER_AUTH_BOOTSTRAP_TOKEN) !== null,
    requiresOwnerEmail: configuredSecret(env.BETTER_AUTH_OWNER_EMAIL) !== null,
  };
}

function isLoopbackRequest(request: Request | undefined): boolean {
  if (!request) return false;
  try {
    const host = new URL(request.url).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".localhost");
  } catch {
    return false;
  }
}

/** Public description of first-account rules. Does not include the token or the email. */
export async function publicBootstrap(
  env: BetterAuthLaneEnv & { AGENT_AUDIT: D1Database },
  request: Request,
): Promise<{ requiresToken: boolean; requiresOwnerEmail: boolean; locked: boolean; ownerExists: boolean }> {
  const requirements = bootstrapRequirements(env);
  const row = await env.AGENT_AUDIT.prepare('SELECT COUNT(*) AS c FROM "user"').first<{ c: number }>();
  return {
    ...requirements,
    ownerExists: Number(row?.c ?? 0) > 0,
    locked: !isLoopbackRequest(request) && !requirements.requiresToken,
  };
}

function secretsEqual(expected: string, provided: string): boolean {
  const a = new TextEncoder().encode(expected);
  const b = new TextEncoder().encode(provided);
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

function assertOwnerBootstrap(
  env: BetterAuthLaneEnv,
  request: Request | undefined,
  email: string,
  APIError: typeof import("better-auth").APIError,
): void {
  const token = configuredSecret(env.BETTER_AUTH_BOOTSTRAP_TOKEN);
  const owner = configuredSecret(env.BETTER_AUTH_OWNER_EMAIL);
  if (owner && owner.toLowerCase() !== email.trim().toLowerCase()) {
    throw new APIError("FORBIDDEN", {
      message: "This email is not allowed to create the dashboard owner.",
    });
  }
  const loopback = isLoopbackRequest(request);
  if (!loopback || token) {
    if (!token) {
      throw new APIError("FORBIDDEN", {
        message: "Sign-up is locked until a setup token is configured.",
      });
    }
    const provided = request?.headers.get(BETTER_AUTH_BOOTSTRAP_HEADER) ?? "";
    if (!secretsEqual(token, provided)) {
      throw new APIError("FORBIDDEN", {
        message: "A setup token is required to create the first account.",
      });
    }
  }
}

/** True while the invitation that opened this account can still finish it. */
async function isInvitationOpen(enrollment: BetterAuthEnrollmentAdapter | undefined, policy: BetterAuthAccountPolicy | null): Promise<boolean> {
  return policy?.kind === "invited" && enrollment?.enabled === true && policy.invitationId !== null && policy.workspaceId !== null &&
    await enrollment.isEnrollmentCurrent({ invitationId: policy.invitationId, workspaceId: policy.workspaceId, email: policy.email });
}

/** Run admission before Better Auth's existing-email lookup, not only its create hook.
 * The hook remains authoritative against stale invitations and concurrent requests.
 */
async function signupAdmission(request: Request, env: BetterAuthLaneEnv, enrollment?: BetterAuthEnrollmentAdapter): Promise<Request | Response> {
  if (request.method !== "POST" || !/^\/api\/auth\/sign-up\/email\/?$/.test(new URL(request.url).pathname)) return request;
  let body: Record<string, unknown>;
  try {
    const value: unknown = await request.clone().json();
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid body");
    body = value as Record<string, unknown>;
  } catch {
    return Response.json({ message: "Invalid sign-up request." }, { status: 400 });
  }
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof body.password !== "string" || body.password.length < 8 || body.password.length > 128 || typeof body.name !== "string" || !body.name.trim()) {
    return Response.json({ message: "Invalid sign-up request." }, { status: 400 });
  }
  const denied = (code?: string) => Response.json({ message: "Sign-up is closed or locked. A valid invitation or setup authorization is required.", code }, { status: 403, headers: { "Cache-Control": "no-store" } });
  const row = await env.AGENT_AUDIT!.prepare('SELECT COUNT(*) AS c FROM "user"').first<{ c: number }>();
  if (Number(row?.c ?? 0) === 0) {
    const token = configuredSecret(env.BETTER_AUTH_BOOTSTRAP_TOKEN);
    const owner = configuredSecret(env.BETTER_AUTH_OWNER_EMAIL);
    if ((owner && owner.toLowerCase() !== email) || ((!isLoopbackRequest(request) || token) && (!token || !secretsEqual(token, request.headers.get(BETTER_AUTH_BOOTSTRAP_HEADER) ?? "")))) return denied();
  } else {
    const token = request.headers.get(BETTER_AUTH_INVITATION_HEADER) ?? "";
    if (!enrollment?.enabled || !/^[a-f0-9]{64}$/i.test(token) || !await enrollment.validateInvitation({ token, email })) return denied("INVITATION_UNAVAILABLE");
    const taken = await env.AGENT_AUDIT!.prepare(
      `SELECT id FROM "user" WHERE lower(trim(email))=? LIMIT 1`,
    ).bind(email).first<{ id: string }>();
    // Nobody can confirm an account after its own invitation ended, so a new invitation replaces it. Somebody else
    // could have opened the old account, so nothing of it stays. While its invitation is open, sign-in still works.
    if (taken?.id && (await isInvitationOpen(enrollment, await readBetterAuthAccountPolicy(env.AGENT_AUDIT!, taken.id)) ||
      !await removeUnconfirmedAccount(env.AGENT_AUDIT!, taken.id))) {
      return Response.json({ message: "User already exists.", code: "USER_ALREADY_EXISTS" }, { status: 422, headers: { "Cache-Control": "no-store" } });
    }
  }
  const headers = new Headers(request.headers);
  headers.delete("content-length");
  return new Request(request, { headers, body: JSON.stringify({ ...body, email }) });
}

function withDeadline(work: Promise<Response>, ms: number): Promise<Response> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      console.error("Auth handler deadline exceeded; check auth storage availability.");
      resolve(
        Response.json(
          {
            error:
              "Auth request timed out. Please try again.",
          },
          { status: 504 },
        ),
      );
    }, ms);
    work.then(
      (response) => {
        clearTimeout(timer);
        resolve(response);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function createBetterAuth(env: BetterAuthLaneEnv, enrollment?: BetterAuthEnrollmentAdapter) {
  const [{ APIError, betterAuth }, { createAuthMiddleware }] = await Promise.all([import("better-auth"), import("better-auth/api")]);
  const sso = getSsoConfig(env);
  const plugins = [];
  if (sso.enabled) {
    const { genericOAuth } = await import("better-auth/plugins/generic-oauth");
    plugins.push(genericOAuth({ config: [{
      providerId: "sso", name: sso.displayName,
      discoveryUrl: `${sso.issuer}/.well-known/openid-configuration`,
      clientId: sso.clientId ?? "", clientSecret: sso.clientSecret,
      pkce: true, scopes: ["openid", "email", "profile"],
      requireIdTokenVerification: true, requireEmailVerification: true,
      disableSignUp: true, overrideUserInfo: false,
    }] }));
  }
  return betterAuth({
    plugins,
    appName: "shiba",
    // Upstream background-task logging can include raw transport exceptions.
    // The outer handler owns sanitized errors and explicit delivery outcomes.
    logger: { disabled: true },
    // The binding satisfies Better Auth's structural D1Database contract;
    // tests may substitute node:sqlite's DatabaseSync (also supported).
    database: env.AGENT_AUDIT as never,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    basePath: BETTER_AUTH_BASE_PATH,
    socialProviders: socialProviders(env),
    hooks: {
      // Sign-in and linking go through the provider's own page only. `disableIdTokenSignIn` does not cover SSO.
      before: createAuthMiddleware(async (context) => {
        if (context.body?.idToken) throw new APIError("BAD_REQUEST", { message: "Sign in through the provider's page." });
      }),
    },
    account: {
      // A token that was saved before this stays plain until the provider sends a new one.
      encryptOAuthTokens: true,
      accountLinking: {
        enabled: true,
        requireLocalEmailVerified: true,
        allowDifferentEmails: false,
        trustedProviders: [],
        updateUserInfoOnLink: false,
      },
    },
    user: {
      validateUserInfo: async ({ user, source }) => {
        if (source.method !== "oauth") return;
        // 1.7.7 can promote emailVerified on returning OAuth sign-in. Gate
        // before linking or updating, including already-linked identities.
        const deny = { error: "social_sign_in_not_allowed",
          errorDescription: "Sign in requires an existing, locally verified dashboard account." };
        if (source.action === "create-user" || !env.AGENT_AUDIT || !user.id || user.emailVerified !== true ||
          !enabledBetterAuthProviderIds(env).includes(source.oauth?.providerId ?? "")) return deny;
        const policy = await readBetterAuthAccountPolicy(env.AGENT_AUDIT, user.id);
        const local = await env.AGENT_AUDIT.prepare(`SELECT email,emailVerified FROM "user" WHERE id=?`)
          .bind(user.id).first<{ email: string; emailVerified: number }>();
        const email = typeof user.email === "string" ? user.email.trim().toLowerCase() : "";
        if (source.oauth?.providerId === "sso" && !isSsoEmailAllowed(env, email) &&
          !(policy?.kind === "bootstrap" && policy.email === email)) {
          return { error: "sso_domain_not_allowed", errorDescription: "Your email domain is not allowed to sign in with SSO." };
        }
        if (!policy || !local || local.emailVerified !== 1 || policy.email !== email ||
          local.email.trim().toLowerCase() !== email) return deny;
      },
    },
    emailAndPassword: {
      enabled: true,
      autoSignIn: true,
      // Invited enrollment turns this on for every account; an unverified bootstrap owner recovers through a resent verification link.
      requireEmailVerification: enrollment?.enabled === true,
      minPasswordLength: 8,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url, token }, request) => {
        try {
          if (!enrollment?.sendPasswordResetEmail) return;
          const destination = new URL("/auth/reset", env.BETTER_AUTH_URL ?? url);
          destination.searchParams.set("token", token);
          await enrollment.sendPasswordResetEmail({ email: user.email, url: destination.href, request });
        } catch {
          // Delivery availability must not disclose whether an account exists.
          console.warn("Password reset email delivery failed.");
        }
      },
    },
    emailVerification: {
      sendOnSignUp: enrollment?.enabled === true,
      sendOnSignIn: false,
      autoSignInAfterVerification: false,
      expiresIn: 60 * 60,
      beforeEmailVerification: async (user, request) => {
        if (await isInvitationOpen(enrollment, await readBetterAuthAccountPolicy(env.AGENT_AUDIT!, user.id))) return;
        // The person came from an email. The refusal goes back to the app, as Better Auth does for a broken link.
        const callbackURL = request && new URL(request.url).searchParams.get("callbackURL");
        if (callbackURL) {
          const app = new URL(callbackURL, request.url);
          app.searchParams.set("error", "INVITATION_ENDED");
          throw new APIError("FOUND", undefined, { location: app.href });
        }
        throw new APIError("FORBIDDEN", { message: "This invitation is unavailable. Ask for a new invitation." });
      },
      sendVerificationEmail: async ({ user, url }, request) => {
        try {
          const policy = await readBetterAuthAccountPolicy(env.AGENT_AUDIT!, user.id);
          if (policy?.kind === "bootstrap") {
            // Only while verification is required (that is when an unverified owner is locked out), to the
            // owner's own address, through the bootstrap link flow (rate limited per account).
            if (enrollment?.enabled) await sendBootstrapVerificationLink(env as { AGENT_AUDIT: D1Database; BETTER_AUTH_SECRET: string; BETTER_AUTH_URL?: string },
              deliveryOperations.get(request?.headers.get(AUTH_OPERATION_HEADER) ?? "")?.bootstrapVerification,
              { accountId: user.id, email: policy.email });
            return;
          }
          if (!policy || !enrollment || !await isInvitationOpen(enrollment, policy)) throw new Error("Verification unavailable.");
          await enrollment.sendVerificationEmail({ email: policy.email, url, invitationId: policy.invitationId, request });
        } catch {
          // BetterAuth 1.7.7 swallows send callback exceptions. Record the
          // request outcome explicitly so the handler cannot report delivery.
          const operation = deliveryOperations.get(request?.headers.get(AUTH_OPERATION_HEADER) ?? "");
          if (operation) operation.failed = true;
        }
      },
    },
    session: {
      // The dashboard calls getSession on every request; a short-lived
      // signed cookie cache keeps routine reads off D1.
      cookieCache: { enabled: true, maxAge: 5 * 60 },
    },
    // Read a session and its user in one D1 call, not two. The migrations own the tables, so a new
    // isolate does not read the structure of every table first.
    advanced: { database: { joins: true, validateSchema: false } },
    trustedOrigins: (request?: Request) => {
      const origins = new Set(DEV_ORIGINS);
      if (request) origins.add(new URL(request.url).origin);
      if (env.BETTER_AUTH_URL) {
        try {
          origins.add(new URL(env.BETTER_AUTH_URL).origin);
        } catch {
          // malformed BETTER_AUTH_URL — dev origins + request origin still apply
        }
      }
      return [...origins];
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user, context) => {
            const row = await env.AGENT_AUDIT?.prepare(
              `SELECT COUNT(*) AS c FROM "user"`,
            ).first<{ c: number }>();
            const email = typeof user.email === "string" ? user.email.trim().toLowerCase() : "";
            const accountId = crypto.randomUUID();
            if ((row?.c ?? 0) === 0) {
              assertOwnerBootstrap(env, context?.request, email, APIError);
              await recordBetterAuthAccountPolicy(env.AGENT_AUDIT!, { accountId, email,
                kind: "bootstrap", invitationId: null, workspaceId: null });
            } else {
              const taken = await env.AGENT_AUDIT?.prepare(
                `SELECT id FROM "user" WHERE lower(trim(email))=? LIMIT 1`,
              ).bind(email).first<{ id: string }>();
              if (taken?.id) {
                throw new APIError("UNPROCESSABLE_ENTITY", { message: "User already exists." });
              }
              const token = context?.request?.headers.get(BETTER_AUTH_INVITATION_HEADER) ?? "";
              if (!enrollment?.enabled || !/^[a-f0-9]{64}$/.test(token)) {
                throw new APIError("FORBIDDEN", { message: "Sign-up is closed. A configured, verified-email invitation is required." });
              }
              const invitation = await enrollment.validateInvitation({ token, email });
              if (!invitation) throw new APIError("FORBIDDEN", { message: "This invitation is unavailable." });
              await recordBetterAuthAccountPolicy(env.AGENT_AUDIT!, { accountId, email,
                kind: "invited", invitationId: invitation.invitationId, workspaceId: invitation.workspaceId });
            }
            // Neither the request nor an invitation can assert email ownership.
            return { data: { ...user, id: accountId, emailVerified: false } };
          },
        },
      },
    },
    telemetry: { enabled: false },
  });
}

/** One instance per isolate/env — construction validates config once. */
export function betterAuthFor(env: BetterAuthLaneEnv, enrollment?: BetterAuthEnrollmentAdapter): BetterAuthInstance {
  let byEnrollment = instances.get(env);
  if (!byEnrollment) { byEnrollment = new Map(); instances.set(env, byEnrollment); }
  let instance = byEnrollment.get(enrollment);
  if (!instance) {
    const cache = byEnrollment;
    instance = createBetterAuth(env, enrollment);
    cache.set(enrollment, instance);
    // A failed construction is not cached, as before the lazy import.
    instance.catch(() => cache.delete(enrollment));
  }
  return instance;
}

const identityRedact: SecretRedactor = (message) => message;

/**
 * `/api/auth/*` route surface (sign-in, sign-up, session verbs, sign-out).
 * Returns null when the lane is dark so the worker falls through to the API
 * 404; 503 when the lane is on but its D1 store is missing — that is a
 * deploy misconfiguration, not "unauthenticated".
 */
export async function handleBetterAuth(
  request: Request,
  env: BetterAuthLaneEnv,
  redact: SecretRedactor = identityRedact,
  enrollment?: BetterAuthEnrollmentAdapter,
  bootstrapVerification?: BootstrapVerificationAdapter,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (!isBetterAuthPath(url.pathname) || !isBetterAuthConfigured(env)) {
    return null;
  }
  if (url.pathname === `${BETTER_AUTH_BASE_PATH}/social-providers` && request.method === "GET") {
    const enabled = enabledBetterAuthProviderIds(env);
    const sso = getSsoConfig(env);
    return Response.json({ providers: { google: enabled.includes("google"), slack: enabled.includes("slack") },
      sso: { enabled: getSsoReadiness(env).ready, displayName: sso.displayName } }, {
      headers: { "Cache-Control": "no-store" },
    });
  }
  if (url.pathname === `${BETTER_AUTH_BASE_PATH}/invitation-policy` && request.method === "GET") {
    return Response.json({ enabled: enrollment?.enabled === true,
      ...(enrollment?.enabled ? {} : { reason: "You cannot create an account yet, because this Shiba cannot send the email that confirms your address. Ask the person who invited you to set up email. If you already have an account, sign in to join." }) },
    { headers: { "Cache-Control": "no-store" } });
  }
  const callbackProvider = url.pathname.match(/^\/api\/auth\/callback\/([^/]+)\/?$/)?.[1];
  if (callbackProvider && !enabledBetterAuthProviderIds(env).includes(callbackProvider as "google" | "slack")) {
    return Response.json({ error: "Not found." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  if (env.AGENT_AUDIT === undefined) {
    return Response.json(
      { error: "Auth storage is not configured." },
      { status: 503 },
    );
  }
  if (!(await hasSameSiteRedirectTargets(request, env))) {
    return Response.json({ code: "INVALID_REDIRECT_TARGET", message: "Redirect targets must stay on this site." },
      { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  const isVerificationResend = request.method === "POST" &&
    url.pathname.replace(/\/$/, "") === `${BETTER_AUTH_BASE_PATH}/send-verification-email`;
  const operationId = crypto.randomUUID(), delivery: { failed: boolean; bootstrapVerification?: BootstrapVerificationAdapter } = { failed: false, bootstrapVerification };
  deliveryOperations.set(operationId, delivery);
  try {
    return await withDeadline(
      (async () => {
        await ensureBetterAuthSchema(env as { AGENT_AUDIT: D1Database });
        if (url.pathname === `${BETTER_AUTH_BASE_PATH}/bootstrap` && request.method === "GET") {
          return Response.json(await publicBootstrap(env as BetterAuthLaneEnv & { AGENT_AUDIT: D1Database }, request), {
            headers: { "Cache-Control": "no-store" },
          });
        }
        const admitted = await signupAdmission(request, env, enrollment);
        if (admitted instanceof Response) return admitted;
        request = admitted;
        const bootstrapResponse = await handleBootstrapVerification(request, env as { AGENT_AUDIT: D1Database; BETTER_AUTH_SECRET: string; BETTER_AUTH_URL?: string }, bootstrapVerification,
          async () => {
            const account = await resolveBetterAuthSessionAccount(request, env, redact);
            return account?.policy.kind === "bootstrap" && account.sessionId && account.sessionExpiresAt
              ? { accountId: account.policy.accountId, email: account.policy.email, sessionId: account.sessionId, sessionExpiresAt: account.sessionExpiresAt, emailVerified: account.emailVerified } : null;
          });
        if (bootstrapResponse) return bootstrapResponse;
        if (url.pathname === `${BETTER_AUTH_BASE_PATH}/enrollment-status` && request.method === "GET") {
          const account = await resolveBetterAuthSessionAccount(request, env, redact);
          return Response.json(account ? { restricted: account.policy.kind === "invited", emailVerified: account.emailVerified,
            authenticated: account.policy.kind === "bootstrap" || account.emailVerified } : { error: "A current session is required." },
          { status: account ? 200 : 401, headers: { "Cache-Control": "no-store" } });
        }
        const headers = new Headers(request.headers);
        // Always overwrite caller input. The marker is request-local and is
        // never included in a response, email, persisted row or log.
        headers.set(AUTH_OPERATION_HEADER, operationId);
        const response = await (await betterAuthFor(env, enrollment)).handler(new Request(request, { headers }));
        return delivery.failed && !isVerificationResend ? Response.json({ error: "Verification delivery failed. Sign in and resend verification, or ask your workspace owner to check email setup." },
          { status: 503, headers: { "Cache-Control": "no-store" } }) : response;
      })(),
      AUTH_HANDLER_DEADLINE_MS,
    );
  } catch (error) {
    console.error(
      redact(error instanceof Error ? error.message : String(error)),
    );
    return Response.json({ error: "Auth request failed." }, { status: 500 });
  } finally {
    deliveryOperations.delete(operationId);
  }
}

/**
 * Better Auth trusts the loopback dev origins on every deployment, so it would
 * redirect to them. A return target must stay on the request's own site or
 * BETTER_AUTH_URL; an unreadable body is left for Better Auth to reject.
 */
async function hasSameSiteRedirectTargets(request: Request, env: BetterAuthLaneEnv): Promise<boolean> {
  const url = new URL(request.url);
  const sites = [url.origin, ...(env.BETTER_AUTH_URL ? [env.BETTER_AUTH_URL] : [])];
  const targets: unknown[] = AUTH_REDIRECT_KEYS.flatMap((key) => url.searchParams.getAll(key));
  const type = request.headers.get("content-type") ?? "";
  try {
    if (request.body && JSON_CONTENT_TYPE.test(type)) {
      const body: unknown = await request.clone().json();
      if (typeof body === "object" && body !== null) {
        targets.push(...AUTH_REDIRECT_KEYS.map((key) => (body as Record<string, unknown>)[key]));
      }
    } else if (request.body && /application\/x-www-form-urlencoded|multipart\/form-data/i.test(type)) {
      const form = await request.clone().formData();
      targets.push(...AUTH_REDIRECT_KEYS.flatMap((key) => form.getAll(key)));
    }
  } catch {
    return true;
  }
  return targets.every((target) => target === undefined || target === null || target === "" ||
    sites.some((site) => sameSitePath(target, site) !== null));
}

/**
 * Verified dashboard identity for the built-in lane: the freshly verified
 * account email, or the exact legacy bootstrap account's email. Any failure
 * (missing tables, bad/revoked cookie, unknown provenance, D1 outage)
 * resolves to null — the caller fails closed.
 */
export async function resolveBetterAuthUserId(
  request: Request,
  env: BetterAuthLaneEnv,
  redact: SecretRedactor = identityRedact,
): Promise<string | null> {
  if (!isBetterAuthConfigured(env) || !requestHasBetterAuthSessionCredential(request)) return null;
  const account = await resolveBetterAuthSessionAccount(request, env, redact);
  return account && (account.policy.kind === "bootstrap" || account.emailVerified) ? account.policy.email : null;
}

type SessionAccount = { policy: BetterAuthAccountPolicy; emailVerified: boolean; sessionId?: string; sessionExpiresAt?: number };
const sessionAccounts = new WeakMap<Request, WeakMap<BetterAuthLaneEnv, Promise<SessionAccount | null>>>();

/** Re-read D1 once per request, including cookie-cache hits. Clones resolve independently. */
export function resolveBetterAuthSessionAccount(
  request: Request,
  env: BetterAuthLaneEnv,
  redact: SecretRedactor = identityRedact,
): Promise<SessionAccount | null> {
  let byEnv = sessionAccounts.get(request);
  if (!byEnv) {
    byEnv = new WeakMap();
    sessionAccounts.set(request, byEnv);
  }
  let account = byEnv.get(env);
  if (!account) {
    account = readSessionAccount(request, env, redact);
    byEnv.set(env, account);
  }
  return account;
}

/**
 * The session token from the cookie, only when its signature is valid, so a
 * made-up cookie costs no D1 read. Null for bearer or unreadable credentials.
 */
async function readSignedSessionToken(request: Request, secret: string): Promise<string | null> {
  const [{ getSessionCookie }, { constantTimeEqual, makeSignature }] = await Promise.all([
    import("better-auth/cookies"), import("better-auth/crypto"),
  ]);
  const cookie = getSessionCookie(request);
  const end = cookie?.lastIndexOf(".") ?? -1;
  if (!cookie || end < 1) return null;
  const token = cookie.slice(0, end);
  return constantTimeEqual(await makeSignature(token, secret), cookie.slice(end + 1)) ? token : null;
}

async function readSessionAccount(
  request: Request,
  env: BetterAuthLaneEnv,
  redact: SecretRedactor,
): Promise<SessionAccount | null> {
  if (!isBetterAuthConfigured(env) || env.AGENT_AUDIT === undefined || !requestHasBetterAuthSessionCredential(request)) {
    return null;
  }
  try {
    await ensureBetterAuthSchema(env as { AGENT_AUDIT: D1Database });
    const db = env.AGENT_AUDIT;
    // The current row and Better Auth's own check run at the same time. The
    // row grants nothing alone: it must match the session Better Auth accepts.
    const [session, current] = await Promise.all([
      betterAuthFor(env).then(auth => auth.api.getSession({ headers: request.headers })),
      readSignedSessionToken(request, env.BETTER_AUTH_SECRET!).then(token => token ? readCurrentSession(db, "token", token) : undefined),
    ]);
    if (!session?.user?.id || !session.session.id) return null;
    // Read again when the first read followed another cookie, or came before
    // Better Auth extended the session: callers compare the stored expiry.
    const usable = current?.sessionId === session.session.id && new Date(current.expiresAt) >= new Date(session.session.expiresAt);
    const row = usable ? current : await readCurrentSession(db, "id", session.session.id);
    if (!row || row.sessionId !== session.session.id || row.policy.accountId !== session.user.id) return null;
    const { policy } = row;
    if (row.email.trim().toLowerCase() !== policy.email ||
      row.email.trim().toLowerCase() !== session.user.email.trim().toLowerCase()) return null;
    const expiresAt = typeof row.expiresAt === "number" ? row.expiresAt : Date.parse(row.expiresAt);
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null;
    return { policy, emailVerified: row.emailVerified === 1, sessionId: session.session.id, sessionExpiresAt: expiresAt };
  } catch (error) {
    console.warn(
      `better-auth session check failed: ${redact(error instanceof Error ? error.message : String(error))}`,
    );
    return null;
  }
}
