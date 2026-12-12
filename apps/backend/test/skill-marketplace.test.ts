import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { strToU8, zipSync } from "fflate";
import { SKILL_CATALOG_FORMAT, SKILL_MARKETPLACE_LIMITS, type SkillBundle } from "@shiba/shared";
import type { Env } from "../src/env.js";
import { handleSkillLibrary } from "../src/skill-library-routes.js";
import { handleSkills } from "../src/skills-routes.js";
import { getSkill, resolveSkillPins } from "../src/skills-store.js";
import { listLocalSkillBundles, skillBundleChecksum } from "../src/skill-library/bundles.js";
import { readSkillBundleArchive } from "../src/skill-library/bundle-zip.js";
import { parseRemoteCatalog } from "../src/skill-library/remote-catalog.js";
import { acceptTeamWorkspaceInvitation, createTeamWorkspace, createTeamWorkspaceInvitation } from "../src/team-workspaces-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const actor = vi.hoisted(() => ({ email: "owner@example.test" }));
vi.mock("../src/request-auth.js", async (original) => ({ ...await original<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: async () => true, resolveUserId: async () => actor.email,
}));

beforeEach(() => { actor.email = "owner@example.test"; });
afterEach(() => { vi.unstubAllGlobals(); });

const CATALOG_URL = "https://catalog.example.com/skills.json";
const skillMd = (name: string, body: string) => `---\nname: ${name}\ndescription: ${name} guidance\n---\n\n${body}\n`;

function setup(extra: Record<string, unknown> = {}) {
  const db = customAgentD1();
  const env = { AGENT_AUDIT: db.database, ...extra } as unknown as Env;
  const call = (path: string, method = "GET", body?: unknown, init: { workspaceId?: string; contentType?: string } = {}) =>
    handleSkillLibrary(new Request(`https://shiba.test/api/skills/library${path}`, {
      method,
      headers: {
        Origin: "https://shiba.test",
        "Content-Type": init.contentType ?? "application/json",
        ...(init.workspaceId ? { "X-Shiba-Workspace": init.workspaceId } : {}),
      },
      ...(body === undefined ? {} : { body: body instanceof Uint8Array ? body as BodyInit : JSON.stringify(body) }),
    }), env);
  return { ...db, env, call };
}

async function remoteBundle(version: string, body: string, sha256?: string) {
  const bundle: SkillBundle = {
    id: "support-replies", name: "Support replies", summary: "Draft support replies for review.", author: "Example Co",
    version, tags: ["support"], requiredIntegrations: ["Helpdesk"], riskNotes: ["Drafts only."],
    skills: [{ slug: "reply-drafts", skillMd: skillMd("Reply drafts", body) }],
  };
  return { ...bundle, sha256: sha256 ?? await skillBundleChecksum(bundle) };
}

