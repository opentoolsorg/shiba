-- Lane 5 Work parity: persistent board ordering and agent-proposed tasks.
-- SQLite cannot widen a CHECK constraint in place, so copy the table once.
ALTER TABLE team_work_tasks ADD COLUMN rank REAL NOT NULL DEFAULT 0;
UPDATE team_work_tasks SET rank = created_at WHERE rank = 0;

CREATE TABLE team_work_tasks_l5 (
    tenant_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    task_id TEXT NOT NULL,
    title TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('proposed','backlog','todo','in-progress','in-review','done','cancelled')),
    priority TEXT NOT NULL CHECK(priority IN ('none','low','medium','high','urgent')),
    owner_id TEXT,
    reviewer_id TEXT,
    start_date TEXT,
    end_date TEXT,
    parent_id TEXT,
    blocked INTEGER NOT NULL DEFAULT 0,
    objective TEXT,
    waiting_on_json TEXT NOT NULL DEFAULT '[]',
    context_json TEXT NOT NULL DEFAULT '[]',
    done_when_json TEXT NOT NULL DEFAULT '[]',
    activity_json TEXT NOT NULL DEFAULT '[]',
    archived INTEGER NOT NULL DEFAULT 0,
    created_by TEXT NOT NULL,
    proposal_reason TEXT,
    proposal_conversation_id TEXT,
    version INTEGER NOT NULL CHECK(version>0),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    room_id TEXT,
    thread_root_message_id TEXT,
    rank REAL NOT NULL DEFAULT 0,
    PRIMARY KEY(tenant_id,workspace_id,task_id)
);

INSERT INTO team_work_tasks_l5 (
    tenant_id,workspace_id,task_id,title,status,priority,owner_id,reviewer_id,start_date,end_date,parent_id,blocked,objective,
    waiting_on_json,context_json,done_when_json,activity_json,archived,created_by,proposal_reason,proposal_conversation_id,version,created_at,updated_at,room_id,thread_root_message_id,rank
)
SELECT
    tenant_id,workspace_id,task_id,title,status,priority,owner_id,reviewer_id,start_date,end_date,parent_id,blocked,objective,
    waiting_on_json,context_json,done_when_json,activity_json,archived,created_by,NULL,NULL,version,created_at,updated_at,room_id,thread_root_message_id,rank
FROM team_work_tasks;

DROP TABLE team_work_tasks;
ALTER TABLE team_work_tasks_l5 RENAME TO team_work_tasks;

CREATE INDEX IF NOT EXISTS team_work_tasks_open ON team_work_tasks(tenant_id,workspace_id,archived,updated_at);
CREATE INDEX IF NOT EXISTS team_work_tasks_rank ON team_work_tasks(tenant_id,workspace_id,archived,status,rank);
