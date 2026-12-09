/**
 * Frozen, approval-gated model route. Recorded on pending approvals, run
 * receipts, and child envelopes — ids only, never credentials.
 */

/** Reasoning effort levels, lowest to highest. Each harness accepts a subset. */
export const REASONING_EFFORTS = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;

export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

/**
 * Levels each harness's CLI flag accepts (claude `--effort`, codex
 * `model_reasoning_effort`, opencode `--variant`). A harness absent here
 * cannot honor an effort, so a run asking for one is refused at route time.
 */
// ponytail: opencode variants are provider-specific; low/medium/high is the set every built-in provider ships.
export const HARNESS_REASONING_EFFORTS: Readonly<Record<string, readonly ReasoningEffort[]>> = {
  "claude-code": ["low", "medium", "high", "xhigh", "max"],
  "claude-subscription": ["low", "medium", "high", "xhigh", "max"],
  "claude-login": ["low", "medium", "high", "xhigh", "max"],
  codex: ["minimal", "low", "medium", "high", "xhigh"],
  opencode: ["low", "medium", "high"],
};

export function isReasoningEffort(value: unknown): value is ReasoningEffort {
  return typeof value === "string" && (REASONING_EFFORTS as readonly string[]).includes(value);
}

const imageAndReasoning = { imageInput: true, reasoning: true } as const;

export const MODEL_CAPABILITIES: Readonly<Partial<Record<string, {
  imageInput?: true;
  reasoning?: true;
}>>> = {
  "anthropic/claude-sonnet-4-6": imageAndReasoning,
  "anthropic-subscription/claude-sonnet-4-6": imageAndReasoning,
  "google/gemini-3.5-flash-lite": imageAndReasoning,
  "google/gemini-3.5-flash": { imageInput: true },
  "openai/gpt-5.3-codex": imageAndReasoning,
  "openai-subscription/gpt-5.3-codex": imageAndReasoning,
};

/**
 * The frozen custom-endpoint pin of an approved route: the endpoint's base
 * URL and host as resolved server-side at queue time. Egress and the harness
 * config read these — never the user-controlled model text.
 */
export interface CustomEndpointRoutePin {
  connectionId: string;
  baseURL: string;
  host: string;
  /** Endpoint label frozen with the route so the approval names the selected connection. */
  label?: string;
  /** Exact normalized path prefix egress enforces (`/` means origin-wide). */
  pathPrefix?: string;
}

export function isCustomEndpointRoutePin(value: unknown): value is CustomEndpointRoutePin {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const pin = value as Record<string, unknown>;
  return (
    typeof pin.connectionId === "string" &&
    typeof pin.baseURL === "string" &&
    typeof pin.host === "string" &&
    (pin.label === undefined || typeof pin.label === "string") &&
    (pin.pathPrefix === undefined || typeof pin.pathPrefix === "string")
  );
}

/**
 * The frozen, approval-gated route for one coding run. `connectionId` null
 * = the deployment's implicit gateway/secret default for the resolved
 * provider.
 */
export interface ApprovedRoute {
  purpose: "coding";
  connectionId: string | null;
  modelId: string;
  harness: string;
  policyVersion: number;
  /** Absent = the harness/model default. Hashed with the route like every other field. */
  reasoningEffort?: ReasoningEffort;
  /**
   * Present only for `custom/<connectionId>/<model>` routes: the endpoint
   * pin frozen at queue time. Hashed with the route like every other field.
   */
  customEndpoint?: CustomEndpointRoutePin;
}

export function isApprovedRoute(value: unknown): value is ApprovedRoute {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const route = value as Record<string, unknown>;
  return (
    route.purpose === "coding" &&
    (typeof route.connectionId === "string" || route.connectionId === null) &&
    typeof route.modelId === "string" &&
    typeof route.harness === "string" &&
    typeof route.policyVersion === "number" &&
    (route.reasoningEffort === undefined || isReasoningEffort(route.reasoningEffort)) &&
    (route.customEndpoint === undefined || isCustomEndpointRoutePin(route.customEndpoint))
  );
}

/** Human-readable route summary for approval cards and run receipts. */
export function describeRoute(route: ApprovedRoute, connectionName?: string | null): string {
  const effort = route.reasoningEffort !== undefined ? ` · effort ${route.reasoningEffort}` : "";
  if (route.customEndpoint !== undefined) {
    const pin = route.customEndpoint;
    const path = pin.pathPrefix && pin.pathPrefix !== "" ? pin.pathPrefix : "/";
    const label = connectionName ?? pin.label ?? pin.connectionId;
    return `${route.harness} · ${route.modelId}${effort} · via ${label} · endpoint ${pin.baseURL} · host ${pin.host} · path ${path}`;
  }
  const via = connectionName ?? route.connectionId ?? "deployment default";
  return `${route.harness} · ${route.modelId}${effort} · via ${via}`;
}
