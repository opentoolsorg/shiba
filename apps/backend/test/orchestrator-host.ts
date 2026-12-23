import { kvGet } from "./fixtures/kv-get.js";
import { signInternalRequest } from "../src/edge-identity.js";
import { encryptAuthJson } from "../src/subscription-credentials.js";
/**
 * Shared `setState` for WorkOrchestrator test hosts.
 *
 * Production `setState` (agents/orchestrator.ts) does three things in
 * order: fold pending spine inputs into the incoming write
 * (`applySpine` — approval-diff synthesis, seq assignment, outbox
 * projection via the shared fold functions), commit the state, then
 * drain the buffer. The Agent base class would then persist and
 * broadcast; a test host has neither DO storage nor connections, so the
 * base write is a plain assignment — but the spine flush runs for real,
 * so a behavior change in applySpine/appendBatch/foldOutboxEvent fails
 * a test instead of passing silently. Tests that shadow setState with
 * `Object.assign(this, { state })` skip the flush entirely: buffered
 * inputs leak into the next write and the persisted read model
 * (events/outbox) diverges from what production would hold.
 */
import type {
  WorkOrchestrator,
  OrchestratorState,
} from "../src/agents/orchestrator.js";
import { EMPTY_POLICY } from "../src/model-connections.js";
import type { Env } from "../src/env.js";

type SpineInternals = {
  applySpine(next: OrchestratorState): void;
  spineBuf: unknown;
  state: OrchestratorState;
};

/** Mirror WorkOrchestrator.setState: apply → commit → drain. */
export function setStateLikeProduction(host: unknown, next: OrchestratorState): void {
  const self = host as WorkOrchestrator as unknown as SpineInternals;
  self.applySpine(next);
  self.state = next;
  self.spineBuf = [];
}

/**
 * Bindings a production deploy always has, answered with the empty shapes
 * the reads tolerate: delegation runs `readModelConfig` (ModelConfig DO),
 * onStart sweeps stale drafts (Mailbox DO), and run completion distills
 * (gated by MEMORY_ENABLED, off here because these tests never assert
 * memory). Without them the DO `.get` calls throw into the product's
 * catch-and-warn paths and print expected-error noise mid-suite. Spread
 * into each host's env literal: `env: { ...productionEnvStubs(), Sandbox: {} }`.
 */
const testKv = {
  get: kvGet((key) => {
    const match = /^user_provider_secret:([^:]+):(google|xai|opencode|openai-api|anthropic-api|openrouter|groq|copilot|kimi|meta|deepseek|zai|minimax|qwen|mistral)$/.exec(key);
    return match ? encryptAuthJson(crypto.randomUUID(), "ab".repeat(32), "installation", decodeURIComponent(match[1]!), match[2]!) : null;
  }),
  put: async () => undefined,
  delete: async () => undefined,
  list: async () => ({ keys: [] }),
} as unknown as KVNamespace;

export function productionEnvStubs(): Pick<
  Env,
  "ModelConfig" | "Mailbox" | "Automations" | "MEMORY_ENABLED" | "AI_GATEWAY_TOKEN" | "AGENT_TOKENS" | "MODEL_CREDENTIAL_KEY" | "INTERNAL_SIGNING_KEY" | "DASHBOARD_APPROVERS"
> {
  return {
    AI_GATEWAY_TOKEN: "test-gateway-token",
    MODEL_CREDENTIAL_KEY: "ab".repeat(32),
    INTERNAL_SIGNING_KEY: "cd".repeat(32),
    AGENT_TOKENS: testKv,
    DASHBOARD_APPROVERS: "test",
    ModelConfig: {
      idFromName: () => ({}) as DurableObjectId,
      get: () =>
        ({
          fetch: async () => Response.json({ connections: [], policy: EMPTY_POLICY }),
        }) as unknown as DurableObjectStub,
    } as unknown as Env["ModelConfig"],
    Mailbox: {
      idFromName: (address: string) => address as unknown as DurableObjectId,
      get: () =>
        ({
          fetch: async () => Response.json({ mailboxes: [] }),
        }) as unknown as DurableObjectStub,
    } as unknown as Env["Mailbox"],
    Automations: {
      idFromName: () => ({}) as DurableObjectId,
      get: () => {
        const seen = new Set<string>();
        return {
          fetch: async (input: Request | string) => {
            const request = new Request(input);
            if (new URL(request.url).pathname !== "/internal/dedupe") return Response.json({ ok: true });
            const body = (await request.json()) as { key?: string };
            if (typeof body.key === "string" && seen.has(body.key)) return Response.json({ seen: true });
            if (typeof body.key === "string") seen.add(body.key);
            return Response.json({ seen: false });
          },
        } as unknown as DurableObjectStub;
      },
    } as unknown as Env["Automations"],
    MEMORY_ENABLED: "0",
  };
}

/** Model an authenticated Worker call into the DO, including its authority seal. */
export async function sendWorkerRequest(host: { onRequest(request: Request): Response | Promise<Response> }, request: Request): Promise<Response> {
  const env = (host as { env?: Env }).env ?? productionEnvStubs();
  await signInternalRequest(request, env);
  return host.onRequest(request);
}
