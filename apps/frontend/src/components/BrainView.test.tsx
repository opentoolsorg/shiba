// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BRAIN_OFFLINE_TEXT, BrainPage, BrainView, brainErrorText } from "./BrainView";

const statedAt = Date.parse("2026-06-01T00:00:00Z");
const claim = {
  id: "bclm_1",
  entityId: "bent_1",
  predicate: "role",
  value: "Head of engineering",
  objectEntityId: null,
  objectName: null,
  status: "pending",
  sourceKind: "file",
  sourceId: "file_1",
  sourceName: "team.md",
  sourceScope: "workspace",
  statedAt,
  invalidAt: null,
  confirmedAt: null,
  checkedAt: null,
  dueForCheck: false,
  createdAt: statedAt,
};

function mockFetch(
  calls: Array<{ url: string; body?: unknown; workspace?: string | null }>,
  options: {
    pageFails?: boolean;
    conflict?: boolean;
    due?: boolean;
    handover?: boolean;
    auto?: boolean;
    empty?: boolean;
    settings?: { enabled: boolean; canEdit: boolean } | "missing";
  } = {},
) {
  let settings = options.settings ?? { enabled: true, canEdit: true };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({
        url,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        workspace: new Headers(init?.headers).get("X-Shiba-Workspace"),
      });
      const off = { error: "The company brain is off on this deployment.", code: "brain_off_deployment" };
      if (url === "/api/brain/settings") {
        if (settings === "missing") return Response.json(off, { status: 404 });
        if (init?.method === "PUT") settings = { ...settings, enabled: true };
        return Response.json(settings);
      }
      if (settings === "missing" || !settings.enabled) return Response.json(off, { status: 404 });
      if (options.empty && url === "/api/brain/entities") return Response.json({ entities: [] });
      if (options.empty && url === "/api/brain/open-items")
        return Response.json({ pending: [], unresolved: [], conflicts: [], dueForCheck: [] });
      if (url === "/api/brain/entities/bent_1/page" && options.pageFails)
        return Response.json({ error: "Record not found." }, { status: 404 });
      if (url === "/api/brain/entities")
        return Response.json({
          entities: [
            {
              id: "bent_1",
              workspaceId: "ws",
              kind: "person",
              name: "Ada Lovelace",
              status: "active",
              mergedInto: null,
              createdAt: statedAt,
              updatedAt: statedAt,
            },
          ],
        });
      if (url === "/api/brain/open-items" && options.handover) {
        const owns = { ...claim, predicate: "owns", value: "Billing", status: "current" };
        return Response.json({
          handovers: [
            {
              objectName: "Billing",
              older: { ...owns, id: "bclm_old", entityName: "Mei Chen" },
              newer: { ...owns, id: "bclm_new", entityName: "Omar Haddad" },
            },
          ],
        });
      }
      if (url === "/api/brain/open-items")
        return Response.json(
          options.conflict
            ? {
                pending: [],
                unresolved: [],
                conflicts: [
                  { ...claim, status: "conflict", confirmedAt: statedAt, entityName: "Ada Lovelace" },
                ],
                dueForCheck: [],
              }
            : options.due
              ? {
                  pending: [],
                  unresolved: [],
                  conflicts: [],
                  dueForCheck: [
                    {
                      ...claim,
                      status: "current",
                      confirmedAt: statedAt,
                      checkedAt: statedAt,
                      dueForCheck: true,
                      entityName: "Ada Lovelace",
                    },
                  ],
                }
              : {
                  pending: [{ ...claim, subject: "Ada Lovelace" }],
                  unresolved: [],
                  conflicts: [],
                  dueForCheck: [],
                },
        );
      if (url === "/api/brain/entities/bent_1/page")
        return Response.json({
          markdown: options.due
            ? "# Ada Lovelace\n\nPerson.\n\n## Current facts\n\n- **Role:** Head of engineering (team.md, 2026-06-01) · due for a check, last checked 2026-06-01\n"
            : "# Ada Lovelace\n\nPerson.\n\n## Current facts\n\n- **Team:** Platform (team.md, 2026-06-01)\n",
        });
      if (url === "/api/brain/entities/bent_1" && options.auto)
        return Response.json({
          entity: { id: "bent_1" },
          aliases: [],
          links: [],
          claims: [
            {
              ...claim,
              predicate: "team",
              value: "Platform",
              status: "current",
              confirmedAt: statedAt,
              autoAccepted: true,
            },
          ],
        });
      if (url === "/api/brain/corrections") return Response.json({ ok: true });
      return Response.json({ error: "not found" }, { status: 404 });
    }),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("BrainView", () => {
  it("shows the review queue with its source, the record list and the record page", async () => {
    const calls: Array<{ url: string; body?: unknown }> = [];
    mockFetch(calls);
    render(<BrainView />);
    expect(await screen.findByText("Needs your review (1)")).toBeTruthy();
    expect(screen.getByText("team.md · 2026-06-01")).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "Ada Lovelace" })).toBeTruthy();
    expect(screen.getByText("Platform (team.md, 2026-06-01)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() =>
      expect(calls.some((call) => call.url === "/api/brain/corrections")).toBe(true),
    );
    expect(calls.find((call) => call.url === "/api/brain/corrections")?.body).toEqual({
      action: "accept_claim",
      claimId: "bclm_1",
    });
  });

  it("offers dismiss, not accept, on a value that disagrees with another", async () => {
    const calls: Array<{ url: string; body?: unknown }> = [];
    mockFetch(calls, { conflict: true });
    render(<BrainView />);
    expect(await screen.findByText("Needs your review (1)")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    expect(screen.getByText(/The other value then becomes current/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() =>
      expect(calls.find((call) => call.url === "/api/brain/corrections")?.body).toEqual({
        action: "dismiss_claim",
        claimId: "bclm_1",
      }),
    );
  });

  it("marks a fact due for a check and sends Still true for it", async () => {
    const calls: Array<{ url: string; body?: unknown }> = [];
    mockFetch(calls, { due: true });
    render(<BrainView />);
    expect(await screen.findByText("Still true? (1)")).toBeTruthy();
    expect(screen.getByText("Needs your review (0)")).toBeTruthy();
    // One marker in the due list and one on the record page line.
    await waitFor(() => expect(screen.getAllByText("Due for a check")).toHaveLength(2));
    expect(screen.getByText("Head of engineering (team.md, 2026-06-01)")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Still true" }));
    await waitFor(() =>
      expect(calls.find((call) => call.url === "/api/brain/corrections")?.body).toEqual({
        action: "verify_claim",
        claimId: "bclm_1",
      }),
    );
  });

  it.each([
    ["No, only Omar Haddad", { action: "end_ownership", claimId: "bclm_old", newerClaimId: "bclm_new" }],
    ["Yes, both own it", { action: "keep_ownership", claimId: "bclm_old", newerClaimId: "bclm_new" }],
  ])("asks about an older owner and sends the answer %s", async (name, body) => {
    const calls: Array<{ url: string; body?: unknown }> = [];
    mockFetch(calls, { handover: true });
    render(<BrainView />);
    expect(await screen.findByText("Changed owner? (1)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name }));
    await waitFor(() =>
      expect(calls.find((call) => call.url === "/api/brain/corrections")?.body).toEqual(body),
    );
  });

  it("says which facts were accepted automatically and sends Undo for one", async () => {
    const calls: Array<{ url: string; body?: unknown }> = [];
    mockFetch(calls, { auto: true });
    render(<BrainView />);
    expect(await screen.findByText("Accepted automatically from team.md")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(calls.find((call) => call.url === "/api/brain/corrections")?.body).toEqual({
        action: "undo_auto_accept",
        claimId: "bclm_1",
      }),
    );
  });

  it("renders page markdown as text, never as HTML", () => {
    render(
      <BrainPage
        markdown={"# A\n\n- **Note:** \\<img src=x onerror=alert(1)\\> (doc, 2026-01-01)\n"}
      />,
    );
    expect(screen.getByText("<img src=x onerror=alert(1)> (doc, 2026-01-01)")).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
  });

  it("sends the selected team workspace and lets a reviewer correct a value before accepting", async () => {
    const calls: Array<{ url: string; body?: unknown; workspace?: string | null }> = [];
    mockFetch(calls);
    render(<BrainView workspaceId="ws_0123456789abcdef01234567" />);
    expect(await screen.findByText("Needs your review (1)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Corrected value"), {
      target: { value: "Head of platform" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save and accept" }));
    await waitFor(() =>
      expect(calls.find((call) => call.url === "/api/brain/corrections")?.body).toEqual({
        action: "edit_claim",
        claimId: "bclm_1",
        value: "Head of platform",
        expectedValue: "Head of engineering",
      }),
    );
    expect(calls.every((call) => call.workspace === "ws_0123456789abcdef01234567")).toBe(true);
  });

  it("shows a record page failure with a way to try again", async () => {
    const calls: Array<{ url: string; body?: unknown }> = [];
    mockFetch(calls, { pageFails: true });
    render(<BrainView />);
    expect(await screen.findByText("Record not found.")).toBeTruthy();
    const pageReads = () => calls.filter((call) => call.url.endsWith("/page")).length;
    const before = pageReads();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(pageReads()).toBeGreaterThan(before));
  });

  it("shows a loading state until the first read answers", async () => {
    let answer: (response: Response) => void = () => undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))),
    );
    render(<BrainView />);
    expect(screen.getByRole("status").textContent).toContain("Loading Company brain");
    expect(screen.queryByText(/Needs your review/)).toBeNull();
    answer(Response.json({ error: "off" }, { status: 404 }));
  });

  it("says the feature is not on this install when the deployment has it off", async () => {
    mockFetch([], { settings: "missing" });
    render(<BrainView />);
    expect(await screen.findByText("Company brain is not available")).toBeTruthy();
    expect(screen.getByText(/does not have Company brain/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Turn on Company brain" })).toBeNull();
  });

  it("treats another 404 from the settings read as an error with Try again", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ error: "Workspace not found." }, { status: 404 })),
    );
    render(<BrainView />);
    expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText("Company brain is not available")).toBeNull();
  });

  it("lets an owner turn the brain on from the view, then shows the first-run guide", async () => {
    const calls: Array<{ url: string; body?: unknown }> = [];
    mockFetch(calls, { settings: { enabled: false, canEdit: true }, empty: true });
    render(<BrainView />);
    expect(await screen.findByText("Company brain is off for this workspace")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Turn on Company brain" }));
    expect(await screen.findByText("No facts yet")).toBeTruthy();
    expect(calls.find((call) => call.url === "/api/brain/settings" && call.body)?.body).toEqual({
      enabled: true,
    });
    expect(screen.getByText(/also reads the files and notes you already have, a few at a time/)).toBeTruthy();
    expect(screen.queryByText(/Needs your review/)).toBeNull();
    expect(screen.getByRole("form", { name: "Add a fact" })).toBeTruthy();
  });

  it("tells a member who to ask, with no switch and no data", async () => {
    const calls: Array<{ url: string }> = [];
    mockFetch(calls, { settings: { enabled: false, canEdit: false } });
    render(<BrainView workspaceId="ws_0123456789abcdef01234567" />);
    expect(await screen.findByText(/Ask a workspace owner or admin to turn it on/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Turn on Company brain" })).toBeNull();
    expect(screen.queryByText("Ada Lovelace")).toBeNull();
    expect(screen.queryByText(/Records \(/)).toBeNull();
  });

  it("shows a clear error with Try again when Shiba cannot be reached", async () => {
    let online = false;
    const calls: Array<{ url: string }> = [];
    mockFetch(calls);
    const answer = vi.mocked(fetch).getMockImplementation();
    if (!answer) throw new Error("mockFetch did not install a fetch mock");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (!online) throw new TypeError("Failed to fetch");
        return answer(url, init);
      }),
    );
    render(<BrainView />);
    expect(await screen.findByText("Company brain did not load")).toBeTruthy();
    expect(screen.getByText(BRAIN_OFFLINE_TEXT)).toBeTruthy();
    online = true;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Needs your review (1)")).toBeTruthy();
  });

  it("maps status codes to plain text and hides raw server faults", () => {
    expect(brainErrorText(401)).toBe("Your session has ended. Sign in again.");
    expect(brainErrorText(403)).toBe("You do not have access to this.");
    expect(brainErrorText(403, "Only workspace members can correct the company brain.")).toBe(
      "Only workspace members can correct the company brain.",
    );
    expect(brainErrorText(404)).toMatch(/no longer here/);
    expect(brainErrorText(409, "This fact changed. Reload and try again.")).toBe(
      "This fact changed. Reload and try again.",
    );
    expect(brainErrorText(409)).toMatch(/changed meanwhile/);
    expect(brainErrorText(500, "D1_ERROR: no such table")).toMatch(/not responding/);
    expect(brainErrorText(503, "The setting could not be read. Try again.")).toBe(
      "The setting could not be read. Try again.",
    );
    expect(brainErrorText(503)).toMatch(/not responding/);
  });
});
