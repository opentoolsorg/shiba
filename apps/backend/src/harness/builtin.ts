/**
 * Built-in harness — Shiba's own agent loop, no vendor CLI. API-key
 * providers run on a plain Node CJS script (builtin-agent-source.ts) that
 * configFile() writes into the sandbox, exactly like the ACP driver. The
 * script speaks one of two wire protocols (OpenAI chat completions or
 * Anthropic messages) straight to the provider's public endpoint, so the
 * existing runtime adapter's checkpoints, live diff, journal, egress pin and
 * verification all apply unchanged.
 *
 * Credential invariant: the container only sees DUMMY_PROVIDER_KEY in the
 * provider's key env; the Worker's egress handler attaches the real BYOK key
 * on the way out. Every endpoint's host is the provider's PROVIDER_HOSTS
 * entry, so the egress pin admits exactly that host.
 */
import type { CodingTaskInput, CodingTaskResult } from "../opencode-input.js";
import { DUMMY_PROVIDER_KEY } from "../provider-gateway.js";
import { BUILTIN_AGENT_SOURCE } from "./builtin-agent-source.js";
import {
  type BuiltinProtocol,
  type BuiltinRunConfig,
  builtinAgentPath,
} from "./builtin-contract.js";
import { type HarnessTextSanitizer, sanitizedEventText } from "./event-sanitizer.js";
import { OPENAI_COMPATIBLE_PROVIDERS } from "./opencode.js";
import {
  type AgentHarness,
  assertSupportedModel,
  describeUsage,
  type HarnessCapabilities,
  type HarnessConfigFile,
  type HarnessEvent,
  harnessWorkdir,
  PROVIDER_HOSTS,
  PROVIDER_KEY_ENV,
  type VerificationOutcome,
  verifyRunOutcome,
} from "./types.js";

const LABEL = "Shiba agent";

/** Model turns before the script gives up with an error. */
const MAX_STEPS = 60;
/** Per-command budget for the script's run_command tool. */
const COMMAND_TIMEOUT_MS = 10 * 60_000;

export interface BuiltinEndpoint {
  readonly protocol: BuiltinProtocol;
  readonly endpoint: string;
}

/** `${baseURL}/chat/completions` for an OpenCode OpenAI-compatible provider. */
function compatibleChat(provider: string): BuiltinEndpoint {
  const compatible = OPENAI_COMPATIBLE_PROVIDERS[provider];
  if (!compatible) {
    throw new Error(`No OpenAI-compatible base URL is known for ${JSON.stringify(provider)}.`);
  }
  return { protocol: "openai-chat", endpoint: `${compatible.baseURL}/chat/completions` };
}

/**
 * Provider → wire protocol + endpoint. Each endpoint's host must equal
 * PROVIDER_HOSTS[provider] (asserted in test) — the egress pin admits only
 * that host. opencode-go is absent: its OpenAI-compatible base URL is not
 * recorded anywhere in this codebase (OpenCode resolves it internally).
 */
export const BUILTIN_ENDPOINTS: Readonly<Record<string, BuiltinEndpoint>> = {
  anthropic: { protocol: "anthropic-messages", endpoint: "https://api.anthropic.com/v1/messages" },
  openai: { protocol: "openai-chat", endpoint: "https://api.openai.com/v1/chat/completions" },
  google: {
    protocol: "openai-chat",
    endpoint: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
  },
  xai: { protocol: "openai-chat", endpoint: "https://api.x.ai/v1/chat/completions" },
  openrouter: { protocol: "openai-chat", endpoint: "https://openrouter.ai/api/v1/chat/completions" },
  groq: { protocol: "openai-chat", endpoint: "https://api.groq.com/openai/v1/chat/completions" },
  deepseek: { protocol: "openai-chat", endpoint: "https://api.deepseek.com/chat/completions" },
  mistral: compatibleChat("mistral"),
  zai: compatibleChat("zai"),
  minimax: compatibleChat("minimax"),
  qwen: compatibleChat("qwen"),
  "kimi-code": compatibleChat("kimi-code"),
  meta: compatibleChat("meta"),
};

export const BUILTIN_PROVIDERS: readonly string[] = Object.keys(BUILTIN_ENDPOINTS);

/** Thrown when a stdout line breaks the BuiltinAgentLine protocol. */
export class BuiltinEventError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = "BuiltinEventError";
  }
}

/** Thrown when the agent script reports a failure (`type: "error"`). */
export class BuiltinErrorEvent extends Error {
  readonly detail: string;
  constructor(detail: string) {
    super(detail);
    this.name = "BuiltinErrorEvent";
    this.detail = detail;
  }
}

/** `provider/model` → bare model id as the provider's API expects it. */
function stripProvider(model: string): string {
  const slash = model.indexOf("/");
  return slash > 0 ? model.slice(slash + 1) : model;
}

function stringField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

