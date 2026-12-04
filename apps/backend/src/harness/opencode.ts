/**
 * OpenCode harness (PLAN.md T21).
 *
 * The pre-refactor OpenCode logic moved verbatim behind the AgentHarness
 * interface: config, argv, and event parsing. No behavior change — the
 * runtime adapter owns clone, collect, diff, publish, progress fractions,
 * and the container env. A second harness (T22) implements AgentHarness
 * beside this one; nothing here is OpenCode-specific by accident.
 */

import { customEndpointWireModel, parseCustomEndpointModel, type RunUsage } from "@shiba/shared";
import type { CodingTaskInput, CodingTaskResult } from "../opencode-input.js";
import { DUMMY_PROVIDER_KEY } from "../provider-gateway.js";
import { type HarnessTextSanitizer, sanitizedEventText } from "./event-sanitizer.js";
import {
  type AgentHarness,
  assertSupportedModel,
  describeUsage,
  type HarnessCapabilities,
  type HarnessConfigFile,
  type HarnessEvent,
  assertCustomEndpointHostAllowed,
  PROVIDER_HOSTS,
  PROVIDER_KEY_ENV,
  type VerificationOutcome,
  verifyRunOutcome,
} from "./types.js";

/** OpenCode is multi-provider; the gateway decides which are actually reachable. */
export const OPENCODE_PROVIDERS = [
  "google",
  "anthropic",
  "openai",
  "xai",
  "opencode-go",
  "openrouter",
  "groq",
  "github-copilot",
  "kimi-code",
  "meta",
  "deepseek",
  "zai",
  "minimax",
  "qwen",
  "mistral",
] as const;

/**
 * Providers OpenCode reaches through @ai-sdk/openai-compatible. The base URL
 * names the real host so egress can match it; the key stays a placeholder.
 */
export const OPENAI_COMPATIBLE_PROVIDERS: Partial<Record<string, { name: string; baseURL: string }>> = {
  "github-copilot": { name: "GitHub Copilot", baseURL: "https://api.githubcopilot.com" },
  "kimi-code": { name: "Kimi Code", baseURL: "https://api.kimi.ai/coding/v1" },
  meta: { name: "Meta Model API", baseURL: "https://api.meta.ai/v1" },
  deepseek: { name: "DeepSeek", baseURL: "https://api.deepseek.com" },
  zai: { name: "Z.ai", baseURL: "https://api.z.ai/api/paas/v4" },
  minimax: { name: "MiniMax", baseURL: "https://api.minimax.io/v1" },
  qwen: {
    name: "Qwen (DashScope)",
    baseURL: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
  },
  mistral: { name: "Mistral", baseURL: "https://api.mistral.ai/v1" },
};

/** Thrown when a streamed OpenCode event line is malformed. */
export class OpenCodeEventError extends Error {}

/** Thrown when OpenCode emits an error event (type=error). */
export class OpenCodeErrorEvent extends Error {
  readonly detail: string;
  constructor(detail: string) {
    super(detail);
    this.name = "OpenCodeErrorEvent";
    this.detail = detail;
  }
}

/**
 * Parse one `--format json` event line into progress text. OpenCode emits
 * newline-delimited JSON; anything else is surfaced as an honest error.
 * Error events throw OpenCodeErrorEvent so callers can propagate them.
 */
export function parseOpencodeEvent(
  line: string,
  sanitize?: HarnessTextSanitizer,
): HarnessEvent | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  let event: unknown;
  try {
    event = JSON.parse(trimmed);
  } catch {
    throw new OpenCodeEventError("Unparseable OpenCode event.");
  }
  if (event === null || typeof event !== "object" || Array.isArray(event)) {
    throw new OpenCodeEventError("OpenCode event is not an object.");
  }
  const record = event as Record<string, unknown>;
  if (record.type === "error") {
    const detail = typeof record.message === "string" ? record.message : JSON.stringify(record);
    throw new OpenCodeErrorEvent(sanitizedEventText(detail, sanitize));
  }
  const part = record.part ?? record.parts;
  if (record.type === "step_finish" && typeof part === "object" && part !== null) {
    const usage = stepFinishUsage(part as Record<string, unknown>);
    if (usage !== undefined) {
      return { kind: "usage", usage, text: describeUsage(usage) };
    }
  }
  if (typeof part === "string" && part.trim()) {
    return { kind: "text", text: sanitizedEventText(part, sanitize, 500, true) };
  }
  return { kind: "progress", text: sanitizedEventText(summarizeUnknown(record), sanitize) };
}

