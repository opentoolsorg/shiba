-- What kind of business a team workspace is for, and what it chose to do first.
-- One row for each workspace. An owner or admin writes it on Home. The text about
-- the company goes to workspace_behaviour_settings, where employees already read it.
CREATE TABLE IF NOT EXISTS workspace_business (
  workspace_id TEXT PRIMARY KEY,
  business_type TEXT NOT NULL,
  website TEXT NOT NULL DEFAULT '',
  first_work TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
