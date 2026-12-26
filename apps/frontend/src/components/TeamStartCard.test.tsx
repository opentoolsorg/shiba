// @vitest-environment happy-dom
import type { BusinessType, TeamStartStatus } from "@shiba/shared";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Toaster } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { keepLinkedTeam, linkedTeam } from "../linked-team";
import { showTeamStart } from "../team-start-saved";
import { FIRST_WORK } from "./first-work";
import { TeamStartCard, type TeamStartCardProps } from "./TeamStartCard";

const EMPTY: TeamStartStatus = { aiReady: false, firstResult: false, appConnected: false, hasEmployee: false, employeeAnswered: false, invited: false, managers: ["ana@example.com"], guidance: { instructions: false, voice: false }, starterEmployees: {} };
const DONE: TeamStartStatus = { ...EMPTY, aiReady: true, firstResult: true, appConnected: true, hasEmployee: true, employeeAnswered: true, invited: true };

function open(start: TeamStartStatus | null, props: Partial<TeamStartCardProps> = {}) {
  vi.stubGlobal("fetch", vi.fn(async () => start ? Response.json({ start }) : new Response(null, { status: 500 })));
  const actions = { onOpenAiSettings: vi.fn(), onOpenJob: vi.fn(), onOpenApps: vi.fn(), onHireEmployee: vi.fn(), onOpenInvitations: vi.fn(), onOpenGroupChats: vi.fn(), onEmployeesAdded: vi.fn(), onChatWithEmployee: vi.fn() };
  render(<TeamStartCard workspaceId={`ws_${"a".repeat(24)}`} workspaceName="Acme" actorId="ana@example.com" viewerRole="owner" {...actions} {...props} />);
  return actions;
}
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
/** The other steps are folded away until a person asks for them. */
const openStep = (name: string) => { fireEvent.click(screen.getByRole("button", { name: /^Show all \d steps$/ })); press(name); };
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals(); });

