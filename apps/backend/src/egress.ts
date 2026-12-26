/**
 * Container egress handlers. They run in the Worker, not the container, so
 * credentials are attached here and never reach repository processes.
 *
 * Kept out of sandbox.ts: that module imports the Sandbox SDK, which pulls
 * `cloudflare:` builtins and cannot be loaded by the node test runner.
 */

import { authFlowPermitsSubscriptionEgress } from "@shiba/auth";
import { DRY_RUN_REFUSAL, dryRunAllowsRepositoryRequest, isCustomEndpointId } from "@shiba/shared";
import { teamWorkspaceFromOrgId } from "./billing-subject.js";
import { chatGptAuthStub } from "./chatgpt-auth-do.js";
import {
  parseResolvedCodexCredential,
  resolveCodexSubscriptionAuthJson,
} from "./codex-subscription-credential.js";
import { flag } from "./config/flags.js";
import { hasEncodedPathEscape, validateCustomEndpointBaseURL } from "./custom-endpoints.js";
import { recordBlockedWrite } from "./dry-run.js";
import type { Env as WorkerEnv } from "./env.js";
import {
  hostedProviderStoppedResponse,
  isHostedProviderAccessStopped,
} from "./hosted-provider-kill-switch.js";
import {
  clientModelKeysOnly,
  clientModelKeysOnlyResponse,
  type ModelFunding,
} from "./model-funding.js";
import { log } from "./obs/log.js";
import { getDecryptedOrgModelKey } from "./org-model-keys-store.js";
import { sanitizeContainerHeaders, stripCredentialParams } from "./provider-gateway.js";
import {
  customEndpointSecretKind,
  kindForHost,
  readProviderSecretForOrg,
  readUserProviderSecret,
  type UserSecretKind,
} from "./user-provider-keys.js";
import { userProviderOAuthStub } from "./user-provider-oauth-do.js";

export type EgressEnv = Pick<
  WorkerEnv,
  | "AI"
  | "GATEWAY_ID"
  | "AI_GATEWAY_TOKEN"
  | "SHIBA_HOSTED_PROVIDER_KILL_SWITCH"
  | "SHIBA_CLIENT_MODEL_KEYS_ONLY"
  | "GITHUB_TOKEN"
  | "CLAUDE_SUBSCRIPTION_TOKEN"
  | "CODEX_SUBSCRIPTION_AUTH_JSON"
  | "CURSOR_SUBSCRIPTION_TOKEN"
  | "MODEL_CREDENTIAL_KEY"
  | "SHIBA_SINGLE_USER"
  | "SHIBA_CLAUDE_SUBSCRIPTION"
  | "SHIBA_CODEX_SUBSCRIPTION"
  | "SHIBA_ANTIGRAVITY_SUBSCRIPTION"
  | "SHIBA_CURSOR_SUBSCRIPTION"
  | "AGENT_AUDIT"
  | "ChatGptAuth"
  | "UserProviderOAuth"
> & {
  /** Present when a user has saved a provider key. */
  AGENT_TOKENS?: WorkerEnv["AGENT_TOKENS"];
  /** Routine test-run ledger lives with the automation it belongs to. */
  Automations?: WorkerEnv["Automations"];
  SHIBA_SCOPED_DO?: WorkerEnv["SHIBA_SCOPED_DO"];
};

/**
 * Handler ctx carries the per-run params passed to `setOutboundByHost`. The
 * SDK types `params` as `unknown`, so the shape is narrowed at the use site.
 */
export interface OutboundHandlerCtx {
  params?: unknown;
  orgId?: string;
  /** Run initiator — personal provider keys must match this user. */
  initiatorUserId?: string;
  /** Frozen AI Gateway BYOK alias from the approved model connection. */
  gatewayByokAlias?: string;
  /**
   * Records who pays for one model call, just before it leaves the Worker.
   * The run is billed from these records, not from a later key lookup. It
   * throws when the call could not be recorded.
   */
  recordModelFunding?: (funding: ModelFunding) => Promise<void>;
}

/**
 * Passes one model call's funding to the run's recorder, when there is one.
 * Returns a refusal when the record failed, so an unrecorded call never leaves.
 */
export async function reportModelFunding(
  ctx: OutboundHandlerCtx | string | undefined,
  funding: ModelFunding,
): Promise<Response | null> {
  if (typeof ctx !== "object" || !ctx.recordModelFunding) return null;
  try {
    await ctx.recordModelFunding(funding);
    return null;
  } catch {
    return new Response("Could not record who pays for this model call. Try again.", {
      status: 503,
    });
  }
}

function credentialExchangeAllowed(ctx?: OutboundHandlerCtx): boolean {
  const params = ctx?.params;
  if (typeof params !== "object" || params === null) return false;
  return (params as { allowCredentialExchange?: unknown }).allowCredentialExchange === "1";
}

/** The provider can read an encoded path as the plain one, so every spelling of the exchange path counts. */
function isCredentialExchangePath(pathname: string): boolean {
  try {
    const path = decodeURIComponent(pathname).toLowerCase();
    return path.includes("exchange_user_api_key") || path.includes("%");
  } catch {
    return true;
  }
}

function denyCredentialExchangePath(request: Request, ctx?: OutboundHandlerCtx): Response | null {
  if (!isCredentialExchangePath(new URL(request.url).pathname)) return null;
  if (credentialExchangeAllowed(ctx)) return null;
  return new Response("Credential exchange is not available through sandbox egress.", {
    status: 403,
  });
}

