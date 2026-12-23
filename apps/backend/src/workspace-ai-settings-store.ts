/**
 * AI choices of a team workspace: provider, models, daily reply limit, and
 * the count of replies per UTC day. The provider key itself stays in
 * `org_secrets` (org-model-keys-store.ts).
 */
import {
  ORG_MODEL_PROVIDERS,
  type OrgModelProvider,
  WORKSPACE_AI_DEFAULT_DAILY_REPLIES,
  WORKSPACE_AI_DEFAULT_MODELS,
  WORKSPACE_AI_MAX_DAILY_REPLIES,
  type WorkspaceAiSettings,
} from "@shiba/shared";
import type { AuditEnv } from "./audit.js";
import { isSupportedModelProvider, orgModelKeyNames } from "./org-model-keys-store.js";

/** Path segments that start with a letter or digit, so a model id can never climb a URL path. */
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]*(?:\/[A-Za-z0-9][A-Za-z0-9._:-]*){0,3}$/;

export function isSafeModelId(value: string): boolean {
  return value.length <= 128 && MODEL_ID.test(value);
}

/** Settings with every field chosen, ready to save. */
export interface WorkspaceAiSettingsInput extends WorkspaceAiSettings {
  provider: OrgModelProvider;
  model: string;
  backgroundModel: string;
}

/** Checks a request body. An empty model means the provider's default. */
export function parseWorkspaceAiSettings(
  body: unknown,
): { settings: WorkspaceAiSettingsInput } | { error: string } {
  const input = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const provider = input.provider;
  if (typeof provider !== "string" || !isSupportedModelProvider(provider)) {
    return { error: "Choose a supported AI provider." };
  }
  const defaults = WORKSPACE_AI_DEFAULT_MODELS[provider];
  // A value that is not text becomes one that the check below refuses.
  const typed = (value: unknown): string =>
    typeof value === "string" ? value.trim() : (value ?? null) === null ? "" : "?";
  const model = typed(input.model) || defaults?.model;
  const backgroundModel = typed(input.backgroundModel) || (defaults?.backgroundModel ?? model);
  if (!model || !backgroundModel) return { error: "Type the name of the model to use." };
  if (!isSafeModelId(model) || !isSafeModelId(backgroundModel)) {
    return { error: "A model name can hold letters, digits, dots, dashes, colons and slashes." };
  }
  const limit = input.dailyReplyLimit ?? WORKSPACE_AI_DEFAULT_DAILY_REPLIES;
  if (
    typeof limit !== "number" ||
    !Number.isInteger(limit) ||
    limit < 0 ||
    limit > WORKSPACE_AI_MAX_DAILY_REPLIES
  ) {
    return { error: "The daily limit must be a whole number from 0 to 10,000." };
  }
  return { settings: { provider, model, backgroundModel, dailyReplyLimit: limit } };
}

interface SettingsRow {
  provider: string;
  model: string;
  background_model: string;
  daily_reply_limit: number;
}

/**
 * The saved choice, or the first provider that has a key with its defaults.
 * A saved choice whose key is gone gives no provider: messages never move to
 * another provider unless an owner or admin picks it.
 */
export async function getWorkspaceAiSettings(
  env: AuditEnv,
  orgId: string,
): Promise<WorkspaceAiSettings> {
  const [saved, keys] = await env.AGENT_AUDIT.batch<SettingsRow | { name: string }>([
    env.AGENT_AUDIT.prepare(
      "SELECT provider, model, background_model, daily_reply_limit FROM workspace_ai_settings WHERE org_id = ?",
    ).bind(orgId),
    orgModelKeyNames(env, orgId),
  ]);
  const row = saved?.results[0] as SettingsRow | undefined;
  const withKey = new Set((keys?.results as { name: string }[]).map(({ name }) => name));
  if (row) {
    const dailyReplyLimit = Number(row.daily_reply_limit);
    if (!isSupportedModelProvider(row.provider) || !withKey.has(row.provider)) {
      return { provider: null, model: null, backgroundModel: null, dailyReplyLimit };
    }
    return {
      provider: row.provider,
      model: row.model,
      backgroundModel: row.background_model,
      dailyReplyLimit,
    };
  }
  const provider = ORG_MODEL_PROVIDERS.find((name) => withKey.has(name)) ?? null;
  const defaults = provider ? WORKSPACE_AI_DEFAULT_MODELS[provider] : null;
  return {
    provider,
    model: defaults?.model ?? null,
    backgroundModel: defaults?.backgroundModel ?? null,
    dailyReplyLimit: WORKSPACE_AI_DEFAULT_DAILY_REPLIES,
  };
}

export async function saveWorkspaceAiSettings(
  env: AuditEnv,
  orgId: string,
  settings: WorkspaceAiSettingsInput,
  updatedBy: string,
  now = Date.now(),
): Promise<void> {
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO workspace_ai_settings
       (org_id, provider, model, background_model, daily_reply_limit, updated_by, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(org_id) DO UPDATE SET
       provider = excluded.provider,
       model = excluded.model,
       background_model = excluded.background_model,
       daily_reply_limit = excluded.daily_reply_limit,
       updated_by = excluded.updated_by,
       updated_at = excluded.updated_at`,
  )
    .bind(
      orgId,
      settings.provider,
      settings.model,
      settings.backgroundModel,
      settings.dailyReplyLimit,
      updatedBy,
      now,
    )
    .run();
}

const utcDay = (now: number): string => new Date(now).toISOString().slice(0, 10);

/** Counts one reply for today, in one statement. False when the limit is reached. */
export async function reserveWorkspaceAiReply(
  env: AuditEnv,
  orgId: string,
  limit: number,
  now: number,
): Promise<boolean> {
  const result = await env.AGENT_AUDIT.prepare(
    `INSERT INTO workspace_ai_daily_usage (org_id, day, replies)
     SELECT ?, ?, 1 WHERE ? > 0
     ON CONFLICT(org_id, day) DO UPDATE SET replies = replies + 1 WHERE replies < ?`,
  )
    .bind(orgId, utcDay(now), limit, limit)
    .run();
  return result.meta.changes === 1;
}

/** Gives one counted reply back, for a message that the AI provider refused before it did any work. */
export async function releaseWorkspaceAiReply(
  env: AuditEnv,
  orgId: string,
  now: number,
): Promise<void> {
  await env.AGENT_AUDIT.prepare(
    "UPDATE workspace_ai_daily_usage SET replies = replies - 1 WHERE org_id = ? AND day = ? AND replies > 0",
  )
    .bind(orgId, utcDay(now))
    .run();
}

export async function countWorkspaceAiReplies(
  env: AuditEnv,
  orgId: string,
  now: number,
): Promise<number> {
  const row = await env.AGENT_AUDIT.prepare(
    "SELECT replies FROM workspace_ai_daily_usage WHERE org_id = ? AND day = ?",
  )
    .bind(orgId, utcDay(now))
    .first<{ replies: number }>();
  return Number(row?.replies ?? 0);
}
