import { EMPLOYEE_GENERAL_RULES, EMPLOYEE_LEGACY_GENERAL_RULES, type HireDraft, withBusinessRules } from "@shiba/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createCustomAgent, setCustomAgentArchived, updateCustomAgent } from "../src/custom-agents-store.js";
import { handleCustomAgents } from "../src/custom-agents-routes.js";
import { changeEmployeeInstructions, draftEmployee, suggestEmployeeWork, tryEmployee } from "../src/employee-builder.js";
import { handleEmployeeBuilder } from "../src/employee-builder-routes.js";
import type { Env } from "../src/env.js";
import { enforceEmployeeRouteAccess } from "../src/governance/employee-route-auth.js";
import { setEmployeeAccess } from "../src/governance/employee-access.js";
import type { JobPrompt } from "../src/jobs/job-model.js";
import { acceptTeamWorkspaceInvitation, createTeamWorkspace, createTeamWorkspaceInvitation } from "../src/team-workspaces-store.js";
import { getWorkspaceBehaviour, saveWorkspaceBehaviour } from "../src/workspace-behaviour-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const state = vi.hoisted(() => ({ userId: "alice@example.test", answer: "", prompts: [] as unknown[], keyMissing: false }));
vi.mock("../src/request-auth.js", async (original) => ({
  ...(await original<typeof import("../src/request-auth.js")>()),
  isAuthorizedRequest: async () => true,
  resolveUserId: async () => state.userId,
}));
vi.mock("../src/jobs/job-model.js", async (original) => {
  const actual = await original<typeof import("../src/jobs/job-model.js")>();
  return {
    ...actual,
    resolveJobModel: async (_env: unknown, orgId: string, employeeModel?: string) => {
      if (state.keyMissing) throw new actual.JobError("This workspace has no AI key yet.", 409);
      return async (prompt: JobPrompt) => {
        state.prompts.push({ ...prompt, orgId, employeeModel });
        return state.answer;
      };
    },
  };
});

const alice = "alice@example.test", bob = "bob@example.test";
const answerOf = (value: unknown) => async () => JSON.stringify(value);
const profile = {
  name: "Mina",
  title: "Order support writer",
  role: "Support",
  instructions: "Your job:\nYou draft replies to order questions.\n\nHow you work:\n1. Read the question.\n2. Draft a reply within 24 hours.",
  questions: ["What is your return policy?", "Which tone do you use?", "One more?"],
  examples: ["Where is order [number]?"],
  apps: ["shopify", "Gmail", "Secret CRM"],
};

describe("drafting an employee", () => {
  it("keeps what fits, adds the fixed rules, and points to a number that the person did not write", async () => {
    const draft = await draftEmployee({ description: "I answer customers who ask where their order is.", answers: [] }, answerOf(profile), "");
    expect(draft).toEqual({
      name: "Mina", title: "Order support writer", roleTemplateId: "support",
      instructions: `${profile.instructions}\n\n${EMPLOYEE_GENERAL_RULES}`,
      questions: ["What is your return policy?", "Which tone do you use?"],
      examples: ["Where is order [number]?"],
      apps: ["Gmail", "Shopify"],
      toCheck: ["Draft a reply within 24 hours."],
    } satisfies HireDraft);
  });

  it("does not ask the same question again, and trusts a number from an answer", async () => {
    const draft = await draftEmployee(
      { description: "I answer order questions.", answers: [{ question: "What is your return policy?", answer: "A reply within 24 hours, returns for 30 days." }] },
      answerOf(profile), "",
    );
    expect(draft.questions).toEqual(["Which tone do you use?"]);
    expect(draft.toCheck).toEqual([]);
  });

  it.each([
    ["a list of parts", [{ title: "Your job", text: "You draft replies to order questions." }, "Read the question first."], "Your job:\nYou draft replies to order questions.\n\nRead the question first."],
    ["an object", { "Your job": "You draft replies to order questions.", "How you work": ["Read the question.", "Draft a reply."] }, "Your job:\nYou draft replies to order questions.\n\nHow you work:\nRead the question.\n\nDraft a reply."],
  ])("reads instructions that come as %s, and a draft with no name", async (_, instructions, text) => {
    const draft = await draftEmployee({ description: "I answer order questions.", answers: [] }, answerOf({ ...profile, name: null, instructions, questions: ["Same?", "Same?"] }), "");
    expect(draft).toMatchObject({ name: "", instructions: `${text}\n\n${EMPLOYEE_GENERAL_RULES}`, questions: ["Same?"] });
  });

  it("says so when the answer cannot be read, or has no real instructions", async () => {
    for (const answer of ["Sorry, no.", JSON.stringify({ ...profile, instructions: "Help." })])
      await expect(draftEmployee({ description: "x", answers: [] }, async () => answer, "")).rejects.toThrow("could not be read");
  });
});

