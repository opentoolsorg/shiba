import {
  type AcpAuthMode,
  type AcpProviderCapabilities,
  type AcpProviderCard,
  type AcpProviderConnection,
  type AcpProviderId,
  type AcpProvidersSnapshot,
  type AcpSignInKind,
  isAcpProviderId,
} from "@shiba/shared";
import type { Env } from "./env.js";
import { checkAnthropicCredential } from "./provider-credential-check.js";
import { flag } from "./config/flags.js";
import { chatGptAuthStub } from "./chatgpt-auth-do.js";
import { modelCredentialKeyConfigured } from "./subscription-credentials.js";
import { userProviderOAuthStub } from "./user-provider-oauth-do.js";
import { userProviderOAuthReady } from "./user-provider-oauth-store.js";
import { ACP_LANES, HARNESS_DEFAULT_MODELS, HARNESSES } from "./harness/index.js";
import { gatewayOperatorSteps } from "./provider-sign-in.js";
import {
  assertPastableSecret,
  deleteUserProviderSecret,
  pasteProviderKind,
  putUserProviderSecret,
  readUserProviderSecret,
} from "./user-provider-keys.js";
import type { AgentHarnessName } from "./harness/types.js";
import { InputError } from "./security.js";

const SIGN_IN_TIMEOUT_MESSAGE = "The last sign-in timed out. Connect again when you're ready.";
const DEVICE_TTL_MS = 15 * 60 * 1000;
const RECORD_PREFIX = "acp_provider:";
const DEFAULT_PREFIX = "acp_provider_default:";

export class ProviderFlowError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ProviderFlowError";
  }
}

interface ProviderDefinition {
  id: AcpProviderId;
  label: string;
  blurb: string;
  adapter: string;
  packageName: string;
  license: string;
  harness: AgentHarnessName;
  protocol: "acp" | "cli";
  spawn: readonly string[];
  docsUrl: string;
  oauth: boolean;
  subscription: "claude-subscription" | "codex-subscription" | "cursor-subscription" | null;
  credentialEnv: readonly string[];
  defaultModel?: string;
}

interface StoredConnection {
  credentialCheckFailure?: "rejected" | "unreachable";
  phase: "disconnected" | "waiting" | "connected" | "failed";
  authMode: AcpAuthMode | null;
  message?: string;
  userCode?: string;
  verificationUri?: string;
  signInKind?: AcpSignInKind;
  oauthState?: string;
  operatorSteps?: string[];
  expiresAt?: number;
  testedAt?: number;
  testOk?: boolean;
  updatedAt: number;
}

const DISCONNECTED: AcpProviderConnection = {
  phase: "disconnected",
  authMode: null,
  message: null,
  userCode: null,
  verificationUri: null,
  expiresAt: null,
  testedAt: null,
  testOk: null,
  signInKind: null,
  oauthState: null,
  operatorSteps: [],
};

const RETIRED_SIGN_IN_URIS = new Set(["https://chatgpt.com/", "https://claude.ai/login"]);

function capabilities(
  harness: AgentHarnessName,
  extra: Pick<AcpProviderCapabilities, "oauth" | "apiKey" | "acp" | "permissions" | "setModel">,
): AcpProviderCapabilities {
  const harnessImpl = HARNESSES[harness];
  if (harnessImpl === undefined) {
    throw new Error(`ACP provider registry references unknown harness ${harness}.`);
  }
  const declared = harnessImpl.capabilities();
  return {
    streamsText: declared.streamsText,
    toolCalls: declared.emitsToolCalls,
    permissions: extra.permissions,
    setModel: extra.setModel,
    oauth: extra.oauth,
    apiKey: extra.apiKey,
    acp: extra.acp,
  };
}

