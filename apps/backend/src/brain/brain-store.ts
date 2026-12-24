/**
 * The only writer of the company brain tables (migration 0107_company_brain.sql), except
 * `brain_vectors` (`brain-vectors.ts`).
 * Reads here are unfiltered by viewer: callers must pass rows through `brain-access.ts`
 * before anything leaves the Worker.
 */
import {
  BRAIN_AUTO_ACCEPT_ACTOR_PREFIX,
  type BrainClaimStatus,
  type BrainCorrection,
  type BrainEntityKind,
  type BrainPredicate,
  type BrainSourceKind,
  type BrainTrustedSourceKind,
  brainPredicateSchema,
} from "@shiba/shared";
import type { MatchEntity } from "./brain-match.js";
import { type BrainAliasKind, brainId, brainNameKey } from "./brain-text.js";
import { brainAudience } from "./brain-freshness.js";

/**
 * Rows per page for reads that must see every row before access is checked. A reader pages on
 * until a page comes back short, so no row is cut off before the access check.
 */
export const BRAIN_PAGE_ROWS = 500;

/** One page of a paged read. */
export interface BrainPage {
  limit: number;
  offset: number;
}

/** Follow merge pointers from the bound entity id to the surviving record. */
const SURVIVOR_OF_BOUND_ID = `(WITH RECURSIVE chain(id, hop) AS (
  SELECT ?, 0
  UNION ALL
  SELECT e.merged_into, chain.hop + 1 FROM brain_entities e JOIN chain ON e.id = chain.id
  WHERE e.status = 'merged' AND e.merged_into IS NOT NULL AND chain.hop < 10
) SELECT id FROM chain ORDER BY hop DESC LIMIT 1)`;

/** A person's change to a claim's value; it lands in the same batch as its confirmation. */
export interface BrainClaimEdit {
  value: string;
  /** The value the person edited. The edit lands only while the fact still has it. */
  previousValue: string;
  objectEntityId: string | null;
  fingerprint: string;
  textHash: string;
  text: string;
}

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
  /** When a person last confirmed the fact is still true; NULL means `confirmed_at`. */
  verified_at: number | null;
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
  /** Aliases the model proposed for the subject; they apply only when a person accepts the claim. */
  pendingAliases?: Array<{ kind: string; value: string }>;
}

const ENTITY_COLUMNS = "id,workspace_id,kind,name,status,merged_into,created_at,updated_at";
/** Columns a new claim is inserted with; `verified_at` starts NULL and is set by a person. */
const INSERT_CLAIM_COLUMNS =
  "id,workspace_id,entity_id,subject,predicate,value,object_entity_id,source_kind,source_id,source_version," +
  "source_scope,source_created_by,stated_at,invalid_at,status,supersedes,fingerprint,text_hash,confirmed_by,confirmed_at,created_at";
const CLAIM_COLUMNS = `${INSERT_CLAIM_COLUMNS},verified_at`;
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

/** True when the fact was accepted automatically and no person has edited it since. */
export function isAutoAcceptedClaim(claim: Pick<BrainClaimRow, "confirmed_by">): boolean {
  return Boolean(claim.confirmed_by?.startsWith(BRAIN_AUTO_ACCEPT_ACTOR_PREFIX));
}