describe("changing the instructions", () => {
  it("preserves the fixed rules of an employee drafted before app action policy changed", async () => {
    const old = `Write replies.\n\n${EMPLOYEE_LEGACY_GENERAL_RULES}`;
    const change = await changeEmployeeInstructions({ instructions: old, change: "Make them short." }, answerOf({ instructions: "Write short replies.", summary: "Replies are short now." }));
    expect(change.instructions).toBe(`Write short replies.\n\n${EMPLOYEE_LEGACY_GENERAL_RULES}`);
  });

  it("does not add a contradictory fixed version when the model substitutes it", async () => {
    const original = `Write replies.\n\n${EMPLOYEE_LEGACY_GENERAL_RULES}`;
    const change = await changeEmployeeInstructions({ instructions: original, change: "Make them short." }, answerOf({ instructions: `Write short replies.\n\n${EMPLOYEE_GENERAL_RULES}` }));
    expect(change.instructions).toBe(`Write short replies.\n\n${EMPLOYEE_LEGACY_GENERAL_RULES}`);
  });
  it("puts the fixed rules back when the model drops them", async () => {
    const old = `Write replies.\n\n${EMPLOYEE_GENERAL_RULES}`;
    const change = await changeEmployeeInstructions({ instructions: old, change: "Make them short." }, answerOf({ instructions: "Write short replies.", summary: "Replies are short now." }));
    expect(change).toEqual({ instructions: `Write short replies.\n\n${EMPLOYEE_GENERAL_RULES}`, summary: "Replies are short now.", toCheck: [] });
    const own = await changeEmployeeInstructions({ instructions: "My own text.", change: "Add a sign-off." }, answerOf({ instructions: "My own text. Sign off as Harbour." }));
    expect(own).toMatchObject({ instructions: "My own text. Sign off as Harbour.", summary: "Shiba changed the instructions." });
  });
});