export const ACP_PROVIDER_REGISTRY: readonly ProviderDefinition[] = [
  {
    id: "claude",
    label: "Claude Code",
    blurb:
      "Claude Code on your own machine. Connect pairs a local daemon, or you paste a token from the Claude CLI.",
    adapter: "claude-agent-acp",
    packageName: "@agentclientprotocol/claude-agent-acp",
    license: "Apache-2.0",
    harness: "claude-acp",
    protocol: "acp",
    spawn: ACP_LANES["claude-acp"].spec.spawn,
    docsUrl: "https://agentclientprotocol.com",
    oauth: true,
    subscription: "claude-subscription",
    credentialEnv: [],
  },
  {
    id: "codex",
    label: "Codex",
    blurb:
      "Codex via your ChatGPT plan (Sign in with ChatGPT). The access token is encrypted per user and attached at egress.",
    adapter: "codex-acp",
    packageName: "@agentclientprotocol/codex-acp",
    license: "Apache-2.0",
    harness: "codex-acp",
    protocol: "acp",
    spawn: ACP_LANES["codex-acp"].spec.spawn,
    docsUrl: "https://agentclientprotocol.com",
    oauth: true,
    subscription: "codex-subscription",
    credentialEnv: [],
  },
  {
    id: "gemini",
    label: "Gemini (Antigravity)",
    blurb:
      "Google Antigravity / Cloud Code Assist via the agy ACP agent. Connect with Google OAuth, or paste a Gemini API key for gemini --acp.",
    adapter: "gemini",
    packageName: "@google/gemini-cli",
    license: "Apache-2.0",
    harness: "antigravity-subscription",
    protocol: "acp",
    spawn: ["agy", "--no-interactive"],
    docsUrl: "https://antigravity.google",
    oauth: true,
    subscription: null,
    credentialEnv: [],
  },
  {
    id: "grok",
    label: "Grok",
    blurb:
      "Grok via the pinned CLI. Connect with your xAI account, or paste an API key. Egress attaches credentials; the sandbox only sees a placeholder.",
    adapter: "grok",
    packageName: "@xai-official/grok",
    license: "see package",
    harness: "grok",
    protocol: "cli",
    spawn: ["grok", "--single"],
    docsUrl: "https://docs.x.ai",
    oauth: true,
    subscription: null,
    credentialEnv: [],
  },
  {
    id: "cursor",
    label: "Cursor",
    blurb:
      "Cursor Agent (`cursor-agent` ACP). Connect with your Cursor account, or use a deployment API key. Tokens stay on the Worker at egress.",
    adapter: "cursor-agent",
    packageName: "cursor-agent",
    license: "see package",
    harness: "cursor-subscription",
    protocol: "acp",
    spawn: ["cursor-agent", "--force", "acp"],
    docsUrl: "https://docs.cursor.com",
    oauth: true,
    subscription: "cursor-subscription",
    credentialEnv: [],
  },
  {
    id: "openai", label: "OpenAI API",
    blurb: "Connect your own API key. It is encrypted for you and attached at egress.",
    adapter: "codex-acp", packageName: "@agentclientprotocol/codex-acp", license: "see package",
    harness: "codex-acp", protocol: "acp", spawn: ACP_LANES["codex-acp"].spec.spawn,
    defaultModel: "openai/gpt-5.3-codex", docsUrl: "https://platform.openai.com/api-keys", oauth: false, subscription: null, credentialEnv: [],
  },
  {
    id: "anthropic", label: "Anthropic API",
    blurb: "Connect your own API key. It is encrypted for you and attached at egress.",
    adapter: "claude-acp", packageName: "@agentclientprotocol/claude-agent-acp", license: "see package",
    harness: "claude-acp", protocol: "acp", spawn: ACP_LANES["claude-acp"].spec.spawn,
    defaultModel: "anthropic/claude-sonnet-4-6", docsUrl: "https://console.anthropic.com/settings/keys", oauth: false, subscription: null, credentialEnv: [],
  },
  {
    id: "openrouter", label: "OpenRouter",
    blurb: "Connect your own API key. It is encrypted for you and attached at egress.",
    adapter: "opencode-acp", packageName: "opencode-ai", license: "see package",
    harness: "opencode-acp", protocol: "acp", spawn: ACP_LANES["opencode-acp"].spec.spawn,
    defaultModel: "openrouter/anthropic/claude-sonnet-4.6", docsUrl: "https://openrouter.ai/keys", oauth: false, subscription: null, credentialEnv: [],
  },
  {
    id: "groq", label: "Groq",
    blurb: "Connect your own API key. It is encrypted for you and attached at egress.",
    adapter: "opencode-acp", packageName: "opencode-ai", license: "see package",
    harness: "opencode-acp", protocol: "acp", spawn: ACP_LANES["opencode-acp"].spec.spawn,
    defaultModel: "groq/llama-3.3-70b-versatile", docsUrl: "https://console.groq.com/keys", oauth: false, subscription: null, credentialEnv: [],
  },
  {
    id: "copilot", label: "GitHub Copilot",
    blurb: "Paste a Copilot API access token. Browser sign-in is planned.",
    adapter: "opencode-acp", packageName: "opencode-ai", license: "see package",
    harness: "opencode-acp", protocol: "acp", spawn: ACP_LANES["opencode-acp"].spec.spawn,
    defaultModel: "github-copilot/gpt-4.1", docsUrl: "https://docs.github.com/en/copilot", oauth: false, subscription: null, credentialEnv: [],
  },
  {
    id: "kimi", label: "Kimi Code",
    blurb: "Use your Kimi membership. Paste a Kimi Code Console key; runs draw on your plan quota and egress attaches the key.",
    adapter: "opencode-acp", packageName: "opencode-ai", license: "see package",
    harness: "opencode-acp", protocol: "acp", spawn: ACP_LANES["opencode-acp"].spec.spawn,
    defaultModel: "kimi-code/k3.1-pro", docsUrl: "https://www.kimi.com/code/console", oauth: false, subscription: null, credentialEnv: [],
  },
  {
    id: "meta", label: "Meta Muse",
    blurb: "Muse Spark through your Meta Model API account. Paste a Model API key; it is encrypted for you and attached at egress.",
    adapter: "opencode-acp", packageName: "opencode-ai", license: "see package",
    harness: "opencode-acp", protocol: "acp", spawn: ACP_LANES["opencode-acp"].spec.spawn,
    defaultModel: "meta/muse-spark-1.3", docsUrl: "https://dev.meta.ai/docs/quickstart", oauth: false, subscription: null, credentialEnv: [],
  },
  {
    id: "deepseek", label: "DeepSeek",
    blurb: "DeepSeek platform key. OpenCode talks to api.deepseek.com; egress attaches the key and the sandbox only sees a placeholder.",
    adapter: "opencode-acp", packageName: "opencode-ai", license: "see package",
    harness: "opencode-acp", protocol: "acp", spawn: ACP_LANES["opencode-acp"].spec.spawn,
    defaultModel: "deepseek/deepseek-flash", docsUrl: "https://platform.deepseek.com/api_keys", oauth: false, subscription: null, credentialEnv: [],
  },
  {
    id: "zai", label: "Z.ai (GLM)",
    blurb: "Z.ai platform key for the GLM models. Paste it here; the Worker attaches it at egress on api.z.ai.",
    adapter: "opencode-acp", packageName: "opencode-ai", license: "see package",
    harness: "opencode-acp", protocol: "acp", spawn: ACP_LANES["opencode-acp"].spec.spawn,
    defaultModel: "zai/glm-5.3", docsUrl: "https://z.ai/manage-apikey/apikey-list", oauth: false, subscription: null, credentialEnv: [],
  },
  {
    id: "minimax", label: "MiniMax",
    blurb: "MiniMax platform key for the M-series models, attached at egress. A pay-as-you-go API key is what this lane expects.",
    adapter: "opencode-acp", packageName: "opencode-ai", license: "see package",
    harness: "opencode-acp", protocol: "acp", spawn: ACP_LANES["opencode-acp"].spec.spawn,
    defaultModel: "minimax/MiniMax-M3", docsUrl: "https://platform.minimax.io/docs/api-reference/api-overview", oauth: false, subscription: null, credentialEnv: [],
  },
  {
    id: "qwen", label: "Qwen (Model Studio)",
    blurb: "Alibaba Model Studio key, international DashScope OpenAI-compatible endpoint. Qwen coder models run through OpenCode ACP.",
    adapter: "opencode-acp", packageName: "opencode-ai", license: "see package",
    harness: "opencode-acp", protocol: "acp", spawn: ACP_LANES["opencode-acp"].spec.spawn,
    defaultModel: "qwen/qwen3-coder-plus", docsUrl: "https://www.alibabacloud.com/help/en/model-studio/get-api-key", oauth: false, subscription: null, credentialEnv: [],
  },
  {
    id: "mistral", label: "Mistral",
    blurb: "Mistral La Plateforme key. Devstral and Mistral models run through OpenCode ACP; the key stays on the Worker.",
    adapter: "opencode-acp", packageName: "opencode-ai", license: "see package",
    harness: "opencode-acp", protocol: "acp", spawn: ACP_LANES["opencode-acp"].spec.spawn,
    defaultModel: "mistral/devstral-medium-latest", docsUrl: "https://console.mistral.ai/api-keys", oauth: false, subscription: null, credentialEnv: [],
  },
];

