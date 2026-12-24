// @vitest-environment happy-dom
import { DEFAULT_CHECKIN_PREFERENCES, type CheckinSettingsResponse } from "@shiba/shared";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CheckinsSection } from "./CheckinsSection";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function settings(patch: Partial<CheckinSettingsResponse> = {}): CheckinSettingsResponse {
  return {
    available: true,
    prefs: { ...DEFAULT_CHECKIN_PREFERENCES, timeZone: "UTC" },
    canReceiveWeeklyDigest: true,
    canEditWorkspace: true,
    workspace: { minutesSavedPerRun: 15, isDefault: true },
    ...patch,
  };
}

describe("CheckinsSection", () => {
  it("saves the member's check-in times for the selected workspace", async () => {
    const fetchMock = vi.fn(async (_path: string, init?: RequestInit) =>
      Response.json(init?.method === "PUT" ? settings({ prefs: { ...DEFAULT_CHECKIN_PREFERENCES, enabled: true } }) : settings()));
    vi.stubGlobal("fetch", fetchMock);
    render(<CheckinsSection workspaceId="ws_team" />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Send me check-ins" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Friday" }));
    fireEvent.click(screen.getByRole("button", { name: "Save check-ins" }));
    expect(await screen.findByText("Check-in settings saved.")).toBeTruthy();
    const [path, init] = fetchMock.mock.calls.at(-1) ?? [];
    expect(path).toBe("/api/workspace-notifications/checkins");
    expect(new Headers(init?.headers).get("X-Shiba-Workspace")).toBe("ws_team");
    expect(JSON.parse(String(init?.body))).toMatchObject({ enabled: true, times: ["09:00", "15:00"], weekdays: [1, 2, 3, 4], weeklyDigest: false });
  });

  it("keeps the unsaved changes of one form when the person saves the other one", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(settings())));
    render(<CheckinsSection workspaceId="ws_team" />);
    const friday = await screen.findByRole<HTMLInputElement>("checkbox", { name: "Friday" });
    const minutes = screen.getByLabelText<HTMLInputElement>("Minutes saved per completed run");
    fireEvent.click(friday);
    fireEvent.click(screen.getByRole("button", { name: "Save estimate" }));
    expect(await screen.findByText("Estimate saved.")).toBeTruthy();
    expect(friday.checked).toBe(false);
    fireEvent.change(minutes, { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Save check-ins" }));
    expect(await screen.findByText("Check-in settings saved.")).toBeTruthy();
    expect(minutes.value).toBe("20");
  });

  it("hides the weekly digest and the estimate from plain members", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(settings({ canReceiveWeeklyDigest: false, canEditWorkspace: false, available: false }))));
    render(<CheckinsSection />);
    expect(await screen.findByText(/not turned on for this deployment/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Send me the weekly digest")).toBeNull());
    expect(screen.queryByLabelText("Minutes saved per completed run")).toBeNull();
  });
});
