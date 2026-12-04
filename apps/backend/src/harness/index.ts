/** Harness registry (PLAN.md T22). Selection is by name, default OpenCode. */

import { customEndpointWireModel } from "@shiba/shared";
import { flag } from "../config/flags.js";
import type { Env } from "../env.js";
import type { CodingTaskInput } from "../opencode-input.js";
import { modelCredentialKeyConfigured } from "../subscription-credentials.js";
import { userProviderOAuthReady } from "../user-provider-oauth-store.js";
import { AcpHarness, type AcpHarnessName, type AcpLane, type NonAcpHarnessName } from "./acp.js";
import { AcpRegistryHarness, acpRegistryEnabled } from "./acp-registry.js";
import { antigravityHarness } from "./antigravity.js";
import { builtinHarness } from "./builtin.js";
import { antigravitySubscriptionHarness } from "./antigravity-subscription.js";
import { claudeCodeHarness } from "./claude-code.js";
import { claudeLoginHarness } from "./claude-login.js";
import { claudeSubscriptionHarness } from "./claude-subscription.js";
import { codexHarness } from "./codex.js";
import { CODEX_DEVICE_AUTH_HOSTS, usesCodexDeviceAuth } from "./codex-device-auth.js";
import { codexSubscriptionHarness } from "./codex-subscription.js";
import { cursorHarness } from "./cursor.js";
import { cursorSubscriptionHarness } from "./cursor-subscription.js";
import { grokHarness } from "./grok.js";
import {
  buildOpencodeConfig,
  customEndpointEgressOverrides,
  OPENCODE_PROVIDERS,
  opencodeHarness,
} from "./opencode.js";
import { piHarness } from "./pi.js";
import {
  type AgentHarness,
  type AgentHarnessName,
  GIT_EGRESS_HOSTS,
  type RuntimeName,
} from "./types.js";

/**
 * ACP registry agents (PLAN-V2-NEXT): every ACP-capable CLI the image ships
 * is selectable as a harness, defined ONCE here — the registry entry, the
 * default model, and the model env var below all derive from this table, so
 * a new lane is one entry (plus its Dockerfile install and catalog.ts row).
 * Spawn argv match the ACP registry entries; credentials ride the
 * provider's existing BYOK/worker-secret lane.
 */
export const ACP_LANES = {
  "claude-acp": {
    spec: {
      label: "Claude ACP",
      spawn: ["claude-agent-acp"],
      providers: ["anthropic"],
    },
    mirrorOf: "claude-code",
  },
  "codex-acp": {
    spec: {
      label: "Codex ACP",
      spawn: ["codex-acp"],
      providers: ["openai"],
    },
    mirrorOf: "codex",
  },
  "gemini-acp": {
    spec: {
      label: "Gemini ACP",
      spawn: ["gemini", "--acp"],
      providers: ["google"],
      // gemini-cli reads GEMINI_API_KEY, not the provider's standard env var.
      keyEnv: "GEMINI_API_KEY",
    },
    mirrorOf: "antigravity",
  },
  "opencode-acp": {
    spec: {
      label: "OpenCode ACP",
      spawn: ["opencode", "acp"],
      providers: [...OPENCODE_PROVIDERS, "custom"],
      // OpenCode's ACP modelId grammar is `provider/model[/variant]` — the
      // default strip would drop the provider segment it resolves against.
      // Custom endpoint models shed their connection-id segment too: it is
      // Shiba's routing vocabulary, never the provider's model id.
      modelId: (model) => customEndpointWireModel(model),
      egressOverrides: (input) => customEndpointEgressOverrides(input),
      // `opencode acp` reads the same opencode.json the run lane writes
      // (enabled_providers, dummy apiKey, autoupdate off) via OPENCODE_CONFIG.
      extraConfig: (input, sandboxId) => [
        {
          path: `/workspace/${sandboxId}.opencode.json`,
          contents: JSON.stringify(buildOpencodeConfig(input), null, 2),
        },
      ],
      extraEnv: (_input, configPath) => ({
        ...(configPath ? { OPENCODE_CONFIG: configPath } : {}),
        OPENCODE_DISABLE_AUTOUPDATE: "true",
      }),
    },
    mirrorOf: "opencode",
  },
} satisfies Record<AcpHarnessName, AcpLane>;

/**
 * Derive a per-lane record from ACP_LANES — every registry/model surface
 * below flows through this so a lane added to the table reaches all of
 * them. The loop (vs Object.fromEntries) keeps the union-keyed record
 * honest under strict TS.
 */
