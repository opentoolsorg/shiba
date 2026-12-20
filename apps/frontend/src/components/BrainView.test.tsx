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
  createdAt: statedAt,
};

function mockFetch(calls: Array<{ url: string; body?: unknown }>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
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
        return Response.json({
          pending: [{ ...claim, subject: "Ada Lovelace" }],
          unresolved: [],
          conflicts: [],
        });
      if (url === "/api/brain/entities/bent_1/page")
        return Response.json({
          markdown:
            "# Ada Lovelace\n\nPerson.\n\n## Current facts\n\n- **Team:** Platform (team.md, 2026-06-01)\n",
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

  it("renders page markdown as text, never as HTML", () => {
    render(
      <BrainPage
        markdown={"# A\n\n- **Note:** \\<img src=x onerror=alert(1)\\> (doc, 2026-01-01)\n"}
      />,
    );
    expect(screen.getByText("<img src=x onerror=alert(1)> (doc, 2026-01-01)")).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
  });
});