async function setup() {
  const { database } = customAgentD1();
  const env = { AGENT_AUDIT: database } as unknown as Env;
  const { workspaceId } = await createTeamWorkspace(env, alice, { name: "Harbour Studio" });
  const invited = await createTeamWorkspaceInvitation(env, workspaceId, alice, { email: bob, role: "member" });
  await acceptTeamWorkspaceInvitation(env, bob, invited.token);
  const send = async (path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const request = () => new Request(`https://worker.test/api/custom-agents/${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { origin: "https://worker.test", "content-type": "application/json", "X-Shiba-Workspace": workspaceId, ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const response = (await enforceEmployeeRouteAccess(request(), env)) ?? (await handleCustomAgents(request(), env))!;
    return { status: response.status, ...((await response.json()) as Record<string, unknown>) };
  };
  return { env, database, workspaceId, orgId: `team:${workspaceId}`, send };
}
const trial = (over: object = {}) => ({ employee: { name: "Mina", instructions: "Answer order questions." }, message: "Where is my order?", ...over });

beforeEach(() => { Object.assign(state, { userId: alice, answer: JSON.stringify(profile), prompts: [], keyMissing: false }); });

describe("the builder routes of a team", () => {
  it("lets an owner draft, change and test, and saves no employee", async () => {
    const { env, orgId, send } = await setup();
    expect(await send("builder/draft", { description: "I answer order questions." })).toMatchObject({ status: 200, draft: { name: "Mina" } });
    state.answer = JSON.stringify({ instructions: "Answer in one line.", summary: "Shorter." });
    expect(await send("builder/change", { instructions: "Answer.", change: "One line." })).toMatchObject({ status: 200, change: { summary: "Shorter." } });
    state.answer = "Please send the order number.";
    expect(await send("builder/try", trial({ employee: { name: "Mina", title: "Support", instructions: "Answer order questions.", responseStyle: "direct", model: "openai/gpt-x" } }))).toMatchObject({ status: 200, reply: "Please send the order number." });
    expect(state.prompts.at(-1)).toMatchObject({ orgId, employeeModel: "openai/gpt-x", user: "Where is my order?", system: expect.stringMatching(/You are Mina.*Role: Support\..*Direct.*Answer order questions\..*This is a test/s) });
    expect((await handleCustomAgents(new Request("https://worker.test/api/custom-agents", { headers: { "X-Shiba-Workspace": orgId.slice(5) } }), env))!.status).toBe(200);
    expect(await env.AGENT_AUDIT.prepare("SELECT COUNT(*) AS n FROM org_custom_agents").first()).toEqual({ n: 0 });
  });

  it("refuses a member, but lets one who manages an employee change and test that employee", async () => {
    const { env, workspaceId, orgId, send } = await setup();
    const employee = await createCustomAgent(env, orgId, "mina", { name: "Mina", instructions: "Answer." });
    state.userId = bob;
    for (const [path, body] of [["draft", { description: "Anything" }], ["ideas", { business: "Anything" }], ["change", { instructions: "a", change: "b", employeeId: employee.id }], ["try", trial({ employeeId: employee.id })], ["try", trial()]] as const)
      expect((await send(`builder/${path}`, body)).status).toBe(403);
    expect(state.prompts).toEqual([]);
    await setEmployeeAccess(env, workspaceId, employee.id, alice, { principalKind: "user", principalId: bob, level: "manage" });
    state.answer = "Hello.";
    expect(await send("builder/try", trial({ employeeId: employee.id }))).toMatchObject({ status: 200, reply: "Hello." });
    expect((await send("builder/draft", { description: "Anything", employeeId: employee.id })).status).toBe(400);
    // The access rule stays after the employee is archived, and gives nothing then.
    await setCustomAgentArchived(env, orgId, employee.id, true);
    expect((await send("builder/try", trial({ employeeId: employee.id }))).status).toBe(403);
  });

  it("suggests work from what Settings says about the business, and asks for it when nothing does", async () => {
    const { env, orgId, send } = await setup();
    state.answer = JSON.stringify({ ideas: [{ title: "Answer rental questions", work: "I answer the same questions every day." }] });
    const save = async (instructions: string) => saveWorkspaceBehaviour(env, orgId, { expectedVersion: (await getWorkspaceBehaviour(env, orgId)).version, instructions, responseStyle: "balanced", brand: { primaryColor: "", accentColor: "", fontFamily: "", voice: "" } }, alice);
    await save(withBusinessRules("", "other"));
    expect(await send("builder/ideas", {})).toMatchObject({ status: 400, error: expect.stringContaining("what your business does") });
    expect(state.prompts).toEqual([]);
    await save(withBusinessRules("About the company:\nWe rent bikes.", "other"));
    expect(await send("builder/ideas", { business: "Tours too." })).toMatchObject({ status: 200, ideas: [{ title: "Answer rental questions" }] });
    expect(state.prompts).toEqual([expect.objectContaining({ user: `The business:\n${JSON.stringify("About the company:\nWe rent bikes.\nTours too.")}` })]);
  });

  it("counts each call, stops at the daily limit, and counts nothing without an AI key", async () => {
    const { env, orgId, send } = await setup();
    const used = async () => (await env.AGENT_AUDIT.prepare("SELECT COUNT(*) AS n FROM agent_job_calls WHERE org_id=?").bind(orgId).first<{ n: number }>())!.n;
    state.keyMissing = true;
    expect(await send("builder/draft", { description: "Anything" })).toMatchObject({ status: 409, error: "This workspace has no AI key yet." });
    expect(await used()).toBe(0);
    state.keyMissing = false;
    await send("builder/draft", { description: "Anything" });
    expect(await used()).toBe(1);
    await env.AGENT_AUDIT.batch(Array.from({ length: 99 }, (_, index) => env.AGENT_AUDIT.prepare("INSERT INTO agent_job_calls (id, org_id, used_at) VALUES (?,?,?)").bind(`call-${index}`, orgId, Date.now())));
    expect(await send("builder/draft", { description: "Anything" })).toMatchObject({ status: 429 });
  });

  it("refuses an API key, because each call costs the company money", async () => {
    const { env, orgId } = await setup();
    const request = new Request("https://worker.test/api/custom-agents/builder/draft", { method: "POST", body: JSON.stringify({ description: "Anything" }) });
    expect((await handleEmployeeBuilder(request, env, { orgId, principal: { kind: "api_key" } } as never)).status).toBe(403);
    expect(state.prompts).toEqual([]);
  });

  it("refuses a wrong body, another action and another method", async () => {
    const { send } = await setup();
    expect((await send("builder/draft", { description: " " })).status).toBe(400);
    expect((await send("builder/try", trial({ message: "" }))).status).toBe(400);
    expect((await send("builder/publish", {})).status).toBe(404);
    expect((await send("builder/draft")).status).toBe(405);
    expect((await send("builder/change", { instructions: "x".repeat(170_000), change: "y" })).status).toBe(413);
  });
});

describe("the versions of an employee", () => {
  it("lists the words of each version, newest first, for a person who manages the employee", async () => {
    const { env, orgId, send } = await setup();
    const first = await createCustomAgent(env, orgId, "mina", { name: "Mina", title: "Support", instructions: "One.", emailRouting: { enabled: true, address: "private@example.test" } });
    await updateCustomAgent(env, orgId, first.id, { name: "Mina", instructions: "Two.", responseStyle: "direct", expectedDeliverables: ["reply.md"] }, 1);
    const listed = await send(`${first.id}/versions`);
    expect(listed).toMatchObject({ status: 200, versions: [
      { version: 2, name: "Mina", title: null, instructions: "Two.", responseStyle: "direct", expectedDeliverables: ["reply.md"] },
      { version: 1, name: "Mina", title: "Support", instructions: "One.", responseStyle: null, expectedDeliverables: [] },
    ] });
    expect(JSON.stringify(listed)).not.toContain("private@example.test");
    expect((await send(`cag-${"0".repeat(24)}/versions`)).status).not.toBe(200);
    // Bob can see the employee, but an old text can hold words that Alice took out.
    state.userId = bob;
    expect((await send(first.id)).status).toBe(200);
    expect((await send(`${first.id}/versions`)).status).toBe(403);
  });
});

describe("ideas for work", () => {
  it("leaves out an idea that cannot be read and one that comes twice", async () => {
    const idea = { title: "Answer rental questions", work: "I answer the same questions every day." };
    expect(await suggestEmployeeWork("We rent bikes.", answerOf({ ideas: [idea, { title: "" }, idea, { title: "Plan tours", work: "I plan the tours of the week." }] }))).toEqual([
      idea, { title: "Plan tours", work: "I plan the tours of the week." },
    ]);
    await expect(suggestEmployeeWork("We rent bikes.", answerOf({ ideas: [{ title: "" }] }))).rejects.toThrow("could not be read");
  });
});

it("tells the model that a test has no apps, files or memory", async () => {
  let seen: JobPrompt | undefined;
  await tryEmployee(trial() as never, async (prompt) => { seen = prompt; return "ok"; }, "");
  expect(seen?.system).toContain("You have no apps, files, memory or earlier messages here.");
});