/**
 * `step_finish` parts carry the step's token counts and USD cost — a delta,
 * so the collector sums them. `input` excludes prompt-cache traffic, so
 * cache reads/writes are folded into inputTokens; reasoning tokens are
 * output-side. Fields the CLI didn't emit stay absent.
 */
function stepFinishUsage(part: Record<string, unknown>): RunUsage | undefined {
  const tokens = part.tokens;
  const usage: RunUsage = {};
  if (typeof tokens === "object" && tokens !== null) {
    const counts = tokens as Record<string, unknown>;
    const num = (key: string): number =>
      typeof counts[key] === "number" && Number.isFinite(counts[key] as number)
        ? (counts[key] as number)
        : 0;
    const cache =
      typeof counts.cache === "object" && counts.cache !== null
        ? (counts.cache as Record<string, unknown>)
        : {};
    const cacheNum = (key: string): number =>
      typeof cache[key] === "number" && Number.isFinite(cache[key] as number)
        ? (cache[key] as number)
        : 0;
    const input = num("input") + cacheNum("read") + cacheNum("write");
    const output = num("output") + num("reasoning");
    if (input > 0) usage.inputTokens = input;
    if (output > 0) usage.outputTokens = output;
  }
  if (typeof part.cost === "number" && Number.isFinite(part.cost) && part.cost >= 0) {
    usage.costUsd = part.cost;
  }
  return usage.inputTokens !== undefined ||
    usage.outputTokens !== undefined ||
    usage.costUsd !== undefined
    ? usage
    : undefined;
}

function summarizeUnknown(record: Record<string, unknown>): string {
  const type = typeof record.type === "string" ? record.type : "event";
  const keys = Object.keys(record)
    .filter((key) => key !== "type" && key !== "part")
    .slice(0, 6);
  return keys.length ? `${type} (${keys.join(", ")})` : type;
}

/**
 * OpenCode uses the native Google endpoint with a dummy key. Sandbox HTTPS
 * egress rewrites provider requests to AI Gateway outside the container.
 * Only the allow-listed provider is enabled.
 */
export function buildOpencodeConfig(input: CodingTaskInput): Record<string, unknown> {
  const model = input.codingModel;
  const custom = parseCustomEndpointModel(model);
  if (custom !== null) {
    // The endpoint pin is the frozen route's — resolved server-side at queue
    // time — never the model text. Without it the run is not an approved
    // custom endpoint run and no base URL exists to write.
    const pin = input.route?.customEndpoint;
    if (pin === undefined || pin.connectionId !== custom.connectionId) {
      throw new Error("Custom endpoint runs require the frozen route's endpoint pin.");
    }
    return {
      $schema: "https://opencode.ai/config.json",
      // OpenCode's provider/model grammar takes the upstream id only — the
      // connection id segment is Shiba's routing vocabulary.
      model: customEndpointWireModel(model),
      enabled_providers: ["custom"],
      autoupdate: false,
      provider: {
        custom: {
          npm: "@ai-sdk/openai-compatible",
          name: "Custom endpoint",
          models: { [custom.modelId]: { name: custom.modelId } },
          options: {
            apiKey: DUMMY_PROVIDER_KEY,
            baseURL: pin.baseURL,
          },
        },
      },
    };
  }
  const provider = assertSupportedModel("opencode", OPENCODE_PROVIDERS, model);
  const compatible = OPENAI_COMPATIBLE_PROVIDERS[provider];
  return {
    $schema: "https://opencode.ai/config.json",
    model,
    // Only the provider actually in use; every other one stays off.
    enabled_providers: [provider],
    autoupdate: false,
    provider: {
      [provider]: {
        ...(compatible
          ? {
              npm: "@ai-sdk/openai-compatible",
              name: compatible.name,
              models: { [model.slice(model.indexOf("/") + 1)]: { name: compatible.name } },
            }
          : {}),
        options: {
          apiKey: DUMMY_PROVIDER_KEY,
          ...(compatible ? { baseURL: compatible.baseURL } : {}),
        },
      },
    },
  };
}

