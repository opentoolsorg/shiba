/**
 * Apply 0.12 outbound ordering for Sandbox SDK 1.0 interceptors.
 * allowedHosts gates first; outboundByHost selects built-in or named handlers.
 */
import type { EgressEnv, OutboundHandlerCtx } from "../egress.js";
import type { ModelFunding } from "../model-funding.js";
import {
  denyUnscopedGitHub,
  forwardAnthropic,
  forwardAntigravityUser,
  forwardClaudeSubscription,
  forwardCodexPlan,
  forwardCodexSubscription,
  forwardCopilot,
  forwardCursorSubscription,
  forwardCursorUser,
  forwardCustomEndpoint,
  forwardDeepSeek,
  forwardGitHubScoped,
  forwardGoogle,
  forwardGroq,
  forwardKimi,
  forwardMeta,
  forwardMiniMax,
  forwardMistral,
  forwardOpenAI,
  forwardOpenCodeGo,
  forwardOpenRouter,
  forwardQwen,
  forwardXAI,
  forwardXaiUser,
  forwardZai,
  reportModelFunding,
} from "../egress.js";
import type { NamedOutboundHandler, OutboundConfig, OutboundHostRule } from "./outbound-config.js";

const BUILTIN_FORWARDERS: Record<
  string,
  (request: Request, env: EgressEnv, ctx?: OutboundHandlerCtx) => Promise<Response>
> = {
  "generativelanguage.googleapis.com": forwardGoogle,
  "api.anthropic.com": forwardAnthropic,
  "api.openai.com": forwardOpenAI,
  "openrouter.ai": forwardOpenRouter,
  "api.groq.com": forwardGroq,
  "api.githubcopilot.com": forwardCopilot,
  "api.kimi.ai": forwardKimi,
  "api.meta.ai": forwardMeta,
  "api.z.ai": forwardZai,
  "api.minimax.io": forwardMiniMax,
  "dashscope-intl.aliyuncs.com": forwardQwen,
  "api.mistral.ai": forwardMistral,
  "api.x.ai": forwardXAI,
  "opencode.ai": forwardOpenCodeGo,
  "api.deepseek.com": forwardDeepSeek,
};

function namedHandler(
  name: NamedOutboundHandler,
): (request: Request, env: EgressEnv, ctx?: OutboundHandlerCtx) => Promise<Response> {
  switch (name) {
    case "denyUnscopedGitHub":
      return () => denyUnscopedGitHub();
    case "githubScoped":
      return forwardGitHubScoped;
    case "claudeSubscription":
      return forwardClaudeSubscription;
    case "codexSubscription":
      return forwardCodexSubscription;
    case "codexPlan":
      return forwardCodexPlan;
    case "cursorSubscription":
      return forwardCursorSubscription;
    case "cursorUser":
      return forwardCursorUser;
    case "antigravityUser":
      return forwardAntigravityUser;
    case "xaiUser":
      return forwardXaiUser;
    case "customEndpoint":
      return forwardCustomEndpoint;
    default:
      return () => Promise.resolve(new Response("Unknown outbound handler.", { status: 500 }));
  }
}

/**
 * Named handlers that call a model with the client's own access: a plan
 * subscription, the user's own sign-in or a custom endpoint they registered.
 * `xaiUser` reports for itself, because it can fall back to the gateway.
 */
const CLIENT_MODEL_HANDLERS: ReadonlySet<NamedOutboundHandler> = new Set([
  "claudeSubscription",
  "codexSubscription",
  "codexPlan",
  "cursorSubscription",
  "cursorUser",
  "antigravityUser",
  "customEndpoint",
]);

function hostAllowed(config: OutboundConfig, hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.+$/, "");
  return config.allowedHosts.some((entry) => entry.toLowerCase() === host);
}

function ruleForHost(config: OutboundConfig, hostname: string): OutboundHostRule | undefined {
  const host = hostname.toLowerCase().replace(/\.+$/, "");
  const direct = config.outboundByHost[host];
  if (direct) return direct;
  for (const [pattern, rule] of Object.entries(config.outboundByHost)) {
    if (pattern.includes("*")) {
      const re = new RegExp(
        `^${pattern
          .split("*")
          .map((part) => part.replaceAll(".", "\\."))
          .join(".*")}$`,
      );
      if (re.test(host)) return rule;
    }
  }
  return undefined;
}

/** Dispatch one intercepted container request through shiba egress handlers. */
export async function dispatchOutboundRequest(
  request: Request,
  env: EgressEnv,
  config: OutboundConfig,
  recordModelFunding?: (funding: ModelFunding) => Promise<void>,
): Promise<Response> {
  const url = new URL(request.url);
  const hostname = url.hostname.toLowerCase();
  if (!hostAllowed(config, hostname)) {
    return new Response(`${hostname} is not in the allowed host list for this sandbox.`, {
      status: 403,
    });
  }
  const rule = ruleForHost(config, hostname);
  if (!rule) {
    return new Response(`${hostname} has no outbound handler.`, { status: 403 });
  }
  if (rule.kind === "builtin") {
    const forward = BUILTIN_FORWARDERS[rule.host];
    if (!forward) {
      return new Response("Invalid provider destination.", { status: 403 });
    }
    return forward(
      request,
      env,
      config.orgId || config.initiatorUserId || config.gatewayByokAlias || recordModelFunding
        ? {
            ...(config.orgId ? { orgId: config.orgId } : {}),
            ...(config.initiatorUserId ? { initiatorUserId: config.initiatorUserId } : {}),
            ...(config.gatewayByokAlias ? { gatewayByokAlias: config.gatewayByokAlias } : {}),
            ...(recordModelFunding ? { recordModelFunding } : {}),
          }
        : undefined,
    );
  }
  const handler = namedHandler(rule.handler);
  const ctx: OutboundHandlerCtx = {
    ...(config.orgId ? { orgId: config.orgId } : {}),
    ...(config.initiatorUserId ? { initiatorUserId: config.initiatorUserId } : {}),
    ...(config.gatewayByokAlias ? { gatewayByokAlias: config.gatewayByokAlias } : {}),
    ...(rule.params ? { params: rule.params } : {}),
    ...(recordModelFunding ? { recordModelFunding } : {}),
  };
  if (CLIENT_MODEL_HANDLERS.has(rule.handler)) {
    const unrecorded = await reportModelFunding(ctx, "client");
    if (unrecorded) return unrecorded;
  }
  return handler(request, env, ctx);
}
