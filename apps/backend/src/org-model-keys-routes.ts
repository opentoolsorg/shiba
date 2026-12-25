import { ORG_MODEL_PROVIDER_LABELS, type OrgModelProvider, WORKSPACE_AI_DEFAULT_MODELS, type WorkspaceAiStatus } from "@shiba/shared";
import { teamWorkspaceFromOrgId } from "./billing-subject.js";
import type { Env } from "./env.js";
import { probeOrgModelKey } from "./org-model-key-probe.js";
import {
  deleteOrgModelKey,
  getDecryptedOrgModelKey,
  getOrgModelKeyStatus,
  isSupportedModelProvider,
  listOrgModelKeyStatuses,
  setOrgModelKey,
} from "./org-model-keys-store.js";
import { type ResolvedOrgAuth, resolveOrgForApiRequest } from "./org-request-auth.js";
import { managersToAsk } from "./team-start.js";
import { requireV1Read, requireV1Write, v1Forbidden } from "./v1-auth.js";
import {
  countWorkspaceAiReplies,
  getWorkspaceAiSettings,
  isSafeModelId,
  parseWorkspaceAiSettings,
  saveWorkspaceAiSettings,
} from "./workspace-ai-settings-store.js";

/** Printable, one line, no spaces: anything else is a paste mistake, not a key. */
const API_KEY = /^[\x21-\x7e]{1,512}$/;
const KEY_FORMAT_ERROR = "That does not look like an AI key. Copy it again, without spaces.";
const STORAGE_ERROR =
  "The key could not be read or saved. Ask the person who runs this Shiba to check its key storage.";

const typed = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

interface ChosenModels {
  model?: string | null;
  backgroundModel?: string | null;
}

/** The models in a request body. Null when a name is not safe in a URL. */
function chosenModels(body: Record<string, unknown>): ChosenModels | null {
  const chosen = { model: typed(body.model), backgroundModel: typed(body.backgroundModel) };
  return Object.values(chosen).every((name) => !name || isSafeModelId(name)) ? chosen : null;
}

/** The models that replies would use with a new key. Only a team replies on its own key. */
async function replyModels(env: Env, orgId: string, provider: OrgModelProvider): Promise<ChosenModels> {
  if (teamWorkspaceFromOrgId(orgId) === null) return {};
  const settings = await getWorkspaceAiSettings(env, orgId);
  return settings.provider === provider && settings.model ? settings : (WORKSPACE_AI_DEFAULT_MODELS[provider] ?? {});
}

/** What the settings screen shows. A member gets the choices, the count and who to ask, never key details. */
async function workspaceAiStatus(
  env: Env,
  orgId: string,
  member: { workspaceId: string; userId: string } | null,
): Promise<WorkspaceAiStatus> {
  const [settings, repliesToday, keys, managers] = await Promise.all([
    getWorkspaceAiSettings(env, orgId),
    countWorkspaceAiReplies(env, orgId, Date.now()),
    member ? null : listOrgModelKeyStatuses(env, orgId),
    member ? managersToAsk(env, member.workspaceId, member.userId) : null,
  ]);
  return {
    ...settings,
    configured: settings.provider !== null,
    repliesToday,
    ...(managers ? { managers } : {}),
    ...(keys
      ? {
          keys: keys.map(({ provider, configured, last4 }) => ({
            provider,
            configured,
            ...(last4 ? { last4 } : {}),
          })),
        }
      : {}),
  };
}

async function handleSettings(request: Request, env: Env, auth: ResolvedOrgAuth): Promise<Response> {
  if (teamWorkspaceFromOrgId(auth.orgId) === null) {
    return Response.json(
      { ok: false, error: "These settings are for team workspaces. Choose a workspace first." },
      { status: 400 },
    );
  }
  const member = auth.workspace?.role === "member" ? auth.workspace : null;
  if (request.method === "PUT") {
    const body: unknown = await request.json().catch(() => null);
    const parsed = parseWorkspaceAiSettings(body);
    if ("error" in parsed) {
      return Response.json({ ok: false, error: parsed.error }, { status: 400 });
    }
    const { provider } = parsed.settings;
    if (!(await getOrgModelKeyStatus(env, auth.orgId, provider)).configured) {
      return Response.json(
        { ok: false, error: `Add a key for ${ORG_MODEL_PROVIDER_LABELS[provider]} first.` },
        { status: 400 },
      );
    }
    await saveWorkspaceAiSettings(
      env,
      auth.orgId,
      parsed.settings,
      auth.workspace?.userId ?? auth.principal?.principal ?? "unknown",
    );
  } else if (request.method !== "GET") {
    return Response.json({ error: "Method not allowed." }, { status: 405 });
  }
  return Response.json(
    { ok: true, settings: await workspaceAiStatus(env, auth.orgId, member) },
    { headers: { "cache-control": "no-store" } },
  );
}

