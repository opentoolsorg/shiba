// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { SlackEmployeeConnection, SlackEmployeeState } from "@shiba/shared";
import { EmployeeSlackSection } from "./EmployeeSlackSection";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const app: SlackEmployeeConnection = {
  id: `sla_${"1".repeat(32)}`, kind: "app", state: "pending", teamId: null, teamName: null, channelId: null, channelName: null,
  iconUrl: null, replyMode: "mentions", toolActorId: null, createdAt: 1, lastMessageAt: null, lastProblem: null,
};
const connected: SlackEmployeeConnection = { ...app, state: "active", teamId: "TACME01", teamName: "Acme" };
const state = (connections: SlackEmployeeConnection[] = [], extra: Partial<SlackEmployeeState> = {}): SlackEmployeeState =>
  ({ connections, sharedApp: { available: true, reason: null }, storage: { available: true }, ...extra });

/** Answers each request from the list, and remembers what the page sent. */
function serve(...replies: Array<unknown | Response>) {
  const calls: Array<{ path: string; method: string; workspace: string | null; body: unknown }> = [];
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    // The conversations of a connected employee have their own test.
    if (path.endsWith("/surfaces/slack/conversations")) return Response.json({ conversations: [], hidden: { count: 0, lastAt: null } });
    // The app action level has its own test too.
    if (path === "/api/employee-tools/cag-1/policy") return Response.json({ levels: [{ capabilityId: "mcp:shiba:integrations.execute", level: "auto" }] });
    calls.push({ path, method: init.method ?? "GET", workspace: new Headers(init.headers).get("X-Shiba-Workspace"), body: init.body ? JSON.parse(String(init.body)) : undefined });
    const reply = replies.shift();
    return reply instanceof Response ? reply : Response.json(reply);
  });
  return calls;
}

const show = (workspaceId?: string) => render(<EmployeeSlackSection employeeId="cag-1" employeeName="Mia" {...(workspaceId ? { workspaceId } : {})} />);

