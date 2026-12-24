import { AGENT_TEMPLATES, BUSINESS_FACTS_MAX, BUSINESS_KITS, BUSINESS_TYPES, type BusinessDraft, sanitizeCustomAgentSlug, STARTER_MESSAGE_MAX_CHARS, STARTER_PACKS, type TeamStartStatus, withBusinessRules } from "@shiba/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteCustomAgent, listCustomAgents } from "../src/custom-agents-store.js";
import type { Env } from "../src/env.js";
import { resolveEmployeeAccess } from "../src/governance/employee-access.js";
import { JobError, type JobPrompt } from "../src/jobs/job-model.js";
import { pageFacts } from "../src/jobs/seo/page-reader.js";
import { acceptTeamWorkspaceInvitation, createTeamWorkspace, createTeamWorkspaceInvitation } from "../src/team-workspaces-store.js";
import { handleTeamWorkspaces } from "../src/team-workspaces-routes.js";
import { getWorkspaceBehaviour, saveWorkspaceBehaviour } from "../src/workspace-behaviour-store.js";
import { draftBusiness } from "../src/workspace-business.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const auth = vi.hoisted(() => ({ userId: "alice@example.test" }));
vi.mock("../src/request-auth.js", async (original) => ({
  ...(await original<typeof import("../src/request-auth.js")>()),
  isAuthorizedRequest: async () => true,
  resolveUserId: async () => auth.userId,
}));
const alice = "alice@example.test", bob = "bob@example.test";