const BY_ID = new Map(ACP_PROVIDER_REGISTRY.map((provider) => [provider.id, provider]));

export function acpProvider(id: string): ProviderDefinition {
  if (!isAcpProviderId(id)) {
    throw new ProviderFlowError(`Unknown provider ${JSON.stringify(id)}.`, 404);
  }
  const provider = BY_ID.get(id);
  if (provider === undefined) {
    throw new ProviderFlowError(`Unknown provider ${JSON.stringify(id)}.`, 404);
  }
  return provider;
}

export function acpAdapterPlan(id: AcpProviderId): {
  providerId: AcpProviderId;
  harness: AgentHarnessName;
  model: string;
  spawn: readonly string[];
} {
  const provider = acpProvider(id);
  if (provider.protocol !== "acp") {
    throw new ProviderFlowError(
      `${provider.label} does not speak ACP in this image. Runs use the ${provider.harness} harness.`,
      400,
    );
  }
  return {
    providerId: id,
    harness: provider.harness,
    model: provider.defaultModel ?? HARNESS_DEFAULT_MODELS[provider.harness] as string,
    spawn: provider.spawn,
  };
}

export interface SignInContext {
  mode: "oauth" | "setup-token";
  origin: string;
  now: number;
}

export interface SignInSession {
  ok: boolean;
  pending: boolean;
  message: string;
  userCode?: string;
  verificationUri?: string;
  signInKind?: AcpSignInKind;
  oauthState?: string;
  operatorSteps?: string[];
  expiresAt?: number;
}

export interface SignInVerdict {
  ok: boolean;
  reason?: "rejected" | "unreachable";
  pending?: boolean;
  message: string;
  operatorSteps?: string[];
}

export interface ProviderDeps {
  fetchImpl?: typeof fetch;
  now?: () => number;
  origin?: string;
  beginOauth?: (
    env: Env,
    provider: ProviderDefinition,
    org: string,
    ctx: SignInContext,
  ) => Promise<SignInSession>;
  completeOauth?: (
    env: Env,
    provider: ProviderDefinition,
    org: string,
    callbackUrl: string | null,
    credential?: string | null,
    canStore?: () => Promise<boolean>,
  ) => Promise<SignInVerdict>;
  /** Pasted API key or Claude setup-token. Never written into the connection record. */
  credential?: string;
  inspectOauth?: (env: Env, provider: ProviderDefinition, org: string) => Promise<SignInVerdict>;
}

