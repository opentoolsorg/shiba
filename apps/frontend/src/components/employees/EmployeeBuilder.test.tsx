// @vitest-environment happy-dom
import type { EmployeeVersion, HireDraft } from "@shiba/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CustomAgentsView, type CustomAgentWire } from "../CustomAgentsView";
import { ConfirmHost } from "../ui/ConfirmDialog";
import { EmployeeVersions } from "./EmployeeVersions";

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

const workspaceId = `ws_${"a".repeat(24)}`;
const drafted: HireDraft = {
  name: "Mina", title: "Order support writer", roleTemplateId: "support",
  instructions: "Your job:\nDraft replies.\nAnswer within 24 hours.",
  questions: ["What is your return policy?"], examples: ["Where is order [number]?"], apps: ["Gmail", "Shopify"], toCheck: ["Answer within 24 hours."],
};
type Call = { path: string; method: string; body: Record<string, never> & Record<string, unknown>; workspace: string | null };

/** Answers like the server. A builder action takes its next answer from `answers`. */
function server(answers: Record<string, unknown[]>, agents: CustomAgentWire[] = []) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const call = { path: input, method, body: init.body ? JSON.parse(String(init.body)) : {}, workspace: new Headers(init.headers).get("X-Shiba-Workspace") };
    calls.push(call);
    // An answer can be a promise, for a server that is slow.
    const next = await Object.entries(answers).find(([path]) => input.endsWith(path))?.[1].shift();
    if (next instanceof Error) return Response.json({ error: next.message }, { status: 409 });
    if (next) return Response.json(next);
    if (input.endsWith("/access")) return Response.json({ level: "manage" });
    if (method === "POST" || method === "PATCH") return Response.json({ agent: { id: "cag-1", slug: "mina", version: 2, config: call.body.config } }, { status: 201 });
    return Response.json({ agents });
  }));
  return { calls, sent: (path: string) => calls.filter((call) => call.path.endsWith(path) && call.method !== "GET") };
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const value = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;

async function openDraft(answers: Record<string, unknown[]>, name = "") {
  const mock = server({ "builder/draft": [{ draft: drafted }], ...answers });
  render(<><ConfirmHost /><CustomAgentsView workspaceId={workspaceId} workspaceRole="owner" initialHire /></>);
  fireEvent.change(await screen.findByLabelText("What takes your time every week?"), { target: { value: "I answer order questions." } });
  if (name) type("Name", name);
  fireEvent.click(button("Draft with Shiba"));
  return mock;
}

