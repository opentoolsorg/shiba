-- Workspace-level employee behaviour: shared instructions, response style and
-- brand kit, keyed by the same org scope as custom agents ("self-hosted",
-- "team:<workspaceId>" or an API key's org). version guards concurrent edits.
-- logo_r2_key points at private bytes in the FILES bucket; it is never returned.
CREATE TABLE IF NOT EXISTS workspace_behaviour_settings (
  org_id TEXT PRIMARY KEY,
  instructions TEXT NOT NULL DEFAULT '',
  response_style TEXT NOT NULL DEFAULT 'balanced' CHECK(response_style IN ('direct', 'balanced', 'friendly')),
  brand_primary_color TEXT,
  brand_accent_color TEXT,
  brand_font_family TEXT,
  brand_voice TEXT,
  logo_r2_key TEXT,
  logo_mime TEXT,
  logo_bytes INTEGER,
  logo_sha256 TEXT,
  logo_uploaded_at INTEGER,
  version INTEGER NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
