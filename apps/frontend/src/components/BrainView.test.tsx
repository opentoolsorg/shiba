// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrainPage, BrainView } from "./BrainView";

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
  options: { pageFails?: boolean; conflict?: boolean; due?: boolean; auto?: boolean } = {},
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({
        url,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        workspace: new Headers(init?.headers).get("X-Shiba-Workspace"),
      });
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
});