function nowMs(deps: ProviderDeps): number {
  return deps.now?.() ?? Date.now();
}

function kvOf(env: Env): KVNamespace | null {
  return env.AGENT_TOKENS ?? null;
}

function recordKey(org: string, id: AcpProviderId): string {
  return `${RECORD_PREFIX}${encodeURIComponent(org)}:${id}`;
}

function defaultKey(org: string): string {
  return `${DEFAULT_PREFIX}${encodeURIComponent(org)}`;
}

async function readRecord(
  env: Env,
  org: string,
  id: AcpProviderId,
): Promise<StoredConnection | null> {
  const kv = kvOf(env);
  if (kv === null) return null;
  let raw: string | null;
  try {
    raw = await kv.get(recordKey(org, id), { type: "text" });
  } catch {
    throw new ProviderFlowError("Provider connection store is unreachable.", 503);
  }
  return parseRecord(raw);
}

function parseRecord(raw: string | null | undefined): StoredConnection | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredConnection;
    if (parsed.phase !== "disconnected" && parsed.phase !== "waiting" && parsed.phase !== "connected" && parsed.phase !== "failed") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Every stored connection of one person and their default provider, from one KV read. Single reads
 * wait for each other: a Worker request may hold only six open connections.
 */
async function readStoredConnections(
  env: Env,
  org: string,
): Promise<{ record: (id: AcpProviderId) => StoredConnection | null; defaultId: AcpProviderId | null }> {
  const kv = kvOf(env);
  if (kv === null) return { record: () => null, defaultId: null };
  let values: Map<string, string | null>;
  try {
    values = await kv.get([...ACP_PROVIDER_REGISTRY.map(({ id }) => recordKey(org, id)), defaultKey(org)], { type: "text" });
  } catch {
    throw new ProviderFlowError("Provider connection store is unreachable.", 503);
  }
  return {
    record: (id) => parseRecord(values.get(recordKey(org, id))),
    defaultId: parseDefault(values.get(defaultKey(org))),
  };
}

function parseDefault(raw: string | null | undefined): AcpProviderId | null {
  return raw && isAcpProviderId(raw) ? raw : null;
}

async function writeRecord(
  env: Env,
  org: string,
  id: AcpProviderId,
  record: StoredConnection,
): Promise<void> {
  const kv = kvOf(env);
  if (kv === null) {
    throw new ProviderFlowError("Provider connection store is not configured.", 503);
  }
  try {
    await kv.put(recordKey(org, id), JSON.stringify(record));
  } catch {
    throw new ProviderFlowError("Provider connection store is unreachable.", 503);
  }
  if (record.phase === "connected") {
    const defaultId = await readDefault(env, org);
    const current = defaultId === null ? null : await readRecord(env, org, defaultId);
    if (current?.phase !== "connected") await writeDefault(env, org, id);
  }
}

async function deleteRecord(env: Env, org: string, id: AcpProviderId): Promise<void> {
  const kv = kvOf(env);
  if (kv === null) return;
  try {
    await kv.delete(recordKey(org, id));
  } catch {
    throw new ProviderFlowError("Provider connection store is unreachable.", 503);
  }
}

async function readDefault(env: Env, org: string): Promise<AcpProviderId | null> {
  const kv = kvOf(env);
  if (kv === null) return null;
  let raw: string | null;
  try {
    raw = await kv.get(defaultKey(org), { type: "text" });
  } catch {
    throw new ProviderFlowError("Provider connection store is unreachable.", 503);
  }
  return parseDefault(raw);
}

export function providerLaneAllowed(env: Env, id: AcpProviderId, mode: string | null = "oauth"): boolean {
  if (mode !== "oauth" && mode !== "setup-token") return true;
  const laneFlag = id === "claude" ? flag(env, "SHIBA_CLAUDE_SUBSCRIPTION")
    : id === "codex" ? flag(env, "SHIBA_CODEX_SUBSCRIPTION")
    : id === "gemini" ? flag(env, "SHIBA_ANTIGRAVITY_SUBSCRIPTION")
    : id === "cursor" ? flag(env, "SHIBA_CURSOR_SUBSCRIPTION") : undefined;
  return laneFlag !== "0";
}

function assertProviderLane(env: Env, id: AcpProviderId, mode: string | null): void {
  if (!providerLaneAllowed(env, id, mode)) {
    throw new ProviderFlowError("This provider sign-in is disabled by the deployment administrator.", 403);
  }
}

export async function connectedDefaultForUser(env: Env, userId: string): Promise<AcpProviderCard | null> {
  if (!userId.trim()) return null;
  const snapshot = await readProviderSnapshot(env, userId);
  const connected = snapshot.providers.filter((card) => card.connection.phase === "connected"
    && card.connection.signInKind !== "claude-daemon"
    && providerLaneAllowed(env, card.id, card.connection.authMode));
  const defaultCard = connected.find((card) => card.id === snapshot.defaultProviderId);
  if (defaultCard) return defaultCard;
  const latestId = await mostRecentConnectedProvider(env, userId, connected.map((card) => card.id));
  return connected.find((card) => card.id === latestId) ?? null;
}

