-- Microsoft Teams channel sync metadata. Generic sync rows remain provider-neutral;
-- these columns track the Graph team/channel and subscription lifecycle for Teams links.

ALTER TABLE sync_channel_links ADD COLUMN external_team_id TEXT;
ALTER TABLE sync_channel_links ADD COLUMN external_channel_type TEXT;
ALTER TABLE sync_channel_links ADD COLUMN graph_subscription_id TEXT;
ALTER TABLE sync_channel_links ADD COLUMN graph_subscription_expires_at INTEGER;
ALTER TABLE sync_channel_links ADD COLUMN graph_client_state_hash TEXT;

CREATE INDEX IF NOT EXISTS sync_channel_links_graph_renewal
  ON sync_channel_links(provider, graph_subscription_expires_at)
  WHERE active=1 AND graph_subscription_id IS NOT NULL;
