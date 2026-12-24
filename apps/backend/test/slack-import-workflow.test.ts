import { describe, expect, it, vi } from "vitest";
import { createCollaborationRoom, ensureCollaborationSchema } from "../src/collaboration-store.js";
import type { Env } from "../src/env.js";
import { COLLAB_TENANT_ID, COLLAB_WORKSPACE_ID } from "../src/collaboration-store.js";
import { handleSlackImport } from "../src/slack-import/routes.js";
import {
  createSlackImportJob,
  processSlackImportPage,
  recordSlackImportedMessage,
  type SlackHistoryPager,
} from "../src/slack-import/store.js";
import { applyCollabV2Migrations } from "./fixtures/collab-v2-migrations.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const samplePager: SlackHistoryPager = async () => ({
  messages: [
    { ts: "1710000001.000100", text: "Imported hello", userId: "U_IMPORT" },
    { ts: "1710000002.000200", threadTs: "1710000001.000100", text: "Imported reply", userId: "U_IMPORT" },
  ],
  nextCursorTs: "1710000002.000200",
});

describe("slack import start", () => {
  it("refuses to start, and stores no job, while no reader for real Slack history exists", async () => {
    const { database, sqlite } = customAgentD1();
    const create = vi.fn();
    const env = { AGENT_AUDIT: database, SLACK_IMPORT_WORKFLOW: { create } } as unknown as Env;
    await ensureCollaborationSchema(env);
    applyCollabV2Migrations(sqlite);
    const response = await handleSlackImport(new Request("http://localhost/api/slack-import", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost",
        "cf-access-authenticated-user-email": "owner@example.test",
      },
      body: JSON.stringify({ roomId: "room_import", slackTeamId: "T_TEST", slackChannelId: "C_TEST" }),
    }), env);
    expect(response?.status).toBe(501);
    expect(await response?.json()).toEqual({ error: expect.stringContaining("cannot read Slack yet") });
    expect(create).not.toHaveBeenCalled();
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM slack_import_jobs").get()).toEqual({ count: 0 });
  });
});

describe("slack import workflow paging", () => {
  it("imports pages idempotently on slack ts", async () => {
    const { database, sqlite } = customAgentD1();
    const env = { AGENT_AUDIT: database } as unknown as Env;
    await ensureCollaborationSchema(env);
    applyCollabV2Migrations(sqlite);
    const scope = { tenantId: COLLAB_TENANT_ID, workspaceId: COLLAB_WORKSPACE_ID, userId: "owner@example.test" };
    const room = await createCollaborationRoom(env, scope, {
      roomId: "room_import",
      title: "Imported",
      visibility: "private",
      createdAt: 1,
    });
    const job = await createSlackImportJob(env, {
      tenantId: COLLAB_TENANT_ID,
      workspaceId: COLLAB_WORKSPACE_ID,
      roomId: room.roomId,
      slackTeamId: "T_TEST",
      slackChannelId: "C_TEST",
      requestedByUserId: "owner@example.test",
      createdAt: 1,
    });
    let writes = 0;
    await processSlackImportPage(env, job, samplePager, 10, async () => {
      writes += 1;
      return `slack_import_${writes}`;
    });
    const firstCount = sqlite.prepare("SELECT COUNT(*) AS count FROM slack_imported_messages").get() as { count: number };
    expect(firstCount.count).toBe(2);
    const duplicate = await recordSlackImportedMessage(env, {
      tenantId: job.tenantId,
      workspaceId: job.workspaceId,
      jobId: job.jobId,
      slackChannelId: job.slackChannelId,
      slackTs: "1710000001.000100",
      messageId: "slack_import_dup",
      importedAt: 11,
    });
    expect(duplicate).toBe(false);
    const reply = sqlite.prepare(
      "SELECT thread_root_id AS root FROM collaboration_messages WHERE message_id='slack_import_2'",
    ).get() as { root: string | null };
    expect(reply.root).toBe("slack_import_1");
  });
});