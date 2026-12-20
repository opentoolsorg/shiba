-- Company brain: entities (people, projects, customers, teams) and dated
-- claims from workspace sources. A claim is data, never an instruction. Each
-- claim keeps the access of its source (file, note, room, or the person who
-- stated it) and is checked again on every read. Old values are invalidated,
-- not deleted. Claims an extraction job finds start as 'pending' and need a
-- person to accept them; claims a person states are saved as confirmed, and a
-- later extraction never changes a confirmed claim.
CREATE TABLE IF NOT EXISTS brain_entities (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('person','project','customer','team','other')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  name_key TEXT NOT NULL,
  shiba_user_id TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','merged','archived')),
  merged_into TEXT,
  -- Set by the merge batch that merged this record; the batch's later statements run only under it.
  merge_token TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS brain_entities_workspace
  ON brain_entities(workspace_id, status, kind, name_key);

CREATE TABLE IF NOT EXISTS brain_aliases (
  workspace_id TEXT NOT NULL,
  alias_kind TEXT NOT NULL CHECK (alias_kind IN ('name','email','slack_user','teams_user','handle')),
  value TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, alias_kind, value)
);
CREATE INDEX IF NOT EXISTS brain_aliases_entity ON brain_aliases(entity_id);

CREATE TABLE IF NOT EXISTS brain_claims (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  -- NULL while the subject match is unresolved; a human resolves it.
  entity_id TEXT,
  subject TEXT NOT NULL,
  predicate TEXT NOT NULL CHECK (predicate IN ('role','team','works_on','owns','reports_to','customer_of','status','deadline','decision','contact','note')),
  value TEXT NOT NULL CHECK (length(value) BETWEEN 1 AND 400),
  object_entity_id TEXT,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('file','note','room','person')),
  source_id TEXT NOT NULL,
  source_version INTEGER NOT NULL,
  source_scope TEXT NOT NULL CHECK (source_scope IN ('personal','workspace')),
  source_created_by TEXT NOT NULL,
  -- When the source said it. Freshness compares this, never created_at.
  stated_at INTEGER NOT NULL,
  -- When the claim stopped being true (a newer claim replaced it). NULL = still valid.
  invalid_at INTEGER,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','current','history','conflict','unresolved','rejected')),
  supersedes TEXT,
  -- Stable hash of (subject, predicate, value): dedupes repeats and keeps dismissed facts from returning.
  fingerprint TEXT NOT NULL,
  -- Hash of the searchable text; one vector per distinct text (brain_vectors).
  text_hash TEXT NOT NULL,
  -- Set when a person stated or accepted the claim. Extraction never changes such a claim.
  confirmed_by TEXT,
  confirmed_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS brain_claims_entity
  ON brain_claims(workspace_id, entity_id, predicate, status);
CREATE INDEX IF NOT EXISTS brain_claims_object
  ON brain_claims(workspace_id, object_entity_id, status);
CREATE INDEX IF NOT EXISTS brain_claims_source
  ON brain_claims(source_kind, source_id, source_version);
CREATE INDEX IF NOT EXISTS brain_claims_status
  ON brain_claims(workspace_id, status, created_at);
CREATE INDEX IF NOT EXISTS brain_claims_fingerprint
  ON brain_claims(workspace_id, fingerprint);

-- Facts a person dismissed. Extraction skips a claim whose fingerprint is here.
CREATE TABLE IF NOT EXISTS brain_dismissed (
  workspace_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  dismissed_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, fingerprint)
);

-- One embedding per distinct claim text per workspace (vector id = 'bvec_' || text_hash).
-- An unchanged text reuses its vector instead of embedding again.
CREATE TABLE IF NOT EXISTS brain_vectors (
  workspace_id TEXT NOT NULL,
  text_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, text_hash)
);

CREATE VIRTUAL TABLE IF NOT EXISTS brain_claims_fts USING fts5(
  claim_id UNINDEXED,
  workspace_id UNINDEXED,
  text
);

-- Newest room message time the brain has read, per synced room. updated_at orders the rooms,
-- so the least recently visited room goes first.
CREATE TABLE IF NOT EXISTS brain_source_cursors (
  workspace_id TEXT NOT NULL,
  room_id TEXT NOT NULL,
  last_message_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, room_id)
);

-- Room messages the brain has queued, by id. A message that arrives late (a Slack retry keeps
-- its original time) is still read, because the job looks back a day and skips only these ids.
-- Rows older than that look-back are removed.
CREATE TABLE IF NOT EXISTS brain_room_reads (
  workspace_id TEXT NOT NULL,
  room_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, room_id, message_id)
);
CREATE INDEX IF NOT EXISTS brain_room_reads_age ON brain_room_reads(workspace_id, room_id, created_at);

-- One row per record and predicate. Every change to the statuses of that group runs in one
-- batch whose first statement swaps this token from the value the change read; the other
-- statements run only under the new token. A change that read an old token writes nothing
-- and reads again.
CREATE TABLE IF NOT EXISTS brain_group_locks (
  workspace_id TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  predicate TEXT NOT NULL,
  token TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, entity_id, predicate)
);

-- Human fixes. Matching reads these so a split or merge sticks.
CREATE TABLE IF NOT EXISTS brain_corrections (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('accept_claim','dismiss_claim','merge','resolve_claim','edit_claim','add_alias','state_fact')),
  payload_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS brain_corrections_workspace
  ON brain_corrections(workspace_id, created_at);