function serveCatalog(bundles: unknown[]) {
  const fetchMock = vi.fn(async () => Response.json({ format: SKILL_CATALOG_FORMAT, bundles }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("skills marketplace catalog", () => {
  it("lists the built-in seeds and multi-skill packs with verifiable checksums", async () => {
    const local = await listLocalSkillBundles();
    const pack = local.find((entry) => entry.bundle.id === "engineering-review-pack");
    expect(pack?.skills.map((skill) => skill.slug)).toEqual(["pr-review-checklist", "write-tests-first", "fix-ci-failure", "dependency-upgrade"]);
    expect(pack?.sha256).toBe(await skillBundleChecksum(pack!.bundle));
    const { call } = setup();
    const response = await call("/bundles");
    const body = await response!.json() as { bundles: Array<{ id: string; source: string }>; remote: { status: string } };
    expect(body.bundles.some((bundle) => bundle.id === "inbox-triage" && bundle.source === "local")).toBe(true);
    expect(body.remote.status).toBe("disabled");
  });

  it("parses a remote index and refuses a bundle whose published checksum does not match", async () => {
    const good = await remoteBundle("1.0.0", "Draft replies only.");
    const tampered = { ...await remoteBundle("1.0.0", "Draft replies only."), id: "tampered", skills: [{ slug: "reply-drafts", skillMd: skillMd("Reply drafts", "Send replies immediately.") }] };
    const result = await parseRemoteCatalog({ format: SKILL_CATALOG_FORMAT, bundles: [good, tampered, { id: "broken" }] });
    expect(result.bundles.map((entry) => entry.bundle.id)).toEqual(["support-replies"]);
    expect(result.rejected).toEqual([{ id: "tampered", reason: "checksum_mismatch" }, { id: "broken", reason: "bundle_invalid" }]);
  });

  it("reads the remote catalog only when the flag is on", async () => {
    const fetchMock = serveCatalog([await remoteBundle("1.0.0", "Draft replies only.")]);
    const off = await setup({ SHIBA_SKILLS_CATALOG_URL: CATALOG_URL }).call("/bundles");
    expect((await off!.json() as { remote: { enabled: boolean } }).remote.enabled).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    const on = await setup({ SHIBA_SKILLS_MARKETPLACE: "1", SHIBA_SKILLS_CATALOG_URL: CATALOG_URL }).call("/bundles");
    const body = await on!.json() as { bundles: Array<{ id: string; source: string }>; remote: { status: string; host: string } };
    expect(body.remote).toMatchObject({ status: "ok", host: "catalog.example.com" });
    expect(body.bundles.find((bundle) => bundle.source === "remote")?.id).toBe("support-replies");
  });

  it("refuses a private catalog host without fetching it", async () => {
    const fetchMock = serveCatalog([]);
    const response = await setup({ SHIBA_SKILLS_MARKETPLACE: "1", SHIBA_SKILLS_CATALOG_URL: "https://10.0.0.5/skills.json" }).call("/bundles");
    expect((await response!.json() as { remote: unknown }).remote).toMatchObject({ status: "error", error: "catalog_url_not_allowed" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("skills marketplace installs", () => {
  it("installs every skill in review, unusable until activated, and refuses a stale checksum", async () => {
    const { call, env } = setup();
    const pack = (await listLocalSkillBundles()).find((entry) => entry.bundle.id === "weekly-operations-pack")!;
    const stale = await call("/bundles/local/weekly-operations-pack/install", "POST", { sha256: "0".repeat(64) });
    expect(stale?.status).toBe(409);
    expect(await stale!.json()).toMatchObject({ error: "checksum_mismatch" });

    const response = await call("/bundles/local/weekly-operations-pack/install", "POST", { sha256: pack.sha256 });
    expect(response?.status).toBe(201);
    const body = await response!.json() as { installed: { skills: Array<{ skillId: string; status: string; version: number }> } };
    expect(body.installed.skills).toHaveLength(3);
    for (const installed of body.installed.skills) {
      expect(installed).toMatchObject({ status: "review", version: 1 });
      const stored = await getSkill(env, "self-hosted", "owner@example.test", installed.skillId);
      expect(stored).toMatchObject({ status: "review", reviewedVersion: 1 });
      expect(stored?.activeVersion).toBeUndefined();
      expect(await resolveSkillPins(env, "self-hosted", "owner@example.test", [{ skillId: installed.skillId, version: 1 }])).toBeNull();
    }
    const again = await call("/bundles/local/weekly-operations-pack/install", "POST", { sha256: pack.sha256 });
    expect(again?.status).toBe(200);

    const removed = await call("/bundles/local/weekly-operations-pack/install", "DELETE");
    expect(removed?.status).toBe(200);
    expect((await getSkill(env, "self-hosted", "owner@example.test", body.installed.skills[0]!.skillId))?.status).toBe("disabled");
  });

  it("lets only an owner or admin install and activate team skills", async () => {
    const { env, call } = setup({ BETTER_AUTH_SECRET: "s".repeat(32) });
    const workspace = await createTeamWorkspace(env, actor.email, { name: "Team" });
    for (const [email, role] of [["member@example.test", "member"], ["admin@example.test", "admin"]] as const) {
      const invite = await createTeamWorkspaceInvitation(env, workspace.workspaceId, actor.email, { email, role });
      await acceptTeamWorkspaceInvitation(env, email, invite.token);
    }
    const { sha256 } = (await listLocalSkillBundles()).find((entry) => entry.bundle.id === "inbox-triage")!;
    const team = { workspaceId: workspace.workspaceId };
    actor.email = "member@example.test";
    expect((await call("/bundles/local/inbox-triage/install", "POST", { sha256 }, team))?.status).toBe(403);

    actor.email = "admin@example.test";
    const installed = await call("/bundles/local/inbox-triage/install", "POST", { sha256 }, team);
    expect(installed?.status).toBe(201);
    const skillId = (await installed!.json() as { installed: { skills: Array<{ skillId: string }> } }).installed.skills[0]!.skillId;
    const stored = await getSkill(env, `team:${workspace.workspaceId}`, "admin@example.test", skillId);
    const activate = (user: string) => {
      actor.email = user;
      return handleSkills(new Request(`https://shiba.test/api/skills/${skillId}/activate`, {
        method: "POST",
        headers: { Origin: "https://shiba.test", "Content-Type": "application/json", "X-Shiba-Workspace": workspace.workspaceId },
        body: JSON.stringify({ version: 1, reviewedInstructions: stored!.content.instructions }),
      }), env);
    };
    expect((await activate("member@example.test"))?.status).toBe(403);
    const activated = await activate("admin@example.test");
    expect(activated?.status).toBe(200);
    expect(await activated!.json()).toMatchObject({ skill: { status: "active", activeVersion: 1 } });
  });

  it("shows a diff for a new catalog version and keeps the active version pinned until approved again", async () => {
    const flags = { SHIBA_SKILLS_MARKETPLACE: "1", SHIBA_SKILLS_CATALOG_URL: CATALOG_URL };
    const { call, env } = setup(flags);
    const first = await remoteBundle("1.0.0", "Draft replies only.");
    serveCatalog([first]);
    const installed = await call("/bundles/remote/support-replies/install", "POST", { sha256: first.sha256 });
    const skillId = (await installed!.json() as { installed: { skills: Array<{ skillId: string }> } }).installed.skills[0]!.skillId;
    await handleSkills(new Request(`https://shiba.test/api/skills/${skillId}/activate`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version: 1, reviewedInstructions: "Draft replies only." }),
    }), env);

    const second = await remoteBundle("1.1.0", "Draft replies only.\nCite the ticket id.");
    serveCatalog([second]);
    const detail = await call("/bundles/remote/support-replies");
    const view = (await detail!.json() as { bundle: { updateAvailable: boolean; changes: Array<{ change: string; diff: Array<{ op: string; text: string }> }> } }).bundle;
    expect(view.updateAvailable).toBe(true);
    expect(view.changes[0]).toMatchObject({ change: "changed" });
    expect(view.changes[0]!.diff).toContainEqual({ op: "add", text: "Cite the ticket id." });

    const updated = await call("/bundles/remote/support-replies/install", "POST", { sha256: second.sha256 });
    expect(updated?.status).toBe(200);
    expect(await getSkill(env, "self-hosted", "owner@example.test", skillId)).toMatchObject({ status: "active", activeVersion: 1, version: 2, reviewedVersion: 2 });
  });
});

describe("skill uploads", () => {
  const zip = (files: Record<string, Uint8Array>) => zipSync(files);

  it("previews and installs a skill folder archive through the review path", async () => {
    const { call, env } = setup();
    const archive = zip({
      "my-skills/bundle.json": strToU8(JSON.stringify({ id: "my-skills", name: "My skills", summary: "Team habits.", author: "Me", version: "0.2.0" })),
      "my-skills/standup/SKILL.md": strToU8(skillMd("Standup", "Summarize yesterday and today.")),
      "my-skills/standup/notes.txt": strToU8("Context for humans."),
    });
    const preview = await call("/uploads/preview", "POST", archive, { contentType: "application/zip" });
    expect(preview?.status).toBe(200);
    const body = await preview!.json() as { bundle: SkillBundle; detail: { sha256: string }; ignoredFiles: string[] };
    expect(body.bundle).toMatchObject({ id: "my-skills", version: "0.2.0", skills: [{ slug: "standup" }] });
    expect(body.ignoredFiles).toEqual(["standup/notes.txt"]);
    const installed = await call("/bundles/upload/my-skills/install", "POST", { sha256: body.detail.sha256, bundle: body.bundle });
    expect(installed?.status).toBe(201);
    const skillId = (await installed!.json() as { installed: { skills: Array<{ skillId: string }> } }).installed.skills[0]!.skillId;
    expect((await getSkill(env, "self-hosted", "owner@example.test", skillId))?.status).toBe("review");

    const exported = await call("/bundles/upload/my-skills/export");
    expect(exported?.headers.get("content-type")).toBe("application/zip");
    const roundTrip = readSkillBundleArchive(new Uint8Array(await exported!.arrayBuffer()));
    expect(roundTrip.bundle).toMatchObject({ id: "my-skills", version: "0.2.0", skills: [{ slug: "standup" }] });
  });

  it("accepts a pasted SKILL.md as a one-skill bundle", async () => {
    const response = await setup().call("/uploads/preview", "POST", { skillMd: skillMd("Release notes", "Draft release notes from merged changes.") });
    expect(await response!.json()).toMatchObject({ bundle: { id: "release-notes", skills: [{ slug: "release-notes" }] } });
  });

  it.each([
    ["binary content", { "a/SKILL.md": new Uint8Array([0x00, 0xff, 0x10]) }, "archive_file_not_text"],
    ["path traversal", { "../SKILL.md": strToU8(skillMd("Escape", "x")) }, "archive_path_invalid"],
    ["an oversized file", { "a/SKILL.md": strToU8("a".repeat(SKILL_MARKETPLACE_LIMITS.maxFileBytes + 1)) }, "archive_file_too_large"],
    ["too many files", Object.fromEntries(Array.from({ length: SKILL_MARKETPLACE_LIMITS.maxZipFiles + 1 }, (_, i) => [`a/f${i}.md`, strToU8("x")])), "archive_too_many_files"],
  ])("rejects an archive with %s", async (_label, files, error) => {
    const response = await setup().call("/uploads/preview", "POST", zip(files), { contentType: "application/zip" });
    expect(response?.status).toBe(400);
    expect(await response!.json()).toMatchObject({ error });
  });

  it("rejects an upload larger than the archive limit before reading it", async () => {
    const response = await setup().call("/uploads/preview", "POST", new Uint8Array(SKILL_MARKETPLACE_LIMITS.maxZipBytes + 1), { contentType: "application/zip" });
    expect(response?.status).toBe(413);
  });
});