describe("EmployeeSlackSection", () => {
  it("connects the employee's own Slack app with the two keys", async () => {
    const calls = serve(state(), { connection: app, manifest: "{\"name\":\"Mia\"}", createUrl: "https://api.slack.com/apps?new_app=1", eventsUrl: "https://shiba.test/api/slack/employees/x/events", interactUrl: "https://shiba.test/api/slack/employees/x/interact" }, state([connected]));
    show(`ws_${"c".repeat(24)}`);
    fireEvent.click(await screen.findByRole("button", { name: "Set up its Slack app" }));
    expect((await screen.findByRole("link", { name: "Open Slack with the app filled in" })).getAttribute("href")).toBe("https://api.slack.com/apps?new_app=1");
    expect((screen.getByLabelText("Request URL") as HTMLInputElement).value).toBe("https://shiba.test/api/slack/employees/x/events");
    expect((screen.getByLabelText("Interactivity Request URL") as HTMLInputElement).value).toBe("https://shiba.test/api/slack/employees/x/interact");
    fireEvent.change(screen.getByLabelText(/Bot User OAuth Token/), { target: { value: " xoxb-test-token-1 " } });
    fireEvent.change(screen.getByLabelText(/Signing Secret/), { target: { value: "a".repeat(32) } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(await screen.findByRole("heading", { name: "Own Slack app in Acme" })).toBeTruthy();
    expect(calls.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "GET /api/custom-agents/cag-1/slack", "POST /api/custom-agents/cag-1/slack/app", `POST /api/custom-agents/cag-1/slack/${app.id}/connect`,
    ]);
    expect(calls[2]).toMatchObject({ workspace: `ws_${"c".repeat(24)}`, body: { botToken: "xoxb-test-token-1", signingSecret: "a".repeat(32) } });
    expect(screen.queryByLabelText(/Signing Secret/)).toBeNull();
  });

  it("offers another Slack workspace when the employee has its own app", async () => {
    serve(state([connected]));
    show();
    expect(await screen.findByRole("heading", { name: "Add Mia to another Slack workspace" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Set up another Slack app" })).toBeTruthy();
    expect(screen.queryByText("Give Mia its own Slack app")).toBeNull();
  });

  it("keeps the typed keys and shows Slack's problem when the keys are wrong", async () => {
    serve(state(), { connection: app, manifest: "{}", createUrl: "https://api.slack.com/apps", eventsUrl: "https://shiba.test/e", interactUrl: "https://shiba.test/i" }, Response.json({ error: "Slack refused this bot token." }, { status: 422 }));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Set up its Slack app" }));
    fireEvent.change(await screen.findByLabelText(/Bot User OAuth Token/), { target: { value: "xoxb-test-token-1" } });
    fireEvent.change(screen.getByLabelText(/Signing Secret/), { target: { value: "a".repeat(32) } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Slack refused this bot token.");
    expect((screen.getByLabelText(/Bot User OAuth Token/) as HTMLInputElement).value).toBe("xoxb-test-token-1");
  });

  it("replaces the keys of a connected app without a new connection", async () => {
    const calls = serve(state([connected]), state([connected]));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Replace keys" }));
    fireEvent.change(screen.getByLabelText(/Bot User OAuth Token/), { target: { value: "xoxb-test-token-2" } });
    fireEvent.change(screen.getByLabelText(/Signing Secret/), { target: { value: "b".repeat(32) } });
    fireEvent.click(screen.getByRole("button", { name: "Save new keys" }));
    await waitFor(() => expect(screen.queryByLabelText(/Signing Secret/)).toBeNull());
    expect(calls[1]).toMatchObject({ method: "POST", path: `/api/custom-agents/cag-1/slack/${connected.id}/connect`, body: { botToken: "xoxb-test-token-2", signingSecret: "b".repeat(32) } });
  });

  it("gives a channel of the shared app to the employee", async () => {
    const calls = serve(state(), state([{ ...connected, kind: "channel", channelId: "C0123ABC", channelName: "#support" }]));
    show();
    fireEvent.change(await screen.findByLabelText(/Channel ID/), { target: { value: "c0123abc" } });
    fireEvent.click(screen.getByRole("button", { name: "Add channel" }));
    expect(await screen.findByRole("heading", { name: "Channel #support" })).toBeTruthy();
    expect(calls[1]!.body).toEqual({ channelId: "C0123ABC", replyMode: "mentions" });
  });

  it("changes the settings, and asks once more before it removes a connection", async () => {
    const calls = serve(state([connected]), state([{ ...connected, toolActorId: "owner@acme.example" }]), state());
    show();
    fireEvent.click(await screen.findByRole("checkbox"));
    expect(await screen.findByText("Uses the connected apps of owner@acme.example")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Remove/ }));
    expect(calls).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Yes, remove" }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Own Slack app in Acme" })).toBeNull());
    expect(calls.slice(1).map(({ method, body }) => [method, body])).toEqual([["PATCH", { useMyApps: true }], ["DELETE", undefined]]);
  });

  it("shows the app action level next to the apps setting, only for a team employee", async () => {
    serve(state([connected]));
    const team = show(`ws_${"c".repeat(24)}`);
    expect((await screen.findByRole("radio", { checked: true })).textContent).toContain("Auto");
    team.unmount();
    serve(state([connected]));
    show();
    expect(await screen.findByRole("checkbox")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "App actions" })).toBeNull();
  });

  it("offers only Remove for an archived employee", async () => {
    const calls = serve(state([connected]), state());
    render(<EmployeeSlackSection employeeId="cag-1" employeeName="Mia" archived />);
    fireEvent.click(await screen.findByRole("button", { name: /^Remove/ }));
    expect(screen.getByText(/Mia is archived, so it does not answer in Slack/)).toBeTruthy();
    for (const name of ["Replace keys", "Set up its Slack app", "Add channel"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Yes, remove" }));
    await waitFor(() => expect(calls[1]?.method).toBe("DELETE"));
  });

  it("says why the employee did not answer, and why the shared app is not offered", async () => {
    serve(state([{ ...connected, lastProblem: "The channel is shared with another company." }], { sharedApp: { available: false, reason: "The shared app belongs to another workspace." } }));
    show();
    expect(await screen.findByText("The channel is shared with another company.")).toBeTruthy();
    expect(screen.getByText("The shared app belongs to another workspace.")).toBeTruthy();
    expect(screen.queryByLabelText(/Channel ID/)).toBeNull();
  });
});