describe("the agent builder", () => {
  it("drafts from the person's words, and saves only what they accept", async () => {
    const { sent, calls } = await openDraft({});
    await screen.findByRole("heading", { name: "Check the draft" });
    expect(sent("builder/draft")).toEqual([expect.objectContaining({ body: { description: "I answer order questions." }, workspace: workspaceId })]);
    expect(value("Name")).toBe("Mina");
    expect(screen.getByText("Answer within 24 hours.")).toBeTruthy();
    expect(screen.getByText("This work uses Gmail, Shopify.")).toBeTruthy();
    expect(calls.some((call) => call.path === "/api/custom-agents" && call.method === "POST")).toBe(false);
    type("Instructions", "Draft short replies.");
    // The line is gone, so there is nothing to check.
    expect(screen.queryByText(/Check these lines/)).toBeNull();
    fireEvent.click(button("Create employee"));
    await waitFor(() => expect(sent("/api/custom-agents")).toHaveLength(1));
    expect(sent("/api/custom-agents")[0]?.body).toEqual({
      slug: "mina",
      config: expect.objectContaining({ name: "Mina", title: "Order support writer", instructions: "Draft short replies.", roleTemplateId: "support", department: "support" }),
    });
  });

  it("opens a ready employee of the business without an AI call, and saves it with its example", async () => {
    const { sent, calls } = server({ "/start": [{ start: { business: { type: "restaurants", website: "", firstWork: "chat" }, starterEmployees: { "social-post-writer": "active", "review-reply-writer": "removed" } } }] });
    render(<CustomAgentsView workspaceId={workspaceId} workspaceRole="owner" initialHire />);
    await screen.findByText("Already here");
    screen.getByText(/^Removed from this workspace before/);
    expect(screen.getAllByRole("button", { name: /^Open / })).toHaveLength(1);
    type("Start with a ready employee", "home-services");
    fireEvent.click(button("Open Estimate Writer"));
    await screen.findByText(/^This one is ready to use/);
    fireEvent.click(button(/^Write an estimate for Ms\. Lopez/));
    fireEvent.click(button("Create employee"));
    await waitFor(() => expect(sent("/api/custom-agents")).toHaveLength(1));
    expect(sent("/api/custom-agents")[0]?.body).toEqual({
      // The slug of the template, so the setup knows that this employee is there.
      slug: "estimate-writer",
      config: expect.objectContaining({ name: "Estimate Writer", roleTemplateId: "finance", starterMessages: [expect.stringMatching(/^Write an estimate for Ms\. Lopez/)] }),
    });
    expect(calls.some((call) => call.path.includes("/builder/"))).toBe(false);
  });

  it("suggests jobs for the business, and puts the chosen one in the question", async () => {
    const { sent } = server({ "builder/ideas": [new Error("Write what your business does first."), { ideas: [{ title: "Answer rental questions", work: "I answer the same questions about bikes every day." }] }, new Error("Try later.")] });
    render(<CustomAgentsView workspaceId={workspaceId} workspaceRole="owner" initialHire />);
    fireEvent.click(await screen.findByRole("button", { name: "Not sure? Suggest jobs for my business" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Write what your business does first.");
    type("What takes your time every week?", "We rent bikes.");
    fireEvent.click(button("Not sure? Suggest jobs for my business"));
    fireEvent.click(await screen.findByRole("button", { name: /^Answer rental questions/ }));
    expect(sent("builder/ideas")[1]?.body).toEqual({ business: "We rent bikes." });
    expect(value("What takes your time every week?")).toBe("I answer the same questions about bikes every day.");
    fireEvent.click(button("Suggest other jobs"));
    await screen.findByText("Try later.");
    expect(sent("builder/ideas")[2]?.body).toEqual({ business: "We rent bikes." });
  });

  it("keeps the person's name, and writes again with their answers", async () => {
    const { sent } = await openDraft({ "builder/draft": [{ draft: drafted }, { draft: { ...drafted, title: "Returns writer", instructions: "Returns take 30 days.", questions: [], toCheck: [] } }] }, "Lou");
    await screen.findByText("Shiba asks");
    expect(value("Name")).toBe("Lou");
    expect((button("Use my answers") as HTMLButtonElement).disabled).toBe(true);
    type("What is your return policy?", "30 days");
    fireEvent.click(button("Use my answers"));
    await waitFor(() => expect(value("Instructions")).toBe("Returns take 30 days."));
    expect(sent("builder/draft")[1]?.body).toEqual({ description: "I answer order questions.", answers: [{ question: "What is your return policy?", answer: "30 days" }] });
    expect([value("Name"), value("Job title")]).toEqual(["Lou", "Returns writer"]);
    expect(screen.queryByText("Shiba asks")).toBeNull();
  });

  it("asks before it writes over the person's text, and keeps that text when the server fails", async () => {
    const { sent } = await openDraft({ "builder/draft": [{ draft: drafted }, new Error("The daily limit is reached.")] });
    type("What is your return policy?", (await screen.findByText("Shiba asks")) ? "30 days" : "");
    type("Instructions", "My own words.");
    fireEvent.click(button("Use my answers"));
    fireEvent.click(await screen.findByRole("button", { name: "Keep my text" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Keep my text" })).toBeNull());
    expect(sent("builder/draft")).toHaveLength(1);
    fireEvent.click(button("Use my answers"));
    fireEvent.click(await screen.findByRole("button", { name: "Write again" }));
    expect((await screen.findByRole("alert")).textContent).toBe("The daily limit is reached.");
    expect([value("Instructions"), value("What is your return policy?")]).toEqual(["My own words.", "30 days"]);
  });

  it("does not offer to accept a change while it writes the text again", async () => {
    await openDraft({ "builder/draft": [{ draft: drafted }, new Promise(() => {})], "builder/change": [{ change: { instructions: "Shorter.", summary: "Short text.", toCheck: [] } }] });
    await screen.findByText("Shiba asks");
    type("Ask for a change", "Shorter");
    fireEvent.click(button("Show the change"));
    await screen.findByText("Short text.");
    type("What is your return policy?", "30 days");
    fireEvent.click(button("Use my answers"));
    await screen.findByRole("button", { name: "Writing again…" });
    expect((button("Use this text") as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps the role that the person picked", async () => {
    server({ "builder/draft": [{ draft: drafted }] });
    render(<CustomAgentsView workspaceId={workspaceId} workspaceRole="owner" initialHire />);
    fireEvent.change(await screen.findByLabelText("What takes your time every week?"), { target: { value: "I send invoices." } });
    type("Role", "finance");
    fireEvent.click(button("Draft with Shiba"));
    await screen.findByRole("heading", { name: "Check the draft" });
    expect(value("Role")).toBe("finance");
  });

  it("keeps the draft when the person opens another page or presses Hire again", async () => {
    await openDraft({});
    await screen.findByRole("heading", { name: "Check the draft" });
    type("Instructions", "My own words.");
    cleanup();
    render(<><ConfirmHost /><CustomAgentsView workspaceId={workspaceId} workspaceRole="owner" initialHire /></>);
    await screen.findByRole("heading", { name: "Check the draft" });
    expect(value("Instructions")).toBe("My own words.");
    fireEvent.click(button("Create employee"));
    await waitFor(() => expect(sessionStorage).toHaveLength(0));
  });

  it("drops a draft for a form that the person left", async () => {
    let answer = (_: unknown) => {};
    await openDraft({ "builder/draft": [new Promise((resolve) => { answer = resolve; })] });
    fireEvent.click(button("Back to Employees"));
    await waitFor(() => expect(screen.queryByLabelText("What takes your time every week?")).toBeNull());
    await act(async () => { answer({ draft: drafted }); });
    expect(screen.queryByRole("heading", { name: "Check the draft" })).toBeNull();
    expect(sessionStorage).toHaveLength(0);
  });

  it("shows why a draft failed, and keeps the words", async () => {
    await openDraft({ "builder/draft": [new Error("This workspace has no AI key yet.")] });
    expect((await screen.findByRole("alert")).textContent).toBe("This workspace has no AI key yet.");
    expect(value("What takes your time every week?")).toBe("I answer order questions.");
  });

  it("tests the draft, and says when the answer is older than the text", async () => {
    const { sent } = await openDraft({ "builder/try": [{ reply: "Send me the order number." }] });
    fireEvent.click(await screen.findByRole("button", { name: "Where is order [number]?" }));
    fireEvent.click(button("Send test"));
    const test = screen.getByRole("region", { name: "Test" });
    expect(await within(test).findByText("Send me the order number.")).toBeTruthy();
    expect(sent("builder/try")[0]?.body).toEqual({ employee: { name: "Mina", title: "Order support writer", instructions: drafted.instructions }, message: "Where is order [number]?" });
    expect(within(test).queryByText(/You changed the employee/)).toBeNull();
    type("Instructions", "Something else.");
    expect(within(test).getByText(/You changed the employee/)).toBeTruthy();
    expect(button("Test again")).toBeTruthy();
  });

  it("asks before it leaves a draft", async () => {
    await openDraft({});
    await screen.findByRole("heading", { name: "Check the draft" });
    fireEvent.click(button("Back to Employees"));
    fireEvent.click(await screen.findByRole("button", { name: "Stay here" }));
    expect(screen.getByRole("heading", { name: "Check the draft" })).toBeTruthy();
    fireEvent.click(button("Back to Employees"));
    fireEvent.click(await screen.findByRole("button", { name: "Discard the draft" }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Check the draft" })).toBeNull());
  });
});

const saved: CustomAgentWire = { id: "cag-1", slug: "mina", version: 3, config: { name: "Mina", title: "Support", instructions: "Answer.\nBe kind.\nThen ask.\nThen stop.", model: "openai/gpt-x" } };

describe("changing a saved employee", () => {
  async function openEditor(answers: Record<string, unknown[]>) {
    const mock = server(answers, [saved]);
    render(<><ConfirmHost /><CustomAgentsView workspaceId={workspaceId} workspaceRole="member" initialAgentId="cag-1" /></>);
    await screen.findByRole("heading", { name: "Edit employee" });
    return mock;
  }

  it("shows each changed line, and puts the text in the form only after a yes", async () => {
    const change = { instructions: "Answer in one line.\nBe kind.\nThen ask.\nThen stop.", summary: "Answers are one line.", toCheck: [] };
    const { sent } = await openEditor({ "builder/change": [{ change }, { change }] });
    type("Ask for a change", "One line only");
    fireEvent.click(button("Show the change"));
    await screen.findByText("Answers are one line.");
    expect(within(screen.getByRole("list", { name: "Changed lines" })).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["−Removed: Answer.", "+Added: Answer in one line.", " Be kind.", "…Lines without a change"]);
    expect(sent("builder/change")[0]?.body).toEqual({ instructions: saved.config.instructions, change: "One line only", employeeId: "cag-1" });
    fireEvent.click(button("Keep the old text"));
    expect(value("Instructions")).toBe(saved.config.instructions);
    fireEvent.click(button("Show the change"));
    fireEvent.click(await screen.findByRole("button", { name: "Use this text" }));
    expect(value("Instructions")).toBe(change.instructions);
    expect(sent("/api/custom-agents/cag-1")).toEqual([]);
  });

  it("does not replace words that the person typed while Shiba wrote, and leaves the focus there", async () => {
    await openEditor({ "builder/change": [{ change: { instructions: "New.", summary: "New text.", toCheck: [] } }] });
    type("Ask for a change", "Rewrite it");
    fireEvent.click(button("Show the change"));
    screen.getByLabelText("Instructions").focus();
    await screen.findByText("New text.");
    expect(document.activeElement).toBe(screen.getByLabelText("Instructions"));
    type("Instructions", "My own words.");
    expect(screen.getByText(/You changed the instructions in the meantime/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use this text" })).toBeNull();
  });

  it("asks the draft and the saved version the same question", async () => {
    const { sent } = await openEditor({ "builder/try": [{ reply: "One" }, { reply: "Two" }, { reply: "Three" }] });
    type("Test message", "Hi");
    fireEvent.click(button("Send test"));
    await screen.findByText("One");
    // Nothing is different yet, so one answer is enough.
    expect(sent("builder/try")).toHaveLength(1);
    type("Instructions", "Answer in French.");
    fireEvent.click(button("Test again"));
    expect(await within(await screen.findByRole("region", { name: "Saved version" })).findByText("Three")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Your draft" })).getByText("Two")).toBeTruthy();
    expect(sent("builder/try").slice(1).map((call) => (call.body.employee as unknown as { instructions: string }).instructions)).toEqual(["Answer in French.", saved.config.instructions]);
    expect(sent("builder/try").every((call) => call.body.employeeId === "cag-1")).toBe(true);
  });
});

describe("the earlier versions", () => {
  const version = (number: number, over: Partial<EmployeeVersion> = {}): EmployeeVersion => ({ version: number, savedAt: Date.now(), name: "Old name", title: null, instructions: `Text ${number}`, responseStyle: null, expectedDeliverables: [], ...over });

  it("brings the words of a version back as a new version, and leaves the rest", async () => {
    const { sent } = server({ "/versions": [{ versions: [version(3), version(2, { responseStyle: "direct" }), version(1)] }] });
    const onChanged = vi.fn();
    render(<><ConfirmHost /><EmployeeVersions employee={saved} workspaceId={workspaceId} onChanged={onChanged} /></>);
    fireEvent.click(button("Earlier versions"));
    fireEvent.click(await screen.findByRole("button", { name: "Show version 2" }));
    expect(screen.queryByRole("button", { name: "Show version 3" })).toBeNull();
    fireEvent.click(button("Use this version again"));
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Use this version" })); });
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    // Name and model stay. The title was not set then, so it goes.
    expect(sent("/api/custom-agents/cag-1")[0]?.body).toEqual({ expectedVersion: 3, config: { name: "Mina", instructions: "Text 2", responseStyle: "direct", model: "openai/gpt-x" } });
  });

  it("shows every value that comes back, says when another person saved first, and is absent for a first version", async () => {
    const { sent } = server({ "/versions": [{ versions: [version(3), version(1, { title: "Old title", expectedDeliverables: ["reply.md"] })] }], "/api/custom-agents/cag-1": [new Error("This employee changed.")] });
    const onChanged = vi.fn();
    const { rerender } = render(<><ConfirmHost /><EmployeeVersions employee={saved} workspaceId={workspaceId} onChanged={onChanged} /></>);
    fireEvent.click(button("Earlier versions"));
    fireEvent.click(await screen.findByRole("button", { name: "Show version 1" }));
    for (const text of ["Text 1", "Old title", "Workspace default", "reply.md"]) expect(screen.getByText(text)).toBeTruthy();
    fireEvent.click(button("Use this version again"));
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Use this version" })); });
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(sent("/api/custom-agents/cag-1")).toHaveLength(1);
    expect(onChanged).not.toHaveBeenCalled();
    rerender(<EmployeeVersions employee={{ ...saved, version: 1 }} workspaceId={workspaceId} onChanged={onChanged} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