async function setup() {
  const { database, sqlite } = customAgentD1();
  const env = { AGENT_AUDIT: database } as unknown as Env;
  const { workspaceId } = await createTeamWorkspace(env, alice, { name: "Harbour Studio" });
  const post = async (body: unknown, path = "") => {
    const response = await handleTeamWorkspaces(
      new Request(`https://worker.test/api/workspaces/${workspaceId}/business${path}`, {
        method: "POST",
        headers: { origin: "https://worker.test", "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      env,
    );
    return { status: response!.status, ...((await response!.json()) as { start?: TeamStartStatus; created?: string[]; draft?: BusinessDraft; error?: string }) };
  };
  return { env, sqlite, workspaceId, orgId: `team:${workspaceId}`, post };
}
const agency = { type: "agencies", website: "harbour.example/about?token=secret#team", firstWork: "ad_report", about: "The company plans campaigns for cafes.", voice: "Short and warm.", employees: ["client-report-writer", "proposal-writer"] };

beforeEach(() => { auth.userId = alice; });
afterEach(() => vi.unstubAllGlobals());

describe("the starter packs", () => {
  it("have names that give the id back, so an employee from the hire page is known to the setup", () => {
    for (const id of new Set(BUSINESS_TYPES.flatMap((type) => STARTER_PACKS[type].employees)))
      expect(sanitizeCustomAgentSlug(AGENT_TEMPLATES.find((template) => template.id === id)!.name)).toBe(id);
  });

  it("name only employees that exist, with a message to try each one, and three first jobs each", () => {
    const ids = new Set(AGENT_TEMPLATES.map((template) => template.id));
    for (const type of BUSINESS_TYPES) {
      expect(STARTER_PACKS[type].employees.filter((id) => !ids.has(id))).toEqual([]);
      expect(new Set(STARTER_PACKS[type].jobs).size).toBe(3);
      const kit = BUSINESS_KITS[type];
      expect(Object.keys(kit.samples).sort()).toEqual([...STARTER_PACKS[type].employees].sort());
      expect(Object.values(kit.samples).filter((sample) => sample.length > STARTER_MESSAGE_MAX_CHARS)).toEqual([]);
      expect(kit.questions.length).toBeLessThanOrEqual(BUSINESS_FACTS_MAX);
      expect(kit.rules.length).toBeGreaterThan(0);
    }
  });
});

describe("saving the business", () => {
  it("saves the type, the text for every employee, and the chosen employees", async () => {
    const { env, orgId, workspaceId, post } = await setup();
    const saved = await post({ ...agency, facts: [{ label: "Report rhythm", value: "By the 5th" }] });
    expect(saved).toMatchObject({
      status: 200,
      // The first of the pack is made last, because lists show the newest first.
      created: ["proposal-writer", "client-report-writer"],
      start: { business: { type: "agencies", website: "https://harbour.example/about", firstWork: "ad_report" }, hasEmployee: true, guidance: { instructions: true, voice: true } },
    });
    expect(await getWorkspaceBehaviour(env, orgId)).toMatchObject({
      instructions: withBusinessRules("About the company:\nThe company plans campaigns for cafes.\nReport rhythm: By the 5th", "agencies"),
      brand: { voice: "Short and warm." },
    });
    const employees = await listCustomAgents(env, orgId);
    expect(employees.map((employee) => employee.config.name).sort()).toEqual(["Client Report Writer", "Proposal Writer"]);
    const report = employees.find((employee) => employee.slug === "client-report-writer")!;
    expect(report.config.starterMessages).toEqual([BUSINESS_KITS.agencies.samples["client-report-writer"]]);
    expect(await resolveEmployeeAccess(env, workspaceId, employees[0]!.id, alice)).toBe("manage");
  });

  it("keeps words from Settings and employees that are there, when somebody changes the type", async () => {
    const { env, orgId, post } = await setup();
    await saveWorkspaceBehaviour(env, orgId, {
      expectedVersion: 0, instructions: "Use British spelling.", responseStyle: "direct",
      brand: { primaryColor: "#112233", accentColor: "", fontFamily: "", voice: "" },
    }, alice);
    // A page that opened before those words were there must not drop the new ones without a word.
    expect(await post(agency)).toMatchObject({ status: 409, error: expect.stringContaining("Copy your words") });
    expect(await listCustomAgents(env, orgId)).toEqual([]);
    expect((await post({ ...agency, about: "" })).status).toBe(200);
    expect(await getWorkspaceBehaviour(env, orgId)).toMatchObject({
      instructions: withBusinessRules("Use British spelling.", "agencies"), responseStyle: "direct", brand: { primaryColor: "#112233", voice: "Short and warm." },
    });
    const changed = await post({ ...agency, type: "consulting-coaching", website: "", firstWork: "chat", about: "", voice: "", employees: ["proposal-writer", "intake-brief-writer"] });
    expect(changed).toMatchObject({ created: ["intake-brief-writer"], start: { business: { type: "consulting-coaching", website: "", firstWork: "chat" } } });
    // Another type replaces the rules of the first one, and nothing else.
    expect((await getWorkspaceBehaviour(env, orgId)).instructions).toBe(withBusinessRules("Use British spelling.", "consulting-coaching"));
    const report = (await listCustomAgents(env, orgId)).find((employee) => employee.slug === "client-report-writer")!;
    await deleteCustomAgent(env, orgId, report.id);
    const again = await post({ ...agency, about: "", voice: "" });
    expect(again).toMatchObject({ created: [], start: { starterEmployees: { "client-report-writer": "removed", "proposal-writer": "active" } } });
  });

  it("lets a person correct the text after a failure, because the text is saved after the employees", async () => {
    const { env, orgId, sqlite, post } = await setup();
    sqlite.exec("CREATE TRIGGER stop BEFORE INSERT ON org_custom_agents WHEN NEW.slug='client-report-writer' BEGIN SELECT RAISE(ABORT, 'disk'); END");
    expect((await post(agency)).status).toBe(500);
    sqlite.exec("DROP TRIGGER stop");
    expect(await post({ ...agency, about: "The company plans menus." })).toMatchObject({ status: 200, created: ["client-report-writer"] });
    expect((await getWorkspaceBehaviour(env, orgId)).instructions).toBe(withBusinessRules("About the company:\nThe company plans menus.", "agencies"));
  });

  it("keeps the rules that a person changed while the type stays, and replaces them with another type", async () => {
    const { env, orgId, post } = await setup();
    const edit = async (instructions: string) => {
      const { version, brand } = await getWorkspaceBehaviour(env, orgId);
      await saveWorkspaceBehaviour(env, orgId, { expectedVersion: version, instructions, responseStyle: "balanced", brand: { primaryColor: "", accentColor: "", fontFamily: "", voice: brand.voice ?? "" } }, alice);
    };
    const quiet = { ...agency, about: "", voice: "" };
    await post(quiet);
    await edit("Rules for this type of business:\n- Our own rule.");
    // Only rules are there, so the page still asks for the text, and the changed rule stays under it.
    expect((await post(quiet)).start?.guidance.instructions).toBe(false);
    expect((await post(agency)).status).toBe(200);
    expect((await getWorkspaceBehaviour(env, orgId)).instructions).toBe("About the company:\nThe company plans campaigns for cafes.\n\nRules for this type of business:\n- Our own rule.");
    await edit("Line one.\n\n\nLine two.\n\nRules for this type of business:\n- Our own rule.\n\nSign as Harbour.");
    await post({ ...quiet, type: "other", employees: [] });
    expect((await getWorkspaceBehaviour(env, orgId)).instructions).toBe(withBusinessRules("Line one.\n\n\nLine two.\n\nSign as Harbour.", "other"));
  });

  it("still asks for a text about the company when the workspace has only the rules, and says when they do not fit", async () => {
    const { env, orgId, post } = await setup();
    expect((await post({ ...agency, about: "", voice: "" })).start?.guidance).toEqual({ instructions: false, voice: false });
    expect(await post(agency)).toMatchObject({ status: 200, start: { guidance: { instructions: true } } });
    const { version, brand } = await getWorkspaceBehaviour(env, orgId);
    await saveWorkspaceBehaviour(env, orgId, { expectedVersion: version, instructions: "x".repeat(4_000), responseStyle: "balanced", brand: { primaryColor: "", accentColor: "", fontFamily: "", voice: brand.voice ?? "" } }, alice);
    expect(await post({ ...agency, about: "", voice: "" })).toMatchObject({ status: 400, error: expect.stringContaining("no room for the rules") });
  });

  it("saves nothing from a member, or for an employee, an address or a type that is not allowed", async () => {
    const { env, orgId, workspaceId, sqlite, post } = await setup();
    for (const wrong of [{ employees: ["pr-reviewer"] }, { website: "http://localhost/admin" }, { type: "bank" }, { firstWork: "seo_refresh" }, { extra: 1 }])
      expect((await post({ ...agency, ...wrong })).status).toBe(400);
    const invite = await createTeamWorkspaceInvitation(env, workspaceId, alice, { email: bob, role: "member" });
    await acceptTeamWorkspaceInvitation(env, bob, invite.token);
    auth.userId = bob;
    expect((await post(agency)).status).toBe(403);
    expect((await post({ website: "harbour.example" }, "/draft")).status).toBe(403);
    expect(sqlite.prepare("SELECT * FROM workspace_business").all()).toEqual([]);
    expect(await listCustomAgents(env, orgId)).toEqual([]);
    expect((await getWorkspaceBehaviour(env, orgId)).version).toBe(0);
  });

  it("leaves Home working on a deployment without the database step", async () => {
    const { env, orgId, workspaceId, sqlite, post } = await setup();
    sqlite.exec("DROP TABLE workspace_business");
    const response = await handleTeamWorkspaces(new Request(`https://worker.test/api/workspaces/${workspaceId}/start`), env);
    const { start } = (await response!.json()) as { start: TeamStartStatus };
    expect(start).toMatchObject({ hasEmployee: false });
    expect(start).not.toHaveProperty("business");
    expect((await post(agency)).status).toBe(503);
    expect(await listCustomAgents(env, orgId)).toEqual([]);
  });
});

const HTML = `<html><head><title>Harbour Studio</title><meta name="description" content="Campaigns for cafes in Leeds."></head>
<body><main><h1>Campaigns for cafes</h1><p>We plan and run small campaigns for cafes in Leeds. Since 2019 we have worked with 40 cafes.
We write the posts, take the photos and send you one clear report each month. Talk to us before your next opening.</p></main></body></html>`;
const page = async () => ({ ...pageFacts(HTML, "https://harbour.example/"), cut: false });
const model = (answer: unknown) => async () => vi.fn(async (_prompt: JobPrompt) => (typeof answer === "string" ? answer : JSON.stringify(answer)));

describe("the draft from a website", () => {
  it("leaves out a sentence with a number that the page does not have", async () => {
    const draft = await draftBusiness(page, model({
      about: "The company runs campaigns for cafes in Leeds. It worked with 40 cafes. It won 12 awards.",
      voice: "Plain, short sentences.",
    }));
    expect(draft).toEqual({
      about: "The company runs campaigns for cafes in Leeds. It worked with 40 cafes.",
      voice: "Plain, short sentences.",
      note: null,
    });
  });

  it("uses the page's own words when there is no AI key or no readable answer", async () => {
    const own = "Harbour Studio. Campaigns for cafes in Leeds.";
    // An owner reads this in the setup, so it does not say to ask an owner.
    const noKey = async () => { throw new JobError("This workspace has no AI key yet. Ask an owner or admin to add one in Settings.", 409, "no_key"); };
    expect(await draftBusiness(page, noKey)).toEqual({ about: own, voice: "", note: "This is the page's own title and description. You connect your company's AI key in the next step." });
    // Each other reason stays.
    const paused = async () => { throw new JobError("AI access is paused on this deployment.", 503); };
    expect((await draftBusiness(page, paused)).note).toBe("This is the page's own title and description. AI access is paused on this deployment.");
    const refused = async () => async () => { throw new JobError("Your company's AI key was refused.", 409); };
    expect((await draftBusiness(page, refused)).note).toBe("This is the page's own title and description. Your company's AI key was refused.");
    expect(await draftBusiness(page, model("Sorry, I cannot."))).toMatchObject({ about: own });
  });

  it("lets the person write the text when the page cannot be read", async () => {
    const closed = async () => { throw new JobError("There is no page at this address.", 422); };
    const never = vi.fn();
    expect(await draftBusiness(closed, never)).toEqual({ about: "", voice: "", note: "There is no page at this address. You can write the text yourself." });
    const empty = async () => ({ ...pageFacts("<title>Harbour</title><body><div id=app></div>", "https://harbour.example/"), cut: false });
    expect(await draftBusiness(empty, never)).toMatchObject({ about: "Harbour", note: expect.stringContaining("little text") });
    expect(never).not.toHaveBeenCalled();
  });

  it("counts each draft with the jobs of the day, and opens only the named page", async () => {
    const { sqlite, orgId, post } = await setup();
    const opened = vi.fn(async (_url: string) => new Response(HTML, { headers: { "content-type": "text/html" } }));
    vi.stubGlobal("fetch", opened);
    expect(await post({ website: "harbour.example" }, "/draft")).toMatchObject({ status: 200, draft: { about: "Harbour Studio. Campaigns for cafes in Leeds.", note: expect.stringContaining("AI key in the next step") } });
    expect(opened.mock.calls.map(([url]) => url)).toEqual(["https://harbour.example/"]);
    const use = sqlite.prepare("INSERT INTO agent_job_calls (id,org_id,used_at) VALUES (?,?,?)");
    for (let index = 0; index < 99; index++) use.run(`use_${index}`, orgId, Date.now());
    expect((await post({ website: "harbour.example" }, "/draft")).status).toBe(429);
    expect(opened).toHaveBeenCalledOnce();
  });
});