function deriveAcpRows<T>(
  pick: (name: AcpHarnessName, lane: AcpLane) => T,
): Record<AcpHarnessName, T> {
  const rows = {} as Record<AcpHarnessName, T>;
  for (const [name, lane] of Object.entries(ACP_LANES) as [AcpHarnessName, AcpLane][]) {
    rows[name] = pick(name, lane);
  }
  return rows;
}

/** The lanes as instantiated harnesses — the table key IS the harness name. */
const ACP_HARNESSES: Record<AcpHarnessName, AgentHarness> = deriveAcpRows(
  (name, lane) => new AcpHarness({ ...lane.spec, name }),
);

const REGISTRY = {
  // The generic registry lane — an env-free sentinel. `resolveHarness`
  // returns an env-bound instance for "acp"; this entry exists so the
  // name/declaration surfaces (HARNESS_NAMES, catalog, capability checks)
  // see it consistently.
  acp: new AcpRegistryHarness(undefined),
  opencode: opencodeHarness,
  "claude-code": claudeCodeHarness,
  "claude-subscription": claudeSubscriptionHarness,
  "claude-login": claudeLoginHarness,
  codex: codexHarness,
  "codex-subscription": codexSubscriptionHarness,
  grok: grokHarness,
  pi: piHarness,
  cursor: cursorHarness,
  antigravity: antigravityHarness,
  "antigravity-subscription": antigravitySubscriptionHarness,
  "cursor-subscription": cursorSubscriptionHarness,
  // API-key lane like opencode — ungated; the container holds only the dummy key.
  builtin: builtinHarness,
  ...ACP_HARNESSES,
} satisfies Record<AgentHarnessName, AgentHarness>;

export const HARNESSES: Record<string, AgentHarness> = REGISTRY;

/** The env surface the subscription gates read. */
type HarnessGateEnv =
  | {
      SHIBA_CLAUDE_SUBSCRIPTION?: string;
      SHIBA_CODEX_SUBSCRIPTION?: string;
      SHIBA_ANTIGRAVITY_SUBSCRIPTION?: string;
      SHIBA_CURSOR_SUBSCRIPTION?: string;
      MODEL_CREDENTIAL_KEY?: string;
      CLAUDE_SUBSCRIPTION_TOKEN?: string;
      CODEX_SUBSCRIPTION_AUTH_JSON?: string;
      CURSOR_SUBSCRIPTION_TOKEN?: string;
      ACP_REGISTRY_ALLOWLIST?: string;
      ACP_REGISTRY_JSON?: string;
    }
  | undefined;

/** Personal subscription lanes are available with storage unless explicitly disabled. */
const HARNESS_GATES: Partial<Record<AgentHarnessName, (env: HarnessGateEnv) => boolean>> = {
  "claude-subscription": (env) =>
    flag(env, "SHIBA_CLAUDE_SUBSCRIPTION") === "1" &&
    (modelCredentialKeyConfigured(env as Env) || Boolean(env?.CLAUDE_SUBSCRIPTION_TOKEN)),
  "codex-subscription": (env) =>
    flag(env, "SHIBA_CODEX_SUBSCRIPTION") !== "0" &&
    (flag(env, "SHIBA_CODEX_SUBSCRIPTION") === "1" || modelCredentialKeyConfigured(env as Env)),
  "antigravity-subscription": (env) =>
    flag(env, "SHIBA_ANTIGRAVITY_SUBSCRIPTION") !== "0" &&
    (flag(env, "SHIBA_ANTIGRAVITY_SUBSCRIPTION") === "1" || userProviderOAuthReady(env as Env)),
  "cursor-subscription": (env) =>
    flag(env, "SHIBA_CURSOR_SUBSCRIPTION") !== "0" &&
    (flag(env, "SHIBA_CURSOR_SUBSCRIPTION") === "1" || userProviderOAuthReady(env as Env)),
  // Registry agents are arbitrary binaries — the lane stays dark until an
  // operator pins a snapshot (ACP_REGISTRY_JSON) AND names allowed ids.
  acp: (env) => acpRegistryEnabled(env),
};

function harnessEnabled(harness: AgentHarness, env: HarnessGateEnv): boolean {
  const gate = HARNESS_GATES[harness.name as AgentHarnessName];
  return gate === undefined || gate(env);
}

function subscriptionFlagName(name: AgentHarnessName): string {
  if (name === "acp") return "ACP_REGISTRY_ALLOWLIST";
  const provider = name
    .replace(/-subscription$/, "")
    .replace(/-/g, "_")
    .toUpperCase();
  return `SHIBA_${provider}_SUBSCRIPTION`;
}

