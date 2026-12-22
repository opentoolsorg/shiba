import { beforeEach, describe, expect, it, vi } from "vitest";
import { sanitizeCustomAgentSlug, validateEmployeeBundle, type EmployeeBundle } from "@shiba/shared";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";
import { createCustomAgent, getCustomAgentById } from "../src/custom-agents-store.js";
import { activateSkill, createSkill, disableSkill, getSkill, reviewSkill } from "../src/skills-store.js";
import {
  exportEmployeeBundle, importEmployeeBundle, previewEmployeeBundle, recordEmployeeBundleProfileOwner,
} from "../src/employee-bundles-store.js";
import { handleEmployeeBundles } from "../src/employee-bundles-routes.js";
import { listEmployeeAccess } from "../src/governance/employee-access.js";
import { createTeamWorkspace } from "../src/team-workspaces-store.js";
import type { Env } from "../src/env.js";

const auth = vi.hoisted(() => ({ owner: "owner@example.test", principal: false }));
vi.mock("../src/org-request-auth.js", () => ({ resolveOrgForApiRequest: async () => ({
  orgId: "org-a", principal: auth.principal ? { principal: "automation:key" } : null,
}) }));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(), resolveUserId: async () => auth.owner }));
vi.mock("../src/harness/index.js", () => ({ HARNESSES: { opencode: {}, codex: {} } }));

const recipe = (): EmployeeBundle => validateEmployeeBundle({
  format: "shiba.employee-bundle.v1", audience: "personal",
  profile: { name: "People partner", mascotPreset: "climbing", roleTemplateId: "hr", instructions: "Draft policies from approved sources.",
    harness: "codex", expectedDeliverables: ["hr/workflow.md"], provenance: { kind: "catalog", id: "people-partner", revision: "1.0.0" } },
  skills: [{ name: "Policy review", instructions: "Flag unsupported statements.", provenance: { kind: "managed-skill", id: "old-skill", revision: "2" } }],
  requirements: [{ kind: "mcp", name: "Notion", description: "Approved policy sources only.", configurationRequired: ["Connect your own account", "Review exact resource grant"] }],
  routines: [{ name: "Weekly draft", description: "Prepare a policy summary.", enabled: false, configurationRequired: ["Choose schedule", "Choose audience"] }],
});
const bindings = () => { const db = customAgentD1(); return { ...db, env: { AGENT_AUDIT: db.database } as Env }; };
const req = (action: string, body: unknown, origin = "https://shiba.test") => new Request(`https://shiba.test/api/employee-bundles/${action}`, {
  method: "POST", headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify(body),
});
beforeEach(() => { auth.owner = "owner@example.test"; auth.principal = false; });

