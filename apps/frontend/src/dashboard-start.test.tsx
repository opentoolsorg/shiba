// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { takeWhoamiBootstrap } from "./whoami-bootstrap";

const invitation = "a".repeat(64);
const holder = globalThis as { __shibaWhoamiBootstrap?: unknown };
const seenByDashboard = vi.fn();

// Like the real form, it clears the invitation from the address when it mounts.
vi.mock("./components/AuthScreen", async () => {
  const { useEffect } = await import("react");
  return {
    AuthScreen: ({ onSignedIn, invitationToken }: { onSignedIn: () => void; invitationToken?: string }) => {
      useEffect(() => window.history.replaceState(null, "", window.location.pathname), []);
      return <button type="button" data-invitation={invitationToken} onClick={onSignedIn}>Sign in</button>;
    },
  };
});

function earlyAnswer(promise: Promise<Response>) {
  promise.catch(() => {});
  holder.__shibaWhoamiBootstrap = { createdAt: Date.now(), promise };
}
const signedOut = () => Response.json({ code: "better_auth" }, { status: 401 });

/** Renders the start screen with a dashboard whose code arrives when `load` settles. */
async function start(load: Promise<unknown>) {
  vi.doMock("./app", async () => {
    await load;
    const { useEffect } = await import("react");
    const { toast } = await import("sonner");
    const { ThemedToaster } = await import("./components/ThemedToaster");
    return {
      ThemedToaster,
      App: ({ invitationToken, signedInHere }: { invitationToken?: string; signedInHere?: boolean }) => {
        seenByDashboard({ invitationToken, signedInHere, early: takeWhoamiBootstrap() });
        useEffect(() => void toast("Welcome back"), []);
        return <main>Dashboard</main>;
      },
    };
  });
  const { DashboardStart } = await import("./dashboard-start");
  render(<ErrorBoundary><DashboardStart /></ErrorBoundary>);
}

beforeEach(() => {
  vi.resetModules();
  seenByDashboard.mockClear();
  window.history.replaceState(null, "", "/app/");
});
afterEach(() => {
  cleanup();
  delete holder.__shibaWhoamiBootstrap;
  vi.doUnmock("./app");
  vi.doUnmock("./components/ui/ConfirmDialog");
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("DashboardStart", () => {
  it("shows the sign-in form to a signed-out browser before the dashboard code arrives", async () => {
    earlyAnswer(Promise.resolve(signedOut()));
    await start(new Promise(() => {}));
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(seenByDashboard).not.toHaveBeenCalled();
  });

  it.each([
    ["a signed-in answer", () => Promise.resolve(Response.json({ agent: "operator" }))],
    ["a 401 from another sign-in system", () => Promise.resolve(Response.json({ code: "access_not_configured" }, { status: 401 }))],
    ["a failed request", () => Promise.reject(new TypeError("offline"))],
  ])("leaves %s to the dashboard, unread", async (_name, answer) => {
    earlyAnswer(answer());
    let arrive!: () => void;
    await start(new Promise<void>((resolve) => { arrive = resolve; }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.getByRole("status").textContent).toBe("Checking your session…");
    arrive();
    expect(await screen.findByText("Dashboard")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    const { early, signedInHere } = seenByDashboard.mock.calls[0]?.[0] as { early: Promise<Response>; signedInHere: boolean };
    expect(signedInHere).toBe(false);
    await early.then((response) => expect(response.bodyUsed).toBe(false), () => {});
  });

  it("opens the dashboard after a sign-in, with the invitation and without the old 401", async () => {
    window.history.replaceState(null, "", `/app/#invite=${invitation}`);
    earlyAnswer(Promise.resolve(signedOut()));
    let arrive!: () => void;
    await start(new Promise<void>((resolve) => { arrive = resolve; }));
    const signIn = await screen.findByRole("button", { name: "Sign in" });
    expect(signIn.dataset.invitation).toBe(invitation);
    // The form clears the address in an effect, which can run after the button shows.
    await waitFor(() => expect(window.location.hash).toBe(""));
    // The code that arrives behind the form must not replace it.
    arrive();
    await import("./app");
    expect(seenByDashboard).not.toHaveBeenCalled();
    fireEvent.click(signIn);
    expect(await screen.findByText("Dashboard")).toBeTruthy();
    expect(seenByDashboard.mock.calls[0]?.[0]).toEqual({ invitationToken: invitation, signedInHere: true, early: null });
  });

  it("shows a message that the dashboard sends as it opens", async () => {
    earlyAnswer(Promise.resolve(Response.json({ agent: "operator" })));
    await start(Promise.resolve());
    expect(await screen.findByText("Welcome back")).toBeTruthy();
  });

  it("shows the questions that a dashboard view asks before a destructive action", async () => {
    earlyAnswer(Promise.resolve(Response.json({ agent: "operator" })));
    await start(Promise.resolve());
    expect(await screen.findByText("Dashboard")).toBeTruthy();
    const { confirmAction } = await import("./components/ui/ConfirmDialog");
    const answer = confirmAction({ title: "Delete this note?" });
    expect(await screen.findByRole("alertdialog", { name: "Delete this note?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(await answer).toBe(true);
  });

  it("keeps the dashboard open when the question dialog does not load, and shows a question after the next try", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
    let loads = 0;
    vi.doMock("./components/ui/ConfirmDialog", async (original) => {
      if (loads++ === 0) throw new Error("chunk failed");
      return original();
    });
    earlyAnswer(Promise.resolve(Response.json({ agent: "operator" })));
    await start(Promise.resolve());
    expect(await screen.findByText("Dashboard")).toBeTruthy();
    await vi.waitFor(() => expect(loads).toBe(1));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Dashboard")).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    const { confirmAction } = await import("./components/ui/ConfirmDialog");
    void confirmAction({ title: "Delete this note?" });
    expect(await screen.findByRole("alertdialog", { name: "Delete this note?" })).toBeTruthy();
  });

  it("hands a dashboard that cannot load to the error boundary", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    earlyAnswer(Promise.resolve(Response.json({ agent: "operator" })));
    await start(Promise.reject(new Error("chunk failed")));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Something went wrong."));
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
