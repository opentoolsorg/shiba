/**
 * Custom OpenAI-compatible endpoint connections (per-user BYOK).
 *
 * A user connects an arbitrary OpenAI-compatible inference endpoint with
 * their own API key. The metadata record is not secret (label/baseURL) and
 * lives in the Worker's KV; the key is encrypted per-user and injected at
 * egress — it never crosses this wire. These are the Worker ↔ dashboard
 * shapes; validation here is pure and browser-safe.
 *
 * Model string format: `custom/<connectionId>/<model-id>`. The connection
 * id is server-minted (`ep_*`) and the model id may itself contain slashes
 * (`custom/ep_x/anthropic/claude-3` → upstream model `anthropic/claude-3`).
 */

/** Server-minted custom endpoint connection id. */
export const CUSTOM_ENDPOINT_ID_RE = /^ep_[a-z0-9]{8,64}$/;

export function isCustomEndpointId(value: unknown): value is string {
  return typeof value === "string" && CUSTOM_ENDPOINT_ID_RE.test(value);
}

/** The stored/listed connection metadata. Never carries key material. */
export interface CustomEndpointConnection {
  id: string;
  label: string;
  /** Normalized https base URL (no userinfo, query, or fragment). */
  baseURL: string;
  createdAt: number;
  /** Optional user-chosen default model id served by this endpoint. */
  defaultModel?: string;
}

export interface CustomEndpointsSnapshot {
  endpoints: CustomEndpointConnection[];
}

export function isCustomEndpointConnection(value: unknown): value is CustomEndpointConnection {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    isCustomEndpointId(record.id) &&
    typeof record.label === "string" &&
    typeof record.baseURL === "string" &&
    typeof record.createdAt === "number" &&
    (record.defaultModel === undefined || typeof record.defaultModel === "string")
  );
}

export interface ParsedCustomEndpointModel {
  connectionId: string;
  /** The upstream model id the endpoint serves — may contain slashes. */
  modelId: string;
}

/**
 * Parse `custom/<connectionId>/<model-id>`. Returns null for anything that
 * is not a well-formed custom model string — callers treat null as "not a
 * custom endpoint model", never as a transport destination.
 */
export function parseCustomEndpointModel(model: string): ParsedCustomEndpointModel | null {
  if (!model.startsWith("custom/")) return null;
  const rest = model.slice("custom/".length);
  const slash = rest.indexOf("/");
  if (slash <= 0 || slash === rest.length - 1) return null;
  const connectionId = rest.slice(0, slash);
  const modelId = rest.slice(slash + 1);
  if (!isCustomEndpointId(connectionId)) return null;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9./_-]{0,255}$/.test(modelId)) return null;
  return { connectionId, modelId };
}

/** Compose the frozen model string for one connection + upstream model id. */
export function customEndpointModelString(connectionId: string, modelId: string): string {
  return `custom/${connectionId}/${modelId}`;
}

/**
 * The model string OpenCode itself resolves: `custom/<model-id>` — the
 * connection id segment is Shiba's routing vocabulary, never the provider's.
 * Pure string transform; the endpoint URL never comes from the model text.
 */
export function customEndpointWireModel(model: string): string {
  const parsed = parseCustomEndpointModel(model);
  return parsed === null ? model : `custom/${parsed.modelId}`;
}