/** Whether a harness sits behind an opt-in flag at all (ignoring whether the flag is set). */
export function harnessIsGated(harness: AgentHarness): boolean {
  return HARNESS_GATES[harness.name as AgentHarnessName] !== undefined;
}

export function resolveHarness(name: string | undefined, env?: HarnessGateEnv): AgentHarness {
  if (name === undefined || name.trim() === "") return opencodeHarness;
  const key = name.trim().toLowerCase();
  // "acp" binds the deployment env now so the resolved registry agent's
  // spawn is pinned when the caller later supplies a codingModel.
  const harness = key === "acp" ? new AcpRegistryHarness(env) : HARNESSES[key];
  if (!harness || !harnessEnabled(harness, env)) {
    const selectable = Object.values(HARNESSES)
      .filter((entry) => harnessEnabled(entry, env))
      .map((entry) => entry.name)
      .join(", ");
    const gateMessage =
      harness !== undefined && harnessIsGated(harness)
        ? key === "acp"
          ? "; it is not enabled (set ACP_REGISTRY_ALLOWLIST, optionally with ACP_REGISTRY_JSON pinned)"
          : `; it is unavailable (configure sign-in storage and ensure ${subscriptionFlagName(harness.name as AgentHarnessName)} is not 0)`
        : "";
    throw new Error(
      `Unknown agent harness ${JSON.stringify(name)}${gateMessage}: expected one of ${selectable}.`,
    );
  }
  // Registered is not runnable: cursor/antigravity have no CLI in the sandbox
  // image (their auth can't hold the dummy-key invariant), so refuse them at
  // selection — before the approval card — rather than failing in-container.
  // T43: the gate reads the harness's declared supportedRuntimes, not a name list.
  if (!harnessRunsOn(harness, "sandbox")) {
    throw new Error(
      `Agent harness ${JSON.stringify(harness.name)} is not runnable in a sandbox: expected one of ${SANDBOX_HARNESS_NAMES.join(", ")}.`,
    );
  }
  return harness;
}

/** T43: a harness runs under a runtime when it declares it. */
export function harnessRunsOn(harness: AgentHarness, runtime: RuntimeName): boolean {
  return harness.capabilities().supportedRuntimes.includes(runtime);
}

/**
 * Harnesses the sandbox image can actually drive — derived from declared
 * capabilities (T43), not a parallel name list. Cursor and Antigravity stay
 * registered for catalog/type surfaces but declare no runtimes.
 */
export const SANDBOX_HARNESS_NAMES: readonly AgentHarnessName[] = Object.values(HARNESSES)
  .filter(
    (harness) =>
      harnessRunsOn(harness, "sandbox") &&
      HARNESS_GATES[harness.name as AgentHarnessName] === undefined,
  )
  .map((harness) => harness.name);

/** Sandbox harnesses for this deployment — the always-on list plus any gated harness the flag enabled. */
export function sandboxHarnessNames(env: HarnessGateEnv): readonly AgentHarnessName[] {
  return Object.values(HARNESSES)
    .filter((harness) => harnessRunsOn(harness, "sandbox") && harnessEnabled(harness, env))
    .map((harness) => harness.name);
}

/**
 * The harness for one run: the delegation input wins, then the AGENT_HARNESS
 * deploy default, then OpenCode. Invalid names throw here — before approval —
 * so a bad harness never surfaces as an exec error inside the container.
 */
export function resolveRunHarness(
  input: string | undefined,
  envDefault: string | undefined,
  env?: HarnessGateEnv,
): AgentHarness {
  return resolveHarness(input !== undefined && input.trim() !== "" ? input : envDefault, env);
}

/**
 * Hosts a run may reach: the SELECTED harness's provider host plus git.
 * Never the union across harnesses — deny-by-default stays deny-by-default.
 */
export function allowedHostsFor(
  harness: AgentHarness,
  model: string,
  input?: Pick<CodingTaskInput, "codexAuthMode" | "executionTarget" | "route">,
): string[] {
  const providerHosts =
    harness.name === "codex-subscription" && input && usesCodexDeviceAuth(input)
      ? [...CODEX_DEVICE_AUTH_HOSTS]
      : harness.egressHosts(model);
  const hosts =
    input?.executionTarget?.kind === "artifact-workspace"
      ? [...providerHosts]
      : [...providerHosts, ...GIT_EGRESS_HOSTS];
  // A frozen custom endpoint route adds exactly its pinned host — the pin is
  // the queue-time server resolution, never the user-controlled model text.
  const customHost = input?.route?.customEndpoint?.host;
  if (customHost !== undefined && !hosts.includes(customHost)) {
    hosts.push(customHost);
  }
  return hosts;
}

