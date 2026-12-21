-- One open plan Checkout per organization. A second "Choose plan" click
-- reuses the open session instead of creating a second subscription.
-- session_id and url stay NULL while the claiming request talks to Stripe.
CREATE TABLE IF NOT EXISTS workspace_plan_checkouts (
  owner TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL CHECK (plan_id IN ('starter', 'business', 'scale')),
  session_id TEXT,
  url TEXT,
  claim_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- When Stripe created the event behind the stored plan state, in
-- milliseconds. An older event that arrives late never overwrites it.
ALTER TABLE workspace_plans ADD COLUMN stripe_event_at INTEGER;