async function writeDefault(env: Env, org: string, id: AcpProviderId | null): Promise<void> {
  const kv = kvOf(env);
  if (kv === null) {
    throw new ProviderFlowError("Provider connection store is not configured.", 503);
  }
  try {
    if (id === null) await kv.delete(defaultKey(org));
    else await kv.put(defaultKey(org), id);
  } catch {
    throw new ProviderFlowError("Provider connection store is unreachable.", 503);
  }
}

async function mostRecentConnectedProvider(
  env: Env,
  org: string,
  ids: readonly AcpProviderId[] = ACP_PROVIDER_REGISTRY.map((provider) => provider.id),
): Promise<AcpProviderId | null> {
  const records = await Promise.all(ids.map(async (id) => ({ id, record: await readRecord(env, org, id) })));
  return records
    .flatMap(({ id, record }) => record?.phase === "connected" && providerLaneAllowed(env, id, record.authMode)
      ? [{ id, updatedAt: record.updatedAt }] : [])
    .sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id ?? null;
}

function expiredSignIn(record: StoredConnection, now: number): boolean {
  return record.phase === "waiting" && record.expiresAt !== undefined && record.expiresAt <= now;
}

async function clearExpiredSignIn(
  env: Env,
  org: string,
  id: AcpProviderId,
  expected: StoredConnection,
  now: number,
): Promise<StoredConnection | null> {
  const fresh = await readRecord(env, org, id);
  if (fresh === null || fresh.phase !== "waiting" || fresh.updatedAt !== expected.updatedAt) return fresh;
  const record: StoredConnection = {
    phase: "disconnected",
    authMode: null,
    message: SIGN_IN_TIMEOUT_MESSAGE,
    updatedAt: now,
  };
  await writeRecord(env, org, id, record);
  return record;
}

function presentCredential(env: Env, names: readonly string[]): string | null {
  const record = env as unknown as Record<string, unknown>;
  for (const name of names) {
    const value = record[name];
    if (typeof value === "string" && value.trim() !== "") return name;
  }
  return null;
}

const STALE_FAILURE = /AI_GATEWAY_TOKEN|SHIBA_CLAUDE_SUBSCRIPTION|CLAUDE_SUBSCRIPTION_TOKEN|No credential is provisioned|not enabled/;

function credentialsPresentForProvider(env: Env, provider: ProviderDefinition): boolean {
  if (presentCredential(env, provider.credentialEnv) !== null) return true;
  const pasteKind = pasteProviderKind(provider.id);
  return pasteKind !== null;
}

function shouldReprobeStaleFailure(env: Env, provider: ProviderDefinition, record: StoredConnection): boolean {
  if (record.phase !== "failed" || record.credentialCheckFailure) return false;
  if (STALE_FAILURE.test(record.message ?? "")) return true;
  if (credentialsPresentForProvider(env, provider)) return true;
  const deployedAt = env.CF_VERSION_METADATA?.timestamp ? Date.parse(env.CF_VERSION_METADATA.timestamp) : NaN;
  if (Number.isFinite(deployedAt) && record.updatedAt !== undefined && record.updatedAt < deployedAt) return true;
  return false;
}

async function maybeRefreshStaleFailure(
  env: Env,
  org: string,
  provider: ProviderDefinition,
  record: StoredConnection | null,
  deps: ProviderDeps,
): Promise<StoredConnection | null> {
  if (record === null || !shouldReprobeStaleFailure(env, provider, record)) return record;
  await deleteRecord(env, org, provider.id);
  if (record.phase === "failed" && credentialsPresentForProvider(env, provider)) {
    const name = presentCredential(env, provider.credentialEnv);
    if (name) {
      const now = nowMs(deps);
      await writeRecord(env, org, provider.id, {
        phase: "connected",
        authMode: "api-key",
        message: `Using ${name} after a stale failure was cleared.`,
        updatedAt: now,
      });
      return readRecord(env, org, provider.id);
    }
  }
  return readRecord(env, org, provider.id);
}

function publicConnection(record: StoredConnection | null, now: number): AcpProviderConnection {
  if (record === null) return DISCONNECTED;
  const retired =
    record.verificationUri !== undefined && RETIRED_SIGN_IN_URIS.has(record.verificationUri);
  const expired = expiredSignIn(record, now);
  if (expired) return { ...DISCONNECTED, message: SIGN_IN_TIMEOUT_MESSAGE };
  if (record.phase === "failed" && STALE_FAILURE.test(record.message ?? "")) {
    return DISCONNECTED;
  }
  if (retired) {
    return {
      phase: "failed",
      authMode: record.authMode,
      message:
        "That sign-in code was generated on this page and was never sent to ChatGPT or Claude. Start sign-in again.",
      userCode: null,
      verificationUri: null,
      expiresAt: null,
      testedAt: record.testedAt ?? null,
      testOk: record.testOk ?? null,
      signInKind: null,
      operatorSteps: ["Choose Connect with sign-in. The card shows the real address and the exact steps."],
    };
  }
  return {
    phase: record.phase,
    authMode: record.authMode,
    message: record.message ?? null,
    userCode: record.signInKind === "chatgpt-device" ? (record.userCode ?? null) : null,
    verificationUri: record.verificationUri ?? null,
    expiresAt: record.expiresAt ?? null,
    testedAt: record.testedAt ?? null,
    testOk: record.testOk ?? null,
    signInKind: record.signInKind ?? null,
    oauthState:
      record.phase !== "waiting" ? null : (record.oauthState ?? null),
    operatorSteps: record.operatorSteps ?? [],
  };
}