/**
 * argv for a headless JSON-event run. Callers must quote with shellJoin;
 * never interpolate the task into a shell string by hand.
 */
export function buildOpencodeArgv(input: CodingTaskInput, workdir: string): string[] {
  return [
    "opencode",
    "run",
    "--format",
    "json",
    "--model",
    customEndpointWireModel(input.codingModel),
    ...(input.route?.reasoningEffort ? ["--variant", input.route.reasoningEffort] : []),
    "--dir",
    workdir,
    input.task,
  ];
}

/**
 * Per-run egress rule for a frozen custom endpoint route: the exact host the
 * endpoint lives on, routed through the customEndpoint named handler with
 * the pin as params. The handler re-validates destination and attaches the
 * initiating user's key — the container only ever holds the dummy.
 */
export function customEndpointEgressOverrides(
  input: CodingTaskInput,
): { host: string; handler: string; params?: Record<string, string> }[] {
  const pin = input.route?.customEndpoint;
  if (pin === undefined) return [];
  assertCustomEndpointHostAllowed(pin.host);
  return [
    {
      host: pin.host,
      handler: "customEndpoint",
      params: { connectionId: pin.connectionId, baseURL: pin.baseURL, host: pin.host },
    },
  ];
}

export class OpenCodeHarness implements AgentHarness {
  readonly name = "opencode" as const;
  readonly supportedProviders = OPENCODE_PROVIDERS;

  egressHosts(model: string): string[] {
    const provider = assertSupportedModel(this.name, this.supportedProviders, model);
    const host = PROVIDER_HOSTS[provider] as string;
    return provider === "opencode-go" ? [host, "api.deepseek.com"] : [host];
  }

  configFile(input: CodingTaskInput, sandboxId: string): HarnessConfigFile {
    return {
      path: `/workspace/${sandboxId}.opencode.json`,
      contents: JSON.stringify(buildOpencodeConfig(input), null, 2),
    };
  }

  env(input: CodingTaskInput, configPath: string | null): Record<string, string> {
    const provider = assertSupportedModel(this.name, this.supportedProviders, input.codingModel);
    return {
      ...(configPath ? { OPENCODE_CONFIG: configPath } : {}),
      OPENCODE_DISABLE_AUTOUPDATE: "true",
      [PROVIDER_KEY_ENV[provider] as string]: DUMMY_PROVIDER_KEY,
    };
  }

  buildConfig(input: CodingTaskInput): Record<string, unknown> {
    return buildOpencodeConfig(input);
  }

  buildArgv(input: CodingTaskInput, workdir: string): string[] {
    return buildOpencodeArgv(input, workdir);
  }

  parseEvent(line: string, sanitize?: HarnessTextSanitizer): HarnessEvent | null {
    return parseOpencodeEvent(line, sanitize);
  }

  egressOverrides(input: CodingTaskInput) {
    return customEndpointEgressOverrides(input);
  }
  /** T43 declared capabilities — the gates read this, not the name. */
  capabilities(_model?: string): HarnessCapabilities {
    return {
      streamsText: true,
      emitsToolCalls: true,
      supportsResume: true,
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
      supportedRuntimes: ["sandbox", "local"],
    };
  }

  /** Deterministic outcome check — gates the completed claim (T43/T46 feed). */
  async verify(input: CodingTaskInput, result: CodingTaskResult): Promise<VerificationOutcome> {
    return verifyRunOutcome(input, result, this.capabilities(input.codingModel));
  }
}

export const opencodeHarness = new OpenCodeHarness();
