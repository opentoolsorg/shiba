import {
  assertArtifactSupported,
  artifactProviderFromEnv,
  loadValidatedArtifact,
  type ArtifactProvider,
  type InstallerArtifact,
} from "./artifact.ts";
import { CloudflareApi, CloudflareApiError } from "./cloudflare.ts";
import {
  constantTimeEqual,
  InstallerCrypto,
  randomBase64Url,
  type EncryptedPayload,
} from "./crypto.ts";
import {
  buildUploadMetadata,
  buildWorkerMultipart,
  desiredCrons,
  installResourceName,
  MACHINE_BYPASS_PATHS,
  type ProvisionedResources,
} from "./deploy-plan.ts";
import {
  InstallerError,
  ManualPrerequisiteError,
  RetryableStepError,
  sanitizedErrorRecord,
  sanitizeErrorText,
  UserInputError,
} from "./errors.ts";
import {
  INSTALLER_STEPS,
  initialSessionState,
  parseInstallerConfig,
  publicStep,
  type InstallerConfig,
  type InstallerEvent,
  type InstallerStepId,
  type SessionState,
  type StepError,
  type StepState,
} from "./model.ts";
import {
  buildAuthorizeUrl,
  generateOAuthNonce,
  generateOAuthState,
  generatePkce,
  OAuthClient,
  oauthConfigFromEnv,
  type OAuthTokenBundle,
} from "./oauth.ts";
import type { DurableObjectStateLike, InstallerEnv } from "./worker-types.ts";

const STATE_KEY = "installer-session-state:v1";
const TOKEN_PURPOSE = "cloudflare-oauth-token-v1";
const VERIFIER_PURPOSE = "cloudflare-oauth-pkce-verifier-v1";
const MAX_EVENTS = 120;
const DEFAULT_STEP_ATTEMPTS = 8;
const WAKE_ATTEMPTS = 18;
const RETRY_DELAY_MS = 10_000;
const STALE_RUNNING_MS = 120_000;

export interface InstallerDependencies {
  fetchImpl?: typeof fetch;
  artifactProvider?: ArtifactProvider;
  maxStepAttempts?: number;
  wakeAttempts?: number;
  retryDelayMs?: number;
}

interface JsonObject {
  [key: string]: unknown;
}

function asStrings(env: InstallerEnv): Record<string, string | undefined> {
  const output: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === "string") output[key] = value;
  }
  return output;
}

function jsonResponse(value: unknown, status = 200, headers?: HeadersInit): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Content-Type", "application/json; charset=utf-8");
  responseHeaders.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(value), { status, headers: responseHeaders });
}

function errorResponse(error: unknown): Response {
  const record = sanitizedErrorRecord(error);
  const status =
    error instanceof UserInputError
      ? 400
      : record.code === "csrf"
        ? 403
        : error instanceof ManualPrerequisiteError
          ? 409
          : 500;
  return jsonResponse({ error: record }, status);
}

async function readJson(request: Request): Promise<unknown> {
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > 16 * 1024) throw new UserInputError("request body is too large");
  const text = await request.text();
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new UserInputError("request body must be valid JSON");
  }
}

function isObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isObject(value))
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}

function appendEvent(
  state: SessionState,
  level: InstallerEvent["level"],
  message: string,
  step?: InstallerStepId,
): void {
  state.events.push({
    at: new Date().toISOString(),
    level,
    message: sanitizeErrorText(message, 500),
    ...(step ? { step } : {}),
  });
  if (state.events.length > MAX_EVENTS) state.events.splice(0, state.events.length - MAX_EVENTS);
}

function requireConfig(state: SessionState): InstallerConfig {
  if (!state.config)
    throw new UserInputError(
      "configure the target account, worker name and worker host before starting",
    );
  return state.config;
}

function d1Id(database: Record<string, unknown>): string {
  const value = database.uuid ?? database.id ?? database.database_id;
  return typeof value === "string" ? value : "";
}

function queueId(queue: Record<string, unknown>): string | undefined {
  const value = queue.queue_id ?? queue.id;
  return typeof value === "string" ? value : undefined;
}

function policyRuleSet(
  policy: Record<string, unknown>,
  field: "include" | "require" | "exclude",
): string[] {
  const rules = Array.isArray(policy[field]) ? policy[field] : [];
  return rules.map((rule) => canonical(rule)).sort();
}

function policyMatches(policy: Record<string, unknown>, desired: Record<string, unknown>): boolean {
  // Access posture must not be weakened by adoption. Include, require and
  // exclude rules all participate in the comparison; an unmanaged exclude or
  // altered require rule is drift, not a compatible policy.
  return (
    policy.decision === desired.decision &&
    canonical(policyRuleSet(policy, "include")) === canonical(policyRuleSet(desired, "include")) &&
    canonical(policyRuleSet(policy, "require")) === canonical(policyRuleSet(desired, "require")) &&
    canonical(policyRuleSet(policy, "exclude")) === canonical(policyRuleSet(desired, "exclude"))
  );
}

function destinationUris(app: Record<string, unknown>): string[] {
  if (Array.isArray(app.destinations)) {
    return app.destinations
      .map((destination) =>
        isObject(destination) && typeof destination.uri === "string" ? destination.uri : "",
      )
      .filter(Boolean)
      .sort();
  }
  if (typeof app.domain === "string") return [app.domain];
  if (Array.isArray(app.self_hosted_domains))
    return app.self_hosted_domains
      .filter((domain): domain is string => typeof domain === "string")
      .sort();
  return [];
}

function sameStringSet(left: string[], right: string[]): boolean {
  return canonical([...left].sort()) === canonical([...right].sort());
}

export class InstallerSession {
  readonly #ctx: DurableObjectStateLike;
  readonly #env: InstallerEnv;
  readonly #deps: InstallerDependencies;
  #state: SessionState | undefined;
  #crypto: InstallerCrypto | undefined;
  #lock: Promise<unknown> = Promise.resolve();
  #drivePromise: Promise<void> | null = null;

  constructor(ctx: DurableObjectStateLike, env: InstallerEnv, deps: InstallerDependencies = {}) {
    this.#ctx = ctx;
    this.#env = env;
    this.#deps = deps;
  }

