/**
 * The only writer of the company brain tables (migration 0104_company_brain.sql).
 * Reads here are unfiltered by viewer: callers must pass rows through `brain-access.ts`
 * before anything leaves the Worker.
 */
import type {
  BrainClaimStatus,
  BrainEntityKind,
  BrainPredicate,
  BrainSourceKind,
} from "@shiba/shared";
import type { MatchEntity } from "./brain-match.js";
import { type BrainAliasKind, brainId, brainNameKey } from "./brain-text.js";

export interface BrainEntityRow {
  id: string;
  workspace_id: string;
  kind: BrainEntityKind;
  name: string;
  status: "active" | "merged" | "archived";
  merged_into: string | null;
  created_at: number;
  updated_at: number;
}

export interface BrainClaimRow {
  id: string;
  workspace_id: string;
  entity_id: string | null;
  subject: string;
  predicate: BrainPredicate;
  value: string;
  object_entity_id: string | null;
  source_kind: BrainSourceKind;
  source_id: string;
  source_version: number;
  source_scope: "personal" | "workspace";
  source_created_by: string;
  stated_at: number;
  invalid_at: number | null;
  status: BrainClaimStatus;
  supersedes: string | null;
  fingerprint: string;
  text_hash: string;
  confirmed_by: string | null;
  confirmed_at: number | null;
  created_at: number;
}

export interface NewBrainClaim {
  workspaceId: string;
  entityId: string | null;
  subject: string;
  predicate: BrainPredicate;
  value: string;
  objectEntityId: string | null;
  sourceKind: BrainSourceKind;
  sourceId: string;
  sourceVersion: number;
  sourceScope: "personal" | "workspace";
  sourceCreatedBy: string;
  statedAt: number;
  invalidAt: number | null;
  status: BrainClaimStatus;
  supersedes: string | null;
  fingerprint: string;
  textHash: string;
  confirmedBy: string | null;
  confirmedAt: number | null;
}

const ENTITY_COLUMNS = "id,workspace_id,kind,name,status,merged_into,created_at,updated_at";
const CLAIM_COLUMNS =
  "id,workspace_id,entity_id,subject,predicate,value,object_entity_id,source_kind,source_id,source_version," +
  "source_scope,source_created_by,stated_at,invalid_at,status,supersedes,fingerprint,text_hash,confirmed_by,confirmed_at,created_at";
const MAX_MERGE_HOPS = 5;

function toMatch(row: Pick<BrainEntityRow, "id" | "kind" | "name">): MatchEntity {
  return { id: row.id, kind: row.kind, name: row.name };
}

