-- Custom API integrations: a workspace admin registers a REST API and each
-- operation becomes an employee tool. The credential is not stored here: it is
-- encrypted in org_secrets (kind 'custom-api', name = integration id) and the
-- Worker attaches it at call time. generation changes whenever the base URL,
-- auth scheme or credential changes, so an approval frozen against an older
-- generation can no longer dispatch.
CREATE TABLE IF NOT EXISTS custom_api_integrations (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  auth_scheme TEXT NOT NULL CHECK (auth_scheme IN ('none', 'bearer', 'api_key_header', 'api_key_query', 'basic', 'hmac_body')),
  auth_config_json TEXT NOT NULL DEFAULT '{}',
  generation INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (org_id, name)
);

CREATE INDEX IF NOT EXISTS custom_api_integrations_org
  ON custom_api_integrations(org_id, updated_at);

-- One row per operation. id stays stable across edits of the same key so the
-- per-employee Ask/Auto/Off level survives; version is a digest of method,
-- path and schema, and approvals bind to it.
CREATE TABLE IF NOT EXISTS custom_api_operations (
  id TEXT PRIMARY KEY,
  api_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  op_key TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('GET', 'POST', 'PUT', 'PATCH', 'DELETE')),
  path_template TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  params_schema_json TEXT NOT NULL,
  version TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (api_id, op_key)
);

CREATE INDEX IF NOT EXISTS custom_api_operations_org
  ON custom_api_operations(org_id, api_id);
