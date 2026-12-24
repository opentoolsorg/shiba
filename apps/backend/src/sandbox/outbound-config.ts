/**
 * Persisted outbound rules for Sandbox SDK 1.0: the allowed hosts and host
 * handlers, plus per-run overrides from approveRepoScope /
 * approveEgressOverrides.
 */
export type NamedOutboundHandler =
  | "denyUnscopedGitHub"
  | "githubScoped"
  | "claudeSubscription"
  | "codexSubscription"
  | "codexPlan"
  | "cursorSubscription"
  | "cursorUser"
  | "antigravityUser"
  | "xaiUser"
  | "customEndpoint";

/** Host → either a built-in forwarder (egress.ts) or a named handler slot. */
export type OutboundHostRule =
  | { kind: "builtin"; host: string }
  | { kind: "named"; handler: NamedOutboundHandler; params?: Record<string, string> };

export interface OutboundConfig {
  /** Deny-by-default gate — only these hostnames may leave the container. */
  allowedHosts: string[];
  outboundByHost: Record<string, OutboundHostRule>;
  /** Org context for per-org credential injection at egress. */
  orgId?: string;
  initiatorUserId?: string;
  /** Approved AI Gateway BYOK alias for this run. */
  gatewayByokAlias?: string;
}

export const OUTBOUND_CONFIG_KEY = "outbound-config-v1";

export const DEFAULT_ALLOWED_HOSTS = [
  "generativelanguage.googleapis.com",
  "github.com",
  "codeload.github.com",
];

export const DEFAULT_OUTBOUND_BY_HOST: Record<string, OutboundHostRule> = {
  "generativelanguage.googleapis.com": {
    kind: "builtin",
    host: "generativelanguage.googleapis.com",
  },
  "api.anthropic.com": { kind: "builtin", host: "api.anthropic.com" },
  "api.openai.com": { kind: "builtin", host: "api.openai.com" },
  "openrouter.ai": { kind: "builtin", host: "openrouter.ai" },
  "api.groq.com": { kind: "builtin", host: "api.groq.com" },
  "api.githubcopilot.com": { kind: "builtin", host: "api.githubcopilot.com" },
  "api.kimi.ai": { kind: "builtin", host: "api.kimi.ai" },
  "api.meta.ai": { kind: "builtin", host: "api.meta.ai" },
  "api.z.ai": { kind: "builtin", host: "api.z.ai" },
  "api.minimax.io": { kind: "builtin", host: "api.minimax.io" },
  "dashscope-intl.aliyuncs.com": { kind: "builtin", host: "dashscope-intl.aliyuncs.com" },
  "api.mistral.ai": { kind: "builtin", host: "api.mistral.ai" },
  "api.x.ai": { kind: "builtin", host: "api.x.ai" },
  "opencode.ai": { kind: "builtin", host: "opencode.ai" },
  "api.deepseek.com": { kind: "builtin", host: "api.deepseek.com" },
  "github.com": { kind: "named", handler: "denyUnscopedGitHub" },
};

/** Fresh config for a new sandbox container generation. */
export function defaultOutboundConfig(): OutboundConfig {
  return {
    allowedHosts: [...DEFAULT_ALLOWED_HOSTS],
    outboundByHost: { ...DEFAULT_OUTBOUND_BY_HOST },
  };
}

export function loadOutboundConfig(raw: unknown): OutboundConfig {
  if (typeof raw !== "object" || raw === null) return defaultOutboundConfig();
  const stored = raw as OutboundConfig;
  const allowedHosts = Array.isArray(stored.allowedHosts)
    ? stored.allowedHosts.filter((h): h is string => typeof h === "string")
    : defaultOutboundConfig().allowedHosts;
  const outboundByHost =
    typeof stored.outboundByHost === "object" && stored.outboundByHost !== null
      ? { ...stored.outboundByHost }
      : defaultOutboundConfig().outboundByHost;
  const orgId = typeof stored.orgId === "string" ? stored.orgId : undefined;
  const gatewayByokAlias =
    typeof stored.gatewayByokAlias === "string" ? stored.gatewayByokAlias : undefined;
  return {
    allowedHosts,
    outboundByHost,
    ...(orgId ? { orgId } : {}),
    ...(typeof stored.initiatorUserId === "string"
      ? { initiatorUserId: stored.initiatorUserId }
      : {}),
    ...(gatewayByokAlias ? { gatewayByokAlias } : {}),
  };
}
