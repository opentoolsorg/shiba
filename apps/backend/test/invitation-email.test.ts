import { applyAllMigrations } from "./fixtures/all-migrations.js";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderEmailTemplate, type EmailTemplateKind } from "../src/email/templates/index.js";
import { sendWorkspaceInvitationEmail } from "../src/native-enrollment-email.js";
import { createTeamWorkspace, createTeamWorkspaceInvitation } from "../src/team-workspaces-store.js";
import type { Env } from "../src/env.js";

const outboxMigration = readFileSync(new URL("../migrations/0040_email_outbox.sql", import.meta.url), "utf8");
const databases: DatabaseSync[] = [];
afterEach(() => { for (const db of databases.splice(0)) db.close(); vi.restoreAllMocks(); });

function fixture(through = Infinity) {
  const sqlite = new DatabaseSync(":memory:"); applyAllMigrations(sqlite, through);
  databases.push(sqlite);
  sqlite.exec(outboxMigration);
  const value = (item: unknown): never => (typeof item === "boolean" ? Number(item) : item ?? null) as never;
  const statement = (sql: string, values: unknown[] = []) => ({
    bind: (...args: unknown[]) => statement(sql, args),
    async all() { return { results: sqlite.prepare(sql).all(...values.map(value)), meta: { changes: Number((sqlite.prepare("SELECT changes() AS c").get() as { c: number }).c) } }; },
    async run() { return this.all(); },
    async first() { return sqlite.prepare(sql).get(...values.map(value)) ?? null; },
  });
  const database = { prepare: (sql: string) => statement(sql), exec: (sql: string) => sqlite.exec(sql),
    batch: async (items: ReturnType<typeof statement>[]) => { sqlite.exec("BEGIN IMMEDIATE"); try { const results = []; for (const item of items) results.push(await item.all()); sqlite.exec("COMMIT"); return results; } catch (error) { sqlite.exec("ROLLBACK"); throw error; } } } as unknown as D1Database;
  const send = vi.fn(async (_mail: unknown) => ({}));
  const env = { AGENT_AUDIT: database, BETTER_AUTH_URL: "https://team.example.test", BETTER_AUTH_VERIFICATION_FROM: "auth@example.test", SEND_EMAIL: { send } } as unknown as Env;
  return { sqlite, env, send };
}

describe("workspace invitation email", () => {
  it("enqueues an outbox row when inviting a member", async () => {
    const f = fixture();
    const owner = "owner@example.test";
  f.sqlite.prepare(`INSERT INTO "user"(id,name,email,emailVerified,createdAt,updatedAt) VALUES('owner','Owner',?,1,?,?)`).run(owner, Date.now(), Date.now());
    const workspace = await createTeamWorkspace(f.env, owner, { name: "Core" });
    const invite = await createTeamWorkspaceInvitation(f.env, workspace.workspaceId, owner, { email: "member@example.test", role: "member" });
    const mail = { email: invite.invitation.email, token: invite.token, workspaceName: workspace.name };
    expect(await sendWorkspaceInvitationEmail(f.env, mail)).toBe(true);
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.send.mock.calls[0]?.[0]).toMatchObject({ from: { email: "auth@example.test", name: "Shiba" } });
    expect(f.send.mock.calls[0]?.[0]).toMatchObject({ html: expect.stringContaining("owner@example.test invited you to join Core on Shiba."), text: expect.stringContaining(`https://team.example.test/app/?view=team&invite=1#invite=${invite.token}`) });
    const row = f.sqlite.prepare("SELECT template_kind, to_address FROM email_outbox LIMIT 1").get() as { template_kind: string; to_address: string };
    expect(row.template_kind).toBe("workspace_invitation");
    expect(row.to_address).toBe("member@example.test");
    // The inviter is told to share the link when no mail can go out.
    expect(await sendWorkspaceInvitationEmail({ ...f.env, SEND_EMAIL: undefined } as Env, mail)).toBe(false);
    f.send.mockRejectedValueOnce(new Error("sender refused"));
    await expect(sendWorkspaceInvitationEmail(f.env, mail)).rejects.toThrow("delivery failed");
  });

  it.each<[EmailTemplateKind, string[]]>([
    ["workspace_invitation", ["ana@acme.test invited you to join Acme on Shiba.", "Shiba gives a company AI employees.", "Confirm your email address with the email that comes next.", "The link works for 24 hours, and only for the email address that got this email."]],
    ["guest_invitation", ["with you on Shiba. You can read it.", "You need no account.", "The link works for 7 days."]],
    ["verification", ["You made a Shiba account with the invitation of ana@acme.test to join Acme.", "Then sign in, and your workspace opens.", "The link works for one hour."]],
    ["password_reset", ["The link works for one hour.", "Your password stays the same."]],
    ["bootstrap_verification", ["choose Confirm email", "The link works for one hour."]],
  ])("says the same in both parts of the %s email", (kind, facts) => {
    const url = "https://team.example.test/app/?view=team&invite=1#invite=abc";
    const mail = renderEmailTemplate(kind, { url, workspaceName: "Acme", inviter: "ana@acme.test", itemName: "plan.pdf" });
    for (const fact of facts) { expect(mail.text).toContain(fact); expect(mail.html).toContain(fact); }
    expect(mail.text).toContain(url);
    expect(mail.html).toContain(`href="${url.replace("&", "&amp;")}"`);
  });

  it("escapes what people typed", () => {
    const { html } = renderEmailTemplate("workspace_invitation", { url: "https://team.example.test/", workspaceName: `<img src=x> & "Co"`, inviter: "<b>@acme.test" });
    expect(html).toContain("&lt;b&gt;@acme.test invited you to join &lt;img src=x&gt; &amp; &quot;Co&quot; on Shiba.");
    expect(html).not.toContain("<b>");
    // The logo is the only picture.
    expect(html.match(/<img[^>]*>/g)).toEqual([expect.stringContaining('src="https://team.example.test/app/icon-192.png"')]);
  });
});
