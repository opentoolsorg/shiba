-- Company brain: review rules and the per-workspace switch.
-- Aliases the model proposes wait with their claim and join the alias index only when a person
-- accepts the claim, so an unreviewed guess never decides which record a name or email means.
CREATE TABLE IF NOT EXISTS brain_claim_aliases (
  workspace_id TEXT NOT NULL,
  claim_id TEXT NOT NULL,
  alias_kind TEXT NOT NULL CHECK (alias_kind IN ('name','email','slack_user','teams_user','handle')),
  value TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (claim_id, alias_kind, value)
);
-- Extraction matches a new subject on aliases still waiting for review, so two files that name
-- the same email before anyone reviews them land on one record.
CREATE INDEX IF NOT EXISTS brain_claim_aliases_value
  ON brain_claim_aliases(workspace_id, alias_kind, value);

-- The accepted claim an alias came from (NULL for names a person taught and chat identities).
-- A reader sees an email or handle only when they can read that claim, and dismissing the claim
-- removes its aliases.
ALTER TABLE brain_aliases ADD COLUMN claim_id TEXT;
CREATE INDEX IF NOT EXISTS brain_aliases_claim ON brain_aliases(claim_id);
-- The person who gave a name (add_alias, resolve_claim). Everyone who can see the record may use
-- such a name, even when no fact repeats it. NULL for names that came from facts or the system.
ALTER TABLE brain_aliases ADD COLUMN added_by TEXT;

-- A dismissal stops the same fact from coming back from the same source only. Another source
-- that states it still produces its own review item. brain_dismissed (workspace-wide) is no
-- longer written or read.
CREATE TABLE IF NOT EXISTS brain_dismissals (
  workspace_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  source_kind TEXT NOT NULL,
  source_id TEXT NOT NULL,
  dismissed_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, fingerprint, source_kind, source_id)
);
-- Per-workspace switch for the company brain. One shared install serves many
-- workspaces, so SHIBA_COMPANY_BRAIN alone would turn the brain on for all of
-- them. The brain runs for a workspace only when the deployment flag is on AND
-- its owner or admin set enabled=1 here. A missing row means off.
-- workspace_id is the brain's own id: the bare `ws_…` id, or "self-hosted".
CREATE TABLE IF NOT EXISTS brain_workspace_settings (
  workspace_id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