export async function handleOrgModelKeys(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/org/model-keys")) return null;
  const auth = await resolveOrgForApiRequest(request, env);
  if (auth instanceof Response) return auth;
  if (!env.AGENT_AUDIT) {
    return Response.json(
      { ok: false, error: "AGENT_AUDIT D1 binding is not configured." },
      { status: 503 },
    );
  }

  if (auth.principal) {
    if (request.method === "GET" && !requireV1Read(auth.principal)) return v1Forbidden();
    if (request.method !== "GET" && !requireV1Write(auth.principal)) return v1Forbidden();
  }

  if (url.pathname === "/api/org/model-keys" && request.method === "GET") {
    const statuses = await listOrgModelKeyStatuses(env, auth.orgId);
    const keys =
      auth.workspace?.role === "member"
        ? statuses.map(({ provider, configured }) => ({ provider, configured }))
        : statuses;
    return Response.json(
      { ok: true, orgId: auth.orgId, keys },
      { headers: { "cache-control": "no-store" } },
    );
  }

  if (url.pathname === "/api/org/model-keys/settings") return handleSettings(request, env, auth);

  if (url.pathname === "/api/org/model-keys/test" && request.method === "POST") {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (body === null || typeof body !== "object") {
      return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
    }
    const provider = typed(body.provider).toLowerCase();
    if (!provider || !isSupportedModelProvider(provider)) {
      return Response.json(
        { ok: false, error: "Invalid or unsupported provider." },
        { status: 400 },
      );
    }
    const models = chosenModels(body);
    if (!models) {
      return Response.json({ ok: false, error: "Check the model names." }, { status: 400 });
    }
    let apiKey: string | null = typed(body.apiKey);
    if (!apiKey) {
      try {
        apiKey = await getDecryptedOrgModelKey(env, auth.orgId, provider);
      } catch {
        return Response.json({ ok: false, error: STORAGE_ERROR }, { status: 503 });
      }
    }
    if (!apiKey) {
      return Response.json({ ok: false, error: "An AI key is required to test." }, { status: 400 });
    }
    if (!API_KEY.test(apiKey)) {
      return Response.json({ ok: false, error: KEY_FORMAT_ERROR }, { status: 400 });
    }

    return Response.json(await probeOrgModelKey(provider, apiKey, models));
  }

  const match = url.pathname.match(/^\/api\/org\/model-keys\/([a-zA-Z0-9_-]+)$/);
  if (match && match[1]) {
    const provider = match[1].toLowerCase();
    if (!isSupportedModelProvider(provider)) {
      return Response.json(
        { ok: false, error: "Invalid or unsupported provider." },
        { status: 400 },
      );
    }

    if (request.method === "PUT") {
      let body: Record<string, unknown> | null;
      try {
        body = (await request.json()) as typeof body;
      } catch {
        return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
      }
      if (typeof body?.apiKey !== "string" || !body.apiKey.trim()) {
        return Response.json({ ok: false, error: "apiKey is required." }, { status: 400 });
      }
      const apiKey = body.apiKey.trim();
      if (!API_KEY.test(apiKey)) {
        return Response.json({ ok: false, error: KEY_FORMAT_ERROR }, { status: 400 });
      }
      const models = chosenModels(body);
      if (!models) {
        return Response.json({ ok: false, error: "Check the model names." }, { status: 400 });
      }
      const check = await probeOrgModelKey(
        provider,
        apiKey,
        models.model ? models : await replyModels(env, auth.orgId, provider),
      );
      // Nothing is stored here, so an older key that works stays in use. A busy provider proves nothing, so that key is stored.
      if (!check.ok && !check.open) {
        return Response.json({ ok: false, error: `${check.message} This key is not saved.` }, { status: 400 });
      }
      try {
        const saved = await setOrgModelKey(env, auth.orgId, provider, apiKey);
        return Response.json({ ok: true, key: saved, check });
      } catch {
        return Response.json({ ok: false, error: STORAGE_ERROR }, { status: 503 });
      }
    }

    if (request.method === "DELETE") {
      await deleteOrgModelKey(env, auth.orgId, provider);
      return Response.json({ ok: true });
    }

    return Response.json({ error: "Method not allowed." }, { status: 405 });
  }

  return Response.json({ error: "Not found." }, { status: 404 });
}