describe("personal reviewed employee bundles", () => {
  it("gives an imported employee a server-made slug that cannot take the employee id shape, whatever the bundle says", async () => {
    const { env, sqlite } = bindings();
    const idShaped = `cag-${"0".repeat(24)}`;
    const named = { ...recipe(), profile: { ...recipe().profile, name: idShaped } };
    const preview = await previewEmployeeBundle(env, "org-a", auth.owner, named);
    const result = await importEmployeeBundle(env, "org-a", auth.owner, { ...preview, expectedDigest: preview.digest, importId: "import-slug-1" });
    const stored = sqlite.prepare("SELECT slug FROM org_custom_agents WHERE id=?").get(result.employeeId) as { slug: string };
    expect(stored.slug).toMatch(/^import-[0-9a-f]{20}$/);
    expect(sanitizeCustomAgentSlug(stored.slug)).toBe(stored.slug);
    expect(() => validateEmployeeBundle({ ...recipe(), profile: { ...recipe().profile, slug: idShaped } })).toThrow();
  });

  it("gives the person who imports into a team workspace manage on that employee", async () => {
    const { env } = bindings();
    const { workspaceId } = await createTeamWorkspace(env, auth.owner, { name: "Team" });
    const orgId = `team:${workspaceId}`;
    const preview = await previewEmployeeBundle(env, orgId, auth.owner, recipe());
    const { employeeId } = await importEmployeeBundle(env, orgId, auth.owner, { ...preview, expectedDigest: preview.digest, importId: "import-team-1" });
    expect(await listEmployeeAccess(env, workspaceId, employeeId)).toEqual([{ principalKind: "user", principalId: auth.owner, name: auth.owner, level: "manage" }]);
  });

  it("atomically imports an archived profile and new draft skills without connections, grants or routines", async () => {
    const { env, sqlite } = bindings();
    const preview = await previewEmployeeBundle(env, "org-a", auth.owner, recipe());
    const result = await importEmployeeBundle(env, "org-a", auth.owner, { ...preview, expectedDigest: preview.digest, importId: "import-0001" });
    expect(result).toMatchObject({ profileState: "archived_pending_review", skillState: "draft", requirementsState: "unconfigured", routinesState: "descriptions_only" });
    expect(await getCustomAgentById(env, "org-a", result.employeeId)).toBeNull();
    const profile = await getCustomAgentById(env, "org-a", result.employeeId, { includeArchived: true });
    expect(profile?.config).toEqual({ name: "People partner", mascotPreset: "climbing", instructions: "Draft policies from approved sources.",
      roleTemplateId: "hr", harness: "codex", expectedDeliverables: ["hr/workflow.md"], approvalPolicy: "standard" });
    expect(profile?.archivedAt).toBeTypeOf("number");
    expect(result.skillIds).toHaveLength(1);
    const skill = await getSkill(env, "org-a", auth.owner, result.skillIds[0]!);
    expect(skill).toMatchObject({ ownerId: auth.owner, status: "draft", version: 1, content: { instructions: "Flag unsupported statements." } });
    expect(skill?.activeVersion).toBeUndefined();
    expect(skill?.reviewedVersion).toBeUndefined();
    expect(sqlite.prepare("SELECT recipe_json FROM employee_bundle_imports").get()).toMatchObject({ recipe_json: JSON.stringify(recipe()) });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM employee_tool_grants").get()).toEqual({ n: 0 });
    expect(sqlite.prepare("SELECT name FROM sqlite_master WHERE name='automations'").all()).toEqual([]);
  });

  it("reconciles duplicate retries, rejects id reuse for other bytes, and never overwrites profiles", async () => {
    const { env, sqlite } = bindings();
    const preview = await previewEmployeeBundle(env, "org-a", auth.owner, recipe());
    const input = { ...preview, expectedDigest: preview.digest, importId: "import-0001" };
    const original = await importEmployeeBundle(env, "org-a", auth.owner, input);
    expect(await importEmployeeBundle(env, "org-a", auth.owner, input)).toEqual(original);
    const other = await previewEmployeeBundle(env, "org-a", auth.owner, { ...recipe(), skills: [] });
    await expect(importEmployeeBundle(env, "org-a", auth.owner, { ...other, expectedDigest: other.digest, importId: input.importId })).rejects.toThrow("import_id_conflict");
    await expect(importEmployeeBundle(env, "org-a", auth.owner, { ...input, importId: "import-0002" })).rejects.toThrow("preview_expired_used_or_unavailable");
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM org_custom_agents").get()).toEqual({ n: 1 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM skills").get()).toEqual({ n: 1 });
  });

  it("rolls back injected mid-import failures and retries the same preview without orphan rows", async () => {
    const { env, sqlite } = bindings();
    const preview = await previewEmployeeBundle(env, "org-a", auth.owner, recipe());
    sqlite.exec("CREATE TRIGGER reject_bundle_skill BEFORE INSERT ON skills BEGIN SELECT RAISE(ABORT, 'injected write failure'); END");
    const input = { ...preview, expectedDigest: preview.digest, importId: "import-0001" };
    await expect(importEmployeeBundle(env, "org-a", auth.owner, input)).rejects.toThrow("injected write failure");
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM org_custom_agents").get()).toEqual({ n: 0 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM employee_bundle_imports").get()).toEqual({ n: 0 });
    expect(sqlite.prepare("SELECT consumed_import_id FROM employee_bundle_previews").get()).toEqual({ consumed_import_id: null });
    sqlite.exec("DROP TRIGGER reject_bundle_skill");
    expect(await importEmployeeBundle(env, "org-a", auth.owner, input)).toHaveProperty("employeeId");
  });

  it("reconciles a committed transaction when the caller loses its response", async () => {
    const { env } = bindings();
    const preview = await previewEmployeeBundle(env, "org-a", auth.owner, recipe());
    const original = env.AGENT_AUDIT.batch.bind(env.AGENT_AUDIT);
    vi.spyOn(env.AGENT_AUDIT, "batch").mockImplementationOnce(async (statements) => {
      await original(statements);
      throw new Error("response lost after commit");
    });
    const result = await importEmployeeBundle(env, "org-a", auth.owner, { ...preview, expectedDigest: preview.digest, importId: "import-0001" });
    expect(await getCustomAgentById(env, "org-a", result.employeeId, { includeArchived: true })).not.toBeNull();
  });

  it("binds previews to human, organization, exact bytes and expiry", async () => {
    const { env, sqlite } = bindings();
    const preview = await previewEmployeeBundle(env, "org-a", auth.owner, recipe(), 100);
    const input = { ...preview, expectedDigest: preview.digest, importId: "import-0001" };
    await expect(importEmployeeBundle(env, "org-a", "other@example.test", input, 101)).rejects.toThrow("preview_expired_used_or_unavailable");
    await expect(importEmployeeBundle(env, "org-b", auth.owner, input, 101)).rejects.toThrow("preview_expired_used_or_unavailable");
    await expect(importEmployeeBundle(env, "org-a", auth.owner, { ...input, recipe: { ...recipe(), skills: [] } }, 101)).rejects.toThrow("preview_digest_mismatch");
    await expect(importEmployeeBundle(env, "org-a", auth.owner, input, preview.expiresAt)).rejects.toThrow("preview_expired_used_or_unavailable");
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM org_custom_agents").get()).toEqual({ n: 0 });
  });

  it("bounds pending previews per owner and expires unused snapshots", async () => {
    const { env, sqlite } = bindings();
    for (let i = 0; i < 50; i++) await previewEmployeeBundle(env, "org-a", auth.owner, recipe(), 100);
    await expect(previewEmployeeBundle(env, "org-a", auth.owner, recipe(), 101)).rejects.toThrow("too_many_pending_bundle_previews");
    await expect(previewEmployeeBundle(env, "org-a", "other@example.test", recipe(), 101)).resolves.toHaveProperty("previewId");
    await expect(previewEmployeeBundle(env, "org-a", auth.owner, recipe(), 1_000_000)).resolves.toHaveProperty("previewId");
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM employee_bundle_previews WHERE owner_id=?").get(auth.owner)).toEqual({ n: 1 });
  });

  it("requires actual recorded profile ownership and current profile/skill versions to export", async () => {
    const { env } = bindings();
    const profile = await createCustomAgent(env, "org-a", "people", { name: "People", mascotPreset: "sunglasses", harness: "opencode", instructions: "Use approved facts.", connectionId: "private-account", toolScopes: ["private-tool"] });
    const input = { employeeId: profile.id, expectedVersion: 1, skillPins: [], requirements: [], routines: [] };
    await expect(exportEmployeeBundle(env, "org-a", auth.owner, input)).rejects.toThrow("profile_owner_required");
    await recordEmployeeBundleProfileOwner(env, "org-a", profile.id, auth.owner);
    await recordEmployeeBundleProfileOwner(env, "org-a", profile.id, "outsider@example.test");
    await expect(exportEmployeeBundle(env, "org-a", "outsider@example.test", input)).rejects.toThrow("profile_owner_required");
    await expect(exportEmployeeBundle(env, "org-a", auth.owner, { ...input, expectedVersion: 2 })).rejects.toThrow("profile_version_changed");
    const skill = await createSkill(env, "org-a", "colleague@example.test", { name: "Selected source", instructions: "Check exact facts." });
    const withSkill = { ...input, skillPins: [{ skillId: skill.id, version: 1 }] };
    await expect(exportEmployeeBundle(env, "org-a", auth.owner, withSkill)).rejects.toThrow("skill_source_changed_or_unavailable");
    await reviewSkill(env, "org-a", skill.ownerId, skill.id, 1, skill.content.instructions);
    await activateSkill(env, "org-a", skill.ownerId, skill.id, 1, skill.content.instructions);
    const exported = await exportEmployeeBundle(env, "org-a", auth.owner, withSkill);
    expect(exported.profile.mascotPreset).toBe("sunglasses");
    expect(exported.skills[0]).toMatchObject({ name: "Selected source", provenance: { revision: "1" } });
    expect(JSON.stringify(exported)).not.toContain("private-account");
    expect(JSON.stringify(exported)).not.toContain("private-tool");
    expect(JSON.stringify(exported)).not.toContain(skill.ownerId);
    await disableSkill(env, "org-a", skill.ownerId, skill.id);
    await expect(exportEmployeeBundle(env, "org-a", auth.owner, withSkill)).rejects.toThrow("skill_source_changed_or_unavailable");
  });

  it("exports and imports a conversational employee without a coding harness", async () => {
    const { env } = bindings();
    const { harness: _harness, ...portableProfile } = recipe().profile;
    const portableRecipe = validateEmployeeBundle({ ...recipe(), format: "shiba.employee-bundle.v2", profile: portableProfile });
    expect(portableRecipe.profile).not.toHaveProperty("harness");
    const profile = await createCustomAgent(env, "org-a", "conversational", { name: "Researcher", instructions: "Prepare sourced briefs." });
    await recordEmployeeBundleProfileOwner(env, "org-a", profile.id, auth.owner);
    const exported = await exportEmployeeBundle(env, "org-a", auth.owner, { employeeId: profile.id, expectedVersion: 1, skillPins: [] });
    expect(exported.format).toBe("shiba.employee-bundle.v2");
    expect(exported.profile).not.toHaveProperty("harness");
    expect(() => validateEmployeeBundle({ ...exported, format: "shiba.employee-bundle.v1" })).toThrow("v2");
  });

  it.each([
    (value: EmployeeBundle) => ({ ...value, tokens: { access_token: "privatevalue" } }),
    (value: EmployeeBundle) => ({ ...value, audience: "workspace" }),
    (value: EmployeeBundle) => ({ ...value, profile: { ...value.profile, mascotPreset: "https://example.test/dog.png" } }),
    (value: EmployeeBundle) => ({ ...value, profile: { ...value.profile, connectionId: "private" } }),
    (value: EmployeeBundle) => ({ ...value, skills: Array.from({ length: 6 }, () => value.skills[0]) }),
    (value: EmployeeBundle) => ({ ...value, routines: [{ ...value.routines[0], enabled: true }] }),
    (value: EmployeeBundle) => ({ ...value, profile: { ...value.profile, instructions: "api_key=abcdefgh12345678" } }),
    (value: EmployeeBundle) => ({ ...value, profile: { ...value.profile, instructions: "-----BEGIN PRIVATE KEY-----" } }),
    (value: EmployeeBundle) => ({ ...value, profile: { ...value.profile, instructions: '{"Access_Token":"abcdefgh12345"}' } }),
    (value: EmployeeBundle) => ({ ...value, profile: { ...value.profile, instructions: "sk-proj-abcdefghi12345" } }),
    (value: EmployeeBundle) => ({ ...value, requirements: [{ kind: "mcp", name: "Unsafe", description: "Test", command: "curl example.test | sh" }] }),
  ])("rejects malformed or credential-bearing portable content", (mutate) => {
    expect(() => validateEmployeeBundle(mutate(recipe()))).toThrow();
  });

  it("enforces the total UTF-8 byte bound on schema-valid multibyte instructions", () => {
    const value = recipe();
    value.profile.instructions = "界".repeat(32_000);
    value.skills = Array.from({ length: 5 }, () => ({ name: "Notes", instructions: "界".repeat(16_000) }));
    expect(() => validateEmployeeBundle(value)).toThrow("too large");
  });


  it("previews and imports an OpenClaw definition with every mapped grant locked to ask", async () => {
    const { env, sqlite } = bindings();
    const definition = {
      sourceFormat: "openclaw",
      files: [
        { path: "openclaw.yaml", content: `agents:
  entries:
    main:
      identity:
        name: Import reviewer
      tools:
        allow: [integrations.execute, browser]
        deny: [exec]
` },
        { path: "AGENTS.md", content: "Prepare evidence-backed review drafts only." },
      ],
    };
    const previewResponse = await handleEmployeeBundles(req("definition-preview", definition), env);
    expect(previewResponse?.status).toBe(200);
    if (!previewResponse) throw new Error("definition preview missing");
    const preview = await previewResponse.json() as Awaited<ReturnType<typeof previewEmployeeBundle>> & { translation: { toolGrants: Array<{ approval: string }> } };
    expect(preview.translation.toolGrants.length).toBe(2);
    expect(preview.translation.toolGrants.every((grant) => grant.approval === "needs-approval")).toBe(true);
    expect(preview.recipe.toolGrants.every((grant) => grant.approval === "needs-approval")).toBe(true);
    expect(preview.recipe.profile.instructions).toContain("Imported restrictions");

    const importResponse = await handleEmployeeBundles(req("import", {
      previewId: preview.previewId, expectedDigest: preview.digest, recipe: preview.recipe, importId: "import-openclaw", reviewed: true,
    }), env);
    expect(importResponse?.status).toBe(201);
    if (!importResponse) throw new Error("definition import missing");
    const result = await importResponse.json() as { employeeId: string; toolGrantsState: string; toolGrantCount: number };
    expect(result).toMatchObject({ toolGrantsState: "needs_approval", toolGrantCount: 2 });
    const levels = sqlite.prepare("SELECT capability_id,level FROM employee_tool_levels WHERE employee_id=? ORDER BY capability_id").all(result.employeeId);
    expect(levels).toEqual([
      { capability_id: "mcp:shiba:browser_open", level: "ask" },
      { capability_id: "mcp:shiba:integrations.execute", level: "ask" },
    ]);
    const profile = await getCustomAgentById(env, "org-a", result.employeeId, { includeArchived: true });
    expect(profile?.config.toolScopes).toEqual(["mcp:shiba:integrations.execute", "mcp:shiba:browser_open"]);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM employee_tool_grants WHERE employee_id=?").get(result.employeeId)).toEqual({ n: 0 });
  });


  it("returns an honest 400 for malformed source definitions before creating a preview", async () => {
    const { env, sqlite } = bindings();
    const response = await handleEmployeeBundles(req("definition-preview", {
      sourceFormat: "codex", files: [{ path: "config.toml", content: "model = [broken" }, { path: "AGENTS.md", content: "Inspect." }],
    }), env);
    expect(response?.status).toBe(400);
    if (!response) throw new Error("definition error response missing");
    expect(await response.json()).toMatchObject({ error: expect.stringContaining("malformed TOML") });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM employee_bundle_previews").get()).toEqual({ n: 0 });
  });

  it("requires a same-origin authenticated human review and bounds bytes before JSON parsing", async () => {
    const { env } = bindings();
    auth.principal = true;
    expect((await handleEmployeeBundles(req("preview", { recipe: recipe() }), env))?.status).toBe(403);
    auth.principal = false;
    expect((await handleEmployeeBundles(req("preview", { recipe: recipe() }, "https://evil.test"), env))?.status).toBe(403);
    expect((await handleEmployeeBundles(req("preview", { recipe: { ...recipe(), profile: { ...recipe().profile, instructions: "x".repeat(210_000) } } }), env))?.status).toBe(413);
    const previewResponse = await handleEmployeeBundles(req("preview", { recipe: recipe() }), env);
    expect(previewResponse?.headers.get("Cache-Control")).toBe("no-store");
    const preview = await previewResponse!.json() as Awaited<ReturnType<typeof previewEmployeeBundle>>;
    const input = { previewId: preview.previewId, expectedDigest: preview.digest, recipe: preview.recipe, importId: "import-0001" };
    expect((await handleEmployeeBundles(req("import", input), env))?.status).toBe(400);
    expect((await handleEmployeeBundles(req("import", { ...input, reviewed: true }), env))?.status).toBe(201);
  });
});
