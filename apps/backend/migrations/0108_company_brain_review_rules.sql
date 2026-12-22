-- Company brain review rules.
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