/** Pending OAuth state for loopback dev polling — only while waiting. */
export async function waitingProviderOauthState(
  env: Env,
  org: string,
  id: AcpProviderId,
): Promise<string | null> {
  const record = await readRecord(env, org, id);
  if (record === null || record.phase !== "waiting") return null;
  const state = record.oauthState?.trim() ?? "";
  return state === "" ? null : state;
}

export function effectiveHarness(provider: ProviderDefinition, record: StoredConnection | null): AgentHarnessName {
  if (provider.id === "gemini" && record?.authMode === "api-key") {
    return "gemini-acp";
  }
  if (provider.id === "claude" && record?.authMode === "oauth" && record.signInKind !== "claude-daemon") return "claude-subscription";
  if (provider.id === "codex" && record?.authMode === "oauth") return "codex-subscription";
  return provider.harness;
}

function effectiveSpawn(provider: ProviderDefinition, harness: AgentHarnessName): string[] {
  if (harness === "gemini-acp") {
    return [...ACP_LANES["gemini-acp"].spec.spawn];
  }
  return [...provider.spawn];
}

function toCard(
  provider: ProviderDefinition,
  record: StoredConnection | null,
  defaultId: AcpProviderId | null,
  now: number,
): AcpProviderCard {
  const harness = effectiveHarness(provider, record);
  return {
    id: provider.id,
    label: provider.label,
    blurb: provider.blurb,
    adapter: provider.adapter,
    packageName: provider.packageName,
    license: provider.license,
    harness,
    protocol: provider.protocol,
    spawn: effectiveSpawn(provider, harness),
    defaultModel: provider.defaultModel ?? HARNESS_DEFAULT_MODELS[harness] as string,
    docsUrl: provider.docsUrl,
    capabilities: capabilities(harness, {
      oauth: provider.oauth,
      apiKey: true,
      acp: provider.protocol === "acp",
      permissions: provider.protocol === "acp",
      setModel: provider.protocol === "acp",
    }),
    credentialEnv: [...provider.credentialEnv],
    connection: publicConnection(record, now),
    isDefault: defaultId === provider.id,
  };
}

export async function readProviderSnapshot(
  env: Env,
  org: string,
  deps: ProviderDeps = {},
): Promise<AcpProvidersSnapshot> {
  const now = nowMs(deps);
  const stored = await readStoredConnections(env, org);
  let changed = false;
  const records = await Promise.all(
    ACP_PROVIDER_REGISTRY.map(async (provider) => {
      const saved = stored.record(provider.id);
      let record = await maybeRefreshStaleFailure(env, org, provider, saved, deps);
      if (record !== null && expiredSignIn(record, now)) {
        record = await clearExpiredSignIn(env, org, provider.id, record, now);
      }
      if (record !== saved) changed = true;
      return { provider, record };
    }),
  );
  // A repaired connection can become the default.
  const defaultId = changed ? await readDefault(env, org) : stored.defaultId;
  const providers = records.map(({ provider, record }) =>
    toCard(provider, providerLaneAllowed(env, provider.id, record?.authMode ?? "oauth") ? record : null, defaultId, now));
  return { org, defaultProviderId: defaultId, providers };
}

export async function resetProvider(
  env: Env,
  org: string,
  id: string,
  deps: ProviderDeps = {},
): Promise<AcpProvidersSnapshot> {
  const provider = acpProvider(id);
  const record = await readRecord(env, org, provider.id);
  assertProviderLane(env, provider.id, record?.authMode ?? "oauth");
  await deleteRecord(env, org, provider.id);
  const currentDefault = await readDefault(env, org);
  if (currentDefault === provider.id) await writeDefault(env, org, await mostRecentConnectedProvider(env, org));
  return readProviderSnapshot(env, org, deps);
}

function storedFromSession(session: SignInSession, now: number): StoredConnection {
  return {
    phase: session.pending ? "waiting" : session.ok ? "connected" : "failed",
    authMode: "oauth",
    message: session.message,
    ...(session.userCode ? { userCode: session.userCode } : {}),
    ...(session.verificationUri ? { verificationUri: session.verificationUri } : {}),
    ...(session.signInKind ? { signInKind: session.signInKind } : {}),
    ...(session.oauthState ? { oauthState: session.oauthState } : {}),
    ...(session.operatorSteps ? { operatorSteps: session.operatorSteps } : {}),
    ...(session.pending ? { expiresAt: session.expiresAt ?? now + DEVICE_TTL_MS } : {}),
    updatedAt: now,
  };
}

