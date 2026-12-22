// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CustomAgentsView, type CustomAgentWire } from "./CustomAgentsView";

const agent: CustomAgentWire = {
  id: "cag-reviewer", slug: "reviewer", version: 3,
  config: { name: "Reviewer", instructions: "Inspect every change", harness: "opencode",
    codingModel: "google/model-a", connectionId: "google-ready", sandboxProvider: "cloudflare",
    approvalPolicy: "standard", toolScopes: [] },
};
const connections = [{ id: "google-ready", label: "Google workspace", service: "google", status: "ready" as const }];
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** The actions of a row live in its ⋯ menu. */
async function chooseCardAction(employeeName: string, action: string) {
  const trigger = await screen.findByRole("button", { name: `More actions for ${employeeName}` });
  trigger.focus();
  await act(async () => { fireEvent.keyDown(trigger, { key: "ArrowDown" }); });
  await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name: action })); });
}

it("saves selected model and ready connection from the creation form", async () => {
  const request = vi.fn(async (_url: string, init?: RequestInit) => init?.method === "POST"
    ? Response.json({ agent }, { status: 201 }) : Response.json({ agents: [] }));
  vi.stubGlobal("fetch", request);
  render(<CustomAgentsView connections={connections} modelSuggestions={["google/model-a"]} />);
  await screen.findByText("No employees");
  expect(screen.queryByLabelText("Name", { exact: true })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Hire employee" }));
  fireEvent.click(screen.getByRole("button", { name: "More options" }));
  fireEvent.change(screen.getByLabelText("Slug", { exact: true }), { target: { value: "reviewer" } });
  fireEvent.change(screen.getByLabelText("Name", { exact: true }), { target: { value: "Reviewer" } });
  fireEvent.change(screen.getByLabelText("Instructions", { exact: true }), { target: { value: "Inspect changes" } });
  fireEvent.change(screen.getByLabelText("Coding model", { exact: true }), { target: { value: "google/model-a" } });
  fireEvent.change(screen.getByLabelText("Model connection", { exact: true }), { target: { value: "google-ready" } });
  fireEvent.click(screen.getByRole("button", { name: "Create employee" }));
  await screen.findByText("Employee created.");
  const submission = request.mock.calls.find(([, init]) => init?.method === "POST");
  expect(JSON.parse(String(submission?.[1]?.body)).config).toMatchObject({ codingModel: "google/model-a", connectionId: "google-ready" });
});

it("preserves saved settings while clearing an optional model during edit", async () => {
  const request = vi.fn(async (_url: string, init?: RequestInit) => init?.method === "PATCH"
    ? Response.json({ agent: { ...agent, version: 4 } }) : Response.json({ agents: [agent] }));
  vi.stubGlobal("fetch", request);
  render(<CustomAgentsView connections={connections} />);
  await chooseCardAction("Reviewer", "Edit employee");
  fireEvent.change(screen.getByLabelText("Coding model", { exact: true }), { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByText("Employee updated.");
  const submission = request.mock.calls.find(([, init]) => init?.method === "PATCH");
  const body = JSON.parse(String(submission?.[1]?.body));
  expect(body.expectedVersion).toBe(3);
  expect(body.config).toMatchObject({ approvalPolicy: "standard", toolScopes: [], connectionId: "google-ready" });
  expect(body.config).not.toHaveProperty("codingModel");
});

it("keeps conflicting edits until the user explicitly reloads the latest version", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") return Response.json({ error: "Version conflict" }, { status: 409 });
    if (url.endsWith("/cag-reviewer")) return Response.json({ agent: { ...agent, version: 4, config: { ...agent.config, name: "New server name" } } });
    return Response.json({ agents: [agent] });
  }));
  render(<CustomAgentsView />);
  await chooseCardAction("Reviewer", "Edit employee");
  fireEvent.change(screen.getByLabelText("Name", { exact: true }), { target: { value: "My unsaved draft" } });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByText(/Your draft is preserved/);
  expect((screen.getByLabelText("Name", { exact: true }) as HTMLInputElement).value).toBe("My unsaved draft");
  fireEvent.click(screen.getByRole("button", { name: "Reload latest employee" }));
  await waitFor(() => expect((screen.getByLabelText("Name", { exact: true }) as HTMLInputElement).value).toBe("New server name"));
});

it("archives and restores profiles without offering execution from the archived directory", async () => {
  let archived = false;
  const request = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      if (new Headers(init.headers).get("content-type") !== "application/json") {
        return Response.json({ error: "Content-Type must be application/json." }, { status: 415 });
      }
      archived = url.endsWith("/archive");
      return Response.json({ agent: { ...agent, ...(archived ? { archivedAt: 123 } : {}) } });
    }
    return Response.json({ agents: url.includes("archived=true") === archived ? [agent] : [] });
  });
  vi.stubGlobal("fetch", request);
  render(<CustomAgentsView onStartThread={vi.fn()} />);
  await chooseCardAction("Reviewer", "Archive employee");
  await screen.findByText(/Employee archived/);
  fireEvent.click(screen.getByRole("tab", { name: "Archived" }));
  await screen.findByRole("button", { name: "Restore employee Reviewer" });
  const trigger = screen.getByRole("button", { name: "More actions for Reviewer" });
  trigger.focus();
  await act(async () => { fireEvent.keyDown(trigger, { key: "ArrowDown" }); });
  expect(screen.queryByRole("menuitem", { name: "Edit employee" })).toBeNull();
  expect(screen.queryByRole("menuitem", { name: "New chat" })).toBeNull();
  expect(screen.getByRole("menuitem", { name: "Restore employee" })).toBeTruthy();
  await act(async () => { fireEvent.keyDown(document.activeElement ?? trigger, { key: "Escape" }); });
  fireEvent.click(screen.getByRole("button", { name: "Restore employee Reviewer" }));
  await screen.findByText("Employee restored.");
  fireEvent.click(screen.getByRole("tab", { name: "Active" }));
  await screen.findByRole("button", { name: "More actions for Reviewer" });
  expect(request.mock.calls.filter(([, init]) => init?.method === "DELETE")).toHaveLength(0);
});
