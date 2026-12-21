-- Shiba Cloud plans: one row per organization (billing subject team:<id>).
-- A trial needs no Stripe; a paid plan follows its Stripe subscription.
CREATE TABLE IF NOT EXISTS workspace_plans (
  owner TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL CHECK (plan_id IN ('trial', 'starter', 'business', 'scale')),
  status TEXT NOT NULL CHECK (status IN ('trialing', 'active', 'past_due', 'canceled')),
  max_people INTEGER NOT NULL CHECK (max_people > 0),
  stripe_subscription_id TEXT,
  period_end INTEGER,
  trial_used INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS workspace_plans_subscription
  ON workspace_plans(stripe_subscription_id) WHERE stripe_subscription_id IS NOT NULL;

-- Plan credits, one row per trial or paid period. The unique period key makes
-- a redelivered invoice event a no-op. These rows add to the balance like
-- settled top-ups do.
CREATE TABLE IF NOT EXISTS workspace_billing_grants (
  entry_id TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  period_key TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  amount_micro_usd INTEGER NOT NULL CHECK (amount_micro_usd > 0),
  recorded_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS workspace_billing_grants_period
  ON workspace_billing_grants(subject, period_key);