export async function connectProvider(
  env: Env,
  org: string,
  id: string,
  mode: unknown,
  deps: ProviderDeps = {},
): Promise<AcpProvidersSnapshot> {
  const provider = acpProvider(id);
  const now = nowMs(deps);
  assertProviderLane(env, provider.id, typeof mode === "string" ? mode : null);
  if (mode === "oauth" || mode === "setup-token") {
    if (mode === "oauth" && !provider.oauth) {
      throw new InputError(
        `${provider.label} has no sign-in flow. Connect with the API credential instead.`,
      );
    }
    if (mode === "setup-token" && provider.id !== "claude") {
      throw new InputError(`${provider.label} has no setup-token lane.`);
    }
    const begin = deps.beginOauth;
    if (begin === undefined) {
      throw new ProviderFlowError("Sign-in is not configured.", 500);
    }
    const session = await begin(env, provider, org, {
      mode,
      origin: deps.origin ?? "",
      now,
    });
    await writeRecord(env, org, provider.id, storedFromSession(session, now));
    return readProviderSnapshot(env, org, deps);
  }
  if (mode === "api-key") {
    const pasteKind = pasteProviderKind(provider.id);
    const pasted = typeof deps.credential === "string" ? deps.credential : "";
    if (pasteKind && pasted.trim() !== "") {
      try {
        const secret = assertPastableSecret(pasted);
        if (pasteKind === "anthropic-api") {
          await writeRecord(env, org, provider.id, {
            phase: "waiting", authMode: "api-key", message: "Checking the Anthropic API key.", updatedAt: now,
          });
          const checked = await checkAnthropicCredential(env, secret, "api-key", deps.fetchImpl);
          const current = await readRecord(env, org, provider.id);
          if (current === null || current.phase !== "waiting" || current.updatedAt !== now) {
            return readProviderSnapshot(env, org, deps);
          }
          if (!checked.ok) {
            await writeRecord(env, org, provider.id, {
              phase: "failed", authMode: "api-key", message: checked.message,
              credentialCheckFailure: checked.reason, updatedAt: now,
            });
            return readProviderSnapshot(env, org, deps);
          }
        }
        await putUserProviderSecret(env, org, pasteKind, secret);
      } catch (error) {
        const message = error instanceof Error ? error.message : "The key could not be stored.";
        const status = message.includes("not ready") ? 503 : 400;
        throw new ProviderFlowError(message, status);
      }
      await writeRecord(env, org, provider.id, {
        phase: "connected",
        authMode: "api-key",
        message: `${provider.label} key stored for this user. Egress sends it to the provider. The sandbox only sees a placeholder.`,
        updatedAt: now,
      });
      return readProviderSnapshot(env, org, deps);
    }
    if (pasteKind && pasted.trim() === "") {
      const existing = await readUserProviderSecret(env, org, pasteKind);
      if (existing) {
        await writeRecord(env, org, provider.id, {
          phase: "connected",
          authMode: "api-key",
          message: `${provider.label} key is already stored for this user. Egress sends it to the provider.`,
          updatedAt: now,
        });
        return readProviderSnapshot(env, org, deps);
      }
    }
    const name = presentCredential(env, provider.credentialEnv);
    if (name === null) {
      return readProviderSnapshot(env, org, deps);
    }
    await writeRecord(env, org, provider.id, {
      phase: "connected",
      authMode: "api-key",
      message: `Using ${name}. The sandbox adapter receives a dummy key; egress attaches this credential for the ${provider.harness} harness.`,
      updatedAt: now,
    });
    return readProviderSnapshot(env, org, deps);
  }
  throw new InputError('mode must be "oauth", "setup-token", or "api-key".');
}

export async function verifyProvider(
  env: Env,
  org: string,
  id: string,
  callbackUrl: unknown,
  deps: ProviderDeps = {},
): Promise<AcpProvidersSnapshot> {
  const provider = acpProvider(id);
  const now = nowMs(deps);
  const record = await readRecord(env, org, provider.id);
  assertProviderLane(env, provider.id, record?.authMode ?? "oauth");
  if (record === null || record.phase !== "waiting") {
    throw new ProviderFlowError("There is no sign-in in progress for this provider.", 409);
  }
  if (expiredSignIn(record, now)) {
    await clearExpiredSignIn(env, org, provider.id, record, now);
    return readProviderSnapshot(env, org, deps);
  }
  const complete = deps.completeOauth;
  if (complete === undefined) {
    throw new ProviderFlowError("Sign-in confirmation is not configured.", 500);
  }
  const pasted = typeof callbackUrl === "string" && callbackUrl.trim() !== "" ? callbackUrl.trim() : null;
  const credential = typeof deps.credential === "string" && deps.credential.trim() !== "" ? deps.credential : null;
  const canStore = async () => {
    const current = await readRecord(env, org, provider.id);
    return current !== null && current.phase === "waiting" && current.updatedAt === record.updatedAt;
  };
  const verdict = await complete(env, provider, org, pasted, credential, canStore);
  const fresh = await readRecord(env, org, provider.id);
  if (fresh === null || fresh.phase !== "waiting" || fresh.updatedAt !== record.updatedAt) {
    return readProviderSnapshot(env, org, deps);
  }
  if (verdict.pending) {
    await writeRecord(env, org, provider.id, {
      ...fresh,
      phase: "waiting",
      message: verdict.message,
      ...(verdict.operatorSteps ? { operatorSteps: verdict.operatorSteps } : {}),
      updatedAt: now,
    });
    return readProviderSnapshot(env, org, deps);
  }
  await writeRecord(env, org, provider.id, {
    phase: verdict.ok ? "connected" : "failed",
    authMode: "oauth",
    message: verdict.message,
    ...(fresh.signInKind ? { signInKind: fresh.signInKind } : {}),
    ...(verdict.operatorSteps ? { operatorSteps: verdict.operatorSteps } : {}),
    updatedAt: now,
  });
  return readProviderSnapshot(env, org, deps);
}

