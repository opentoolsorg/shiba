-- OAuth connected-app reauthorization generations. Rotating this generation
-- invalidates bearer/refresh records minted before a narrower or broader
-- owner consent without scanning KV.

ALTER TABLE mcp_grants ADD COLUMN family_version INTEGER NOT NULL DEFAULT 0;

-- Historical KV records cannot prove whether a pre-lineage downgrade already
-- occurred, so existing grants begin at generation one. Legacy unversioned
-- credentials must be replaced through a fresh authorization or refresh.
UPDATE mcp_grants SET family_version = 1 WHERE revoked_at IS NULL;

INSERT OR IGNORE INTO shiba_schema_markers(marker_id, applied_at)
  VALUES ('ws04_mcp_grant_families_v1', unixepoch());