/** Who can read this claim's source, for the audience rules in `brain-freshness.ts`. */
export function claimAudience(
  row: Pick<BrainClaimRow, "source_kind" | "source_id" | "source_scope" | "source_created_by">,
): string {
  return brainAudience({
    sourceKind: row.source_kind,
    sourceId: row.source_id,
    sourceScope: row.source_scope,
    sourceCreatedBy: row.source_created_by,
  });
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

  /**
   * Records these aliases point to. With `pending`, an alias that is not in the index yet also
   * matches the one record a claim still waiting for review proposed it for; this only matches
   * and binds nothing.
   */
  async entitiesByAliases(
    workspaceId: string,
    aliases: Array<{ kind: BrainAliasKind; value: string }>,
    options: { pending?: boolean } = {},
  ): Promise<MatchEntity[]> {
    const hits: MatchEntity[] = [];
    for (const alias of aliases) {
      const row = await this.db
        .prepare(
          "SELECT entity_id FROM brain_aliases WHERE workspace_id=? AND alias_kind=? AND value=?",
        )
        .bind(workspaceId, alias.kind, alias.value)
        .first<{ entity_id: string }>();
      let entityId = row?.entity_id ?? null;
      if (!entityId && options.pending) {
        const waiting = await this.db
          .prepare(
            `SELECT DISTINCT c.entity_id FROM brain_claim_aliases a JOIN brain_claims c ON c.id = a.claim_id
             WHERE a.workspace_id=? AND a.alias_kind=? AND a.value=? AND c.entity_id IS NOT NULL
               AND c.status IN ('pending','unresolved') LIMIT 2`,
          )
          .bind(workspaceId, alias.kind, alias.value)
          .all<{ entity_id: string }>();
        // Two records waiting on the same alias is a question for a person, not a match.
        if (waiting.results.length === 1) entityId = waiting.results[0]!.entity_id;
      }
      const entity = entityId ? await this.resolve(workspaceId, entityId) : null;
      if (entity) hits.push(toMatch(entity));
    }
    return hits;
  }

  /** The accepted claim an indexed alias came from, or null (taught names, chat identities). */
  async aliasClaimId(
    workspaceId: string,
    alias: { kind: BrainAliasKind; value: string },
  ): Promise<string | null> {
    const row = await this.db
      .prepare("SELECT claim_id FROM brain_aliases WHERE workspace_id=? AND alias_kind=? AND value=?")
      .bind(workspaceId, alias.kind, alias.value)
      .first<{ claim_id: string | null }>();
    return row?.claim_id ?? null;
  }

  async entitiesByName(
    workspaceId: string,
    name: string,
    kind?: BrainEntityKind,
    page?: BrainPage,
  ): Promise<MatchEntity[]> {
    const key = brainNameKey(name);
    // Without a page, the first 10 are enough: callers that match new facts check no access.
    const rows = await this.db
      .prepare(
        `SELECT id,kind,name FROM brain_entities WHERE workspace_id=? AND status='active' AND name_key=?${kind ? " AND kind=?" : ""}
         ${page ? "ORDER BY id LIMIT ? OFFSET ?" : "LIMIT 10"}`,
      )
      .bind(workspaceId, key, ...(kind ? [kind] : []), ...(page ? [page.limit, page.offset] : []))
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

  /**
   * A new record, or the record that got this name first. Two long writes of one workspace can
   * overlap, and both can look for the same new person before either one adds it. So the check and
   * the insert are one statement.
   */
  async createEntity(workspaceId: string, kind: BrainEntityKind, name: string): Promise<string> {
    const id = brainId("bent");
    const now = this.now();
    const nameKey = brainNameKey(name);
    const inserted = await this.db
      .prepare(
        `INSERT INTO brain_entities (id,workspace_id,kind,name,name_key,status,created_at,updated_at)
         SELECT ?,?,?,?,?,'active',?,?
         WHERE NOT EXISTS (SELECT 1 FROM brain_entities WHERE workspace_id=? AND status='active' AND kind=? AND name_key=?)`,
      )
      .bind(id, workspaceId, kind, name.trim().slice(0, 120), nameKey, now, now, workspaceId, kind, nameKey)
      .run();
    if (!inserted.meta.changes) {
      const [first] = await this.entitiesByName(workspaceId, name, kind);
      // The other record can be merged away between the two statements. Then a new one is right.
      return first ? first.id : this.createEntity(workspaceId, kind, name);
    }
    await this.addAlias(workspaceId, { kind: "name", value: brainNameKey(name) }, id);
    return id;
  }

  /**
   * First writer wins: an alias never moves to another entity without a human merge.
   * `addedBy` is the person who gave this name (add_alias); readers who can see the record use
   * such a name even when no fact repeats it. `claimId` is the fact the name comes from
   * (resolve_claim); only readers of that fact use it. A person who gives a name that this same
   * record already has from a fact or the system makes it a person's name.
   */
  async addAlias(
    workspaceId: string,
    alias: { kind: BrainAliasKind; value: string },
    entityId: string,
    from: { addedBy?: string; claimId?: string } = {},
  ): Promise<void> {
    if (!alias.value) return;
    await this.db
      .prepare(
        `INSERT INTO brain_aliases (workspace_id,alias_kind,value,entity_id,created_at,added_by,claim_id) VALUES (?,?,?,?,?,?,?)
         ON CONFLICT (workspace_id,alias_kind,value) DO UPDATE SET added_by=excluded.added_by, claim_id=NULL
         WHERE excluded.added_by IS NOT NULL AND brain_aliases.added_by IS NULL AND brain_aliases.entity_id=excluded.entity_id`,
      )
      .bind(workspaceId, alias.kind, alias.value, entityId, this.now(), from.addedBy ?? null, from.claimId ?? null)
      .run();
  }

  /** Name aliases a person gave this record. */
  async personNames(workspaceId: string, entityId: string): Promise<string[]> {
    const rows = await this.db
      .prepare(
        "SELECT value FROM brain_aliases WHERE workspace_id=? AND entity_id=? AND alias_kind='name' AND added_by IS NOT NULL",
      )
      .bind(workspaceId, entityId)
      .all<{ value: string }>();
    return rows.results.map((row) => row.value);
  }

  /**
   * The names facts use for a record, one row per name and source, newest first: the subject of
   * each claim about it and the value of each claim that points at it. Grouping by source keeps
   * a record with many facts from one source to a few rows, so readable names are not cut off
   * behind facts the reader cannot see. Only accepted facts count, unless `pending` is set
   * (review pages, where the facts waiting for review are the point). Returns one page of
   * `BRAIN_PAGE_ROWS` rows; the reader pages on, so no name is cut off before access is checked.
   */
  async nameClaims(
    workspaceId: string,
    entityId: string,
    options: { pending?: boolean; offset?: number } = {},
  ): Promise<
    Array<
      Pick<
        BrainClaimRow,
        | "workspace_id"
        | "entity_id"
        | "object_entity_id"
        | "subject"
        | "value"
        | "source_kind"
        | "source_id"
        | "source_version"
        | "source_scope"
        | "source_created_by"
        | "confirmed_at"
        | "stated_at"
      >
    >
  > {
    const statuses = options.pending
      ? "('current','history','conflict','pending','unresolved')"
      : "('current','history','conflict')";
    const rows = await this.db
      .prepare(
        `SELECT workspace_id, entity_id, object_entity_id, subject, value, source_kind, source_id,
                source_version, source_scope, source_created_by,
                MAX(confirmed_at) AS confirmed_at, MAX(stated_at) AS stated_at
         FROM (SELECT workspace_id, entity_id, object_entity_id, subject,
                      CASE WHEN object_entity_id=? THEN value ELSE '' END AS value,
                      source_kind, source_id, source_version, source_scope, source_created_by,
                      confirmed_at, stated_at, confirmed_at IS NULL AS unconfirmed
               FROM brain_claims
               WHERE workspace_id=? AND (entity_id=? OR object_entity_id=?) AND status IN ${statuses}
                 ${options.pending ? "" : "AND confirmed_at IS NOT NULL"})
         GROUP BY entity_id, object_entity_id, subject, value, source_kind, source_id, source_version,
                  source_scope, source_created_by, unconfirmed
         ORDER BY stated_at DESC, source_kind, source_id, source_version, entity_id, object_entity_id,
                  subject, value, unconfirmed
         LIMIT ? OFFSET ?`,
      )
      .bind(entityId, workspaceId, entityId, entityId, BRAIN_PAGE_ROWS, options.offset ?? 0)
      .all();
    return rows.results as never;
  }

  /**
   * Records that accepted facts name with this exact name (any case), for lookups. Returns one
   * page; the reader checks access on each record and pages on until it has enough.
   */
  async entitiesBySubject(workspaceId: string, name: string, page: BrainPage): Promise<string[]> {
    const rows = await this.db
      .prepare(
        `SELECT DISTINCT entity_id FROM brain_claims
         WHERE workspace_id=? AND subject=? COLLATE NOCASE AND entity_id IS NOT NULL
           AND confirmed_at IS NOT NULL AND status IN ('current','history','conflict')
         ORDER BY entity_id LIMIT ? OFFSET ?`,
      )
      .bind(workspaceId, name.trim(), page.limit, page.offset)
      .all<{ entity_id: string }>();
    return rows.results.map((row) => row.entity_id);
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
  async retireSource(
    kind: BrainSourceKind,
    sourceId: string,
    version: number,
    keepFingerprints: readonly string[] = [],
  ): Promise<void> {
    const now = this.now();
    // A completed multi-batch extraction keeps facts that are already persisted. Chunk the
    // bound JSON values so no single D1 string approaches its size limit.
    const keep: string[] = [];
    for (let i = 0; i < keepFingerprints.length; i += 500)
      keep.push(JSON.stringify(keepFingerprints.slice(i, i + 500)));
    const except = keep.length
      ? ` AND fingerprint NOT IN (${keep.map(() => "SELECT value FROM json_each(?)").join(" UNION ALL ")})`
      : "";
    await this.db.batch([
      this.db
        .prepare(
          `DELETE FROM brain_claims_fts WHERE claim_id IN (
           SELECT id FROM brain_claims WHERE source_kind=? AND source_id=? AND source_version=? AND confirmed_at IS NULL${except})`,
        )
        .bind(kind, sourceId, version, ...keep),
      // Proposed aliases of claims that go away (a retry of this version, or stale older ones).
      this.db
        .prepare(
          `DELETE FROM brain_claim_aliases WHERE claim_id IN (
           SELECT id FROM brain_claims WHERE source_kind=? AND source_id=? AND confirmed_at IS NULL
             AND (source_version<? OR (source_version=?${except})))`,
        )
        .bind(kind, sourceId, version, version, ...keep),
      this.db
        .prepare(
          `DELETE FROM brain_claims WHERE source_kind=? AND source_id=? AND source_version=? AND confirmed_at IS NULL${except}`,
        )
        .bind(kind, sourceId, version, ...keep),
      this.db
        .prepare(
          `UPDATE brain_claims SET status='rejected', invalid_at=COALESCE(invalid_at, ?)
         WHERE source_kind=? AND source_id=? AND source_version<? AND confirmed_at IS NULL AND status IN ('pending','unresolved')`,
        )
        .bind(now, kind, sourceId, version),
    ]);
  }

  /**
   * True when a person dismissed this fact from this same source, or the same source already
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
      .prepare(
        "SELECT 1 AS hit FROM brain_dismissals WHERE workspace_id=? AND fingerprint=? AND source_kind=? AND source_id=?",
      )
      .bind(workspaceId, fingerprint, source.kind, source.id)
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

  /**
   * Reject a claim and block its fingerprint. Returns the records whose group for this
   * predicate a caller should recompute: the one read first and the one the claim is on after
   * the write, which differ when a merge moved the claim in between.
   */
  /**
   * Dismiss a pending claim, or one side of a disagreement. Returns null when the claim was
   * accepted (or otherwise settled) since the caller read it: then nothing changes.
   */
  async dismissClaim(
    workspaceId: string,
    claimId: string,
    actorUserId: string,
  ): Promise<string[] | null> {
    const claim = await this.claim(workspaceId, claimId);
    if (!claim) return [];
    const now = this.now();
    // Every statement after the first runs only if this dismissal is the one that rejected it.
    const mine =
      "EXISTS (SELECT 1 FROM brain_claims r WHERE r.workspace_id=? AND r.id=? AND r.status='rejected' AND r.invalid_at=?)";
    const mineArgs = [workspaceId, claimId, now];
    const results = await this.db.batch([
      this.db
        .prepare(
          `UPDATE brain_claims SET status='rejected', invalid_at=?
           WHERE workspace_id=? AND id=? AND status IN ('pending','unresolved','conflict')
             AND (confirmed_at IS NULL OR status='conflict')`,
        )
        .bind(now, workspaceId, claimId),
      this.db.prepare(`DELETE FROM brain_claims_fts WHERE claim_id=? AND ${mine}`).bind(claimId, ...mineArgs),
      this.db
        .prepare(
          // Only this source is blocked: another source that states the same fact still gets
          // its own review item, which its own readers can accept.
          `INSERT OR IGNORE INTO brain_dismissals (workspace_id,fingerprint,source_kind,source_id,dismissed_by,created_at)
           SELECT ?,?,?,?,?,? WHERE ${mine}`,
        )
        .bind(workspaceId, claim.fingerprint, claim.source_kind, claim.source_id, actorUserId, now, ...mineArgs),
      // A dismissed side of a disagreement takes its accepted aliases with it, unless another
      // accepted claim on the same record proposed the same one.
      this.db
        .prepare(`DELETE FROM brain_aliases WHERE workspace_id=? AND claim_id=? AND ${mine}`)
        .bind(workspaceId, claimId, ...mineArgs),
      this.db
        .prepare(
          `INSERT OR IGNORE INTO brain_aliases (workspace_id,alias_kind,value,entity_id,created_at,claim_id)
           SELECT a.workspace_id, a.alias_kind, a.value, c.entity_id, ?, MIN(a.claim_id)
           FROM brain_claim_aliases a JOIN brain_claims c ON c.id = a.claim_id
           WHERE a.workspace_id=? AND c.workspace_id=? AND c.id<>? AND c.entity_id IS NOT NULL
             AND c.confirmed_at IS NOT NULL AND c.status IN ('current','history','conflict')
             AND EXISTS (SELECT 1 FROM brain_claim_aliases d WHERE d.claim_id=? AND d.alias_kind=a.alias_kind AND d.value=a.value)
             AND ${mine}
           GROUP BY a.alias_kind, a.value`,
        )
        .bind(now, workspaceId, workspaceId, claimId, claimId, ...mineArgs),
      this.db.prepare(`DELETE FROM brain_claim_aliases WHERE claim_id=? AND ${mine}`).bind(claimId, ...mineArgs),
      // A recompute that read the group before this dismissal must read it again. The group is
      // taken from the row inside this transaction, so a merge that moved the claim after the
      // read above still bumps the group the claim is in now.
      this.db
        .prepare(
          `INSERT INTO brain_group_locks (workspace_id,entity_id,predicate,token,updated_at)
           SELECT workspace_id, entity_id, predicate, ?, ? FROM brain_claims
           WHERE workspace_id=? AND id=? AND entity_id IS NOT NULL
           ON CONFLICT(workspace_id,entity_id,predicate) DO UPDATE SET token=excluded.token, updated_at=excluded.updated_at`,
        )
        .bind(brainId("blck"), now, workspaceId, claimId),
      ...(claim.entity_id
        ? [this.bumpGroups(workspaceId, [claim.entity_id], [claim.predicate])]
        : []),
    ]);
    if (!((results[0]?.meta?.changes ?? 0) > 0)) return null;
    const after = await this.claim(workspaceId, claimId);
    return [
      ...new Set([claim.entity_id, after?.entity_id].filter((id): id is string => Boolean(id))),
    ];
  }

  /**
   * New lock tokens for these records' predicate groups, so any recompute that read them
   * earlier writes nothing and reads again. `guard` adds a condition (with its args).
   */
  private bumpGroups(
    workspaceId: string,
    entityIds: string[],
    predicates: readonly string[],
    guard: { sql: string; args: unknown[] } = { sql: "1", args: [] },
  ) {
    return this.db
      .prepare(
        `INSERT INTO brain_group_locks (workspace_id,entity_id,predicate,token,updated_at)
         SELECT ?, e.value, p.value, ? || ':' || e.value || ':' || p.value, ?
         FROM json_each(?) e, json_each(?) p WHERE ${guard.sql}
         ON CONFLICT(workspace_id,entity_id,predicate) DO UPDATE SET token=excluded.token, updated_at=excluded.updated_at`,
      )
      .bind(
        workspaceId,
        brainId("blck"),
        this.now(),
        JSON.stringify(entityIds),
        JSON.stringify(predicates),
        ...guard.args,
      );
  }

  /** The group's current lock token, or null before its first change. */
  async groupToken(
    workspaceId: string,
    entityId: string,
    predicate: BrainPredicate,
  ): Promise<string | null> {
    const row = await this.db
      .prepare(
        "SELECT token FROM brain_group_locks WHERE workspace_id=? AND entity_id=? AND predicate=?",
      )
      .bind(workspaceId, entityId, predicate)
      .first<{ token: string }>();
    return row?.token ?? null;
  }

  /**
   * Write one group's status changes, and optionally confirm one claim, in one batch (one
   * transaction). The first statement swaps the group token from `expected` to a new one; every
   * later statement runs only under the new token, and, with `confirm`, only while that claim
   * still has one of the statuses the caller read. So the writes land together or not at all.
   * - `locked`: another change committed after the read; nothing was written. Read again.
   * - `changed`: the claim to confirm changed status or record since the read; nothing was
   *   written.
   * - `applied`: all writes landed.
   */
  async commitGroup(
    workspaceId: string,
    entityId: string,
    predicate: BrainPredicate,
    expected: string | null,
    changes: Array<{
      id: string;
      status: "current" | "history" | "conflict";
      invalidAt: number | null;
    }>,
    confirm: {
      claimId: string;
      actorUserId: string;
      status: "current" | "history" | "conflict";
      invalidAt: number | null;
      supersedes: string | null;
      from: readonly string[];
      edit?: BrainClaimEdit;
    } | null,
  ): Promise<"locked" | "changed" | "applied"> {
    const token = brainId("blck");
    const now = this.now();
    const held =
      "EXISTS (SELECT 1 FROM brain_group_locks k WHERE k.workspace_id=? AND k.entity_id=? AND k.predicate=? AND k.token=?)";
    const heldArgs = [workspaceId, entityId, predicate, token];
    const fromJson = JSON.stringify(confirm?.from ?? []);
    // With an edit, the claim must still hold the value the person edited (or, once the edit
    // statement below ran, the new value): two people editing at once never overwrite each other.
    const editGuard = confirm?.edit ? " AND i.value IN (?, ?)" : "";
    const still = confirm
      ? ` AND EXISTS (SELECT 1 FROM brain_claims i WHERE i.workspace_id=? AND i.id=? AND i.entity_id=? AND i.status IN (SELECT value FROM json_each(?))${editGuard})`
      : "";
    const stillArgs = confirm
      ? [
          workspaceId,
          confirm.claimId,
          entityId,
          fromJson,
          ...(confirm.edit ? [confirm.edit.previousValue, confirm.edit.value] : []),
        ]
      : [];
    const statements = [
      this.db
        .prepare(
          `INSERT INTO brain_group_locks (workspace_id,entity_id,predicate,token,updated_at) VALUES (?,?,?,?,?)
           ON CONFLICT(workspace_id,entity_id,predicate) DO UPDATE SET token=excluded.token, updated_at=excluded.updated_at
           WHERE brain_group_locks.token IS ?`,
        )
        .bind(workspaceId, entityId, predicate, token, now, expected),
      // A person's edit lands only with its confirmation: a stale edit changes nothing.
      ...(confirm?.edit
        ? [
            this.db
              .prepare(
                `UPDATE brain_claims SET value=?, object_entity_id=?, fingerprint=?, text_hash=?
                 WHERE workspace_id=? AND id=? AND value=? AND ${held}${still}`,
              )
              .bind(
                confirm.edit.value,
                confirm.edit.objectEntityId,
                confirm.edit.fingerprint,
                confirm.edit.textHash,
                workspaceId,
                confirm.claimId,
                confirm.edit.previousValue,
                ...heldArgs,
                ...stillArgs,
              ),
            this.db
              .prepare(`UPDATE brain_claims_fts SET text=? WHERE claim_id=? AND ${held}${still}`)
              .bind(confirm.edit.text, confirm.claimId, ...heldArgs, ...stillArgs),
          ]
        : []),
      ...changes.map((change) =>
        this.db
          .prepare(
            `UPDATE brain_claims SET status=?, invalid_at=? WHERE workspace_id=? AND id=? AND ${held}${still}`,
          )
          .bind(change.status, change.invalidAt, workspaceId, change.id, ...heldArgs, ...stillArgs),
      ),
    ];
    if (confirm)
      statements.push(
        this.db
          .prepare(
            `UPDATE brain_claims SET status=?, invalid_at=?, supersedes=?, confirmed_by=?, confirmed_at=?, verified_at=?
             WHERE workspace_id=? AND id=? AND entity_id=? AND status IN (SELECT value FROM json_each(?))${confirm.edit ? " AND value=?" : ""} AND ${held}`,
          )
          .bind(
            confirm.status,
            confirm.invalidAt,
            confirm.supersedes,
            confirm.actorUserId,
            now,
            // Accepting, editing or stating a fact is also a check that it is true now.
            now,
            workspaceId,
            confirm.claimId,
            entityId,
            fromJson,
            // With an edit, the confirmation lands only if this batch's edit did.
            ...(confirm.edit ? [confirm.edit.value] : []),
            ...heldArgs,
          ),
      );
    const confirmIndex = statements.length - 1;
    // The aliases the model proposed with this claim join the index only now that a person
    // accepted it, and only if the confirmation above landed in this batch.
    if (confirm)
      statements.push(
        this.db
          .prepare(
            `INSERT OR IGNORE INTO brain_aliases (workspace_id,alias_kind,value,entity_id,created_at,claim_id)
             SELECT a.workspace_id, a.alias_kind, a.value, c.entity_id, ?, a.claim_id
             FROM brain_claim_aliases a JOIN brain_claims c ON c.id = a.claim_id
             WHERE a.claim_id=? AND c.entity_id=? AND c.confirmed_at=? AND c.confirmed_by=? AND ${held}`,
          )
          .bind(now, confirm.claimId, entityId, now, confirm.actorUserId, ...heldArgs),
      );
    const results = await this.db.batch(statements);
    if (!((results[0]?.meta?.changes ?? 0) > 0)) return "locked";
    if (confirm && !((results[confirmIndex]?.meta?.changes ?? 0) > 0)) return "changed";
    return "applied";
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
          `INSERT INTO brain_claims (${INSERT_CLAIM_COLUMNS}) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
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
      // The caller resolved its records before this batch; a merge can have retired one since.
      // Point the claim at the survivor in the same transaction, so no claim is left behind.
      ...(claim.entityId
        ? [
            this.db
              .prepare(`UPDATE brain_claims SET entity_id=${SURVIVOR_OF_BOUND_ID} WHERE id=?`)
              .bind(claim.entityId, id),
          ]
        : []),
      ...(claim.objectEntityId
        ? [
            this.db
              .prepare(
                `UPDATE brain_claims SET object_entity_id=${SURVIVOR_OF_BOUND_ID} WHERE id=?`,
              )
              .bind(claim.objectEntityId, id),
          ]
        : []),
      ...(claim.pendingAliases ?? []).map((alias) =>
        this.db
          .prepare(
            "INSERT OR IGNORE INTO brain_claim_aliases (workspace_id,claim_id,alias_kind,value,created_at) VALUES (?,?,?,?,?)",
          )
          .bind(claim.workspaceId, id, alias.kind, alias.value, now),
      ),
    ]);
    return id;
  }

  async claim(workspaceId: string, id: string): Promise<BrainClaimRow | null> {
    return this.db
      .prepare(`SELECT ${CLAIM_COLUMNS} FROM brain_claims WHERE workspace_id=? AND id=?`)
      .bind(workspaceId, id)
      .first<BrainClaimRow>();
  }

  /**
   * Claims about an entity (subject) and claims that point at it (object), newest first. Returns
   * one page of `BRAIN_PAGE_ROWS` rows; readers page on until they find what they can see.
   */
  async entityClaims(
    workspaceId: string,
    entityId: string,
    includeHistory: boolean,
    offset = 0,
  ): Promise<BrainClaimRow[]> {
    const statuses = includeHistory ? "('current','conflict','history')" : "('current','conflict')";
    const rows = await this.db
      .prepare(
        `SELECT ${CLAIM_COLUMNS} FROM brain_claims
       WHERE workspace_id=? AND (entity_id=? OR object_entity_id=?) AND status IN ${statuses}
       ORDER BY stated_at DESC, id LIMIT ? OFFSET ?`,
      )
      .bind(workspaceId, entityId, entityId, BRAIN_PAGE_ROWS, offset)
      .all<BrainClaimRow>();
    return rows.results;
  }

  async anyEntityClaims(
    workspaceId: string,
    entityId: string,
    limit = BRAIN_PAGE_ROWS,
    offset = 0,
  ): Promise<BrainClaimRow[]> {
    const rows = await this.db
      .prepare(
        `SELECT ${CLAIM_COLUMNS} FROM brain_claims WHERE workspace_id=? AND (entity_id=? OR object_entity_id=?) AND status<>'rejected'
         ORDER BY id LIMIT ? OFFSET ?`,
      )
      .bind(workspaceId, entityId, entityId, limit, offset)
      .all<BrainClaimRow>();
    return rows.results;
  }

  async searchClaims(
    workspaceId: string,
    match: string,
    limit: number,
    offset = 0,
  ): Promise<BrainClaimRow[]> {
    const rows = await this.db
      .prepare(
        `SELECT ${CLAIM_COLUMNS.split(",")
          .map((column) => `c.${column}`)
          .join(",")}
       FROM brain_claims_fts f JOIN brain_claims c ON c.id = f.claim_id
       WHERE brain_claims_fts MATCH ? AND f.workspace_id = ? AND c.workspace_id = ? AND c.status IN ('current','conflict')
       ORDER BY bm25(brain_claims_fts), c.id LIMIT ? OFFSET ?`,
      )
      .bind(match, workspaceId, workspaceId, limit, offset)
      .all<BrainClaimRow>();
    return rows.results;
  }

  async openClaims(workspaceId: string, limit = 50, offset = 0): Promise<BrainClaimRow[]> {
    const rows = await this.db
      .prepare(
        `SELECT ${CLAIM_COLUMNS} FROM brain_claims WHERE workspace_id=? AND status IN ('pending','unresolved','conflict') ORDER BY created_at DESC, id LIMIT ? OFFSET ?`,
      )
      .bind(workspaceId, limit, offset)
      .all<BrainClaimRow>();
    return rows.results;
  }

  /**
   * Current facts whose last check is older than their predicate's age, oldest check first.
   * `cutoffs` maps each predicate that can go stale to the time before which it is due.
   */
  async dueClaims(
    workspaceId: string,
    cutoffs: Partial<Record<BrainPredicate, number>>,
    limit: number,
    offset = 0,
  ): Promise<BrainClaimRow[]> {
    const rows = await this.db
      .prepare(
        `SELECT ${CLAIM_COLUMNS.split(",")
          .map((column) => `c.${column}`)
          .join(",")}
       FROM brain_claims c JOIN json_each(?) p ON p.key = c.predicate
       WHERE c.workspace_id=? AND c.status='current' AND COALESCE(c.verified_at, c.confirmed_at) < p.value
       ORDER BY COALESCE(c.verified_at, c.confirmed_at) ASC, c.id LIMIT ? OFFSET ?`,
      )
      .bind(JSON.stringify(cutoffs), workspaceId, limit, offset)
      .all<BrainClaimRow>();
    return rows.results;
  }

  /**
   * Current `owns` facts about things with more than one owner. The thing with the newest fact
   * comes first. Its facts stay together, newest first, so an older owner never comes before a
   * newer one. The caller must check access: these are facts of every reader.
   */
  async sharedOwnerships(workspaceId: string, page: BrainPage): Promise<BrainClaimRow[]> {
    const rows = await this.db
      .prepare(
        `SELECT ${CLAIM_COLUMNS.split(",")
          .map((column) => `c.${column}`)
          .join(",")}
       FROM (SELECT object_entity_id, MAX(stated_at) AS newest FROM brain_claims
             WHERE workspace_id=? AND status='current' AND predicate='owns' AND object_entity_id IS NOT NULL
             GROUP BY object_entity_id HAVING COUNT(DISTINCT entity_id)>1) t
       JOIN brain_claims c ON c.workspace_id=? AND c.object_entity_id=t.object_entity_id
         AND c.status='current' AND c.predicate='owns'
       ORDER BY t.newest DESC, t.object_entity_id, c.stated_at DESC, c.id LIMIT ? OFFSET ?`,
      )
      .bind(workspaceId, workspaceId, page.limit, page.offset)
      .all<BrainClaimRow>();
    return rows.results;
  }

  /** Current ownership evidence for one object; callers must filter source access. */
  async ownershipsOf(workspaceId: string, objectId: string): Promise<BrainClaimRow[]> {
    const rows = await this.db.prepare(
      `SELECT ${CLAIM_COLUMNS} FROM brain_claims WHERE workspace_id=? AND object_entity_id=? AND predicate='owns' AND status='current'`,
    ).bind(workspaceId, objectId).all<BrainClaimRow>();
    return rows.results;
  }

  /** Keep decisions are specific to the two claim versions the person saw. */
  async keptOwnershipPairs(workspaceId: string, ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const rows = await this.db.prepare(
      `SELECT json_extract(payload_json, '$.pairKey') AS pair_key FROM brain_corrections
       WHERE workspace_id=? AND action='keep_ownership' AND json_extract(payload_json, '$.claimId') IN (SELECT value FROM json_each(?))`,
    ).bind(workspaceId, JSON.stringify(ids)).all<{ pair_key: string | null }>();
    return new Set(rows.results.flatMap(({ pair_key }) => pair_key ? [pair_key] : []));
  }

  /**
   * Record the answer and (for an end) change every applicable older evidence row atomically.
   * A missing migration makes the audit insert fail before any ownership can change.
   */
  async answerOwnership(
    workspaceId: string,
    actor: string,
    older: BrainClaimRow,
    newer: BrainClaimRow,
    correction: Extract<BrainCorrection, { action: "end_ownership" | "keep_ownership" }>,
    olderIds: string[],
    pairKey: string,
  ): Promise<boolean> {
    const answerId = brainId("bcor");
    const payload = { ...correction, pairKey };
    const statements = [
      this.db.prepare(
        `INSERT INTO brain_corrections (id,workspace_id,actor_user_id,action,payload_json,created_at)
         SELECT ?,?,?,?,?,?
         WHERE EXISTS (SELECT 1 FROM brain_claims o JOIN brain_claims n
           ON o.workspace_id=n.workspace_id AND o.object_entity_id=n.object_entity_id AND o.entity_id<>n.entity_id
           WHERE o.workspace_id=? AND o.id=? AND n.id=? AND o.predicate='owns' AND n.predicate='owns'
             AND o.status='current' AND n.status='current' AND o.stated_at<n.stated_at
             AND o.confirmed_at IS ? AND n.confirmed_at IS ?)`,
      ).bind(answerId, workspaceId, actor, correction.action, JSON.stringify(payload), this.now(),
        workspaceId, older.id, newer.id, older.confirmed_at, newer.confirmed_at),
    ];
    if (correction.action === "end_ownership") statements.push(this.db.prepare(
      `UPDATE brain_claims SET status='history', invalid_at=?
       WHERE workspace_id=? AND id IN (SELECT value FROM json_each(?)) AND status='current'
         AND predicate='owns' AND entity_id=? AND object_entity_id=? AND stated_at<?
         AND EXISTS (SELECT 1 FROM brain_corrections WHERE id=?)`,
    ).bind(newer.stated_at, workspaceId, JSON.stringify(olderIds), older.entity_id, older.object_entity_id,
      newer.stated_at, answerId));
    const result = await this.db.batch(statements);
    return (result[0]?.meta?.changes ?? 0) > 0;
  }

  /**
   * End a current `owns` fact on the date a newer owner was stated. Several owners can be
   * current, so no other fact of the group changes and no group lock is needed. The caller
   * checks `canEndOwnership` first. An edit, a merge or another answer can land between that
   * check and this write, so the guards repeat what can change. Returns false then.
   */
  async endOwnership(workspaceId: string, claimId: string, newerId: string): Promise<boolean> {
    const result = await this.db
      .prepare(
        `UPDATE brain_claims SET status='history', invalid_at=n.stated_at
         FROM (SELECT entity_id, object_entity_id, stated_at FROM brain_claims
               WHERE workspace_id=? AND id=? AND predicate='owns' AND status='current') AS n
         WHERE brain_claims.workspace_id=? AND brain_claims.id=? AND brain_claims.predicate='owns'
           AND brain_claims.status='current' AND brain_claims.stated_at<n.stated_at
           AND brain_claims.object_entity_id=n.object_entity_id AND brain_claims.entity_id<>n.entity_id`,
      )
      .bind(workspaceId, newerId, workspaceId, claimId)
      .run();
    return (result.meta?.changes ?? 0) > 0;
  }

  /**
   * A person confirms a current fact is still true. Only `verified_at` changes, so no group
   * lock is needed. The status guard makes a check that lands after an edit made the fact
   * history, or a dismissal rejected it, change nothing. Returns false then.
   */
  async verifyClaim(workspaceId: string, claimId: string): Promise<boolean> {
    const result = await this.db
      .prepare(
        "UPDATE brain_claims SET verified_at=? WHERE workspace_id=? AND id=? AND status='current'",
      )
      .bind(this.now(), workspaceId, claimId)
      .run();
    return (result.meta?.changes ?? 0) > 0;
  }

  /** Confirmed facts of one group that a newer value moved to history at `invalidAt`. */
  async historyClaimsRetiredAt(
    workspaceId: string,
    entityId: string,
    predicate: BrainPredicate,
    invalidAt: number,
  ): Promise<BrainClaimRow[]> {
    const rows = await this.db
      .prepare(
        `SELECT ${CLAIM_COLUMNS} FROM brain_claims WHERE workspace_id=? AND entity_id=? AND predicate=?
         AND status='history' AND invalid_at=? AND confirmed_at IS NOT NULL`,
      )
      .bind(workspaceId, entityId, predicate, invalidAt)
      .all<BrainClaimRow>();
    return rows.results;
  }

  /**
   * Put an auto-accepted fact back to `pending` and write its group's new statuses, in one batch
   * under the group lock (see `commitGroup`). Every statement runs only while the fact is still
   * an auto-accepted live fact on this record, so a race with an edit, a dismissal or another
   * undo writes nothing. The aliases the fact's acceptance added go too, unless another accepted
   * fact proposed the same one; the proposals stay with the fact for the person who reviews it.
   */
  async undoAutoAccept(
    workspaceId: string,
    entityId: string,
    predicate: BrainPredicate,
    expected: string | null,
    claimId: string,
    changes: Array<{ id: string; status: "current" | "history" | "conflict"; invalidAt: number | null }>,
  ): Promise<"locked" | "changed" | "applied"> {
    const token = brainId("blck");
    const now = this.now();
    const guard = `EXISTS (SELECT 1 FROM brain_group_locks k WHERE k.workspace_id=? AND k.entity_id=? AND k.predicate=? AND k.token=?)
      AND EXISTS (SELECT 1 FROM brain_claims i WHERE i.workspace_id=? AND i.id=? AND i.entity_id=?
        AND i.status IN ('current','conflict') AND substr(i.confirmed_by, 1, length(?))=?)`;
    const guardArgs = [
      workspaceId,
      entityId,
      predicate,
      token,
      workspaceId,
      claimId,
      entityId,
      BRAIN_AUTO_ACCEPT_ACTOR_PREFIX,
      BRAIN_AUTO_ACCEPT_ACTOR_PREFIX,
    ];
    const statements = [
      this.db
        .prepare(
          `INSERT INTO brain_group_locks (workspace_id,entity_id,predicate,token,updated_at) VALUES (?,?,?,?,?)
           ON CONFLICT(workspace_id,entity_id,predicate) DO UPDATE SET token=excluded.token, updated_at=excluded.updated_at
           WHERE brain_group_locks.token IS ?`,
        )
        .bind(workspaceId, entityId, predicate, token, now, expected),
      this.db
        .prepare(`DELETE FROM brain_aliases WHERE workspace_id=? AND claim_id=? AND ${guard}`)
        .bind(workspaceId, claimId, ...guardArgs),
      this.db
        .prepare(
          `INSERT OR IGNORE INTO brain_aliases (workspace_id,alias_kind,value,entity_id,created_at,claim_id)
           SELECT a.workspace_id, a.alias_kind, a.value, c.entity_id, ?, MIN(a.claim_id)
           FROM brain_claim_aliases a JOIN brain_claims c ON c.id = a.claim_id
           WHERE a.workspace_id=? AND c.workspace_id=? AND c.id<>? AND c.entity_id IS NOT NULL
             AND c.confirmed_at IS NOT NULL AND c.status IN ('current','history','conflict')
             AND EXISTS (SELECT 1 FROM brain_claim_aliases d WHERE d.claim_id=? AND d.alias_kind=a.alias_kind AND d.value=a.value)
             AND ${guard}
           GROUP BY a.alias_kind, a.value`,
        )
        .bind(now, workspaceId, workspaceId, claimId, claimId, ...guardArgs),
      ...changes.map((change) =>
        this.db
          .prepare(
            `UPDATE brain_claims SET status=?, invalid_at=? WHERE workspace_id=? AND id=? AND id<>? AND ${guard}`,
          )
          .bind(change.status, change.invalidAt, workspaceId, change.id, claimId, ...guardArgs),
      ),
      // Last, so every statement above still saw the fact live.
      this.db
        .prepare(
          `UPDATE brain_claims SET status='pending', invalid_at=NULL, supersedes=NULL, confirmed_by=NULL,
             confirmed_at=NULL, verified_at=NULL
           WHERE workspace_id=? AND id=? AND ${guard}`,
        )
        .bind(workspaceId, claimId, ...guardArgs),
    ];
    const results = await this.db.batch(statements);
    if (!((results[0]?.meta?.changes ?? 0) > 0)) return "locked";
    if (!((results.at(-1)?.meta?.changes ?? 0) > 0)) return "changed";
    return "applied";
  }

  /** Who trusted this source, or null when the workspace does not trust it. */
  async trustedSource(
    workspaceId: string,
    kind: BrainSourceKind,
    sourceId: string,
  ): Promise<{ added_by: string; added_at: number } | null> {
    return this.db
      .prepare(
        "SELECT added_by, added_at FROM brain_trusted_sources WHERE workspace_id=? AND source_kind=? AND source_id=?",
      )
      .bind(workspaceId, kind, sourceId)
      .first<{ added_by: string; added_at: number }>();
  }

  async trustedSources(workspaceId: string): Promise<
    Array<{ source_kind: BrainTrustedSourceKind; source_id: string; added_by: string; added_at: number }>
  > {
    const rows = await this.db
      .prepare(
        "SELECT source_kind, source_id, added_by, added_at FROM brain_trusted_sources WHERE workspace_id=? ORDER BY added_at DESC LIMIT 200",
      )
      .bind(workspaceId)
      .all<{ source_kind: BrainTrustedSourceKind; source_id: string; added_by: string; added_at: number }>();
    return rows.results;
  }

  /**
   * Trust a source or stop trusting it. The last person who trusted it answers for it, so a
   * source works again when its first truster has lost the role.
   */
  async setTrustedSource(
    workspaceId: string,
    kind: BrainTrustedSourceKind,
    sourceId: string,
    trusted: boolean,
    userId: string,
  ): Promise<void> {
    if (trusted)
      await this.db
        .prepare(
          `INSERT INTO brain_trusted_sources (workspace_id,source_kind,source_id,added_by,added_at) VALUES (?,?,?,?,?)
           ON CONFLICT (workspace_id,source_kind,source_id) DO UPDATE SET added_by=excluded.added_by, added_at=excluded.added_at`,
        )
        .bind(workspaceId, kind, sourceId, userId, this.now())
        .run();
    else
      await this.db
        .prepare(
          "DELETE FROM brain_trusted_sources WHERE workspace_id=? AND source_kind=? AND source_id=?",
        )
        .bind(workspaceId, kind, sourceId)
        .run();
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
  /**
   * Records this room's live facts are about. Each name is the subject of the newest such fact
   * (SQLite takes bare columns from the MAX row), so a room member sees the name the room used,
   * not a stored name that may come from a source outside the room.
   */
  async roomEntities(workspaceId: string, roomId: string, limit = 20): Promise<BrainEntityRow[]> {
    const rows = await this.db
      .prepare(
        `SELECT ${ENTITY_COLUMNS.split(",")
          .map((column) => (column === "name" ? "c.subject AS name" : `e.${column}`))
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
    action: BrainCorrection["action"],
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
   * One batch (one transaction). The first statement marks `from` merged, with this batch's own
   * token, only while both records are still active; every later statement runs only under that
   * token. So of two opposing merges (A into B, B into A) only the first applies, and a repeated
   * or stale merge of A into B moves nothing, not even rows added to A after the first merge.
   * Returns false when the merge did not apply.
   */
  async mergeEntities(workspaceId: string, fromId: string, intoId: string): Promise<boolean> {
    if (fromId === intoId) return false;
    const now = this.now();
    const token = brainId("bmrg");
    const merged =
      "EXISTS (SELECT 1 FROM brain_entities m WHERE m.workspace_id=? AND m.id=? AND m.merge_token=?)";
    const results = await this.db.batch([
      this.db
        .prepare(
          `UPDATE brain_entities SET status='merged', merged_into=?, merge_token=?, updated_at=?
           WHERE workspace_id=? AND id=? AND status='active'
             AND EXISTS (SELECT 1 FROM brain_entities t WHERE t.workspace_id=? AND t.id=? AND t.status='active')`,
        )
        .bind(intoId, token, now, workspaceId, fromId, workspaceId, intoId),
      this.db
        .prepare(
          `UPDATE OR IGNORE brain_aliases SET entity_id=? WHERE workspace_id=? AND entity_id=? AND ${merged}`,
        )
        .bind(intoId, workspaceId, fromId, workspaceId, fromId, token),
      this.db
        .prepare(
          `UPDATE brain_claims SET entity_id=? WHERE workspace_id=? AND entity_id=? AND ${merged}`,
        )
        .bind(intoId, workspaceId, fromId, workspaceId, fromId, token),
      this.db
        .prepare(
          `UPDATE brain_claims SET object_entity_id=? WHERE workspace_id=? AND object_entity_id=? AND ${merged}`,
        )
        .bind(intoId, workspaceId, fromId, workspaceId, fromId, token),
      this.db
        .prepare(
          `UPDATE brain_entities SET updated_at=? WHERE workspace_id=? AND id=? AND ${merged}`,
        )
        .bind(now, workspaceId, intoId, workspaceId, fromId, token),
      // Any recompute of either record that read before the merge reads again.
      this.bumpGroups(workspaceId, [fromId, intoId], brainPredicateSchema.options, {
        sql: merged,
        args: [workspaceId, fromId, token],
      }),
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

  async roomCursor(workspaceId: string, roomId: string): Promise<number> {
    const row = await this.db
      .prepare(
        "SELECT last_message_at FROM brain_source_cursors WHERE workspace_id=? AND room_id=?",
      )
      .bind(workspaceId, roomId)
      .first<{ last_message_at: number }>();
    return row?.last_message_at ?? 0;
  }

  /** Sets when `brain.rooms` may visit this room again. The room with the earliest time goes first. */
  async setNextRoomVisit(workspaceId: string, roomId: string, at: number): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO brain_source_cursors (workspace_id,room_id,last_message_at,updated_at) VALUES (?,?,0,?)
         ON CONFLICT(workspace_id,room_id) DO UPDATE SET updated_at=excluded.updated_at`,
      )
      .bind(workspaceId, roomId, at)
      .run();
  }

  /**
   * Record these message ids as read, move the cursor to the newest message time, and let the next
   * visit come. Ids older than the look-back go, since no window reads that far back.
   */
  async markRoomRead(
    workspaceId: string,
    roomId: string,
    messages: Array<{ message_id: string; created_at: number }>,
    lookBackMs: number,
  ): Promise<void> {
    const now = this.now();
    const newest = messages.reduce((top, row) => Math.max(top, row.created_at), 0);
    await this.db.batch([
      ...messages.map((row) =>
        this.db
          .prepare(
            "INSERT OR IGNORE INTO brain_room_reads (workspace_id,room_id,message_id,created_at) VALUES (?,?,?,?)",
          )
          .bind(workspaceId, roomId, row.message_id, row.created_at),
      ),
      this.db
        .prepare(
          `INSERT INTO brain_source_cursors (workspace_id,room_id,last_message_at,updated_at) VALUES (?,?,?,?)
         ON CONFLICT(workspace_id,room_id) DO UPDATE SET last_message_at=MAX(last_message_at, excluded.last_message_at), updated_at=excluded.updated_at`,
        )
        .bind(workspaceId, roomId, newest, now),
      this.db
        .prepare(
          `DELETE FROM brain_room_reads WHERE workspace_id=? AND room_id=? AND created_at <
           (SELECT last_message_at FROM brain_source_cursors WHERE workspace_id=? AND room_id=?) - ?`,
        )
        .bind(workspaceId, roomId, workspaceId, roomId, lookBackMs),
    ]);
  }
}
