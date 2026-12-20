// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AgentProposal } from "@shiba/shared";
import { scheduleLabel } from "../../agent-builder-client";
import { SuggestedAgentsPanel } from "./SuggestedAgentsPanel";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const proposal: AgentProposal = {
  id: "ap_1",
  workspaceId: "self-hosted",
  patternId: "wp_1",
  job: { title: "Client report writer", result: "A weekly report per client", doneWhen: "Saved for review" },
  context: { brainQueries: [], libraryFileIds: [] },
  requestedTools: [],
  trigger: { kind: "schedule", cron: "0 8 * * 1", timezone: "UTC" },
  deliverables: ["client-report.md"],
  estimate: { perWeek: 1, minutesEach: 45, hoursPerWeek: 0.8, basis: "4 times in 4 weeks." },
  status: "proposed",
  createdAt: 1,
  updatedAt: 1,
};

function overview(extra: Record<string, unknown> = {}) {
  return { patterns: [], proposals: [proposal], lastScanAt: null, trustedMode: false, trustEnforcement: "shadow", admin: true, ...extra };
}

describe("SuggestedAgentsPanel", () => {
  it("shows a suggestion with its hours and schedule, and starts a replay test", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/agent-builder") return Response.json(overview());
      if (url === "/api/agent-builder/proposals/ap_1/test" && init?.method === "POST") {
        return Response.json({ proposal: { ...proposal, status: "testing" }, cases: [] });
      }
      if (url === "/api/agent-builder/proposals/ap_1/cases") return Response.json({ cases: [] });
      return Response.json({ error: "unexpected" }, { status: 500 });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<SuggestedAgentsPanel />);
    expect(await screen.findByRole("heading", { name: "Client report writer" })).toBeTruthy();
    expect(screen.getByText(/0.8 hours a week/)).toBeTruthy();
    expect(screen.getByText(/Every Monday at 08:00 UTC, after your approval/)).toBeTruthy();
    expect(screen.getByRole("checkbox")).toHaveProperty("checked", false);
    fireEvent.click(screen.getByRole("button", { name: "Test on past cases" }));
    await waitFor(() => expect(screen.getByText("Testing on past cases")).toBeTruthy());
  });

  it("hides the trusted mode switch and hire button from members", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(overview({ admin: false, proposals: [{ ...proposal, status: "tested" }] }))));
    render(<SuggestedAgentsPanel />);
    await screen.findByRole("heading", { name: "Client report writer" });
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Hire in draft mode" })).toBeNull();
  });

  it("names schedules in plain words", () => {
    expect(scheduleLabel("0 7 * * 1-5", "UTC")).toBe("Weekdays at 07:00 UTC");
    expect(scheduleLabel("0 9 15 * *", "UTC")).toBe("Day 15 of each month at 09:00 UTC");
  });
});