export type { AgentHarness };

export const HARNESS_NAMES = Object.keys(REGISTRY) as readonly AgentHarnessName[];

/**
 * Per-harness default coding model. The checked-in ids are defaults, not
 * availability guarantees — model ids retire (see configuration.md).
 * Overridable per deploy via CODING_MODEL / CLAUDE_CODE_MODEL / CODEX_MODEL /
 * DEVIN_MODEL / GROK_MODEL / PI_MODEL and the per-harness *_SUBSCRIPTION_MODEL
 * vars, and per run via the delegate tool's codingModel input.
 */
const CORE_DEFAULT_MODELS = {
  // Sentinel only — a run that names harness "acp" without a codingModel
  // lands on a real registry id (claude-acp ships on npm), which the
  // allowlist still has to admit.
  acp: "acp/claude-acp",
  opencode: "google/gemini-3.5-flash-lite",
  "claude-code": "anthropic/claude-sonnet-4-6",
  // Subscription models carry the anthropic-subscription namespace: the
  // provider prefix is the auth-path distinction, not a different vendor.
  "claude-subscription": "anthropic-subscription/claude-sonnet-4-6",
  "claude-login": "anthropic-subscription/claude-sonnet-4-6",
  codex: "openai/gpt-5.3-codex",
  // ChatGPT-subscription models carry the openai-subscription namespace:
  // the provider prefix is the auth-path distinction, not a different vendor.
  "codex-subscription": "openai-subscription/gpt-5.3-codex",
  grok: "xai/grok-4.6",
  pi: "anthropic/claude-sonnet-4-6",
  cursor: "cursor/claude-4-5-sonnet",
  antigravity: "google/gemini-3.5-flash",
  // Subscription models carry the google-subscription namespace: the
  // provider prefix is the auth-path distinction, not a different vendor.
  "antigravity-subscription": "google-subscription/gemini-3-pro",
  // "auto" is cursor-agent's own model picker — the subscription lane's
  // sensible default since the operator's plan governs what resolves.
  "cursor-subscription": "cursor-subscription/auto",
  builtin: "deepseek/deepseek-chat",
} satisfies Record<NonAcpHarnessName, string>;

export const HARNESS_DEFAULT_MODELS: Record<string, string> = {
  ...CORE_DEFAULT_MODELS,
  // ACP lanes inherit the provider's default model — the lane's mirrorOf
  // names whose, so the model id lives in exactly one place.
  ...deriveAcpRows((_name, lane) => CORE_DEFAULT_MODELS[lane.mirrorOf]),
};

/**
 * Harness → the env var that overrides its default model at the deployment
 * level. ACP lanes share their provider harness's var rather than growing
 * five new vars; a per-run `codingModel` still beats both. `keyof Env` keeps
 * a rename compile-time loud.
 */
/** Keys of Env whose values are strings — the only vars a model id can live in. */
type StringEnvKey = { [K in keyof Env]: Env[K] extends string | undefined ? K : never }[keyof Env];

const CORE_MODEL_ENV = {
  // ACP_MODEL pins the deployment's default registry agent (`acp/<id>`).
  acp: "ACP_MODEL",
  opencode: "CODING_MODEL",
  "claude-code": "CLAUDE_CODE_MODEL",
  "claude-subscription": "CLAUDE_SUBSCRIPTION_MODEL",
  "claude-login": "CLAUDE_CODE_MODEL",
  codex: "CODEX_MODEL",
  "codex-subscription": "CODEX_SUBSCRIPTION_MODEL",
  grok: "GROK_MODEL",
  pi: "PI_MODEL",
  cursor: "CODING_MODEL",
  antigravity: "CODING_MODEL",
  "antigravity-subscription": "ANTIGRAVITY_SUBSCRIPTION_MODEL",
  "cursor-subscription": "CURSOR_SUBSCRIPTION_MODEL",
  // Own var: CODING_MODEL ships an opencode default (and may name a provider
  // the builtin lane cannot reach, e.g. opencode-go).
  builtin: "BUILTIN_MODEL",
} satisfies Record<NonAcpHarnessName, StringEnvKey | undefined>;

export const HARNESS_MODEL_ENV: Record<AgentHarnessName, StringEnvKey | undefined> = {
  ...CORE_MODEL_ENV,
  // ACP lanes share their provider harness's var rather than growing five
  // new vars — derived from the same mirrorOf as the default model above.
  ...deriveAcpRows((_name, lane) => CORE_MODEL_ENV[lane.mirrorOf]),
};
