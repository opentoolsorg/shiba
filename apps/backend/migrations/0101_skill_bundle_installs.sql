-- Skills marketplace: one row per installed bundle (built-in, remote catalog or
-- upload) for an installer in an org. Skill text lives in skills/skill_versions;
-- manifest_json maps each bundle skill slug to its skill id plus display metadata.
CREATE TABLE skill_bundle_installs (
  org_id TEXT NOT NULL,
  installed_by TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('local', 'remote', 'upload')),
  bundle_id TEXT NOT NULL,
  bundle_version TEXT NOT NULL,
  checksum TEXT NOT NULL,
  manifest_json TEXT NOT NULL,
  installed_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (org_id, installed_by, source, bundle_id)
);

CREATE INDEX skill_bundle_installs_owner ON skill_bundle_installs(org_id, installed_by, updated_at DESC);