  #now(): number {
    return Date.now();
  }

  #cryptoProvider(): InstallerCrypto {
    if (!this.#crypto) {
      if (!this.#env.INSTALLER_TOKEN_KEY) {
        throw new ManualPrerequisiteError("INSTALLER_TOKEN_KEY is not configured.", [
          "Generate 32 random bytes with `openssl rand -hex 32`.",
          "Store the value as the installer Worker secret INSTALLER_TOKEN_KEY; never paste it into the browser or artifact.",
        ]);
      }
      this.#crypto = new InstallerCrypto(this.#env.INSTALLER_TOKEN_KEY);
    }
    return this.#crypto;
  }

  #fetch(): typeof fetch {
    return this.#deps.fetchImpl ?? fetch;
  }

  async #withLock<T>(callback: () => Promise<T>): Promise<T> {
    const run = this.#lock.then(callback);
    this.#lock = run.catch(() => undefined);
    return run;
  }

  async #readState(): Promise<SessionState | undefined> {
    if (this.#state) return this.#state;
    const stored = await this.#ctx.storage.get<SessionState>(STATE_KEY);
    if (stored?.version === 1) this.#state = stored;
    return this.#state;
  }

  async #requireState(): Promise<SessionState> {
    const state = await this.#readState();
    if (!state)
      throw new InstallerError(
        "session_missing",
        "installer session does not exist or has expired",
      );
    return state;
  }

  async #writeState(state: SessionState): Promise<void> {
    state.updatedAt = new Date().toISOString();
    this.#state = state;
    await this.#ctx.storage.put(STATE_KEY, state);
  }

  async #updateState<T>(callback: (state: SessionState) => T | Promise<T>): Promise<T> {
    return this.#withLock(async () => {
      const state = await this.#requireState();
      const result = await callback(state);
      await this.#writeState(state);
      return result;
    });
  }

  #snapshot(state: SessionState): JsonObject {
    return {
      session: {
        id: state.sessionId,
        createdAt: state.createdAt,
        updatedAt: state.updatedAt,
      },
      csrfToken: state.csrfToken,
      config: state.config ?? null,
      configLocked: state.configLocked,
      oauth: {
        status: state.oauth.status,
        connected: state.oauth.status === "connected",
        connectedAt: state.oauth.connectedAt ?? null,
        tokenExpiresAt: state.oauth.tokenExpiresAt ?? null,
      },
      artifact: state.artifact ?? null,
      resources: state.resources,
      steps: INSTALLER_STEPS.map((step) => ({
        id: step.id,
        label: step.label,
        ...publicStep(state.steps[step.id]),
      })),
      run: state.run,
      events: state.events.slice(-MAX_EVENTS),
    };
  }

  async #requireCsrf(request: Request): Promise<void> {
    const state = await this.#requireState();
    const presented = request.headers.get("x-installer-csrf") ?? "";
    if (!presented || !constantTimeEqual(presented, state.csrfToken)) {
      throw new InstallerError("csrf", "missing or invalid installer CSRF token");
    }
  }

  #oauthClient(origin: string): OAuthClient {
    const config = oauthConfigFromEnv(asStrings(this.#env), origin);
    if (!config) {
      throw new ManualPrerequisiteError(
        "Cloudflare OAuth is not configured for the installer Worker.",
        [
          "Create a Cloudflare OAuth client for authorization_code with PKCE and register this installer's /oauth/callback URL.",
          "Set CLOUDFLARE_OAUTH_CLIENT_ID as an installer Worker var. Set CLOUDFLARE_OAUTH_CLIENT_SECRET only when the client uses a confidential token auth method.",
          "Verify the exact scope ids in CLOUDFLARE_OAUTH_SCOPES against GET /client/v4/oauth/scopes; Cloudflare's catalog is authoritative.",
        ],
      );
    }
    return new OAuthClient(config, this.#fetch());
  }

  #api(): CloudflareApi {
    const baseUrl =
      this.#env.CLOUDFLARE_API_BASE_URL?.trim() || "https://api.cloudflare.com/client/v4";
    return new CloudflareApi({
      baseUrl,
      getAccessToken: () => this.#getAccessToken(),
      fetchImpl: this.#fetch(),
    });
  }

  async #getAccessToken(): Promise<string> {
    return this.#withLock(async () => {
      const state = await this.#requireState();
      if (state.oauth.status !== "connected" || !state.oauth.tokens) {
        throw new InstallerError(
          "oauth_not_connected",
          "connect Cloudflare before calling the Cloudflare API",
        );
      }
      const cryptoProvider = this.#cryptoProvider();
      let bundle = await cryptoProvider.decryptJson<OAuthTokenBundle>(
        TOKEN_PURPOSE,
        state.sessionId,
        state.oauth.tokens,
      );
      if (bundle.expiresAt - this.#now() < 60_000) {
        if (!bundle.refreshToken)
          throw new InstallerError(
            "oauth_expired",
            "Cloudflare access token expired and no refresh token is available; reconnect Cloudflare",
          );
        const client = this.#oauthClient("https://installer.invalid");
        bundle = await client.refresh(bundle.refreshToken, this.#now());
        state.oauth.tokens = await cryptoProvider.encryptJson(
          TOKEN_PURPOSE,
          state.sessionId,
          bundle,
        );
        state.oauth.tokenExpiresAt = bundle.expiresAt;
        state.oauth.tokenType = bundle.tokenType;
        await this.#writeState(state);
      }
      return bundle.accessToken;
    });
  }

  async #beginOAuth(input: JsonObject): Promise<JsonObject> {
    const origin =
      typeof input.origin === "string" && input.origin ? input.origin : "https://installer.invalid";
    const client = this.#oauthClient(origin);
    const pkce = await generatePkce();
    const oauthState = generateOAuthState();
    const nonce = generateOAuthNonce();
    const encryptedVerifier = await this.#cryptoProvider().encryptJson(
      VERIFIER_PURPOSE,
      (await this.#requireState()).sessionId,
      { verifier: pkce.verifier },
    );
    await this.#updateState((state) => {
      if (state.run.status === "running")
        throw new UserInputError("cannot restart OAuth while an installation is running");
      state.oauth = {
        status: "pending",
        state: oauthState,
        nonce,
        verifier: encryptedVerifier,
      };
      appendEvent(state, "info", "Cloudflare OAuth authorization started");
    });
    return {
      authorizationUrl: buildAuthorizeUrl(client.config, {
        state: oauthState,
        nonce,
        challenge: pkce.challenge,
      }),
    };
  }

  async #completeOAuth(input: JsonObject): Promise<JsonObject> {
    const presentedState = typeof input.state === "string" ? input.state : "";
    if (typeof input.error === "string") {
      await this.#updateState((state) => {
        // Any site can open this address, so only the pending sign-in can fail here.
        if (
          state.oauth.status !== "pending" ||
          !state.oauth.state ||
          !constantTimeEqual(presentedState, state.oauth.state)
        ) {
          throw new InstallerError(
            "oauth_state_mismatch",
            "OAuth callback state did not match the pending installer session",
          );
        }
        state.oauth = {
          status: "failed",
          error: sanitizeErrorText(input.error_description ?? input.error),
        };
        appendEvent(state, "error", "Cloudflare OAuth authorization was denied or failed");
      });
      return { connected: false };
    }
    const code = typeof input.code === "string" ? input.code : "";
    if (!code || !presentedState)
      throw new UserInputError("OAuth callback requires code and state");

    const pending = await this.#updateState((state) => {
      if (
        state.oauth.status !== "pending" ||
        !state.oauth.state ||
        !constantTimeEqual(presentedState, state.oauth.state)
      ) {
        throw new InstallerError(
          "oauth_state_mismatch",
          "OAuth callback state did not match the pending installer session",
        );
      }
      if (!state.oauth.verifier || !state.oauth.nonce)
        throw new InstallerError("oauth_pending_invalid", "OAuth pending state is incomplete");
      const pendingState = { verifier: state.oauth.verifier, nonce: state.oauth.nonce };
      // Consume the one-time state before the network exchange. A concurrent or
      // replayed callback cannot pass the state check a second time.
      state.oauth = { status: "pending" };
      return pendingState;
    });
    const sessionId = (await this.#requireState()).sessionId;
    const { verifier } = await this.#cryptoProvider().decryptJson<{ verifier: string }>(
      VERIFIER_PURPOSE,
      sessionId,
      pending.verifier,
    );
    const origin =
      typeof input.origin === "string" && input.origin ? input.origin : "https://installer.invalid";
    const client = this.#oauthClient(origin);
    let bundle: OAuthTokenBundle;
    try {
      bundle = await client.exchangeAuthorizationCode({
        code,
        verifier,
        nonce: pending.nonce,
        now: this.#now(),
      });
    } catch (error) {
      const record = sanitizedErrorRecord(error);
      await this.#updateState((current) => {
        current.oauth = { status: "failed", error: record.message };
        appendEvent(current, "error", `Cloudflare OAuth token exchange failed: ${record.message}`);
      });
      throw error;
    }
    const encrypted = await this.#cryptoProvider().encryptJson(TOKEN_PURPOSE, sessionId, bundle);
    await this.#updateState((current) => {
      current.oauth = {
        status: "connected",
        tokens: encrypted,
        tokenExpiresAt: bundle.expiresAt,
        tokenType: bundle.tokenType,
        connectedAt: new Date().toISOString(),
      };
      appendEvent(
        current,
        "info",
        "Cloudflare account connected; token material is encrypted at rest",
      );
    });
    return { connected: true, expiresAt: bundle.expiresAt };
  }

  async #listAccounts(): Promise<JsonObject> {
    const accounts = await this.#api().listAccounts();
    return {
      accounts: accounts
        .map((account) => ({
          id: typeof account.id === "string" ? account.id : "",
          name: typeof account.name === "string" ? account.name : "Cloudflare account",
        }))
        .filter((account) => account.id),
    };
  }

  async #saveConfig(input: unknown): Promise<JsonObject> {
    const config = parseInstallerConfig(input);
    await this.#updateState((state) => {
      if (state.configLocked || state.run.status !== "idle") {
        throw new UserInputError(
          "target configuration is locked once installation starts; use Start over to choose a different target",
        );
      }
      state.config = config;
      appendEvent(
        state,
        "info",
        `Target configured for worker '${config.workerName}' at '${config.workerHost}'`,
      );
    });
    return this.#snapshot(await this.#requireState());
  }

  async #startOver(): Promise<JsonObject> {
    return this.#withLock(async () => {
      if (this.#drivePromise)
        throw new UserInputError("cannot start over while the installer is actively running");
      const existing = await this.#requireState();
      const fresh = initialSessionState(existing.sessionId, randomBase64Url(32));
      appendEvent(
        fresh,
        "info",
        "Installer session reset; existing Cloudflare resources will be adopted by name on the next run",
      );
      await this.#writeState(fresh);
      return this.#snapshot(fresh);
    });
  }

  async #disconnect(): Promise<JsonObject> {
    const state = await this.#requireState();
    if (state.run.status === "running" || this.#drivePromise)
      throw new UserInputError("cannot disconnect while an installation is running");
    let revoked = false;
    if (state.oauth.tokens) {
      try {
        const bundle = await this.#cryptoProvider().decryptJson<OAuthTokenBundle>(
          TOKEN_PURPOSE,
          state.sessionId,
          state.oauth.tokens,
        );
        const client = this.#oauthClient("https://installer.invalid");
        try {
          await client.revoke(bundle.accessToken, "access_token");
          revoked = true;
        } catch {
          // Revocation is best-effort; local encrypted material is always destroyed below.
        }
        if (bundle.refreshToken) {
          try {
            await client.revoke(bundle.refreshToken, "refresh_token");
          } catch {
            // Best-effort refresh-token revocation.
          }
        }
      } catch {
        // A corrupt or undecryptable token is still removed below.
      }
    }
    await this.#updateState((current) => {
      const preserveCompleteHistory = current.run.status === "complete";
      current.oauth = { status: "disconnected" };
      if (!preserveCompleteHistory)
        current.steps["authenticated/account"] = { status: "pending", attempts: 0 };
      appendEvent(
        current,
        "warning",
        revoked
          ? "Cloudflare OAuth token revoked and local encrypted token material destroyed"
          : "Cloudflare encrypted token material destroyed; remote revocation was unavailable or already complete",
      );
    });
    return this.#snapshot(await this.#requireState());
  }

  async #startRun(wait: boolean): Promise<JsonObject> {
    const start = await this.#updateState((state) => {
      requireConfig(state);
      if (state.oauth.status !== "connected")
        throw new UserInputError("connect Cloudflare before starting installation");
      if (state.run.status === "complete") return { already: "complete" as const };
      const heartbeat = state.run.heartbeatAt ? Date.parse(state.run.heartbeatAt) : 0;
      const stale = !heartbeat || this.#now() - heartbeat > STALE_RUNNING_MS;
      if (state.run.status === "running" && (this.#drivePromise || !stale))
        return { already: "running" as const };
      for (const step of INSTALLER_STEPS) {
        const current = state.steps[step.id];
        if (
          current.status === "failed" ||
          current.status === "blocked" ||
          (current.status === "running" && stale)
        ) {
          state.steps[step.id] = { status: "pending", attempts: current.attempts };
        } else {
          delete current.error;
          delete current.nextRetryAt;
        }
      }
      state.configLocked = true;
      state.run = {
        status: "running",
        startedAt: state.run.startedAt ?? new Date().toISOString(),
        heartbeatAt: new Date().toISOString(),
      };
      appendEvent(
        state,
        "info",
        "Installation started; retry resumes at the first incomplete step",
      );
      return { already: null };
    });

    const promise = this.#startDriving();
    if (wait) await promise;
    else this.#ctx.waitUntil(promise);
    return {
      started: start.already === null,
      status: start.already ?? "running",
      snapshot: this.#snapshot(await this.#requireState()),
    };
  }

  #startDriving(): Promise<void> {
    if (this.#drivePromise) return this.#drivePromise;
    const promise = this.#drive()
      .catch(async (error) => {
        try {
          const state = await this.#requireState();
          const running = INSTALLER_STEPS.find((step) => state.steps[step.id].status === "running");
          if (running) await this.#recordStepError(running.id, error);
          else {
            await this.#updateState((current) => {
              current.run.status = "failed";
              current.run.error = { ...sanitizedErrorRecord(error), at: new Date().toISOString() };
              appendEvent(current, "error", `installer loop failed: ${sanitizeErrorText(error)}`);
            });
          }
        } catch {
          // State storage itself is unavailable; the alarm retry path is the last resort.
        }
      })
      .finally(() => {
        if (this.#drivePromise === promise) this.#drivePromise = null;
      });
    this.#drivePromise = promise;
    return promise;
  }

  async alarm(): Promise<void> {
    const state = await this.#readState();
    if (!state || state.run.status !== "running") return;
    await this.#startDriving();
  }

  async #loadArtifactForRun(state: SessionState): Promise<InstallerArtifact> {
    const provider =
      this.#deps.artifactProvider ?? artifactProviderFromEnv(asStrings(this.#env), this.#fetch());
    const artifact = await loadValidatedArtifact(provider);
    if (state.artifact && state.artifact.sha256 !== artifact.sha256) {
      throw new InstallerError(
        "artifact_changed",
        "the artifact manifest changed after installation started; start over rather than mixing artifact versions",
      );
    }
    if (!state.artifact) {
      await this.#updateState((current) => {
        current.artifact = {
          sha256: artifact.sha256,
          id: artifact.id,
          version: artifact.version,
          loadedAt: new Date().toISOString(),
        };
        appendEvent(
          current,
          "info",
          `Artifact '${artifact.id}' version '${artifact.version}' loaded and digest-pinned`,
        );
      });
    }
    return artifact;
  }

  async #drive(): Promise<void> {
    let artifact: InstallerArtifact | null = null;
    for (const step of INSTALLER_STEPS) {
      let state = await this.#requireState();
      if (state.run.status !== "running") return;
      if (state.steps[step.id].status === "complete") continue;
      if (state.steps[step.id].status === "failed" || state.steps[step.id].status === "blocked")
        return;

      if (!artifact && step.id !== "authenticated/account" && step.id !== "wake") {
        try {
          artifact = await this.#loadArtifactForRun(state);
          assertArtifactSupported(artifact);
        } catch (error) {
          await this.#recordStepError(step.id, error);
          return;
        }
      }

      await this.#updateState((current) => {
        const stepState = current.steps[step.id];
        stepState.status = "running";
        stepState.attempts += 1;
        stepState.startedAt ??= new Date().toISOString();
        delete stepState.error;
        delete stepState.nextRetryAt;
        current.run.heartbeatAt = new Date().toISOString();
      });

      try {
        state = await this.#requireState();
        await this.#executeStep(step.id, state, artifact);
        await this.#updateState((current) => {
          current.steps[step.id] = {
            ...current.steps[step.id],
            status: "complete",
            completedAt: new Date().toISOString(),
          };
          delete current.steps[step.id].error;
          delete current.steps[step.id].nextRetryAt;
          current.run.heartbeatAt = new Date().toISOString();
          appendEvent(current, "info", `${step.label} complete`, step.id);
        });
      } catch (error) {
        await this.#recordStepError(step.id, error);
        return;
      }
    }

    await this.#updateState((state) => {
      state.run.status = "complete";
      state.run.completedAt = new Date().toISOString();
      state.run.heartbeatAt = new Date().toISOString();
      appendEvent(state, "info", "Installation complete and health check passed");
    });
    await this.#ctx.storage.deleteAlarm().catch(() => undefined);
  }

  async #recordStepError(stepId: InstallerStepId, error: unknown): Promise<void> {
    const record = sanitizedErrorRecord(error);
    await this.#updateState((state) => {
      const step = state.steps[stepId];
      const retryable =
        error instanceof RetryableStepError ||
        (error instanceof CloudflareApiError && error.retryable);
      const maxAttempts =
        stepId === "wake"
          ? (this.#deps.wakeAttempts ?? WAKE_ATTEMPTS)
          : (this.#deps.maxStepAttempts ?? DEFAULT_STEP_ATTEMPTS);
      const errorRecord: StepError = { ...record, at: new Date().toISOString() };
      step.error = errorRecord;
      state.run.error = errorRecord;
      state.run.heartbeatAt = new Date().toISOString();
      if (error instanceof ManualPrerequisiteError) {
        step.status = "blocked";
        state.run.status = "blocked";
        appendEvent(state, "error", `${stepId} blocked: ${record.message}`, stepId);
        return;
      }
      if (retryable && step.attempts < maxAttempts) {
        const retryAfterMs =
          error instanceof RetryableStepError
            ? error.retryAfterMs
            : (this.#deps.retryDelayMs ?? RETRY_DELAY_MS);
        step.status = "running";
        step.nextRetryAt = new Date(this.#now() + retryAfterMs).toISOString();
        appendEvent(state, "warning", `${stepId} will retry: ${record.message}`, stepId);
        void this.#ctx.storage.setAlarm(this.#now() + retryAfterMs).catch(() => undefined);
        return;
      }
      step.status = "failed";
      state.run.status = "failed";
      appendEvent(state, "error", `${stepId} failed: ${record.message}`, stepId);
    });
  }

  async #executeStep(
    stepId: InstallerStepId,
    state: SessionState,
    artifact: InstallerArtifact | null,
  ): Promise<void> {
    const config = requireConfig(state);
    switch (stepId) {
      case "authenticated/account":
        await this.#executeAuthenticatedAccount(config);
        return;
      case "gateway":
        if (!artifact) throw new InstallerError("artifact_missing", "artifact was not loaded");
        await this.#executeGateway(config, artifact);
        return;
      case "resources":
        if (!artifact) throw new InstallerError("artifact_missing", "artifact was not loaded");
        await this.#executeResources(config, artifact);
        return;
      case "access":
        if (!artifact) throw new InstallerError("artifact_missing", "artifact was not loaded");
        await this.#executeAccess(config, artifact);
        return;
      case "upload":
        if (!artifact) throw new InstallerError("artifact_missing", "artifact was not loaded");
        await this.#executeOpenUpload(config, artifact);
        return;
      case "publish":
        if (!artifact) throw new InstallerError("artifact_missing", "artifact was not loaded");
        await this.#executePublish(config, artifact);
        return;
      case "wake":
        await this.#executeWake(config);
        return;
    }
  }

  async #mergeResources(
    mutator: (resources: ProvisionedResources) => void,
    event?: string,
    step?: InstallerStepId,
  ): Promise<void> {
    await this.#updateState((state) => {
      mutator(state.resources as ProvisionedResources);
      if (event) appendEvent(state, "info", event, step);
    });
  }

  async #executeAuthenticatedAccount(config: InstallerConfig): Promise<void> {
    const account = await this.#api().getAccount(config.accountId);
    const id =
      typeof account?.id === "string"
        ? account.id
        : typeof account?.account_id === "string"
          ? account.account_id
          : "";
    if (id && id !== config.accountId)
      throw new InstallerError(
        "account_mismatch",
        "Cloudflare returned a different account id than the configured target",
      );
    await this.#mergeResources(
      (resources) => {
        resources.account = {
          id: config.accountId,
          ...(typeof account?.name === "string" ? { name: account.name } : {}),
        };
      },
      "Cloudflare account verified",
      "authenticated/account",
    );
  }

  async #executeGateway(config: InstallerConfig, artifact: InstallerArtifact): Promise<void> {
    const spec = artifact.resources.aiGateway ?? {};
    const id = installResourceName(config.workerName, spec.key ?? "ai-gateway", 64);
    const desired: Record<string, unknown> = {
      id,
      authentication: spec.authentication !== false,
      collect_logs: spec.collectLogs === true,
      cache_invalidate_on_update: true,
      cache_ttl: spec.cacheTtl ?? 0,
    };
    if (typeof spec.rateLimitingLimit === "number")
      desired.rate_limiting_limit = spec.rateLimitingLimit;
    if (typeof spec.rateLimitingInterval === "number")
      desired.rate_limiting_interval = spec.rateLimitingInterval;
    const api = this.#api();
    let gateway = await api.getGateway(config.accountId, id);
    let created = false;
    let updated = false;
    if (!gateway) {
      gateway = await api.createGateway(config.accountId, desired);
      created = true;
    } else if (
      gateway.authentication !== desired.authentication ||
      gateway.collect_logs !== desired.collect_logs ||
      gateway.cache_invalidate_on_update !== desired.cache_invalidate_on_update ||
      gateway.cache_ttl !== desired.cache_ttl
    ) {
      gateway = await api.updateGateway(config.accountId, id, desired);
      updated = true;
    }
    if (desired.authentication === true && gateway?.authentication !== true) {
      throw new InstallerError(
        "gateway_insecure",
        "AI Gateway exists but authentication could not be enabled; refusing to use an unauthenticated gateway",
      );
    }
    await this.#mergeResources(
      (resources) => {
        resources.gateway = { id, created, updated };
      },
      `AI Gateway '${id}' ${created ? "created" : updated ? "updated" : "adopted"}`,
      "gateway",
    );
  }

  async #executeResources(config: InstallerConfig, artifact: InstallerArtifact): Promise<void> {
    const api = this.#api();
    const provisioned: ProvisionedResources = {};

    const kvSpecs = artifact.resources.kv ?? [];
    if (kvSpecs.length > 0) {
      const existingNamespaces = await api.listKvNamespaces(config.accountId);
      provisioned.kv = {};
      for (const spec of kvSpecs) {
        const title = installResourceName(config.workerName, spec.key, 128);
        let namespace = existingNamespaces.find((entry) => entry.title === title);
        let adopted = Boolean(namespace);
        if (!namespace) {
          try {
            namespace = await api.createKvNamespace(config.accountId, title);
          } catch (error) {
            const afterConflict = await api.listKvNamespaces(config.accountId);
            namespace = afterConflict.find((entry) => entry.title === title);
            if (!namespace) throw error;
            adopted = true;
          }
        }
        if (typeof namespace?.id !== "string" || !namespace.id)
          throw new InstallerError("kv_invalid", `KV namespace '${title}' did not return an id`);
        provisioned.kv[spec.binding] = { id: namespace.id, title, adopted };
      }
    }

    const d1Specs = artifact.resources.d1 ?? [];
    if (d1Specs.length > 0) {
      const existingDatabases = await api.listD1Databases(config.accountId);
      provisioned.d1 = {};
      for (const spec of d1Specs) {
        const name = installResourceName(config.workerName, spec.key, 63);
        let database = existingDatabases.find((entry) => entry.name === name);
        let adopted = Boolean(database);
        if (!database) {
          try {
            database = await api.createD1Database(config.accountId, name);
          } catch (error) {
            const afterConflict = await api.listD1Databases(config.accountId);
            database = afterConflict.find((entry) => entry.name === name);
            if (!database) throw error;
            adopted = true;
          }
        }
        const id = d1Id(database ?? {});
        if (!id)
          throw new InstallerError("d1_invalid", `D1 database '${name}' did not return an id`);
        provisioned.d1[spec.binding] = { id, name, adopted };
      }
    }

    const r2Specs = artifact.resources.r2 ?? [];
    if (r2Specs.length > 0) {
      const existingBuckets = await api.listR2Buckets(config.accountId);
      provisioned.r2 = {};
      for (const spec of r2Specs) {
        const name = installResourceName(config.workerName, spec.key, 63);
        let bucket = existingBuckets.find((entry) => entry.name === name);
        let adopted = Boolean(bucket);
        if (!bucket) {
          try {
            bucket = await api.createR2Bucket(config.accountId, name);
          } catch (error) {
            const afterConflict = await api.listR2Buckets(config.accountId);
            bucket = afterConflict.find((entry) => entry.name === name);
            if (!bucket) throw error;
            adopted = true;
          }
        }
        provisioned.r2[spec.binding] = { name, adopted };
      }
    }

    const vectorizeSpecs = artifact.resources.vectorize ?? [];
    if (vectorizeSpecs.length > 0) {
      provisioned.vectorize = {};
      for (const spec of vectorizeSpecs) {
        const name = installResourceName(config.workerName, spec.key, 64);
        let index = await api.getVectorizeIndex(config.accountId, name);
        const adopted = Boolean(index);
        if (!index)
          index = await api.createVectorizeIndex(
            config.accountId,
            name,
            spec.dimensions,
            spec.metric,
          );
        const indexConfig = isObject(index?.config) ? index.config : index;
        const dimensions = Number(indexConfig?.dimensions);
        const metric = typeof indexConfig?.metric === "string" ? indexConfig.metric : "";
        if (dimensions !== spec.dimensions || metric !== spec.metric) {
          throw new InstallerError(
            "vectorize_drift",
            `Vectorize index '${name}' exists with dimensions/metric ${dimensions}/${metric}, not ${spec.dimensions}/${spec.metric}; choose a different worker name or fix the index manually`,
          );
        }
        const existingMetadata = await api.listVectorizeMetadataIndexes(config.accountId, name);
        for (const metadata of spec.metadataIndexes ?? []) {
          const existing = existingMetadata.find(
            (entry) => entry.propertyName === metadata.propertyName,
          );
          if (existing && existing.indexType !== metadata.indexType) {
            throw new InstallerError(
              "vectorize_metadata_drift",
              `Vectorize metadata index '${metadata.propertyName}' exists with type '${existing.indexType}', not '${metadata.indexType}'`,
            );
          }
          if (!existing)
            await api.createVectorizeMetadataIndex(
              config.accountId,
              name,
              metadata.propertyName,
              metadata.indexType,
            );
        }
        provisioned.vectorize[spec.binding] = {
          name,
          adopted,
          metadataIndexes: (spec.metadataIndexes ?? []).map((metadata) => metadata.propertyName),
        };
      }
    }

    const queueSpecs = artifact.resources.queues ?? [];
    if (queueSpecs.length > 0) {
      const existingQueues = await api.listQueues(config.accountId);
      provisioned.queues = {};
      const ensureQueue = async (
        name: string,
      ): Promise<{ queue: Record<string, unknown>; adopted: boolean }> => {
        let queue = existingQueues.find(
          (entry) => entry.queue_name === name || entry.name === name,
        );
        if (queue) return { queue, adopted: true };
        try {
          queue = await api.createQueue(config.accountId, name);
        } catch (error) {
          const afterConflict = await api.listQueues(config.accountId);
          queue = afterConflict.find((entry) => entry.queue_name === name || entry.name === name);
          if (!queue) throw error;
          return { queue, adopted: true };
        }
        existingQueues.push(queue);
        return { queue, adopted: false };
      };
      for (const spec of queueSpecs) {
        const name = installResourceName(config.workerName, spec.key, 63);
        const deadLetterName = installResourceName(
          config.workerName,
          spec.deadLetterKey ?? `${spec.key}-dlq`,
          63,
        );
        const dlq = await ensureQueue(deadLetterName);
        const queue = await ensureQueue(name);
        const primaryId = queueId(queue.queue);
        const dlqId = queueId(dlq.queue);
        provisioned.queues[spec.binding] = {
          name,
          ...(primaryId ? { id: primaryId } : {}),
          deadLetterName,
          ...(dlqId ? { deadLetterId: dlqId } : {}),
          adopted: queue.adopted && dlq.adopted,
        };
      }
    }

    await this.#mergeResources(
      (resources) => {
        resources.kv = { ...(resources.kv ?? {}), ...(provisioned.kv ?? {}) };
        resources.d1 = { ...(resources.d1 ?? {}), ...(provisioned.d1 ?? {}) };
        resources.r2 = { ...(resources.r2 ?? {}), ...(provisioned.r2 ?? {}) };
        resources.vectorize = { ...(resources.vectorize ?? {}), ...(provisioned.vectorize ?? {}) };
        resources.queues = { ...(resources.queues ?? {}), ...(provisioned.queues ?? {}) };
      },
      "KV, D1, R2, Vectorize and queue resources are present",
      "resources",
    );
  }

  async #uploadRevision(
    config: InstallerConfig,
    artifact: InstallerArtifact,
    phase: "locked" | "open",
    accessAud?: string,
  ): Promise<void> {
    const state = await this.#requireState();
    const resources = state.resources as ProvisionedResources;
    const existing = resources.uploads?.[phase];
    if (existing?.artifactSha256 === artifact.sha256) return;
    const revision = artifact[phase];
    let currentMigrationTag: string | undefined;
    if (Array.isArray(revision.metadata.migrations) && revision.metadata.migrations.length > 0) {
      const service = await this.#api().getWorkerService(config.accountId, config.workerName);
      const environment = isObject(service?.default_environment)
        ? service.default_environment
        : undefined;
      const script = environment && isObject(environment.script) ? environment.script : undefined;
      currentMigrationTag =
        typeof script?.migration_tag === "string" ? script.migration_tag : undefined;
    }
    const metadata = buildUploadMetadata({
      artifact,
      revision,
      phase,
      config,
      resources,
      ...(accessAud ? { accessAud } : {}),
      ...(currentMigrationTag ? { currentMigrationTag } : {}),
    });
    const form = buildWorkerMultipart(metadata, revision);
    await this.#api().uploadWorkerScript(config.accountId, config.workerName, form);
    await this.#mergeResources(
      (current) => {
        current.uploads = { ...(current.uploads ?? {}) };
        current.uploads[phase] = {
          uploadedAt: new Date().toISOString(),
          artifactSha256: artifact.sha256,
        };
      },
      `${phase === "locked" ? "Locked" : "Open"} Worker artifact uploaded`,
      phase === "locked" ? "access" : "upload",
    );
  }

  async #ensureAccessApp(
    config: InstallerConfig,
    desired: {
      name: string;
      destinationUris: string[];
      policy: Record<string, unknown>;
    },
  ): Promise<{ id: string; aud?: string }> {
    const api = this.#api();
    const desiredBody = {
      type: "self_hosted",
      name: desired.name,
      // `domain` remains a required create field even when the modern
      // `destinations` list is present; the first URI is the primary domain.
      domain: desired.destinationUris[0],
      destinations: desired.destinationUris.map((uri) => ({ type: "public", uri })),
      session_duration: "24h",
      app_launcher_visible: false,
      auto_redirect_to_identity: true,
      policies: [desired.policy],
    };
    const existing = (await api.listAccessApps(config.accountId, desired.name)).find(
      (app) => app.name === desired.name,
    );
    if (!existing) {
      const created = await api.createAccessApp(config.accountId, desiredBody);
      if (typeof created?.id !== "string")
        throw new InstallerError(
          "access_invalid",
          `Access application '${desired.name}' did not return an id`,
        );
      let aud = typeof created.aud === "string" ? created.aud : undefined;
      if (!aud) {
        const fetched = await api.getAccessApp(config.accountId, created.id);
        aud = typeof fetched?.aud === "string" ? fetched.aud : undefined;
      }
      return { id: created.id, ...(aud ? { aud } : {}) };
    }
    if (existing.type !== "self_hosted") {
      throw new InstallerError(
        "access_drift",
        `Access application '${desired.name}' exists with type '${String(existing.type)}'; remove or correct it manually`,
      );
    }
    if (!sameStringSet(destinationUris(existing), [...desired.destinationUris].sort())) {
      throw new InstallerError(
        "access_drift",
        `Access application '${desired.name}' exists with different destinations; remove or correct it manually`,
      );
    }
    const appId = typeof existing.id === "string" ? existing.id : "";
    if (!appId)
      throw new InstallerError(
        "access_invalid",
        `Access application '${desired.name}' did not return an id`,
      );
    const policies = await api.listAccessAppPolicies(config.accountId, appId);
    if (policies.length === 0) {
      await api.createAccessAppPolicy(config.accountId, appId, desired.policy);
    } else if (policies.length !== 1 || !policyMatches(policies[0], desired.policy)) {
      throw new InstallerError(
        "access_policy_drift",
        `Access application '${desired.name}' has unmanaged or incorrect policies; remove policy drift manually before retrying`,
      );
    }
    let aud = typeof existing.aud === "string" ? existing.aud : undefined;
    if (!aud) {
      const fetched = await api.getAccessApp(config.accountId, appId);
      aud = typeof fetched?.aud === "string" ? fetched.aud : undefined;
    }
    return { id: appId, ...(aud ? { aud } : {}) };
  }

  async #executeAccess(config: InstallerConfig, artifact: InstallerArtifact): Promise<void> {
    // Lock-first ordering is deliberate: the inert locked artifact occupies the
    // Worker name before any Access application exists; only after Access returns
    // the dashboard AUD does the open artifact become eligible for upload.
    await this.#uploadRevision(config, artifact, "locked");

    const dashboardPolicy = {
      name: "owners",
      decision: "allow",
      precedence: 1,
      include: config.accessEmails.map((email) => ({ email: { email } })),
    };
    const machinePolicy = {
      name: "worker-authenticates",
      decision: "bypass",
      precedence: 1,
      include: [{ everyone: {} }],
    };
    const dashboard = await this.#ensureAccessApp(config, {
      name: `${config.workerName}-dashboard`,
      destinationUris: [config.workerHost],
      policy: dashboardPolicy,
    });
    const machine = await this.#ensureAccessApp(config, {
      name: `${config.workerName}-machine-callers`,
      destinationUris: MACHINE_BYPASS_PATHS.map((path) => `${config.workerHost}${path}`),
      policy: machinePolicy,
    });
    if (!dashboard.aud)
      throw new InstallerError(
        "access_aud_missing",
        "Cloudflare Access did not return the dashboard application AUD",
      );
    await this.#mergeResources(
      (resources) => {
        resources.access = {
          dashboardAppId: dashboard.id,
          machineAppId: machine.id,
          aud: dashboard.aud as string,
        };
      },
      "Cloudflare Access applications are present and the dashboard AUD is captured",
      "access",
    );
  }

  async #ensureQueueConsumers(config: InstallerConfig, artifact: InstallerArtifact): Promise<void> {
    const api = this.#api();
    const resources = (await this.#requireState()).resources as ProvisionedResources;
    const consumerIds: Record<string, string> = {};
    for (const spec of artifact.resources.queues ?? []) {
      if (!spec.consumer) continue;
      const resource = resources.queues?.[spec.binding];
      if (!resource?.id)
        throw new InstallerError(
          "queue_id_missing",
          `queue '${resource?.name ?? spec.key}' did not return the id required for consumer wiring`,
        );
      const settings: Record<string, unknown> = {};
      if (spec.consumer.batchSize !== undefined) settings.batch_size = spec.consumer.batchSize;
      if (spec.consumer.maxConcurrency !== undefined)
        settings.max_concurrency = spec.consumer.maxConcurrency;
      if (spec.consumer.maxRetries !== undefined) settings.max_retries = spec.consumer.maxRetries;
      if (spec.consumer.maxWaitTimeMs !== undefined)
        settings.max_wait_time_ms = spec.consumer.maxWaitTimeMs;
      if (spec.consumer.retryDelay !== undefined) settings.retry_delay = spec.consumer.retryDelay;
      const desired: Record<string, unknown> = {
        type: "worker",
        script_name: config.workerName,
        dead_letter_queue: resource.deadLetterName,
        ...(Object.keys(settings).length > 0 ? { settings } : {}),
      };
      const consumers = await api.listQueueConsumers(config.accountId, resource.id);
      const workerConsumers = consumers.filter(
        (consumer) =>
          isObject(consumer) &&
          (consumer.type === "worker" || typeof consumer.script_name === "string"),
      );
      const foreign = workerConsumers.filter(
        (consumer) => consumer.script_name !== config.workerName,
      );
      if (foreign.length > 0) {
        throw new InstallerError(
          "queue_consumer_conflict",
          `queue '${resource.name}' already has a worker consumer for '${String(foreign[0]?.script_name)}'; remove that drift manually before retrying`,
        );
      }
      const matching = workerConsumers.filter(
        (consumer) => consumer.script_name === config.workerName,
      );
      if (matching.length > 1)
        throw new InstallerError(
          "queue_consumer_conflict",
          `queue '${resource.name}' has duplicate worker consumers; remove duplicate drift manually before retrying`,
        );
      let consumerId = typeof matching[0]?.consumer_id === "string" ? matching[0].consumer_id : "";
      if (matching[0]) {
        if (!consumerId)
          throw new InstallerError(
            "queue_consumer_invalid",
            `queue '${resource.name}' consumer did not return an id`,
          );
        const existingSettings = isObject(matching[0].settings) ? matching[0].settings : {};
        const settingsMatch = Object.entries(settings).every(
          ([key, value]) => existingSettings[key] === value,
        );
        const deadLetter =
          typeof matching[0].dead_letter_queue === "string" ? matching[0].dead_letter_queue : "";
        if (!settingsMatch || deadLetter !== resource.deadLetterName) {
          const updated = await api.updateQueueConsumer(
            config.accountId,
            resource.id,
            consumerId,
            desired,
          );
          consumerId = typeof updated?.consumer_id === "string" ? updated.consumer_id : consumerId;
        }
      } else {
        const created = await api.createQueueConsumer(config.accountId, resource.id, desired);
        consumerId = typeof created?.consumer_id === "string" ? created.consumer_id : "";
        if (!consumerId)
          throw new InstallerError(
            "queue_consumer_invalid",
            `queue '${resource.name}' consumer creation did not return an id`,
          );
      }
      consumerIds[spec.binding] = consumerId;
    }
    if (Object.keys(consumerIds).length === 0) return;
    await this.#mergeResources(
      (current) => {
        current.queues = { ...(current.queues ?? {}) };
        for (const [binding, consumerId] of Object.entries(consumerIds)) {
          const existing = current.queues[binding];
          if (existing) current.queues[binding] = { ...existing, consumerId };
        }
      },
      "Queue consumers are attached to the open Worker",
      "upload",
    );
  }

  async #executeOpenUpload(config: InstallerConfig, artifact: InstallerArtifact): Promise<void> {
    assertArtifactSupported(artifact);
    const access = (await this.#requireState()).resources.access as { aud?: string } | undefined;
    if (!access?.aud)
      throw new InstallerError(
        "access_aud_missing",
        "Access must complete before the open artifact upload",
      );
    await this.#uploadRevision(config, artifact, "open", access.aud);
    await this.#ensureQueueConsumers(config, artifact);
  }

  async #findZoneForHostname(hostname: string): Promise<{ id: string; name: string }> {
    const labels = hostname.split(".").filter(Boolean);
    for (let start = 0; start <= labels.length - 2; start += 1) {
      const candidate = labels.slice(start).join(".");
      const zones = await this.#api().listZones(candidate);
      const zone = zones.find(
        (entry) =>
          typeof entry?.name === "string" &&
          entry.name.toLowerCase() === candidate &&
          typeof entry.id === "string",
      );
      if (zone) return { id: zone.id as string, name: zone.name as string };
    }
    throw new ManualPrerequisiteError(`No active Cloudflare zone was found for '${hostname}'.`, [
      "Add the hostname's zone to the selected Cloudflare account, or choose a workers.dev hostname instead.",
      "Ensure the OAuth client retains zone.read permission for that zone, then retry the install.",
    ]);
  }

  async #executePublish(config: InstallerConfig, artifact: InstallerArtifact): Promise<void> {
    const api = this.#api();
    if (config.workerHost.endsWith(".workers.dev")) {
      const current = await api.getWorkerSubdomain(config.accountId, config.workerName);
      if (!current?.enabled || current.previews_enabled !== false) {
        await api.setWorkerSubdomain(config.accountId, config.workerName, true);
      }
    } else {
      // Custom-host installs have one canonical public host. Adopting a Worker
      // name must not leave a previously enabled workers.dev route outside the
      // Access-protected hostname.
      const subdomain = await api.getWorkerSubdomain(config.accountId, config.workerName);
      if (subdomain?.enabled || subdomain?.previews_enabled !== false) {
        await api.setWorkerSubdomain(config.accountId, config.workerName, false);
      }
      const domains = await api.listWorkerDomains(config.accountId, config.workerHost);
      const existing = domains.find((domain) => domain.hostname === config.workerHost);
      if (existing && existing.service !== config.workerName) {
        throw new InstallerError(
          "worker_domain_conflict",
          `Workers custom domain '${config.workerHost}' is attached to '${String(existing.service)}'; detach it manually before retrying`,
        );
      }
      if (!existing || existing.enabled !== true || existing.previews_enabled !== false) {
        const zone = await this.#findZoneForHostname(config.workerHost);
        await api.attachWorkerDomain(config.accountId, config.workerHost, config.workerName, zone);
      }
    }

    const crons = desiredCrons(artifact.open);
    const existing = (await api.getWorkerSchedules(config.accountId, config.workerName))
      .map((schedule) => schedule.cron)
      .filter((cron): cron is string => typeof cron === "string")
      .sort();
    if (!sameStringSet(existing, crons))
      await api.updateWorkerSchedules(config.accountId, config.workerName, crons);
    await this.#mergeResources(
      (resources) => {
        resources.publish = {
          hostname: config.workerHost,
          workersDev: config.workerHost.endsWith(".workers.dev"),
          crons,
          publishedAt: new Date().toISOString(),
        };
      },
      "Worker hostname and cron schedules are published",
      "publish",
    );
  }

  async #executeWake(config: InstallerConfig): Promise<void> {
    const url = `https://${config.workerHost}/internal/health`;
    let response: Response;
    try {
      response = await this.#fetch()(url, {
        headers: { Accept: "application/json" },
        redirect: "manual",
      });
    } catch (error) {
      throw new RetryableStepError(
        `health check is not reachable yet (${sanitizeErrorText(error, 160)})`,
        this.#deps.retryDelayMs ?? RETRY_DELAY_MS,
      );
    }
    if (response.status >= 300 && response.status < 400) {
      throw new RetryableStepError(
        "health check redirected, probably to Cloudflare Access; the machine bypass for /internal/health is missing or not active yet",
        this.#deps.retryDelayMs ?? RETRY_DELAY_MS,
        "wake_access_closed",
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new RetryableStepError(
        "health check is still Access-protected; the machine bypass for /internal/health is missing or not active yet",
        this.#deps.retryDelayMs ?? RETRY_DELAY_MS,
        "wake_access_closed",
      );
    }
    if (response.status !== 200) {
      throw new RetryableStepError(
        `health check returned HTTP ${response.status}`,
        this.#deps.retryDelayMs ?? RETRY_DELAY_MS,
      );
    }
    if (response.headers.get("x-shiba-bootstrap-lock") === "1") {
      throw new RetryableStepError(
        "health check still serves the locked bootstrap artifact",
        this.#deps.retryDelayMs ?? RETRY_DELAY_MS,
      );
    }
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      throw new RetryableStepError(
        "health check returned non-JSON content",
        this.#deps.retryDelayMs ?? RETRY_DELAY_MS,
      );
    }
    if (!isObject(payload) || payload.ok !== true) {
      throw new RetryableStepError(
        "health check returned HTTP 200 without { ok: true }",
        this.#deps.retryDelayMs ?? RETRY_DELAY_MS,
      );
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/internal/create" && request.method === "POST") {
        const existing = await this.#readState();
        if (existing) return jsonResponse(this.#snapshot(existing));
        const body = await readJson(request).catch(() => ({}));
        const requestedId =
          isObject(body) &&
          typeof body.sessionId === "string" &&
          /^[A-Za-z0-9-]{16,80}$/u.test(body.sessionId)
            ? body.sessionId
            : crypto.randomUUID();
        const state = initialSessionState(requestedId, randomBase64Url(32));
        appendEvent(state, "info", "Installer session created");
        await this.#writeState(state);
        return jsonResponse(this.#snapshot(state));
      }
      if (url.pathname === "/internal/status" && request.method === "GET") {
        return jsonResponse(this.#snapshot(await this.#requireState()));
      }
      if (url.pathname === "/internal/config" && request.method === "POST") {
        await this.#requireCsrf(request);
        return jsonResponse(await this.#saveConfig(await readJson(request)));
      }
      if (url.pathname === "/internal/oauth/start" && request.method === "POST") {
        await this.#requireCsrf(request);
        return jsonResponse(await this.#beginOAuth((await readJson(request)) as JsonObject));
      }
      if (url.pathname === "/internal/oauth/callback" && request.method === "POST") {
        return jsonResponse(await this.#completeOAuth((await readJson(request)) as JsonObject));
      }
      if (url.pathname === "/internal/accounts" && request.method === "GET") {
        return jsonResponse(await this.#listAccounts());
      }
      if (url.pathname === "/internal/run" && request.method === "POST") {
        await this.#requireCsrf(request);
        const body = await readJson(request);
        return jsonResponse(await this.#startRun(isObject(body) && body.wait === true));
      }
      if (url.pathname === "/internal/disconnect" && request.method === "POST") {
        await this.#requireCsrf(request);
        return jsonResponse(await this.#disconnect());
      }
      if (url.pathname === "/internal/start-over" && request.method === "POST") {
        await this.#requireCsrf(request);
        return jsonResponse(await this.#startOver());
      }
      return jsonResponse({ error: { message: "not found" } }, 404);
    } catch (error) {
      return errorResponse(error);
    }
  }
}