export function claimSearchText(subject: string, predicate: string, value: string): string {
  return `${subject} ${predicate.replace(/_/g, " ")} ${value}`;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Same fact, same fingerprint: subject, predicate and value, normalized. */
export function claimFingerprint(
  workspaceId: string,
  subject: string,
  predicate: string,
  value: string,
): Promise<string> {
  return sha256Hex(
    JSON.stringify([workspaceId, brainNameKey(subject), predicate, brainNameKey(value)]),
  );
}

export function claimTextHash(text: string): Promise<string> {
  return sha256Hex(text);
}

/** Vector ids hold the workspace too: the same text in two workspaces gets two vectors. */
export async function brainVectorId(workspaceId: string, textHash: string): Promise<string> {
  return `bvec_${(await sha256Hex(`${workspaceId}:${textHash}`)).slice(0, 48)}`;
}

export class BrainStore {
  constructor(
    private readonly db: D1Database,
    private readonly now: () => number = Date.now,
  ) {}

  async entity(workspaceId: string, id: string): Promise<BrainEntityRow | null> {
    return this.db
      .prepare(`SELECT ${ENTITY_COLUMNS} FROM brain_entities WHERE workspace_id=? AND id=?`)
      .bind(workspaceId, id)
      .first<BrainEntityRow>();
  }

  /** Follow human merges to the surviving entity. */
  async resolve(workspaceId: string, id: string): Promise<BrainEntityRow | null> {
    let current = await this.entity(workspaceId, id);
    for (
      let hop = 0;
      current?.status === "merged" && current.merged_into && hop < MAX_MERGE_HOPS;
      hop++
    ) {
      current = await this.entity(workspaceId, current.merged_into);
    }
    return current && current.status === "active" ? current : null;
  }

  async entitiesByAliases(
    workspaceId: string,
    aliases: Array<{ kind: BrainAliasKind; value: string }>,
  ): Promise<MatchEntity[]> {
    const hits: MatchEntity[] = [];
    for (const alias of aliases) {
      const row = await this.db
        .prepare(
          "SELECT entity_id FROM brain_aliases WHERE workspace_id=? AND alias_kind=? AND value=?",
        )
        .bind(workspaceId, alias.kind, alias.value)
        .first<{ entity_id: string }>();
      const entity = row ? await this.resolve(workspaceId, row.entity_id) : null;
      if (entity) hits.push(toMatch(entity));
    }
    return hits;
  }

  async entitiesByName(
    workspaceId: string,
    name: string,
    kind?: BrainEntityKind,
  ): Promise<MatchEntity[]> {
    const key = brainNameKey(name);
    const rows = await this.db
      .prepare(
        `SELECT id,kind,name FROM brain_entities WHERE workspace_id=? AND status='active' AND name_key=?${kind ? " AND kind=?" : ""} LIMIT 10`,
      )
      .bind(workspaceId, key, ...(kind ? [kind] : []))
      .all<BrainEntityRow>();
    return rows.results.map(toMatch);
  }

  /** Same-kind entities whose name shares the subject's first or last word: candidates only. */
  async entitiesByPrefix(
    workspaceId: string,
    name: string,
    kind: BrainEntityKind,
  ): Promise<MatchEntity[]> {
    const tokens = brainNameKey(name).split(" ").filter(Boolean);
    const first = tokens[0];
    const last = tokens.at(-1);
    if (!first || !last) return [];
    // First word ("Ada" → "Ada Lovelace"), last word ("Lovelace" → "Ada Lovelace"), or the
    // record's name inside a longer one. partialNameMatch makes the final call.
    const rows = await this.db
      .prepare(
        `SELECT id,kind,name FROM brain_entities
       WHERE workspace_id=? AND status='active' AND kind=?
         AND (name_key=? OR name_key LIKE ? || ' %' OR name_key LIKE '% ' || ? OR ? LIKE name_key || ' %')
       LIMIT 20`,
      )
      .bind(workspaceId, kind, first, first, last, brainNameKey(name))
      .all<BrainEntityRow>();
    return rows.results.map(toMatch);
  }

  async createEntity(workspaceId: string, kind: BrainEntityKind, name: string): Promise<string> {
    const id = brainId("bent");
    const now = this.now();
    await this.db
      .prepare(
        `INSERT INTO brain_entities (id,workspace_id,kind,name,name_key,status,created_at,updated_at) VALUES (?,?,?,?,?,'active',?,?)`,
      )
      .bind(id, workspaceId, kind, name.trim().slice(0, 120), brainNameKey(name), now, now)
      .run();
    await this.addAlias(workspaceId, { kind: "name", value: brainNameKey(name) }, id);
    return id;
  }

  /** First writer wins: an alias never moves to another entity without a human merge. */
  async addAlias(
    workspaceId: string,
    alias: { kind: BrainAliasKind; value: string },
    entityId: string,
  ): Promise<void> {
    if (!alias.value) return;
    await this.db
      .prepare(
        "INSERT OR IGNORE INTO brain_aliases (workspace_id,alias_kind,value,entity_id,created_at) VALUES (?,?,?,?,?)",
      )
      .bind(workspaceId, alias.kind, alias.value, entityId, this.now())
      .run();
  }

  async aliases(
    workspaceId: string,
    entityId: string,
  ): Promise<Array<{ kind: string; value: string }>> {
    const rows = await this.db
      .prepare(
        "SELECT alias_kind AS kind, value FROM brain_aliases WHERE workspace_id=? AND entity_id=? ORDER BY alias_kind, value",
      )
      .bind(workspaceId, entityId)
      .all<{ kind: string; value: string }>();
    return rows.results;
  }

  /** Live claims of one entity and predicate, excluding one source (its own earlier versions are retired separately). */
  async liveClaims(
    workspaceId: string,
    entityId: string,
    predicate: BrainPredicate,
  ): Promise<BrainClaimRow[]> {
    const rows = await this.db
      .prepare(
        `SELECT ${CLAIM_COLUMNS} FROM brain_claims WHERE workspace_id=? AND entity_id=? AND predicate=? AND status IN ('current','conflict')`,
      )
      .bind(workspaceId, entityId, predicate)
      .all<BrainClaimRow>();
    return rows.results;
  }

  /**
   * A new version of a file or note replaces its earlier unconfirmed claims. A retry of the
   * same version deletes its own unconfirmed write first, so delivery is idempotent. Older
   * versions' pending claims become rejected (stale). Confirmed claims are never touched:
   * a later extraction does not overwrite what a person accepted or stated.
   */
  async retireSource(kind: BrainSourceKind, sourceId: string, version: number): Promise<void> {
    const now = this.now();
    await this.db.batch([
      this.db
        .prepare(
          `DELETE FROM brain_claims_fts WHERE claim_id IN (
           SELECT id FROM brain_claims WHERE source_kind=? AND source_id=? AND source_version=? AND confirmed_at IS NULL)`,
        )
        .bind(kind, sourceId, version),
      this.db
        .prepare(
          "DELETE FROM brain_claims WHERE source_kind=? AND source_id=? AND source_version=? AND confirmed_at IS NULL",
        )
        .bind(kind, sourceId, version),
      this.db
        .prepare(
          `UPDATE brain_claims SET status='rejected', invalid_at=COALESCE(invalid_at, ?)
         WHERE source_kind=? AND source_id=? AND source_version<? AND confirmed_at IS NULL AND status IN ('pending','unresolved')`,
        )
        .bind(now, kind, sourceId, version),
    ]);
  }

  /**
   * True when this fact was dismissed anywhere in the workspace, or the same source already
   * holds it: in this version, as a fact a person confirmed that is still live, or (for a room,
   * which has no versions) still waiting for review. Each source keeps its own copy, so archiving
   * one file never hides a fact that another readable source also states. A history copy does
   * not block a later version that states the old value again, and a stale pending copy from an
   * older version does not block the newer version's copy.
   */
  async knownFingerprint(
    workspaceId: string,
    fingerprint: string,
    source: { kind: BrainSourceKind; id: string; version: number },
  ): Promise<boolean> {
    const dismissed = await this.db
      .prepare("SELECT 1 AS hit FROM brain_dismissed WHERE workspace_id=? AND fingerprint=?")
      .bind(workspaceId, fingerprint)
      .first<{ hit: number }>();
    if (dismissed) return true;
    const existing = await this.db
      .prepare(
        `SELECT 1 AS hit FROM brain_claims
         WHERE workspace_id=? AND fingerprint=? AND source_kind=? AND source_id=? AND status<>'rejected'
           AND (source_version=?
             OR (confirmed_at IS NOT NULL AND status<>'history')
             OR (source_kind='room' AND status IN ('pending','unresolved')))
         LIMIT 1`,
      )
      .bind(workspaceId, fingerprint, source.kind, source.id, source.version)
      .first<{ hit: number }>();
    return Boolean(existing);
  }

  async dismissClaim(workspaceId: string, claimId: string, actorUserId: string): Promise<void> {
    const claim = await this.claim(workspaceId, claimId);
    if (!claim) return;
    const now = this.now();
    await this.db.batch([
      this.db
        .prepare(
          "UPDATE brain_claims SET status='rejected', invalid_at=COALESCE(invalid_at, ?) WHERE workspace_id=? AND id=?",
        )
        .bind(now, workspaceId, claimId),
      this.db.prepare("DELETE FROM brain_claims_fts WHERE claim_id=?").bind(claimId),
      this.db
        .prepare(
          "INSERT OR IGNORE INTO brain_dismissed (workspace_id,fingerprint,dismissed_by,created_at) VALUES (?,?,?,?)",
        )
        .bind(workspaceId, claim.fingerprint, actorUserId, now),
    ]);
  }

  /** Mark a claim as accepted or stated by a person, with the status its freshness decision gave. */
  async confirmClaim(
    workspaceId: string,
    claimId: string,
    actorUserId: string,
    decision: {
      status: "current" | "history" | "conflict";
      invalidAt: number | null;
      supersedes: string | null;
    },
  ): Promise<void> {
    await this.db
      .prepare(
        `UPDATE brain_claims SET status=?, invalid_at=?, supersedes=?, confirmed_by=?, confirmed_at=? WHERE workspace_id=? AND id=?`,
      )
      .bind(
        decision.status,
        decision.invalidAt,
        decision.supersedes,
        actorUserId,
        this.now(),
        workspaceId,
        claimId,
      )
      .run();
  }

  async hasVector(workspaceId: string, textHash: string): Promise<boolean> {
    return Boolean(
      await this.db
        .prepare("SELECT 1 AS hit FROM brain_vectors WHERE workspace_id=? AND text_hash=?")
        .bind(workspaceId, textHash)
        .first<{ hit: number }>(),
    );
  }

  async addVector(workspaceId: string, textHash: string): Promise<void> {
    await this.db
      .prepare(
        "INSERT OR IGNORE INTO brain_vectors (workspace_id,text_hash,created_at) VALUES (?,?,?)",
      )
      .bind(workspaceId, textHash, this.now())
      .run();
  }

  /** Vectors no live claim uses any more. */
  async orphanVectors(limit = 100): Promise<Array<{ workspace_id: string; text_hash: string }>> {
    const rows = await this.db
      .prepare(
        `SELECT v.workspace_id, v.text_hash FROM brain_vectors v
       WHERE NOT EXISTS (SELECT 1 FROM brain_claims c WHERE c.workspace_id=v.workspace_id AND c.text_hash=v.text_hash AND c.status IN ('current','conflict'))
       LIMIT ?`,
      )
      .bind(limit)
      .all<{ workspace_id: string; text_hash: string }>();
    return rows.results;
  }

  async removeVectors(rows: Array<{ workspace_id: string; text_hash: string }>): Promise<void> {
    for (const row of rows) {
      await this.db
        .prepare("DELETE FROM brain_vectors WHERE workspace_id=? AND text_hash=?")
        .bind(row.workspace_id, row.text_hash)
        .run();
    }
  }

  /** Remove the marker only while no live claim uses the text. Returns true when it was removed. */
  async removeOrphanVector(workspaceId: string, textHash: string): Promise<boolean> {
    const result = await this.db
      .prepare(
        `DELETE FROM brain_vectors WHERE workspace_id=? AND text_hash=?
         AND NOT EXISTS (SELECT 1 FROM brain_claims c WHERE c.workspace_id=? AND c.text_hash=? AND c.status IN ('current','conflict'))`,
      )
      .bind(workspaceId, textHash, workspaceId, textHash)
      .run();
    return (result.meta?.changes ?? 0) > 0;
  }

  /** A live claim with this text, if any (used to rebuild a vector that cleanup removed). */
  async liveClaimByTextHash(workspaceId: string, textHash: string): Promise<BrainClaimRow | null> {
    return this.db
      .prepare(
        `SELECT ${CLAIM_COLUMNS} FROM brain_claims WHERE workspace_id=? AND text_hash=? AND status IN ('current','conflict') LIMIT 1`,
      )
      .bind(workspaceId, textHash)
      .first<BrainClaimRow>();
  }

  /** Live claims whose text matches one of these vectors. */
  async claimsByTextHashes(workspaceId: string, hashes: string[]): Promise<BrainClaimRow[]> {
    if (!hashes.length) return [];
    const rows = await this.db
      .prepare(
        `SELECT ${CLAIM_COLUMNS} FROM brain_claims WHERE workspace_id=? AND status IN ('current','conflict') AND text_hash IN (SELECT value FROM json_each(?))`,
      )
      .bind(workspaceId, JSON.stringify(hashes))
      .all<BrainClaimRow>();
    return rows.results;
  }

  async insertClaim(claim: NewBrainClaim): Promise<string> {
    const id = brainId("bclm");
    const now = this.now();
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO brain_claims (${CLAIM_COLUMNS}) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .bind(
          id,
          claim.workspaceId,
          claim.entityId,
          claim.subject,
          claim.predicate,
          claim.value,
          claim.objectEntityId,
          claim.sourceKind,
          claim.sourceId,
          claim.sourceVersion,
          claim.sourceScope,
          claim.sourceCreatedBy,
          claim.statedAt,
          claim.invalidAt,
          claim.status,
          claim.supersedes,
          claim.fingerprint,
          claim.textHash,
          claim.confirmedBy,
          claim.confirmedAt,
          now,
        ),
      this.db
        .prepare("INSERT INTO brain_claims_fts (claim_id, workspace_id, text) VALUES (?,?,?)")
        .bind(id, claim.workspaceId, claimSearchText(claim.subject, claim.predicate, claim.value)),
    ]);
    return id;
  }

  async updateClaimStatus(
    id: string,
    status: "history" | "conflict" | "current",
    invalidAt: number | null,
  ): Promise<void> {
    await this.db
      .prepare("UPDATE brain_claims SET status=?, invalid_at=? WHERE id=?")
      .bind(status, invalidAt, id)
      .run();
  }

  async claim(workspaceId: string, id: string): Promise<BrainClaimRow | null> {
    return this.db
      .prepare(`SELECT ${CLAIM_COLUMNS} FROM brain_claims WHERE workspace_id=? AND id=?`)
      .bind(workspaceId, id)
      .first<BrainClaimRow>();
  }

  /** Claims about an entity (subject) and claims that point at it (object). */
  async entityClaims(
    workspaceId: string,
    entityId: string,
    includeHistory: boolean,
  ): Promise<BrainClaimRow[]> {
    const statuses = includeHistory ? "('current','conflict','history')" : "('current','conflict')";
    const rows = await this.db
      .prepare(
        `SELECT ${CLAIM_COLUMNS} FROM brain_claims
       WHERE workspace_id=? AND (entity_id=? OR object_entity_id=?) AND status IN ${statuses}
       ORDER BY stated_at DESC LIMIT 200`,
      )
      .bind(workspaceId, entityId, entityId)
      .all<BrainClaimRow>();
    return rows.results;
  }

  async anyEntityClaims(workspaceId: string, entityId: string): Promise<BrainClaimRow[]> {
    const rows = await this.db
      .prepare(
        `SELECT ${CLAIM_COLUMNS} FROM brain_claims WHERE workspace_id=? AND (entity_id=? OR object_entity_id=?) AND status<>'rejected' LIMIT 200`,
      )
      .bind(workspaceId, entityId, entityId)
      .all<BrainClaimRow>();
    return rows.results;
  }

  async searchClaims(workspaceId: string, match: string, limit: number): Promise<BrainClaimRow[]> {
    const rows = await this.db
      .prepare(
        `SELECT ${CLAIM_COLUMNS.split(",")
          .map((column) => `c.${column}`)
          .join(",")}
       FROM brain_claims_fts f JOIN brain_claims c ON c.id = f.claim_id
       WHERE brain_claims_fts MATCH ? AND f.workspace_id = ? AND c.workspace_id = ? AND c.status IN ('current','conflict')
       ORDER BY bm25(brain_claims_fts) LIMIT ?`,
      )
      .bind(match, workspaceId, workspaceId, limit)
      .all<BrainClaimRow>();
    return rows.results;
  }

  async openClaims(workspaceId: string, limit = 50): Promise<BrainClaimRow[]> {
    const rows = await this.db
      .prepare(
        `SELECT ${CLAIM_COLUMNS} FROM brain_claims WHERE workspace_id=? AND status IN ('pending','unresolved','conflict') ORDER BY created_at DESC LIMIT ?`,
      )
      .bind(workspaceId, limit)
      .all<BrainClaimRow>();
    return rows.results;
  }

  async listEntities(
    workspaceId: string,
    kind: BrainEntityKind | undefined,
    limit = 200,
  ): Promise<BrainEntityRow[]> {
    const rows = await this.db
      .prepare(
        `SELECT ${ENTITY_COLUMNS} FROM brain_entities WHERE workspace_id=? AND status='active'${kind ? " AND kind=?" : ""} ORDER BY name_key LIMIT ?`,
      )
      .bind(workspaceId, ...(kind ? [kind] : []), limit)
      .all<BrainEntityRow>();
    return rows.results;
  }

  /** Entities with live claims stated in one room: the room's own people and projects. */
  async roomEntities(workspaceId: string, roomId: string, limit = 20): Promise<BrainEntityRow[]> {
    const rows = await this.db
      .prepare(
        `SELECT ${ENTITY_COLUMNS.split(",")
          .map((column) => `e.${column}`)
          .join(",")}, MAX(c.stated_at) AS last_stated
       FROM brain_claims c JOIN brain_entities e ON e.id = c.entity_id AND e.workspace_id = c.workspace_id
       WHERE c.workspace_id=? AND c.source_kind='room' AND c.source_id=? AND c.status IN ('current','conflict') AND e.status='active'
       GROUP BY e.id ORDER BY last_stated DESC LIMIT ?`,
      )
      .bind(workspaceId, roomId, limit)
      .all<BrainEntityRow>();
    return rows.results;
  }

  async recordCorrection(
    workspaceId: string,
    actorUserId: string,
    action: string,
    payload: unknown,
  ): Promise<void> {
    await this.db
      .prepare(
        "INSERT INTO brain_corrections (id,workspace_id,actor_user_id,action,payload_json,created_at) VALUES (?,?,?,?,?,?)",
      )
      .bind(brainId("bcor"), workspaceId, actorUserId, action, JSON.stringify(payload), this.now())
      .run();
  }

  /**
   * Human merge: aliases and claims move to the surviving entity; the merged one keeps a pointer.
   * One batch (one transaction). The first statement marks `from` merged only while both records
   * are still active; every later statement runs only if that mark holds. So of two opposing
   * merges (A into B, B into A) only the first applies, and a stale merge moves nothing.
   * Returns false when the merge did not apply.
   */
  async mergeEntities(workspaceId: string, fromId: string, intoId: string): Promise<boolean> {
    if (fromId === intoId) return false;
    const now = this.now();
    const merged = `EXISTS (SELECT 1 FROM brain_entities m WHERE m.workspace_id=? AND m.id=? AND m.status='merged' AND m.merged_into=?)`;
    const results = await this.db.batch([
      this.db
        .prepare(
          `UPDATE brain_entities SET status='merged', merged_into=?, updated_at=?
           WHERE workspace_id=? AND id=? AND status='active'
             AND EXISTS (SELECT 1 FROM brain_entities t WHERE t.workspace_id=? AND t.id=? AND t.status='active')`,
        )
        .bind(intoId, now, workspaceId, fromId, workspaceId, intoId),
      this.db
        .prepare(
          `UPDATE OR IGNORE brain_aliases SET entity_id=? WHERE workspace_id=? AND entity_id=? AND ${merged}`,
        )
        .bind(intoId, workspaceId, fromId, workspaceId, fromId, intoId),
      this.db
        .prepare(
          `UPDATE brain_claims SET entity_id=? WHERE workspace_id=? AND entity_id=? AND ${merged}`,
        )
        .bind(intoId, workspaceId, fromId, workspaceId, fromId, intoId),
      this.db
        .prepare(
          `UPDATE brain_claims SET object_entity_id=? WHERE workspace_id=? AND object_entity_id=? AND ${merged}`,
        )
        .bind(intoId, workspaceId, fromId, workspaceId, fromId, intoId),
      this.db
        .prepare(
          `UPDATE brain_entities SET updated_at=? WHERE workspace_id=? AND id=? AND ${merged}`,
        )
        .bind(now, workspaceId, intoId, workspaceId, fromId, intoId),
    ]);
    return (results[0]?.meta?.changes ?? 0) > 0;
  }

  async resolveClaim(workspaceId: string, claimId: string, entityId: string): Promise<void> {
    await this.db
      .prepare(
        "UPDATE brain_claims SET entity_id=?, status='pending' WHERE workspace_id=? AND id=? AND status='unresolved'",
      )
      .bind(entityId, workspaceId, claimId)
      .run();
  }

  /**
   * A person's edit: new value, new fingerprint and text hash. The caller confirms the claim.
   * `objectEntityId` replaces the linked record together with the value, so a `reports_to`
   * edit never keeps pointing at the old person.
   */
  async editClaimValue(
    workspaceId: string,
    claimId: string,
    value: string,
    objectEntityId: string | null,
  ): Promise<BrainClaimRow | null> {
    const claim = await this.claim(workspaceId, claimId);
    if (!claim) return null;
    const text = claimSearchText(claim.subject, claim.predicate, value);
    const fingerprint = await claimFingerprint(workspaceId, claim.subject, claim.predicate, value);
    const textHash = await claimTextHash(text);
    await this.db.batch([
      this.db
        .prepare(
          "UPDATE brain_claims SET value=?, object_entity_id=?, fingerprint=?, text_hash=? WHERE workspace_id=? AND id=?",
        )
        .bind(value, objectEntityId, fingerprint, textHash, workspaceId, claimId),
      this.db.prepare("UPDATE brain_claims_fts SET text=? WHERE claim_id=?").bind(text, claimId),
    ]);
    return this.claim(workspaceId, claimId);
  }

  async roomCursor(workspaceId: string, roomId: string): Promise<number> {
    const row = await this.db
      .prepare(
        "SELECT last_message_at FROM brain_source_cursors WHERE workspace_id=? AND room_id=?",
      )
      .bind(workspaceId, roomId)
      .first<{ last_message_at: number }>();
    return row?.last_message_at ?? 0;
  }

  async setRoomCursor(workspaceId: string, roomId: string, lastMessageAt: number): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO brain_source_cursors (workspace_id,room_id,last_message_at,updated_at) VALUES (?,?,?,?)
       ON CONFLICT(workspace_id,room_id) DO UPDATE SET last_message_at=MAX(last_message_at, excluded.last_message_at), updated_at=excluded.updated_at`,
      )
      .bind(workspaceId, roomId, lastMessageAt, this.now())
      .run();
  }
}
