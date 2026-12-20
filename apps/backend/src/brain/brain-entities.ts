/**
 * Entity resolution against stored records: aliases, normalized names, then first-name
 * candidates (`decideMatch`). New people are linked to the chat identity with the same
 * display name when exactly one exists, so later Slack or Teams mentions match directly.
 */
import type { BrainEntityKind } from "@shiba/shared";
import type { Env } from "../env.js";
import { collaborationWorkspaceFor } from "./brain-access.js";
import { decideMatch, type MatchEntity } from "./brain-match.js";
import type { BrainStore } from "./brain-store.js";
import { brainAliasOf, brainNameKey } from "./brain-text.js";

export interface ResolvedEntity {
  entityId: string | null;
  created: boolean;
  candidates: MatchEntity[];
}

export async function resolveEntity(
  env: Env,
  store: BrainStore,
  workspaceId: string,
  name: string,
  kind: BrainEntityKind,
  rawAliases: string[],
): Promise<ResolvedEntity> {
  const aliases = rawAliases.flatMap((raw) => {
    const alias = brainAliasOf(raw);
    return alias && alias.kind !== "name" ? [alias] : [];
  });
  const decision = decideMatch({
    kind,
    name,
    aliasHits: await store.entitiesByAliases(workspaceId, aliases),
    nameHits: await store.entitiesByName(workspaceId, name, kind),
    prefixHits: await store.entitiesByPrefix(workspaceId, name, kind),
  });
  if (decision.type === "unresolved")
    return { entityId: null, created: false, candidates: decision.candidates };
  const created = decision.type === "create";
  const entityId =
    decision.type === "match"
      ? decision.entityId
      : await store.createEntity(workspaceId, kind, name);
  for (const alias of aliases) await store.addAlias(workspaceId, alias, entityId);
  if (created && kind === "person") await seedChatIdentity(env, store, workspaceId, entityId, name);
  return { entityId, created, candidates: [] };
}

/** Link a new person to the one chat identity with the same display name, if exactly one exists. */
async function seedChatIdentity(
  env: Env,
  store: BrainStore,
  workspaceId: string,
  entityId: string,
  name: string,
): Promise<void> {
  type Identity = {
    provider: string;
    external_user_id: string;
    shiba_user_id: string | null;
    display_name: string;
  };
  const rows = await env.AGENT_AUDIT.prepare(
    "SELECT provider, external_user_id, shiba_user_id, display_name FROM sync_identities WHERE workspace_id=? AND display_name IS NOT NULL LIMIT 500",
  )
    .bind(collaborationWorkspaceFor(workspaceId))
    .all<Identity>()
    .catch(() => ({ results: [] as Identity[] }));
  const key = brainNameKey(name);
  const matches = rows.results.filter((row) => brainNameKey(row.display_name) === key);
  if (matches.length !== 1) return;
  const identity = matches[0]!;
  await store.addAlias(
    workspaceId,
    {
      kind: identity.provider === "teams" ? "teams_user" : "slack_user",
      value: identity.external_user_id,
    },
    entityId,
  );
  if (identity.shiba_user_id?.includes("@"))
    await store.addAlias(
      workspaceId,
      { kind: "email", value: identity.shiba_user_id.toLowerCase() },
      entityId,
    );
}
