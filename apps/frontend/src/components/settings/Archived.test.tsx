// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArchivedSettings } from "./Archived";

const workspaceId = `ws_${"a".repeat(24)}`;
const task = { resourceKind: "task", resourceId: "t1", title: "Old task", archivedAt: 1, restoreSupported: false };
const skill = { resourceKind: "skill", resourceId: "s1", title: "Old skill", archivedAt: 1, restoreSupported: true };
const employee = { resourceKind: "custom_agent", resourceId: "a1", title: "Old employee", archivedAt: 1, restoreSupported: true };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ArchivedSettings", () => {
  it("lists archived resources under Resource and Action headers", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ items: [task] })));
    render(<ArchivedSettings workspaceId={workspaceId} />);
    await waitFor(() => {
      expect(screen.getByText("Old task")).toBeTruthy();
    });
    expect(screen.getByText("Resource")).toBeTruthy();
    expect(screen.getByText("Action")).toBeTruthy();
    // No route restores a task, so the page must not offer it.
    expect(screen.queryByRole("button", { name: "Restore" })).toBeNull();
  });

  it.each([
    ["an employee", employee, "/api/custom-agents/a1/restore"],
    ["a skill", skill, "/api/v1/extensions/skills/s1/restore"],
  ])("restores %s with a request that its route accepts", async (_name, item, path) => {
    let archived = true;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method !== "POST") return Response.json({ items: archived ? [item] : [] });
      const headers = new Headers(init.headers);
      if (String(input) !== path || headers.get("X-Shiba-Workspace") !== workspaceId) return Response.json({ error: "Not found." }, { status: 404 });
      // The employee route answers 415 to any other type. The skill route needs none.
      if (item === employee && headers.get("content-type") !== "application/json") return Response.json({ error: "Content-Type must be application/json." }, { status: 415 });
      archived = false;
      return Response.json(item === employee ? { ok: true, agent: { id: "a1" } } : { ok: true });
    }));
    render(<ArchivedSettings workspaceId={workspaceId} />);
    fireEvent.click(await screen.findByRole("button", { name: "Restore" }));
    await waitFor(() => expect(screen.queryByText(item.title)).toBeNull());
    expect(await screen.findByText(/Nothing archived yet/)).toBeTruthy();
  });

  it("says that the list is not complete, and loads it again on Retry", async () => {
    let failing = true;
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(failing ? { items: [], incomplete: true } : { items: [task], incomplete: false })));
    render(<ArchivedSettings workspaceId={workspaceId} />);
    expect((await screen.findByRole("alert")).textContent).toContain("this list is not complete");
    expect(screen.queryByText(/Nothing archived yet/)).toBeNull();
    failing = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Old task")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the row and offers a retry when a restore fails", async () => {
    let archived = true;
    let restores = 0;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") {
        restores += 1;
        if (restores === 1) return new Response("{}", { status: 500 });
        archived = false;
        return Response.json({ ok: true, agent: { id: "a1" } });
      }
      return Response.json({ items: archived ? [employee] : [] });
    });
    vi.stubGlobal("fetch", fetcher);
    render(<ArchivedSettings workspaceId={workspaceId} />);
    fireEvent.click(await screen.findByRole("button", { name: "Restore" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Restore failed");
    expect(screen.getByText("Old employee")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByText("Old employee")).toBeNull());
    expect(restores).toBe(2);
    expect(screen.getByText(/Nothing archived yet/)).toBeTruthy();
  });

  it("asks for a team workspace when none is selected", () => {
    render(<ArchivedSettings />);
    expect(screen.getByText("Select a team workspace to view archived resources.")).toBeTruthy();
  });
});
