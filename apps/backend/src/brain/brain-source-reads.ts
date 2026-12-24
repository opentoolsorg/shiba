/**
 * What the brain has read from each source: files and notes by version (`brain_source_reads`), and
 * room messages by id (`brain_room_reads`, `brain_source_cursors`). Only this file writes these
 * tables. The facts themselves are in `brain-store.ts`.
 */

/**
 * How long a queued job may take before its file or note counts as unread again. All tries of one
 * job end in about ten minutes, but the job can first wait behind many uploads on the same queue.
 * Each new round pays for model calls, so a file that always fails gets one round a day.
 */
const SOURCE_LEASE_MS = 24 * 60 * 60 * 1000;
/** A job can run for at most 15 minutes; a dead job must not hold the read forever. */
const ACTIVE_READ_MS = 20 * 60 * 1000;

export class BrainSourceReads {
  constructor(
    private readonly db: D1Database,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * Current versions of files and notes that no job has read and no job is about to read, in
   * workspaces with the brain on. Newest first, and one from each workspace before a second from
   * any, so a large workspace does not hold up a small one.
   */
  async unreadSources(
    limit: number,
  ): Promise<
    Array<{ workspaceId: string; sourceKind: "file" | "note"; sourceId: string; version: number }>
  > {
    const rows = await this.db
      .prepare(
        `SELECT workspace_id AS workspaceId, source_kind AS sourceKind, source_id AS sourceId, version FROM (
           SELECT s.*, ROW_NUMBER() OVER (PARTITION BY s.workspace_id ORDER BY s.updated_at DESC, s.source_id) AS place
           FROM (
             SELECT workspace_id, 'file' AS source_kind, id AS source_id, version, updated_at
             FROM files WHERE archived_at IS NULL AND ingestion_state='done'
             UNION ALL
             SELECT workspace_id, 'note', id, version, updated_at
             FROM notes WHERE archived_at IS NULL AND ingestion_state='done'
           ) s
           JOIN brain_workspace_settings b ON b.workspace_id=s.workspace_id AND b.enabled=1
           WHERE NOT EXISTS (SELECT 1 FROM brain_source_reads r
               WHERE r.workspace_id=s.workspace_id AND r.source_kind=s.source_kind
                 AND r.source_id=s.source_id AND r.version>=s.version
                 AND (r.read_at IS NOT NULL OR r.queued_at>?))
             AND EXISTS (SELECT 1 FROM knowledge_chunks c
               WHERE c.source_kind=s.source_kind AND c.source_id=s.source_id AND c.version=s.version)
         ) ORDER BY place, workspace_id LIMIT ?`,
      )
      .bind(this.now() - SOURCE_LEASE_MS, limit)
      .all<{ workspaceId: string; sourceKind: "file" | "note"; sourceId: string; version: number }>();
    return rows.results;
  }

  /**
   * Starts the lease of a version of a file or note. A version that is already read stays read,
   * because a fast job can finish before this runs.
   */
  async markSourceQueued(
    workspaceId: string,
    kind: "file" | "note",
    sourceId: string,
    version: number,
  ): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO brain_source_reads (workspace_id,source_kind,source_id,version,queued_at) VALUES (?,?,?,?,?)
         ON CONFLICT(workspace_id,source_kind,source_id) DO UPDATE SET version=excluded.version, queued_at=excluded.queued_at, read_at=NULL,
           reading_token=CASE WHEN excluded.version>version THEN NULL ELSE reading_token END,
           reading_at=CASE WHEN excluded.version>version THEN NULL ELSE reading_at END
         WHERE excluded.version>version OR (excluded.version=version AND read_at IS NULL)`,
      )
      .bind(workspaceId, kind, sourceId, version, this.now())
      .run();
  }

  /** Take the version-specific paid-read lease before making any model call. */
  async beginSourceRead(workspaceId: string, kind: "file" | "note", sourceId: string, version: number): Promise<string | null> {
    const now = this.now();
    const token = crypto.randomUUID();
    const result = await this.db.prepare(
      `INSERT INTO brain_source_reads (workspace_id,source_kind,source_id,version,queued_at,reading_token,reading_at)
       VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(workspace_id,source_kind,source_id) DO UPDATE SET version=excluded.version,
         queued_at=excluded.queued_at, read_at=NULL, reading_token=excluded.reading_token, reading_at=excluded.reading_at
       WHERE excluded.version>version OR (excluded.version=version AND read_at IS NULL
         AND (reading_token IS NULL OR reading_at<=?))`,
    ).bind(workspaceId, kind, sourceId, version, now, token, now, now - ACTIVE_READ_MS).run();
    return result.meta?.changes === 1 ? token : null;
  }

  async ownsSourceRead(workspaceId: string, kind: "file" | "note", sourceId: string, version: number, token: string): Promise<boolean> {
    return Boolean(await this.db.prepare(
      `SELECT 1 AS hit FROM brain_source_reads WHERE workspace_id=? AND source_kind=? AND source_id=? AND version=? AND reading_token=? AND read_at IS NULL`,
    ).bind(workspaceId, kind, sourceId, version, token).first());
  }

  async releaseSourceRead(workspaceId: string, kind: "file" | "note", sourceId: string, version: number, token: string): Promise<void> {
    await this.db.prepare(
      `UPDATE brain_source_reads SET reading_token=NULL,reading_at=NULL
       WHERE workspace_id=? AND source_kind=? AND source_id=? AND version=? AND reading_token=?`,
    ).bind(workspaceId, kind, sourceId, version, token).run();
  }

  /** Records that a job read this version to the end. It never marks a newer version. */
  async markSourceRead(
    workspaceId: string,
    kind: "file" | "note",
    sourceId: string,
    version: number,
    token?: string,
  ): Promise<void> {
    const now = this.now();
    if (token) {
      await this.db.prepare(
        `UPDATE brain_source_reads SET read_at=?, reading_token=NULL, reading_at=NULL
         WHERE workspace_id=? AND source_kind=? AND source_id=? AND version=? AND reading_token=?`,
      ).bind(now, workspaceId, kind, sourceId, version, token).run();
      return;
    }
    await this.db
      .prepare(
        `INSERT INTO brain_source_reads (workspace_id,source_kind,source_id,version,queued_at,read_at) VALUES (?,?,?,?,?,?)
         ON CONFLICT(workspace_id,source_kind,source_id) DO UPDATE SET version=excluded.version, read_at=excluded.read_at
         WHERE excluded.version>=version`,
      )
      .bind(workspaceId, kind, sourceId, version, now, now)
      .run();
  }

  /**
   * Jobs that ran while the brain was off read nothing. When the switch goes from off to on, this
   * ends their leases, so the next backfill run queues those files and notes. It does nothing while
   * the brain is on, because those jobs can still run.
   */
  forgetDroppedJobs(workspaceId: string): D1PreparedStatement {
    return this.db
      .prepare(
        `DELETE FROM brain_source_reads WHERE workspace_id=? AND read_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM brain_workspace_settings WHERE workspace_id=? AND enabled=1)`,
      )
      .bind(workspaceId, workspaceId);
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
