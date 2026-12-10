-- Owners and admins decide whether members may share skills, MCP servers and
-- connectors with the workspace. Existing workspaces keep today's behavior.
ALTER TABLE workspace_sharing_policy ADD COLUMN members_can_share INTEGER NOT NULL DEFAULT 1 CHECK(members_can_share IN (0, 1));
