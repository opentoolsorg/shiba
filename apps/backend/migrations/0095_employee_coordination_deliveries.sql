-- Review-only coordination results, and the human-visible delivery of each one
-- into its original room. A row is written only by the trusted enqueue seam,
-- never by a route. A human publishes it later; the room message carries the
-- bounded request/result pair and nothing from a private employee transcript.
CREATE TABLE IF NOT EXISTS employee_coordination_deliveries (
  delivery_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  room_id TEXT NOT NULL,
  source_proposal_id TEXT NOT NULL,
  source_review_approval_id TEXT NOT NULL,
  requesting_actor_id TEXT NOT NULL,
  requesting_user_id TEXT NOT NULL,
  requesting_profile_version INTEGER NOT NULL,
  target_actor_id TEXT NOT NULL,
  target_profile_version INTEGER NOT NULL,
  requested_by_user_id TEXT NOT NULL,
  request_text TEXT NOT NULL,
  result_text TEXT NOT NULL,
  result_digest TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending', 'delivered')),
  created_at INTEGER NOT NULL,
  delivered_at INTEGER,
  delivered_message_id TEXT,
  UNIQUE (tenant_id, workspace_id, room_id, source_proposal_id),
  UNIQUE (tenant_id, workspace_id, delivered_message_id)
);

CREATE INDEX IF NOT EXISTS employee_coordination_deliveries_room
  ON employee_coordination_deliveries(tenant_id, workspace_id, room_id, state, created_at);
