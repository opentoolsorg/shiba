// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NotificationsPanel } from "./NotificationsPanel";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("NotificationsPanel", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (path === "/api/workspace-notifications" && (!init?.method || init.method === "GET")) {
          return Response.json({
            notifications: [
              {
                notificationId: "ntf_1",
                kind: "mention",
                title: "You were mentioned",
                body: "Check the channel",
                readAt: null,
                createdAt: 1,
              },
            ],
          });
        }
        if (path === "/api/workspace-notifications/ntf_1/read" && init?.method === "POST") {
          return Response.json({ read: true });
        }
        return Response.json({ error: "not found" }, { status: 404 });
      }),
    );
  });

  it("renders bell with unread badge and marks notification read on click", async () => {
    render(<NotificationsPanel workspaceId="ws_test" />);

    await waitFor(() => expect(screen.getByLabelText(/Notifications, 1 unread/)).toBeTruthy());

    fireEvent.click(screen.getByLabelText(/Notifications, 1 unread/));
    await screen.findByRole("dialog", { name: "Workspace notifications" });
    expect(screen.getByText("You were mentioned")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /You were mentioned/ }));

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        "/api/workspace-notifications/ntf_1/read",
        expect.objectContaining({ method: "POST" }),
      );
    });
  });

  it("keeps one open request while the server is slow", async () => {
    vi.useFakeTimers();
    try {
      render(<NotificationsPanel workspaceId="ws_test" />);
      await act(async () => {});
      const slow = vi.fn(() => new Promise<Response>(() => {}));
      vi.stubGlobal("fetch", slow);
      fireEvent.click(screen.getByLabelText(/Notifications, 1 unread/));
      await act(async () => { await vi.advanceTimersByTimeAsync(45_000); });
      expect(slow).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("closes on outside pointer activation", async () => {
    render(<NotificationsPanel workspaceId="ws_test" />);

    fireEvent.click(await screen.findByLabelText(/Notifications/));
    await screen.findByRole("dialog", { name: "Workspace notifications" });

    fireEvent.pointerDown(document.body);
    fireEvent.pointerUp(document.body);

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Workspace notifications" })).toBeNull());
  });

  it("does not show successful empty copy when notifications fail to load", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ error: "backend down" }, { status: 500 })),
    );
    render(<NotificationsPanel workspaceId="ws_test" />);

    fireEvent.click(screen.getByLabelText("Notifications"));

    await screen.findByRole("alert");
    expect(screen.getByText("backend down")).toBeTruthy();
    expect(screen.queryByText("No notifications yet.")).toBeNull();
  });
});
