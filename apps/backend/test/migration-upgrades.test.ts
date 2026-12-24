import { describe, expect, it } from "vitest";
import { applyAllMigrations } from "./fixtures/all-migrations.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

describe("D1 schema upgrade preservation", () => {
  it.each([false, true])("preserves onboarding rows when draft columns already exist: %s", (hasDraft) => {
    const { sqlite } = customAgentD1({ bare: true });
    try {
      applyAllMigrations(sqlite, 60);
      if (hasDraft) {
        sqlite.exec("ALTER TABLE user_onboarding_progress ADD COLUMN draft_task_id TEXT");
        sqlite.exec("ALTER TABLE user_onboarding_progress ADD COLUMN draft_task_json TEXT");
      }
      sqlite.exec(`INSERT INTO user_onboarding_progress
        (user_id,current_step,revision,created_at,updated_at)
        VALUES ('preserved-user','employee',7,10,20)`);
      if (hasDraft) sqlite.exec(`UPDATE user_onboarding_progress SET
        draft_task_id='goal-1', draft_task_json='{"goal":"Preserved task"}',
        accepted_artifact_at=30,activated_at=40`);
      applyAllMigrations(sqlite);
      const row = sqlite.prepare("SELECT * FROM user_onboarding_progress WHERE user_id='preserved-user'").get();
      expect(row).toMatchObject({ user_id: "preserved-user", current_step: "employee", revision: 7, created_at: 10, updated_at: 20,
        draft_task_id: hasDraft ? "goal-1" : null,
        draft_task_json: hasDraft ? '{"goal":"Preserved task"}' : null,
        accepted_artifact_at: hasDraft ? 30 : null,
        activated_at: hasDraft ? 40 : null,
      });
    } finally { sqlite.close(); }
  });
  it.each([false, true])("preserves handoff rows and existing executor pins: %s", (hasExecutor) => {
    const { sqlite } = customAgentD1({ bare: true });
    try {
      applyAllMigrations(sqlite, 60);
      if (hasExecutor) sqlite.exec("ALTER TABLE collaboration_handoffs ADD COLUMN executor_agent_name TEXT");
      sqlite.exec(`INSERT INTO collaboration_rooms
        (room_id,tenant_id,workspace_id,title,visibility,created_by_user_id,created_at)
        VALUES ('room-1','self-hosted','workspace-1','Preserved room','private','owner',1);
        INSERT INTO collaboration_memberships
        (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,created_at)
        VALUES ('self-hosted','workspace-1','room-1','owner','Owner','human:owner','human','owner','active','[]',1),
          ('self-hosted','workspace-1','room-1','owner','Writer','agent:writer','agent','agent','active','[]',1);`);
      sqlite.exec(`INSERT INTO collaboration_handoffs (
        handoff_id,tenant_id,workspace_id,room_id,task_id,sender_user_id,sender_actor_id,
        recipient_user_id,recipient_actor_id,root_handoff_id,depth,ancestor_handoff_ids_json,
        remaining_budget,granted_capabilities_json,status,created_at
      ) VALUES ('handoff-1','self-hosted','workspace-1','room-1','task-1','owner','human:owner',
        'owner','agent:writer','handoff-1',0,'[]',1,'[]','active',10)`);
      sqlite.exec(`INSERT INTO collaboration_handoffs (
        handoff_id,tenant_id,workspace_id,room_id,task_id,sender_user_id,sender_actor_id,
        recipient_user_id,recipient_actor_id,parent_handoff_id,root_handoff_id,depth,ancestor_handoff_ids_json,
        remaining_budget,granted_capabilities_json,status,created_at
      ) VALUES ('handoff-child','self-hosted','workspace-1','room-1','task-1','owner','human:owner',
        'owner','agent:writer','handoff-1','handoff-1',1,'["handoff-1"]',0,'[]','active',11)`);
      if (hasExecutor) sqlite.exec("UPDATE collaboration_handoffs SET executor_agent_name='pinned-executor'");
      applyAllMigrations(sqlite);
      expect(sqlite.prepare("SELECT handoff_id,remaining_budget,created_at,executor_agent_name FROM collaboration_handoffs WHERE handoff_id='handoff-1'").get())
        .toEqual({ handoff_id: "handoff-1", remaining_budget: 1, created_at: 10,
          executor_agent_name: hasExecutor ? "pinned-executor" : null });
      expect(sqlite.prepare("SELECT parent_handoff_id,root_handoff_id,depth FROM collaboration_handoffs WHERE handoff_id='handoff-child'").get())
        .toEqual({ parent_handoff_id: "handoff-1", root_handoff_id: "handoff-1", depth: 1 });
      expect(sqlite.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    } finally { sqlite.close(); }
  });
});


it.each(["queued", "claimed"])("preserves legacy %s operation dispatch during rebuild", (state) => {
  const { sqlite } = customAgentD1({ bare: true });
  try {
    applyAllMigrations(sqlite, 60);
    sqlite.exec(`CREATE TABLE reason_network_operations (
      owner_id TEXT NOT NULL, grant_id TEXT NOT NULL, conversation_id TEXT NOT NULL, session_id TEXT NOT NULL,
      idempotency_key TEXT NOT NULL, payload_digest TEXT NOT NULL, destination TEXT NOT NULL,
      state TEXT NOT NULL, remote_message_id TEXT, updated_at INTEGER NOT NULL,
      PRIMARY KEY(owner_id,grant_id,conversation_id,session_id,idempotency_key)
    )`);
    sqlite.prepare("INSERT INTO reason_network_operations VALUES ('owner','grant','conversation','session','key','digest','peer',?,NULL,123)").run(state);
    applyAllMigrations(sqlite);
    expect(sqlite.prepare("SELECT state,dispatch_state,first_attempt_at FROM reason_network_operations").get())
      .toEqual({ state: "approved", dispatch_state: state, first_attempt_at: state === "claimed" ? 123 : null });
  } finally { sqlite.close(); }
});

it("keeps every logged correction when the company brain log takes any action", () => {
  const { sqlite } = customAgentD1({ bare: true });
  try {
    applyAllMigrations(sqlite, 121);
    const add = `INSERT INTO brain_corrections (id,workspace_id,actor_user_id,action,payload_json,created_at) VALUES (?,?,?,?,?,?)`;
    const actions = ["accept_claim", "dismiss_claim", "merge", "resolve_claim", "edit_claim", "add_alias", "state_fact", "verify_claim", "undo_auto_accept"];
    for (const [index, action] of actions.entries())
      sqlite.prepare(add).run(`k${index}`, "ws", "ada", action, `{"action":"${action}"}`, index);
    const log = () => sqlite.prepare("SELECT * FROM brain_corrections ORDER BY created_at").all();
    const before = log();
    expect(before).toHaveLength(actions.length);
    applyAllMigrations(sqlite);
    expect(log()).toEqual(before);
    sqlite.prepare(add).run("k9", "ws", "ada", "an_action_of_a_later_version", "{}", 9);
    expect(log()).toHaveLength(actions.length + 1);
  } finally { sqlite.close(); }
});

it("keeps taught names and dismissed facts when the company brain gets its review columns", () => {
  const { sqlite } = customAgentD1({ bare: true });
  try {
    applyAllMigrations(sqlite, 113);
    sqlite.exec(`INSERT INTO brain_entities (id,workspace_id,kind,name,name_key,status,merged_into,created_at,updated_at)
      VALUES ('e1','ws','project','Falcon','falcon','active',NULL,1,1), ('e0','ws','project','Old Falcon','old falcon','merged','e1',1,1);
      INSERT INTO brain_aliases (workspace_id,alias_kind,value,entity_id,created_at)
      VALUES ('ws','name','project hawk','e1',1), ('ws','name','kite','e1',1), ('ws','name','falcon','e1',1);
      INSERT INTO brain_corrections (id,workspace_id,actor_user_id,action,payload_json,created_at)
      VALUES ('k1','ws','ada','add_alias','{"action":"add_alias","entityId":"e1","alias":"Project Hawk"}',2),
        ('k2','ws','ben','add_alias','{"action":"add_alias","entityId":"e0","alias":"Kite"}',2);
      INSERT INTO brain_claims (id,workspace_id,entity_id,subject,predicate,value,source_kind,source_id,source_version,source_scope,source_created_by,stated_at,status,fingerprint,text_hash,created_at)
      VALUES ('c1','ws','e1','Falcon','status','Paused','file','f1',1,'workspace','ada',1,'rejected','fp','th',1),
        ('c2','ws','e1','Falcon','status','Paused','file','f2',1,'workspace','ada',1,'pending','fp','th',1);
      INSERT INTO brain_dismissed (workspace_id,fingerprint,dismissed_by,created_at) VALUES ('ws','fp','ada',3);`);
    applyAllMigrations(sqlite);
    expect(sqlite.prepare("SELECT value, added_by FROM brain_aliases ORDER BY value").all()).toEqual([
      { value: "falcon", added_by: null }, { value: "kite", added_by: "ben" }, { value: "project hawk", added_by: "ada" },
    ]);
    expect(sqlite.prepare("SELECT source_id, dismissed_by, created_at FROM brain_dismissals").all())
      .toEqual([{ source_id: "f1", dismissed_by: "ada", created_at: 3 }]);
  } finally { sqlite.close(); }
});