export async function testProvider(
  env: Env,
  org: string,
  id: string,
  deps: ProviderDeps = {},
): Promise<AcpProvidersSnapshot> {
  const provider = acpProvider(id);
  const now = nowMs(deps);
  const record = await readRecord(env, org, provider.id);
  assertProviderLane(env, provider.id, record?.authMode ?? "oauth");
  if (record === null || record.phase !== "connected") {
    throw new ProviderFlowError("Connect the provider before testing it.", 409);
  }
  let ok = false;
  let credentialCheckFailure: "rejected" | "unreachable" | undefined;
  let message = record.message ?? "Test failed.";
  let operatorSteps = record.operatorSteps;
  if (record.authMode === "api-key") {
    const pasteKind = pasteProviderKind(provider.id);
    if (pasteKind) {
      const saved = await readUserProviderSecret(env, org, pasteKind);
      ok = saved !== null;
      message = ok
        ? "Saved key is stored for this user. Egress attaches it. The sandbox only sees a placeholder."
        : "No saved key for this user.";
      if (saved && pasteKind === "anthropic-api") {
        const checked = await checkAnthropicCredential(env, saved, "api-key", deps.fetchImpl);
        ok = checked.ok;
        credentialCheckFailure = checked.ok ? undefined : checked.reason;
        message = checked.ok ? "Anthropic accepted your saved API key." : checked.message;
      }
      operatorSteps = ok ? undefined : gatewayOperatorSteps(provider.label);
    } else {
      const name = presentCredential(env, provider.credentialEnv);
      ok = name !== null;
      if (ok) {
        message = `Credential ${name} is still present.`;
        operatorSteps = undefined;
      } else {
        operatorSteps = gatewayOperatorSteps(provider.label);
        message = operatorSteps[0] ?? "Credential missing.";
      }
    }
  } else if (deps.inspectOauth !== undefined) {
    const verdict = await deps.inspectOauth(env, provider, org);
    ok = verdict.ok;
    credentialCheckFailure = verdict.reason;
    message = verdict.message;
    operatorSteps = verdict.operatorSteps;
  }
  const fresh = await readRecord(env, org, provider.id);
  if (fresh === null || fresh.phase !== "connected" || fresh.updatedAt !== record.updatedAt) {
    return readProviderSnapshot(env, org, deps);
  }
  await writeRecord(env, org, provider.id, {
    ...fresh,
    phase: credentialCheckFailure === "rejected" ? "failed" : fresh.phase,
    credentialCheckFailure,
    message,
    ...(operatorSteps ? { operatorSteps } : { operatorSteps: undefined }),
    testedAt: now,
    testOk: ok,
    updatedAt: now,
  });
  return readProviderSnapshot(env, org, deps);
}

export async function disconnectProvider(
  env: Env,
  org: string,
  id: string,
  deps: ProviderDeps = {},
): Promise<AcpProvidersSnapshot> {
  const provider = acpProvider(id);
  const pasteKind = pasteProviderKind(provider.id);
  if (pasteKind) await deleteUserProviderSecret(env, org, pasteKind);
  if (provider.id === "claude") await deleteUserProviderSecret(env, org, "claude-setup");
  if (provider.id === "codex" && env.ChatGptAuth && modelCredentialKeyConfigured(env)) {
    await chatGptAuthStub(env, org).fetch("https://chatgpt-auth.internal/logout", { method: "DELETE" });
  }
  if (userProviderOAuthReady(env)) {
    const oauth =
      provider.id === "gemini"
        ? "antigravity"
        : provider.id === "grok"
          ? "xai"
          : provider.id === "cursor"
            ? "cursor"
            : null;
    if (oauth !== null) {
      await userProviderOAuthStub(env, org).fetch(`https://user-provider-oauth.internal/logout?provider=${oauth}`, {
        method: "DELETE",
      });
    }
  }
  await deleteRecord(env, org, provider.id);
  if ((await readDefault(env, org)) === provider.id) {
    await writeDefault(env, org, await mostRecentConnectedProvider(env, org));
  }
  return readProviderSnapshot(env, org, deps);
}

export async function setDefaultProvider(
  env: Env,
  org: string,
  id: string,
  deps: ProviderDeps = {},
): Promise<AcpProvidersSnapshot> {
  const provider = acpProvider(id);
  const record = await readRecord(env, org, provider.id);
  assertProviderLane(env, provider.id, record?.authMode ?? "oauth");
  if (record === null || record.phase !== "connected") {
    throw new ProviderFlowError("Only a connected provider can be your default.", 409);
  }
  await writeDefault(env, org, provider.id);
  return readProviderSnapshot(env, org, deps);
}

export type { ProviderDefinition };