describe("the first steps of a workspace", () => {
  it("opens one step at a time: the key, then the question, then the chosen job", async () => {
    const waiting = open(EMPTY);
    await screen.findByRole("heading", { name: "Set up Acme" });
    screen.getByText("0 of 5 steps done");
    // Only the next step shows.
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.queryByText("What should Shiba do first?")).toBeNull();
    expect(screen.queryByText(/^Start with/)).toBeNull();
    press("Connect a key");
    expect(waiting.onOpenAiSettings).toHaveBeenCalledOnce();
    // A person can open a later step first.
    openStep("Get your first result");
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Set up Acme" }));
    expect(screen.queryByRole("button", { name: "Connect a key" })).toBeNull();
    press("Write posts and newsletters");
    screen.getByText("Give a short brief. Get a draft in your voice. Connect the AI key first.");
    // Without a key each job is refused, so the page does not offer the job.
    expect(screen.queryByRole("button", { name: "Start the job" })).toBeNull();
    cleanup();

    // The answer stays for the next visit.
    const ready = open({ ...EMPTY, aiReady: true });
    await screen.findByText("1 of 5 steps done");
    expect(screen.queryByText("What should Shiba do first?")).toBeNull();
    press("Start the job");
    expect(ready.onOpenJob).toHaveBeenCalledWith("content_draft");
    press("Change");
    screen.getByText("What should Shiba do first?");
  });

  it("shows a finished example before the key, for the type of business or the general type", async () => {
    open({ ...EMPTY, business: { type: "home-services", website: "", firstWork: "chat" } });
    const button = await screen.findByRole("button", { name: "See an example first" });
    expect(screen.queryByRole("region", { name: "Example" })).toBeNull();
    fireEvent.click(button);
    await screen.findByRole("heading", { name: "You write to Estimate Writer" });
    screen.getByText(/^Estimate for Ms\. Lopez/);
    // The key is still the next thing to do.
    screen.getByRole("button", { name: "Connect a key" });
    press("Close the example");
    expect(screen.queryByRole("region", { name: "Example" })).toBeNull();
    openStep("Invite your team");
    expect(screen.queryByRole("button", { name: "See an example first" })).toBeNull();
    cleanup();
    open({ ...EMPTY, business: null }, {});
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    press("See an example first");
    await screen.findByRole("heading", { name: "You write to Customer Reply Writer" });
  });

  it("says where to find the setup again when a person hides it", async () => {
    render(<Toaster />);
    open(EMPTY);
    fireEvent.click(await screen.findByRole("button", { name: "Hide" }));
    await screen.findByText('You find this again under "Get started" in the account menu.');
  });

  it("comes back with its choices when a person asks for the setup again", async () => {
    // The page remembers who asked, so each of these tests has its own person.
    const props = { actorId: "dora@example.com" };
    open({ ...EMPTY, aiReady: true }, props);
    await screen.findByText("1 of 5 steps done");
    press("Write posts and newsletters");
    press("Hide");
    expect(screen.queryByRole("heading", { name: "Set up Acme" })).toBeNull();
    act(() => showTeamStart(`ws_${"a".repeat(24)}`, props.actorId));
    await screen.findByText(/^First job: Write posts and newsletters/);
    // The next visit shows it too.
    cleanup();
    open({ ...EMPTY, aiReady: true }, props);
    await screen.findByText(/^First job: Write posts and newsletters/);
  });

  it("lets a person skip the app and the team, and shows a skipped step as skipped", async () => {
    const start = { ...DONE, appConnected: false, firstResult: false, employeeAnswered: false, invited: false };
    const actions = open(start);
    await screen.findByText("1 of 5 steps done");
    openStep("Connect one app");
    press("Not for me");
    screen.getByText("1 of 5 steps done, 1 skipped");
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Set up Acme" }));
    // The next step is open, and no other step can be skipped.
    screen.getByText("What should Shiba do first?");
    expect(screen.queryByRole("button", { name: "Not for me" })).toBeNull();
    // A person can still open the step again.
    openStep("Connect one app Skipped");
    press("Open apps");
    expect(actions.onOpenApps).toHaveBeenCalledOnce();
    cleanup();

    // The next visit remembers it, and the card goes away with the last open step.
    open({ ...start, firstResult: true, employeeAnswered: true });
    await screen.findByText("3 of 5 steps done, 1 skipped");
    screen.getByRole("button", { name: "Invite people" });
    press("Not for me");
    expect(screen.queryByRole("heading")).toBeNull();
    cleanup();

    // A connected app is done, whatever a person pressed before.
    open({ ...start, appConnected: true });
    await screen.findByText("2 of 5 steps done, 1 skipped");
  });

  it("shows a finished setup only when a person asks for it, also before Home opens", async () => {
    const props = { actorId: "cleo@example.com" };
    const ask = () => showTeamStart(`ws_${"a".repeat(24)}`, props.actorId);
    open(DONE, props);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByRole("heading")).toBeNull();
    act(ask);
    await screen.findByText("All steps are done.");
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.queryByRole("button", { name: /^Show/ })).toBeNull();
    press("Hide");
    expect(screen.queryByRole("heading")).toBeNull();
    cleanup();

    // "Get started" on another page comes first, and then Home opens.
    ask();
    open({ ...DONE, appConnected: false, invited: false }, props);
    await screen.findByText("3 of 5 steps done");
    press("Not for me");
    press("Not for me");
    screen.getByText("3 of 5 steps done, 2 skipped");
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Set up Acme" }));
    // A skipped step opens from the list, and the list comes back after it.
    press("Invite your team Skipped");
    screen.getByRole("button", { name: "Invite people" });
    press("Not for me");
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
  });

  it("offers a new employee when the workspace has none", async () => {
    const actions = open({ ...EMPTY, aiReady: true }, { onChatWithEmployee: undefined });
    await screen.findByText("1 of 5 steps done");
    openStep("Test an AI employee");
    press("Hire an employee");
    expect(actions.onHireEmployee).toHaveBeenCalledOnce();
  });

  it("goes away when each step is done, when a person hides it, and when the read fails", async () => {
    for (const start of [DONE, null]) {
      open(start);
      await waitFor(() => expect(fetch).toHaveBeenCalled());
      await Promise.resolve();
      expect(screen.queryByRole("heading")).toBeNull();
      cleanup();
    }
    open(EMPTY);
    fireEvent.click(await screen.findByRole("button", { name: "Hide" }));
    expect(screen.queryByRole("heading")).toBeNull();
    cleanup();
    open(EMPTY);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("shows a member where to begin, and who can connect the AI key", async () => {
    const actions = open(EMPTY, { viewerRole: "member" });
    await screen.findByRole("heading", { name: "Welcome to Acme" });
    screen.getByText(/Ask ana@example\.com to connect the company's AI key/);
    expect(screen.queryByText("Invite your team")).toBeNull();
    press("Start a chat");
    press("Open group chats");
    expect(actions.onChatWithEmployee).toHaveBeenCalledOnce();
    expect(actions.onOpenGroupChats).toHaveBeenCalledOnce();
  });

  it.each([
    ["the first job of the type", { type: "restaurants", website: "", firstWork: "chat" }, "content_draft", null],
    ["a note about what stays out", { type: "health-practices", website: "", firstWork: "chat" }, "content_draft", /^Do not paste names, health details/],
    ["the job that the workspace chose", { type: "agencies", website: "", firstWork: "ad_report" }, "ad_report", null],
    ["a call while the type is not known", null, "call_followup", null],
  ] as const)("gives a member %s", async (_name, business, job, note) => {
    const actions = open({ ...EMPTY, aiReady: true, business }, { viewerRole: "member" });
    await screen.findByRole("heading", { name: "Welcome to Acme" });
    screen.getByText(FIRST_WORK[job].result);
    press("Open jobs");
    expect(actions.onOpenJob).toHaveBeenCalledWith(job);
    if (note) expect(screen.getByRole("note").textContent).toMatch(note);
    else expect(screen.queryByRole("note")).toBeNull();
  });

  it("offers the call job to a business with private data only when its pack names it", async () => {
    const choices = async (type: BusinessType) => {
      open({ ...EMPTY, aiReady: true, business: { type, website: "", firstWork: "chat" } });
      fireEvent.click(await screen.findByRole("button", { name: "Change" }));
      const shown = Boolean(screen.queryByRole("button", { name: "Follow up after calls" }));
      cleanup();
      return shown;
    };
    expect([await choices("health-practices"), await choices("law-offices"), await choices("restaurants")]).toEqual([false, true, true]);
  });

  const NEW: TeamStartStatus = { ...EMPTY, business: null };
  const AGENCY: TeamStartStatus = { ...EMPTY, aiReady: true, hasEmployee: true, business: { type: "agencies", website: "https://harbour.example/", firstWork: "ad_report" } };
  const choose = (name: RegExp) => fireEvent.click(screen.getByRole("radio", { name }));
  const calls = () => vi.mocked(fetch).mock.calls.map(([url, init]) => [String(url), init?.body ? JSON.parse(String(init.body)) : null] as const).filter(([, body]) => body);

  it("asks about the business, shows a draft to correct, then saves it with the chosen employees", async () => {
    const actions = open(NEW);
    await screen.findByText("What kind of business is it?");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Continue" }).disabled).toBe(true);
    expect(screen.queryByRole("radio", { name: /^Local business/ })).toBeNull();
    choose(/^Agency/);
    // Nothing writes a second text after the key, so the page does not promise one.
    screen.getByText("Shiba reads this one page and copies its title and description.");
    fireEvent.change(screen.getByLabelText("Your website (optional)"), { target: { value: "harbour.example" } });
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ draft: { about: "Runs campaigns.", voice: "Warm.", note: null } }));
    press("Continue");
    const heading = await screen.findByRole("heading", { name: "Check this before you save" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    fireEvent.change(screen.getByLabelText("About your company"), { target: { value: "Runs campaigns for cafes." } });
    fireEvent.change(screen.getByLabelText("Report rhythm"), { target: { value: " By the 5th " } });
    screen.getByText(/^Keep each client's work apart/);
    expect(screen.queryByRole("note")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: /^Notes to Tasks Writer/ }));
    const saved: TeamStartStatus = { ...AGENCY, business: { type: "agencies", website: "https://harbour.example/", firstWork: "chat" } };
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ created: ["client-report-writer"], start: saved }));
    press("Save and add 2 employees");
    // The first result comes from a chat, so there is no second step to test an employee.
    await screen.findByText("2 of 5 steps done");
    expect(calls()).toEqual([
      [expect.stringMatching(/\/business\/draft$/), { website: "harbour.example" }],
      [expect.stringMatching(/\/business$/), {
        type: "agencies", website: "harbour.example", firstWork: "chat", about: "Runs campaigns for cafes.", voice: "Warm.",
        facts: [{ label: "Report rhythm", value: "By the 5th" }],
        employees: ["client-report-writer", "proposal-writer"],
      }],
    ]);
    expect(actions.onEmployeesAdded).toHaveBeenCalledOnce();
    press("Chat with an employee");
    expect(actions.onChatWithEmployee).toHaveBeenCalledOnce();
    openStep("Connect one app");
    screen.getByText("Start with Slack or Google Drive.");
  });

  it("keeps the text of a person through Back, a corrected address and a page that cannot be read", async () => {
    open({ ...NEW, starterEmployees: { "proposal-writer": "removed", "notes-to-tasks-writer": "active" } });
    fireEvent.click(await screen.findByRole("radio", { name: /^Agency/ }));
    const website = () => screen.getByLabelText("Your website (optional)");
    fireEvent.change(website(), { target: { value: "localhost" } });
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: "Used all its jobs for today." }, { status: 429 }));
    press("Continue");
    await screen.findByText("Used all its jobs for today.");
    fireEvent.change(screen.getByLabelText("About your company"), { target: { value: "My own words." } });
    screen.getByText("Already in your workspace.");
    screen.getByText(/^Removed from this workspace before/);
    screen.getByRole("button", { name: "Save and add 1 employee" });
    press("Back");
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: /^Agency/ }));
    fireEvent.change(website(), { target: { value: "harbour.example" } });
    press("Continue");
    await screen.findByRole("heading", { name: "Check this before you save" });
    expect(screen.getByLabelText<HTMLTextAreaElement>("About your company").value).toBe("My own words.");
    expect(calls()).toHaveLength(1);
  });

  it("shows only the chosen type after a press, and the whole list again on request", async () => {
    open(NEW);
    await screen.findByText("What kind of business is it?");
    // The arrow keys click a radio with a detail of 0. The list stays, so a person can go on.
    choose(/^Agency/);
    expect(screen.getAllByRole("radio")).toHaveLength(15);
    fireEvent.click(screen.getByText("Clinic or health practice"), { detail: 1 });
    const chosen = screen.getByRole<HTMLInputElement>("radio");
    expect([chosen.value, chosen.checked]).toEqual(["health-practices", true]);
    screen.getByLabelText("Your website (optional)");
    press("Show all types");
    expect(screen.getAllByRole("radio")).toHaveLength(15);
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: /^Clinic/ }));
    // A press on the same type folds the list again.
    fireEvent.click(chosen, { detail: 1 });
    expect(screen.getAllByRole("radio")).toHaveLength(1);
  });

  it("keeps the answers of this tab through a reload and Not now, until they are saved", async () => {
    open(NEW);
    fireEvent.click(await screen.findByRole("radio", { name: /^Agency/ }));
    fireEvent.change(screen.getByLabelText("Your website (optional)"), { target: { value: "harbour.example" } });
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ draft: { about: "Runs campaigns.", voice: "Warm.", note: null } }));
    press("Continue");
    fireEvent.change(await screen.findByLabelText("Report rhythm"), { target: { value: "By the 5th" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /^Notes to Tasks Writer/ }));
    // Another person on this computer does not see them.
    cleanup();
    open(NEW, { actorId: "ben@example.com" });
    expect((await screen.findByRole<HTMLInputElement>("radio", { name: /^Agency/ })).checked).toBe(false);
    cleanup();

    open(NEW);
    expect((await screen.findByRole<HTMLInputElement>("radio", { name: /^Agency/ })).checked).toBe(true);
    press("Not now");
    openStep("Tell Shiba about your business");
    press("Start");
    press("Continue");
    await screen.findByRole("heading", { name: "Check this before you save" });
    // The page was read before, so it is not read again.
    expect(calls()).toEqual([]);
    expect(screen.getByLabelText<HTMLTextAreaElement>("About your company").value).toBe("Runs campaigns.");
    expect(screen.getByLabelText<HTMLInputElement>("Report rhythm").value).toBe("By the 5th");
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ created: [], start: AGENCY }));
    press("Save and add 2 employees");
    await screen.findByText("2 of 6 steps done");
    expect(sessionStorage).toHaveLength(0);
  });

  /** The person followed "Use this team" on the website. */
  const follow = (team: BusinessType) => {
    window.history.replaceState(null, "", `/app/?access=request&team=${team}`);
    keepLinkedTeam();
    window.history.replaceState(null, "", "/home/");
  };

  it("starts with the team that the person chose on the website, and adds it only after Save", async () => {
    follow("agencies");
    open(NEW);
    await screen.findByText("You chose “Agency or studio” on the website. Nothing is added before you save.");
    expect(screen.getAllByRole<HTMLInputElement>("radio").map((radio) => [radio.value, radio.checked])).toEqual([["agencies", true]]);
    press("Continue");
    await screen.findByRole("heading", { name: "Check this before you save" });
    expect(calls()).toEqual([]);
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ created: ["client-report-writer"], start: AGENCY }));
    press("Save and add 3 employees");
    await screen.findByText("2 of 6 steps done");
    expect(calls()).toEqual([[expect.stringMatching(/\/business$/), expect.objectContaining({ type: "agencies", employees: ["client-report-writer", "proposal-writer", "notes-to-tasks-writer"] })]]);
    expect(linkedTeam()).toBeUndefined();
  });

  it("opens the website's team in a workspace that has another type, says what changes, and stays closed after Not now", async () => {
    const shop: TeamStartStatus = { ...DONE, business: { type: "e-commerce", website: "", firstWork: "chat" } };
    follow("agencies");
    open(shop);
    await screen.findByText(/This workspace is set up for “Shop or online shop” now\. Its rules change when you save\.$/);
    press("Not now");
    expect(linkedTeam()).toBeUndefined();
    cleanup();
    open(shop);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.queryByText(/on the website/)).toBeNull();
  });

  it("keeps another type that the person picks after the link", async () => {
    follow("agencies");
    open(NEW);
    fireEvent.click(await screen.findByRole("button", { name: "Show all types" }));
    choose(/^Law office/);
    // The words about the first choice go away with it.
    expect(screen.queryByText(/on the website/)).toBeNull();
    cleanup();
    open(NEW);
    expect((await screen.findByRole<HTMLInputElement>("radio", { name: /^Law office/ })).checked).toBe(true);
  });

  it("uses the newest choice for this visit when the browser refuses to store it", () => {
    follow("agencies");
    const refuse = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    follow("law-offices");
    refuse.mockRestore();
    expect(linkedTeam()).toBe("law-offices");
    follow("agencies");
    expect(linkedTeam()).toBe("agencies");
  });

  it("does not open a choice from the website that is two weeks old", () => {
    follow("agencies");
    expect(linkedTeam()).toBe("agencies");
    vi.useFakeTimers({ now: Date.now() + 15 * 24 * 60 * 60 * 1000 });
    expect(linkedTeam()).toBeUndefined();
    vi.useRealTimers();
  });

  it("keeps the open form when the tab gets focus and the other steps are done", async () => {
    open(NEW);
    fireEvent.click(await screen.findByRole("radio", { name: /^Agency/ }));
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ start: { ...DONE, business: null } }));
    fireEvent.focus(window);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(screen.getByRole<HTMLInputElement>("radio", { name: /^Agency/ }).checked).toBe(true);
  });

  it.each([
    [false, false, /copies its title and description/],
    [false, true, /drafts a text about your company/],
    [true, true, /drafts how your company writes/],
    [true, false, /saves the address/],
  ])("promises only what it fills in from the website (instructions: %s, key: %s)", async (instructions, aiReady, hint) => {
    open({ ...NEW, aiReady, guidance: { instructions, voice: false } });
    fireEvent.click(await screen.findByRole("radio", { name: /^Agency/ }));
    screen.getByText(hint);
  });

  it("keeps what a person typed when saving fails, and does not ask for text that Settings has", async () => {
    open({ ...NEW, guidance: { instructions: true, voice: true } });
    fireEvent.click(await screen.findByRole("radio", { name: /^Clinic/ }));
    press("Continue");
    await screen.findByText("Your workspace already has instructions, so Shiba keeps them.");
    expect(screen.queryByRole("textbox")).toBeNull();
    // A business that holds the secrets of others says what stays out.
    expect(screen.getByRole("note").textContent).toMatch(/^Do not paste names, health details/);
    expect(calls()).toEqual([]);
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: "Not now." }, { status: 503 }));
    press("Save and add 3 employees");
    expect((await screen.findByRole("alert")).textContent).toBe("Not now.");
    press("Back");
    expect(screen.getByRole<HTMLInputElement>("radio", { name: /^Clinic/ }).checked).toBe(true);
  });

  it("asks later as a step, and does not come back for a workspace that finished the rest", async () => {
    open(NEW);
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    screen.getByText("0 of 6 steps done");
    cleanup();
    open(NEW);
    // "Not now" leaves the question in the folded list, and the next step is open.
    await screen.findByRole("button", { name: "Connect a key" });
    openStep("Tell Shiba about your business");
    press("Start");
    screen.getByText("What kind of business is it?");
    cleanup();
    open({ ...DONE, business: null });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByRole("heading")).toBeNull();
  });
});