function tokenField(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** Parse one NDJSON line the agent script printed. */
export function parseBuiltinEvent(
  line: string,
  sanitize?: HarnessTextSanitizer,
): HarnessEvent | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  let event: unknown;
  try {
    event = JSON.parse(trimmed);
  } catch {
    throw new BuiltinEventError(`Unparseable ${LABEL} event.`);
  }
  if (event === null || typeof event !== "object" || Array.isArray(event)) {
    throw new BuiltinEventError(`${LABEL} event is not an object.`);
  }
  const record = event as Record<string, unknown>;
  switch (record.type) {
    case "error": {
      const detail = typeof record.message === "string" ? record.message : JSON.stringify(record);
      throw new BuiltinErrorEvent(sanitizedEventText(detail, sanitize));
    }
    case "text": {
      const text = stringField(record, "text");
      return text.trim() ? { kind: "text", text: sanitizedEventText(text, sanitize, 500, true) } : null;
    }
    case "tool": {
      const name = stringField(record, "name") || "tool";
      const summary = sanitizedEventText(stringField(record, "summary"), sanitize, 300, true);
      return { kind: "tool", name, text: summary ? `${name}: ${summary}` : name };
    }
    case "tool_result": {
      const name = stringField(record, "name") || "tool";
      const status = record.ok === false ? "failed" : "ok";
      const summary = sanitizedEventText(stringField(record, "summary"), sanitize, 300, true);
      return { kind: "progress", text: `${name} ${status}${summary ? `: ${summary}` : ""}` };
    }
    case "usage": {
      const inputTokens = tokenField(record, "inputTokens");
      const outputTokens = tokenField(record, "outputTokens");
      if (inputTokens === undefined && outputTokens === undefined) return null;
      const usage = {
        ...(inputTokens !== undefined ? { inputTokens } : {}),
        ...(outputTokens !== undefined ? { outputTokens } : {}),
      };
      // Per-turn deltas: the runtime sums them into the run total.
      return { kind: "usage", usage, text: describeUsage(usage) };
    }
    case "done": {
      const summary = sanitizedEventText(stringField(record, "summary"), sanitize, 500, true);
      return { kind: "result", text: summary || "done" };
    }
    default:
      throw new BuiltinEventError(`Unknown ${LABEL} event type.`);
  }
}

export class BuiltinHarness implements AgentHarness {
  readonly name = "builtin" as const;
  readonly supportedProviders = BUILTIN_PROVIDERS;

  /** The run config the script receives; the single source of keyEnv. */
  runConfig(input: CodingTaskInput, sandboxId: string): BuiltinRunConfig {
    const provider = assertSupportedModel(this.name, this.supportedProviders, input.codingModel);
    const { protocol, endpoint } = BUILTIN_ENDPOINTS[provider] as BuiltinEndpoint;
    return {
      model: stripProvider(input.codingModel),
      protocol,
      endpoint,
      keyEnv: PROVIDER_KEY_ENV[provider] as string,
      task: input.task,
      // Same convention the runtime adapter checks out into and execs from
      // (cwd = workdir), so the script's file-tool confinement root and its
      // process cwd always agree.
      workdir: harnessWorkdir(input, sandboxId),
      maxSteps: MAX_STEPS,
      commandTimeoutMs: COMMAND_TIMEOUT_MS,
    };
  }

  egressHosts(model: string): string[] {
    const provider = assertSupportedModel(this.name, this.supportedProviders, model);
    return [PROVIDER_HOSTS[provider] as string];
  }

  configFile(input: CodingTaskInput, sandboxId: string): HarnessConfigFile {
    const cfg = this.runConfig(input, sandboxId);
    return {
      path: builtinAgentPath(sandboxId),
      // The run config is embedded as a JSON literal — JSON is valid JS.
      contents: `"use strict";\nconst cfg = ${JSON.stringify(cfg)};\n${BUILTIN_AGENT_SOURCE}`,
    };
  }

  env(input: CodingTaskInput, _configPath: string | null = null): Record<string, string> {
    const { keyEnv } = this.runConfig(input, input.sandboxId);
    return { [keyEnv]: DUMMY_PROVIDER_KEY };
  }

  buildArgv(input: CodingTaskInput, _workdir: string): string[] {
    return ["node", builtinAgentPath(input.sandboxId)];
  }

  parseEvent(line: string, sanitize?: HarnessTextSanitizer): HarnessEvent | null {
    return parseBuiltinEvent(line, sanitize);
  }

  capabilities(_model?: string): HarnessCapabilities {
    return {
      streamsText: true,
      emitsToolCalls: true,
      supportsResume: false,
      supportsSteering: false,
      supportsFileAttachments: false,
      canRunTests: true,
      supportsConversationRollback: false,
      execAllowlist: [
        ["pnpm", "test"],
        ["npm", "test"],
        ["bun", "test"],
        ["pnpm", "vitest", "run"],
        ["npx", "vitest", "run"],
      ],
      supportedRuntimes: ["sandbox"],
    };
  }

  async verify(input: CodingTaskInput, result: CodingTaskResult): Promise<VerificationOutcome> {
    return verifyRunOutcome(input, result, this.capabilities(input.codingModel));
  }
}

export const builtinHarness = new BuiltinHarness();