function approvedPath(ctx?: OutboundHandlerCtx): string | undefined {
  const params = ctx?.params;
  if (typeof params !== "object" || params === null) return undefined;
  const value = (params as { allowedPath?: unknown }).allowedPath;
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** A routine test run refuses and records repository writes at this boundary. */
function dryRunScope(
  ctx?: OutboundHandlerCtx,
): { runId: string; automationId: string; workspaceId?: string } | null {
  const params = ctx?.params;
  if (typeof params !== "object" || params === null) return null;
  const scope = params as {
    dryRun?: unknown;
    runId?: unknown;
    automationId?: unknown;
    workspaceId?: unknown;
  };
  if (scope.dryRun !== "1" || typeof scope.runId !== "string" || !scope.runId) return null;
  return {
    runId: scope.runId,
    automationId: typeof scope.automationId === "string" ? scope.automationId : "",
    workspaceId: typeof scope.workspaceId === "string" ? scope.workspaceId : undefined,
  };
}

function applyUserKey(headers: Headers, kind: UserSecretKind, secret: string): void {
  if (kind === "google") {
    headers.set("x-goog-api-key", secret);
    return;
  }
  if (kind === "anthropic-api") {
    headers.set("x-api-key", secret);
    headers.set("anthropic-version", "2023-06-01");
    return;
  }
  headers.set("Authorization", `Bearer ${secret}`);
  if (kind === "claude-setup") {
    headers.set("anthropic-beta", "oauth-2025-04-20");
    headers.set("anthropic-version", "2023-06-01");
  }
}

/**
 * Paths the personal-key lanes actually use, so a saved key is never attached
 * to an unrelated endpoint on the same shared host. Hosts absent here (the
 * DeepSeek host, which the OpenCode Go harness also reaches) stay permissive.
 */
const PROVIDER_PATH_PREFIX: Record<string, string> = {
  "api.kimi.ai": "/coding/v1",
  "api.meta.ai": "/v1",
  "api.z.ai": "/api/paas/v4",
  "api.minimax.io": "/v1",
  "dashscope-intl.aliyuncs.com": "/compatible-mode/v1",
  "api.mistral.ai": "/v1",
};

/** Saved user key: call the provider host directly. The gateway is not involved. */
async function fetchWithUserKey(
  request: Request,
  host: string,
  kind: UserSecretKind,
  secret: string,
): Promise<Response> {
  const target = new URL(request.url);
  const prefix = PROVIDER_PATH_PREFIX[host];
  if (
    target.protocol !== "https:" ||
    target.hostname !== host ||
    target.port !== "" ||
    target.username !== "" ||
    target.password !== "" ||
    (prefix !== undefined && !target.pathname.startsWith(prefix))
  ) {
    return new Response("Invalid provider destination.", { status: 403 });
  }
  target.search = stripCredentialParams(target.search);
  const headers = outboundHeaders(request);
  applyUserKey(headers, kind, secret);
  try {
    return await fetch(target, {
      method: request.method,
      headers,
      body: request.method === "POST" ? request.body : undefined,
      redirect: "manual",
    });
  } catch {
    return new Response("Provider request failed.", { status: 502 });
  }
}

function outboundHeaders(request: Request): Headers {
  const headers = sanitizeContainerHeaders(request.headers);
  // Gateway controls and credentials must not be chosen by repository code.
  for (const name of [...headers.keys()]) {
    if (name.startsWith("cf-aig-")) headers.delete(name);
  }
  headers.delete("host");
  headers.delete("cookie");
  headers.delete("proxy-authorization");
  return headers;
}

/**
 * The AI Gateway provider slug behind each API host. Adding a harness
 * means adding an entry here, not a new mechanism.
 */
export const GATEWAY_PROVIDERS: Record<string, string> = {
  "generativelanguage.googleapis.com": "google-ai-studio",
  "api.anthropic.com": "anthropic",
  "api.openai.com": "openai",
  "api.x.ai": "grok",
  // OpenCode Go rides the gateway as a configured custom provider slug
  // (spec MODEL-CONNECTIONS-ARCHITECTURE.md §3). The slug names the gateway
  // custom provider holding the Go API key as BYOK.
  "opencode.ai": "opencode-go",
};

async function forwardProvider(
  request: Request,
  env: EgressEnv,
  host: string,
  ctx?: OutboundHandlerCtx | string,
): Promise<Response> {
  const orgId = typeof ctx === "string" ? ctx : ctx?.orgId;
  const gatewayByokAlias = typeof ctx === "object" && ctx ? ctx.gatewayByokAlias : undefined;
  const source = new URL(request.url);
  if (source.protocol !== "https:" || source.hostname !== host) {
    return new Response("Invalid provider destination.", { status: 403 });
  }
  if (request.method !== "POST" && request.method !== "GET") {
    return new Response("Method not allowed.", { status: 405 });
  }
  const kind = kindForHost(host);
  if (gatewayByokAlias) {
    if (isHostedProviderAccessStopped(env)) return hostedProviderStoppedResponse();
    // Model connections are deployment-owned, so their BYOK key is the deployment's spend.
    if (clientModelKeysOnly(env)) return clientModelKeysOnlyResponse();
    const slug = GATEWAY_PROVIDERS[host];
    if (!slug) {
      return new Response("Approved connection cannot reach this provider host.", { status: 403 });
    }
    try {
      const base = await env.AI.gateway(env.GATEWAY_ID || "default").getUrl(slug);
      const target = new URL(base);
      target.pathname = `${target.pathname.replace(/\/+$/, "")}${source.pathname}`;
      target.search = stripCredentialParams(source.search);
      const headers = outboundHeaders(request);
      if (env.AI_GATEWAY_TOKEN)
        headers.set("cf-aig-authorization", `Bearer ${env.AI_GATEWAY_TOKEN}`);
      headers.set("cf-aig-byok-alias", gatewayByokAlias);
      const unrecorded = await reportModelFunding(ctx, "deployment");
      if (unrecorded) return unrecorded;
      return await fetch(target, {
        method: request.method,
        headers,
        body: request.method === "POST" ? request.body : undefined,
        redirect: "manual",
      });
    } catch {
      return new Response("Provider gateway request failed.", { status: 502 });
    }
  }
  if (kind) {
    // api.deepseek.com carries two providers' keys: the OpenCode Go harness
    // lists it as a second egress host (harness/opencode.ts egressHosts), so a
    // Go run reaches this host with only the OpenCode key saved. The saved
    // DeepSeek platform key wins when both exist; neither key leaves the
    // owning user's own record.
    const secret =
      (await readProviderSecretForOrg(env, orgId, kind, providerCredentialUser(ctx))) ??
      (host === "api.deepseek.com"
        ? await readProviderSecretForOrg(env, orgId, "opencode", providerCredentialUser(ctx))
        : null);
    if (secret) {
      // The initiator's own key, or a key a team workspace saved for itself, is
      // client spend. A key saved under any other org is the operator's.
      const clientKey =
        (typeof ctx === "object" && Boolean(ctx.initiatorUserId?.trim())) ||
        teamWorkspaceFromOrgId(orgId) !== null;
      if (!clientKey && clientModelKeysOnly(env)) return clientModelKeysOnlyResponse();
      const unrecorded = await reportModelFunding(ctx, clientKey ? "client" : "deployment");
      if (unrecorded) return unrecorded;
      return fetchWithUserKey(request, host, kind, secret);
    }
    if (typeof ctx === "object" && ctx?.initiatorUserId) {
      return new Response("Connect this provider in Settings → Providers.", { status: 503 });
    }
  }
  const slug = GATEWAY_PROVIDERS[host];
  if (!slug) {
    if (
      [
        "api.deepseek.com",
        "openrouter.ai",
        "api.groq.com",
        "api.githubcopilot.com",
        "api.kimi.ai",
        "api.meta.ai",
        "api.z.ai",
        "api.minimax.io",
        "dashscope-intl.aliyuncs.com",
        "api.mistral.ai",
      ].includes(host)
    ) {
      return new Response("No saved key for this provider. Paste one on the Providers page.", {
        status: 503,
      });
    }
    return new Response("Invalid provider destination.", { status: 403 });
  }
  if (isHostedProviderAccessStopped(env)) return hostedProviderStoppedResponse();
  try {
    // getUrl resolves the account from the binding; no account-id var or public callback.
    const base = await env.AI.gateway(env.GATEWAY_ID || "default").getUrl(slug);
    const target = new URL(base);
    target.pathname = `${target.pathname.replace(/\/+$/, "")}${source.pathname}`;
    target.search = stripCredentialParams(source.search);
    const headers = outboundHeaders(request);
    if (env.AI_GATEWAY_TOKEN) headers.set("cf-aig-authorization", `Bearer ${env.AI_GATEWAY_TOKEN}`);

    // If org has configured a native API key for this provider, inject its header.
    let orgKeyInjected = false;
    if (orgId && env.AGENT_AUDIT) {
      if (host === "api.anthropic.com") {
        const key = await getDecryptedOrgModelKey(env, orgId, "anthropic");
        if (key) {
          headers.set("x-api-key", key);
          orgKeyInjected = true;
        }
      } else if (host === "api.openai.com") {
        const key = await getDecryptedOrgModelKey(env, orgId, "openai");
        if (key) {
          headers.set("authorization", `Bearer ${key}`);
          orgKeyInjected = true;
        }
      } else if (host === "api.x.ai") {
        const key = await getDecryptedOrgModelKey(env, orgId, "xai");
        if (key) {
          headers.set("authorization", `Bearer ${key}`);
          orgKeyInjected = true;
        }
      } else if (host === "generativelanguage.googleapis.com") {
        const key = await getDecryptedOrgModelKey(env, orgId, "google");
        if (key) {
          headers.set("x-goog-api-key", key);
          orgKeyInjected = true;
        }
      }
    }

    // Only a team workspace's own key is client-owned; anything else here is deployment spend.
    const teamKey = orgKeyInjected && teamWorkspaceFromOrgId(orgId) !== null;
    if (clientModelKeysOnly(env) && !teamKey) return clientModelKeysOnlyResponse();
    const unrecorded = await reportModelFunding(ctx, teamKey ? "client" : "deployment");
    if (unrecorded) return unrecorded;

    // The gateway injects its stored BYOK credential if no native auth header was set; preserve body/stream.
    return await fetch(target, {
      method: request.method,
      headers,
      body: request.method === "POST" ? request.body : undefined,
      redirect: "manual",
    });
  } catch {
    // Fetch errors can embed authenticated request details; never return or log them.
    return new Response("Provider gateway request failed.", { status: 502 });
  }
}

function providerCredentialUser(ctx?: OutboundHandlerCtx | string): string | undefined {
  if (typeof ctx === "string") return ctx;
  return ctx?.initiatorUserId ?? ctx?.orgId;
}

export function forwardGoogle(
  request: Request,
  env: EgressEnv,
  ctx?: OutboundHandlerCtx | string,
): Promise<Response> {
  return forwardProvider(request, env, "generativelanguage.googleapis.com", ctx);
}

export function forwardAnthropic(
  request: Request,
  env: EgressEnv,
  ctx?: OutboundHandlerCtx | string,
): Promise<Response> {
  return forwardProvider(request, env, "api.anthropic.com", ctx);
}

export function forwardOpenAI(
  request: Request,
  env: EgressEnv,
  ctx?: OutboundHandlerCtx | string,
): Promise<Response> {
  return forwardProvider(request, env, "api.openai.com", ctx);
}

export function forwardXAI(
  request: Request,
  env: EgressEnv,
  ctx?: OutboundHandlerCtx | string,
): Promise<Response> {
  return forwardProvider(request, env, "api.x.ai", ctx);
}

/**
 * OpenCode Go (spec §5.6): pinned to the canonical opencode.ai origin and
 * forwarded through the gateway's opencode-go custom provider, which holds
 * the issued API key as BYOK. The container's dummy key and any
 * container-supplied gateway controls are stripped by outboundHeaders; a
 * stable per-run session id rides through untouched.
 */
export function forwardOpenCodeGo(
  request: Request,
  env: EgressEnv,
  ctx?: OutboundHandlerCtx | string,
): Promise<Response> {
  return forwardProvider(request, env, "opencode.ai", ctx);
}

/** DeepSeek uses the same saved OpenCode key. There is no gateway slug. */
export function forwardDeepSeek(
  request: Request,
  env: EgressEnv,
  ctx?: OutboundHandlerCtx | string,
): Promise<Response> {
  return forwardProvider(request, env, "api.deepseek.com", ctx);
}

/** Fixed API-key destinations; allowedHosts remains scoped to the selected model. */
export function forwardOpenRouter(
  request: Request,
  env: EgressEnv,
  ctx?: OutboundHandlerCtx,
): Promise<Response> {
  return forwardProvider(request, env, "openrouter.ai", ctx);
}
export function forwardGroq(
  request: Request,
  env: EgressEnv,
  ctx?: OutboundHandlerCtx,
): Promise<Response> {
  return forwardProvider(request, env, "api.groq.com", ctx);
}
export function forwardCopilot(
  request: Request,
  env: EgressEnv,
  ctx?: OutboundHandlerCtx,
): Promise<Response> {
  return forwardProvider(request, env, "api.githubcopilot.com", ctx);
}
/** Kimi Code plan key (Kimi Code Console); usage draws on the member's plan quota. */
export function forwardKimi(
  request: Request,
  env: EgressEnv,
  ctx?: OutboundHandlerCtx,
): Promise<Response> {
  return forwardProvider(request, env, "api.kimi.ai", ctx);
}
/** Meta Model API key for the Muse models. */
export function forwardMeta(
  request: Request,
  env: EgressEnv,
  ctx?: OutboundHandlerCtx,
): Promise<Response> {
  return forwardProvider(request, env, "api.meta.ai", ctx);
}
/** Z.ai platform key (GLM models, OpenAI-compatible paas/v4 surface). */
export function forwardZai(
  request: Request,
  env: EgressEnv,
  ctx?: OutboundHandlerCtx,
): Promise<Response> {
  return forwardProvider(request, env, "api.z.ai", ctx);
}
/** MiniMax platform key. */
export function forwardMiniMax(
  request: Request,
  env: EgressEnv,
  ctx?: OutboundHandlerCtx,
): Promise<Response> {
  return forwardProvider(request, env, "api.minimax.io", ctx);
}
/** Alibaba Model Studio (DashScope international, OpenAI-compatible mode). */
export function forwardQwen(
  request: Request,
  env: EgressEnv,
  ctx?: OutboundHandlerCtx,
): Promise<Response> {
  return forwardProvider(request, env, "dashscope-intl.aliyuncs.com", ctx);
}
/** Mistral La Plateforme. */
export function forwardMistral(
  request: Request,
  env: EgressEnv,
  ctx?: OutboundHandlerCtx,
): Promise<Response> {
  return forwardProvider(request, env, "api.mistral.ai", ctx);
}

/**
 * Custom OpenAI-compatible endpoint (per-user BYOK). The per-run named rule
 * carries the frozen pin — connectionId, baseURL, host — resolved server-side
 * at queue time; the model string is never a URL. The destination is
 * re-validated against that pin exactly the way fetchWithUserKey validates
 * fixed providers (scheme/host/port/userinfo/path prefix), and the key is
 * read only from the initiating user's own vault record: a run without the
 * pin, without the initiator, or without the key fails closed.
 */
export async function forwardCustomEndpoint(
  request: Request,
  env: EgressEnv,
  ctx?: OutboundHandlerCtx,
): Promise<Response> {
  const params = (ctx?.params ?? {}) as Record<string, unknown>;
  const connectionId = typeof params.connectionId === "string" ? params.connectionId : "";
  const baseURL = typeof params.baseURL === "string" ? params.baseURL : "";
  const host = typeof params.host === "string" ? params.host : "";
  if (!isCustomEndpointId(connectionId) || baseURL === "" || host === "") {
    return new Response("Invalid custom endpoint destination.", { status: 403 });
  }
  let validated: ReturnType<typeof validateCustomEndpointBaseURL>;
  try {
    validated = validateCustomEndpointBaseURL(baseURL);
  } catch {
    return new Response("Invalid custom endpoint destination.", { status: 403 });
  }
  if (validated.baseURL !== baseURL || validated.host !== host) {
    return new Response("Invalid custom endpoint destination.", { status: 403 });
  }
  const target = new URL(request.url);
  if (
    target.protocol !== "https:" ||
    target.hostname.toLowerCase() !== host ||
    target.port !== validated.port ||
    target.username !== "" ||
    target.password !== "" ||
    hasEncodedPathEscape(target.pathname) ||
    (validated.pathPrefix !== "" &&
      target.pathname !== validated.pathPrefix &&
      !target.pathname.startsWith(`${validated.pathPrefix}/`))
  ) {
    return new Response("Invalid custom endpoint destination.", { status: 403 });
  }
  if (request.method !== "POST" && request.method !== "GET") {
    return new Response("Method not allowed.", { status: 405 });
  }
  const userId = ctx?.initiatorUserId?.trim();
  if (!userId) {
    return new Response("Custom endpoint runs require an initiating user.", { status: 503 });
  }
  const secret = await readUserProviderSecret(env, userId, customEndpointSecretKind(connectionId));
  if (secret === null) {
    return new Response(
      "The key for this custom endpoint is missing — reconnect it in Settings → Providers.",
      { status: 503 },
    );
  }
  target.search = stripCredentialParams(target.search);
  const headers = outboundHeaders(request);
  headers.set("Authorization", `Bearer ${secret}`);
  try {
    return await fetch(target, {
      method: request.method,
      headers,
      body: request.method === "POST" ? request.body : undefined,
      redirect: "manual",
    });
  } catch {
    return new Response("Custom endpoint request failed.", { status: 502 });
  }
}

/**
 * The claude-subscription egress branch. The container holds only a
 * placeholder credentials.json; the real `claude setup-token` bearer is
 * attached here — `Authorization: Bearer <token>` plus the oauth beta
 * header the subscription surface requires. Deliberately NOT a
 * GATEWAY_PROVIDERS entry: subscription hosts ride this branch, never the
 * gateway's BYOK path. Deny-by-default: wrong host/protocol → 403, no
 * secret → 503 (fail closed, never silently forward).
 */
export async function forwardClaudeSubscription(
  request: Request,
  env: EgressEnv,
  ctx?: OutboundHandlerCtx,
): Promise<Response> {
  if (flag(env, "SHIBA_CLAUDE_SUBSCRIPTION") === "0")
    return new Response("Provider sign-in is disabled.", { status: 403 });
  const params = (ctx?.params ?? {}) as Record<string, unknown>;
  const account =
    typeof params.account === "string" && params.account !== "" ? params.account : "default";
  const secretName =
    account === "default"
      ? "CLAUDE_SUBSCRIPTION_TOKEN"
      : `CLAUDE_SUBSCRIPTION_TOKEN_${account.toUpperCase().replace(/-/g, "_")}`;
  const saved =
    account === "default"
      ? await readProviderSecretForOrg(env, ctx?.orgId, "claude-setup", providerCredentialUser(ctx))
      : undefined;
  const configured = (env as Record<string, unknown>)[secretName];
  const personal = ctx?.initiatorUserId;
  const token = personal
    ? saved
    : (saved ?? (typeof configured === "string" ? configured : undefined));
  if (!personal && env.AGENT_TOKENS) {
    const instanceId = `claude-sub:${account}`;
    if (
      !(await authFlowPermitsSubscriptionEgress({ AGENT_TOKENS: env.AGENT_TOKENS }, instanceId))
    ) {
      return new Response("Subscription sign-in is not active.", { status: 403 });
    }
  }
  const target = new URL(request.url);
  if (
    target.protocol !== "https:" ||
    target.hostname !== "api.anthropic.com" ||
    target.port !== "" ||
    !["/v1/messages", "/v1/messages/count_tokens", "/v1/models"].includes(target.pathname) ||
    target.username !== "" ||
    target.password !== ""
  ) {
    return new Response("Invalid subscription destination.", { status: 403 });
  }
  if (request.method !== "GET" && request.method !== "POST") {
    return new Response("Method not allowed.", { status: 405 });
  }
  if (typeof token !== "string" || token.trim() === "") {
    return new Response(`${secretName} is not configured on this deployment.`, { status: 503 });
  }
  target.search = stripCredentialParams(target.search);
  const headers = outboundHeaders(request);
  headers.set("Authorization", `Bearer ${token}`);
  // The subscription surface requires the oauth beta; container-supplied
  // copies are already stripped by outboundHeaders, so set it here.
  headers.set("anthropic-beta", "oauth-2025-04-20");
  headers.set("anthropic-version", "2023-06-01");
  try {
    return await fetch(target, {
      method: request.method,
      headers,
      body: request.method === "POST" ? request.body : undefined,
      redirect: "manual",
    });
  } catch {
    // Fetch errors can embed authenticated request details; never surface them.
    return new Response("Subscription request failed.", { status: 502 });
  }
}

/**
 * ChatGPT plan inference for `codex-subscription`. The container's
 * ACCESS_TOKEN is a placeholder. This handler loads the per-user token from
 * ChatGptAuth and attaches it here — never in the sandbox, logs, or the UI.
 */
export async function forwardCodexPlan(
  request: Request,
  env: EgressEnv,
  ctx?: OutboundHandlerCtx,
): Promise<Response> {
  if (flag(env, "SHIBA_CODEX_SUBSCRIPTION") === "0")
    return new Response("Provider sign-in is disabled.", { status: 403 });
  const target = new URL(request.url);
  if (
    target.protocol !== "https:" ||
    target.hostname !== "api.openai.com" ||
    target.port !== "" ||
    !target.pathname.startsWith("/v1/") ||
    target.username !== "" ||
    target.password !== ""
  ) {
    return new Response("Invalid subscription destination.", { status: 403 });
  }
  if (request.method !== "GET" && request.method !== "POST") {
    return new Response("Method not allowed.", { status: 405 });
  }
  const params = (ctx?.params ?? {}) as Record<string, unknown>;
  const userId = typeof params.userId === "string" ? params.userId.trim() : "";
  if (userId === "" || !env.ChatGptAuth) {
    return new Response("No ChatGPT plan is connected for this run.", { status: 503 });
  }
  const access = await chatGptAuthStub(env, userId).fetch("https://chatgpt-auth.internal/access");
  if (!access.ok) {
    return new Response("ChatGPT plan access is not available for this run.", { status: 503 });
  }
  const body = (await access.json().catch(() => null)) as {
    accessToken?: unknown;
    planUsageEnabled?: unknown;
  } | null;
  if (
    typeof body?.accessToken !== "string" ||
    body.accessToken === "" ||
    body.planUsageEnabled === false
  ) {
    return new Response("ChatGPT plan access is not available for this run.", { status: 503 });
  }
  target.search = stripCredentialParams(target.search);
  const headers = outboundHeaders(request);
  headers.set("Authorization", `Bearer ${body.accessToken}`);
  try {
    return await fetch(target, {
      method: request.method,
      headers,
      body: request.method === "POST" ? request.body : undefined,
      redirect: "manual",
    });
  } catch {
    return new Response("Subscription request failed.", { status: 502 });
  }
}

/**
 * Legacy verify forwarder for `/api/auth/codex-subscription` only.
 * Harness runs mount auth.json in the sandbox (chatgpt.com bot-challenges
 * Worker fetches — 2026-10-19). Deny-by-default path pin for verify probes.
 */
export async function forwardCodexSubscription(
  request: Request,
  env: EgressEnv,
  ctx?: OutboundHandlerCtx,
): Promise<Response> {
  if (flag(env, "SHIBA_CODEX_SUBSCRIPTION") === "0")
    return new Response("Provider sign-in is disabled.", { status: 403 });
  const params = (ctx?.params ?? {}) as Record<string, unknown>;
  const account =
    typeof params.account === "string" && params.account !== "" ? params.account : "default";
  const userId =
    typeof params.userId === "string" && params.userId !== "" ? params.userId : undefined;
  const secretName =
    account === "default"
      ? "CODEX_SUBSCRIPTION_AUTH_JSON"
      : `CODEX_SUBSCRIPTION_AUTH_JSON_${account.toUpperCase().replace(/-/g, "_")}`;
  const target = new URL(request.url);
  if (
    target.protocol !== "https:" ||
    target.hostname !== "chatgpt.com" ||
    target.port !== "" ||
    // Reject encoded paths rather than let upstream decoding escape the scope.
    !/^\/backend-api\/(codex|wham)\/[a-zA-Z0-9_./-]+$/.test(target.pathname) ||
    target.username !== "" ||
    target.password !== ""
  ) {
    return new Response("Invalid subscription destination.", { status: 403 });
  }
  if (request.method !== "GET" && request.method !== "POST") {
    return new Response("Method not allowed.", { status: 405 });
  }
  const raw = await resolveCodexSubscriptionAuthJson(env as WorkerEnv, { account, userId });
  if (raw === null) {
    const hint = userId
      ? "No ChatGPT subscription is connected for this user."
      : `${secretName} is not configured on this deployment.`;
    return new Response(hint, { status: 503 });
  }
  const credential = parseResolvedCodexCredential(raw);
  if (credential === null) {
    return new Response(
      "Stored codex auth.json is invalid — reconnect ChatGPT subscription in Settings.",
      { status: 503 },
    );
  }
  target.search = stripCredentialParams(target.search);
  const headers = outboundHeaders(request);
  headers.set("Authorization", `Bearer ${credential.accessToken}`);
  if (credential.accountId !== null) {
    headers.set("chatgpt-account-id", credential.accountId);
  }
  headers.set("OpenAI-Beta", "responses=experimental");
  try {
    return await fetch(target, {
      method: request.method,
      headers,
      body: request.method === "POST" ? request.body : undefined,
      redirect: "manual",
    });
  } catch {
    // Fetch errors can embed authenticated request details; never surface them.
    return new Response("Subscription request failed.", { status: 502 });
  }
}

/**
 * The stored-secret parser lives in @shiba/shared (codex-home.ts) so
 * packages/auth can validate a provisioned auth.json without reaching
 * back into the app. Re-exported: callers keep `../egress.js` imports.
 */
export { parseCodexAuthJson } from "@shiba/shared";

/**
 * The cursor-subscription egress branch. The container holds only a dummy
 * CURSOR_API_KEY; the real Cursor Agent API key is attached here as
 * `Authorization: Bearer <token>` — the scheme Cursor's own API surface
 * documents (the Cloud Agents API accepts Basic or Bearer; the CLI's
 * Connect RPCs authenticate the same way). Deny-by-default on the two
 * hosts the CLI calls — api2.cursor.sh (API plane) and repo2.cursor.sh
 * (repo/context backend): wrong host/protocol → 403, no secret → 503
 * (fail closed, never silently forward).
 */
export async function forwardCursorSubscription(
  request: Request,
  env: EgressEnv,
  ctx?: OutboundHandlerCtx,
): Promise<Response> {
  if (flag(env, "SHIBA_CURSOR_SUBSCRIPTION") === "0")
    return new Response("Provider sign-in is disabled.", { status: 403 });
  const params = (ctx?.params ?? {}) as Record<string, unknown>;
  if (ctx?.initiatorUserId || (typeof params.userId === "string" && params.userId.trim())) {
    return new Response("Connect Cursor in Settings → Providers.", { status: 503 });
  }
  const account =
    typeof params.account === "string" && params.account !== "" ? params.account : "default";
  const secretName =
    account === "default"
      ? "CURSOR_SUBSCRIPTION_TOKEN"
      : `CURSOR_SUBSCRIPTION_TOKEN_${account.toUpperCase().replace(/-/g, "_")}`;
  const token = (env as Record<string, unknown>)[secretName];
  const target = new URL(request.url);
  const denied = denyCredentialExchangePath(request, ctx);
  if (denied) return denied;
  if (
    target.protocol !== "https:" ||
    (target.hostname !== "api2.cursor.sh" && target.hostname !== "repo2.cursor.sh") ||
    target.username !== "" ||
    target.password !== ""
  ) {
    return new Response("Invalid subscription destination.", { status: 403 });
  }
  if (request.method !== "GET" && request.method !== "POST") {
    return new Response("Method not allowed.", { status: 405 });
  }
  if (typeof token !== "string" || token.trim() === "") {
    return new Response(`${secretName} is not configured on this deployment.`, { status: 503 });
  }
  target.search = stripCredentialParams(target.search);
  const headers = outboundHeaders(request);
  headers.set("Authorization", `Bearer ${token}`);
  try {
    return await fetch(target, {
      method: request.method,
      headers,
      body: request.method === "POST" ? request.body : undefined,
      redirect: "manual",
    });
  } catch {
    // Fetch errors can embed authenticated request details; never surface them.
    return new Response("Subscription request failed.", { status: 502 });
  }
}

async function loadUserOAuthAccess(
  env: EgressEnv,
  userId: string,
  provider: "antigravity" | "cursor" | "xai",
): Promise<{ accessToken: string; projectId?: string } | null> {
  if (userId === "" || !env.UserProviderOAuth) return null;
  const response = await userProviderOAuthStub(env, userId).fetch(
    `https://user-provider-oauth.internal/access?provider=${provider}`,
  );
  if (!response.ok) return null;
  const body = (await response.json().catch(() => null)) as {
    accessToken?: unknown;
    projectId?: unknown;
  } | null;
  if (typeof body?.accessToken !== "string" || body.accessToken === "") return null;
  return {
    accessToken: body.accessToken,
    ...(typeof body.projectId === "string" && body.projectId !== ""
      ? { projectId: body.projectId }
      : {}),
  };
}

/** Per-user Antigravity / Cloud Code Assist OAuth at egress. */
export async function forwardAntigravityUser(
  request: Request,
  env: EgressEnv,
  ctx?: OutboundHandlerCtx,
): Promise<Response> {
  if (flag(env, "SHIBA_ANTIGRAVITY_SUBSCRIPTION") === "0")
    return new Response("Provider sign-in is disabled.", { status: 403 });
  const params = (ctx?.params ?? {}) as Record<string, unknown>;
  const userId = typeof params.userId === "string" ? params.userId.trim() : "";
  const auth = await loadUserOAuthAccess(env, userId, "antigravity");
  const target = new URL(request.url);
  const allowed =
    target.hostname === "cloudcode-pa.googleapis.com" ||
    target.hostname === "daily-cloudcode-pa.googleapis.com" ||
    target.hostname === "dl.google.com" ||
    target.hostname === "generativelanguage.googleapis.com";
  if (
    target.protocol !== "https:" ||
    !allowed ||
    target.username !== "" ||
    target.password !== ""
  ) {
    return new Response("Invalid Antigravity destination.", { status: 403 });
  }
  target.search = stripCredentialParams(target.search);
  const headers = outboundHeaders(request);
  if (!auth) {
    // antigravity-subscription installs this handler whenever userId is set,
    // but the in-container agy profile lane authenticates with its own bearer
    // on Cloud Code hosts when the dashboard OAuth record is absent.
    const cloudCodeHost =
      target.hostname === "cloudcode-pa.googleapis.com" ||
      target.hostname === "daily-cloudcode-pa.googleapis.com";
    if (cloudCodeHost) {
      const profileAuth = request.headers.get("authorization");
      if (profileAuth) headers.set("Authorization", profileAuth);
    }
    try {
      return await fetch(target, {
        method: request.method,
        headers,
        body: request.method === "POST" ? request.body : undefined,
        redirect: "manual",
      });
    } catch {
      return new Response("Subscription request failed.", { status: 502 });
    }
  }
  headers.set("Authorization", `Bearer ${auth.accessToken}`);
  if (auth.projectId) headers.set("x-goog-user-project", auth.projectId);
  try {
    return await fetch(target, {
      method: request.method,
      headers,
      body: request.method === "POST" ? request.body : undefined,
      redirect: "manual",
    });
  } catch {
    return new Response("Subscription request failed.", { status: 502 });
  }
}

/** Per-user Cursor OAuth at egress (api2 + repo2). */
export async function forwardCursorUser(
  request: Request,
  env: EgressEnv,
  ctx?: OutboundHandlerCtx,
): Promise<Response> {
  if (flag(env, "SHIBA_CURSOR_SUBSCRIPTION") === "0")
    return new Response("Provider sign-in is disabled.", { status: 403 });
  const params = (ctx?.params ?? {}) as Record<string, unknown>;
  const userId = typeof params.userId === "string" ? params.userId.trim() : "";
  const auth = await loadUserOAuthAccess(env, userId, "cursor");
  const target = new URL(request.url);
  if (
    target.protocol !== "https:" ||
    (target.hostname !== "api2.cursor.sh" && target.hostname !== "repo2.cursor.sh") ||
    target.username !== "" ||
    target.password !== ""
  ) {
    return new Response("Invalid Cursor destination.", { status: 403 });
  }
  if (!auth) {
    if (userId !== "") {
      return new Response("Cursor OAuth access is unavailable.", { status: 503 });
    }
    const account =
      typeof params.account === "string" && params.account !== "" ? params.account : "default";
    return forwardCursorSubscription(request, env, { ...ctx, params: { account } });
  }
  const denied = denyCredentialExchangePath(request, ctx);
  if (denied) return denied;
  target.search = stripCredentialParams(target.search);
  const headers = outboundHeaders(request);
  headers.set("Authorization", `Bearer ${auth.accessToken}`);
  try {
    return await fetch(target, {
      method: request.method,
      headers,
      body: request.method === "POST" ? request.body : undefined,
      redirect: "manual",
    });
  } catch {
    return new Response("Subscription request failed.", { status: 502 });
  }
}

/** Per-user xAI / Grok OAuth at egress. */
export async function forwardXaiUser(
  request: Request,
  env: EgressEnv,
  ctx?: OutboundHandlerCtx,
): Promise<Response> {
  const params = (ctx?.params ?? {}) as Record<string, unknown>;
  const userId = typeof params.userId === "string" ? params.userId.trim() : "";
  const auth = await loadUserOAuthAccess(env, userId, "xai");
  const target = new URL(request.url);
  if (
    target.protocol !== "https:" ||
    target.hostname !== "api.x.ai" ||
    target.username !== "" ||
    target.password !== ""
  ) {
    return new Response("Invalid xAI destination.", { status: 403 });
  }
  if (!auth) {
    return forwardXAI(request, env, {
      ...(ctx?.orgId ? { orgId: ctx.orgId } : {}),
      ...(ctx?.recordModelFunding ? { recordModelFunding: ctx.recordModelFunding } : {}),
    });
  }
  target.search = stripCredentialParams(target.search);
  const headers = outboundHeaders(request);
  headers.set("Authorization", `Bearer ${auth.accessToken}`);
  const unrecorded = await reportModelFunding(ctx, "client");
  if (unrecorded) return unrecorded;
  try {
    return await fetch(target, {
      method: request.method,
      headers,
      body: request.method === "POST" ? request.body : undefined,
      redirect: "manual",
    });
  } catch {
    return new Response("Subscription request failed.", { status: 502 });
  }
}

async function forwardGitHub(request: Request, env: EgressEnv): Promise<Response> {
  const target = new URL(request.url);
  if (target.protocol !== "https:" || target.hostname !== "github.com") {
    return new Response("Invalid repository destination.", { status: 403 });
  }
  target.username = "";
  target.password = "";
  target.search = stripCredentialParams(target.search);
  const headers = outboundHeaders(request);
  if (env.GITHUB_TOKEN) {
    headers.set("Authorization", `Basic ${btoa(`x-access-token:${env.GITHUB_TOKEN}`)}`);
  }
  const ce = headers.get("content-encoding") ?? "<none>";
  const gp = headers.get("git-protocol") ?? "<none>";
  // Buffer the request body so upstream sees a Content-Length, not chunked
  // transfer-encoding (smart-HTTP and Connect-RPC servers reject chunked
  // POSTs). Bodies on these paths are small: git-upload-pack wants, RPC calls.
  const body =
    request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
  if (body) headers.delete("content-length");
  try {
    const response = await fetch(target, {
      method: request.method,
      headers,
      body,
      redirect: "manual",
    });
    if (response.status >= 400) {
      log.warn(
        `github egress ${request.method} ${target.pathname} -> ${response.status} ce=${ce} gp=${gp}`,
      );
    }
    return response;
  } catch {
    return new Response("Repository request failed.", { status: 502 });
  }
}

/**
 * True only for the approved repo itself, not a sibling that shares its prefix:
 * `/o/repo-evil` must not match `/o/repo`. GitHub paths are case-insensitive.
 */
export function isWithinRepoScope(pathname: string, allowedPath: string): boolean {
  if (hasEncodedPathEscape(pathname) || hasEncodedPathEscape(allowedPath)) return false;
  const path = pathname.toLowerCase();
  const scope = allowedPath.toLowerCase();
  if (!scope.startsWith("/") || scope === "/") return false;
  if (path === scope || path === `${scope}.git`) return true;
  return path.startsWith(`${scope}/`) || path.startsWith(`${scope}.git/`);
}

/**
 * The container only ever fetches. Pushing is a Worker-side REST concern, so
 * a run that tries to push with the injected credential is refused here rather
 * than trusted to behave.
 */
export function isAllowedGitHubRequest(method: string, pathname: string): boolean {
  const verb = method.toUpperCase();
  if (verb === "GET" || verb === "HEAD") return true;
  if (verb !== "POST") return false;
  return pathname.toLowerCase().endsWith("/git-upload-pack");
}

/**
 * The credential is scoped to the one repo this run was approved for, so
 * repository code cannot reach every other repo the token can.
 */
export async function forwardGitHubScoped(
  request: Request,
  env: EgressEnv,
  ctx?: OutboundHandlerCtx,
): Promise<Response> {
  const allowedPath = approvedPath(ctx);
  if (!allowedPath) {
    return new Response("Repository scope was never approved for this run.", { status: 403 });
  }
  const target = new URL(request.url);
  if (target.protocol !== "https:" || target.hostname !== "github.com") {
    return new Response("Invalid repository destination.", { status: 403 });
  }
  if (!isWithinRepoScope(target.pathname, allowedPath)) {
    return new Response("Repository outside the approved scope.", { status: 403 });
  }
  const dryRun = dryRunScope(ctx);
  if (dryRun && !dryRunAllowsRepositoryRequest(request.method, target.pathname)) {
    if (env.Automations) {
      await recordBlockedWrite(
        { Automations: env.Automations, SHIBA_SCOPED_DO: env.SHIBA_SCOPED_DO },
        {
          runId: dryRun.runId,
          automationId: dryRun.automationId,
          kind: "repository_write",
          target: `${request.method.toUpperCase()} ${target.pathname}`,
          workspaceId: dryRun.workspaceId,
        },
      );
    }
    return new Response(DRY_RUN_REFUSAL, { status: 403 });
  }
  if (!isAllowedGitHubRequest(request.method, target.pathname)) {
    return new Response("Only read-only repository traffic is allowed for this run.", {
      status: 403,
    });
  }
  return forwardGitHub(request, env);
}

/** No run has claimed a repo yet, so no credential may leave. */
export function denyUnscopedGitHub(): Promise<Response> {
  return Promise.resolve(
    new Response("Repository scope was never approved for this run.", { status: 403 }),
  );
}
