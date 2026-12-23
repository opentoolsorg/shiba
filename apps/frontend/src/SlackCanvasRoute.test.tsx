// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DashboardContent } from "./routes/$";

const dashboard = vi.hoisted(() => vi.fn());
const canvas = vi.hoisted(() => vi.fn());
const verification = vi.hoisted(() => vi.fn());
const auth = vi.hoisted(() => vi.fn());
const lazyControl = vi.hoisted(() => ({ canvas: false, quickPanel: false }));
vi.mock("./app", () => ({ App: () => { dashboard(); return <main>Dashboard chat</main>; }, ThemedToaster: () => null }));
vi.mock("./components/SlackRunCanvas", () => ({
  SlackRunCanvas: (props: { search: string }) => {
    if (lazyControl.canvas) throw new Promise(() => {});
    canvas(props);
    return <main>Read-only Slack canvas</main>;
  },
}));
const quickPanel = vi.hoisted(() => vi.fn());
vi.mock("./components/QuickPanel", () => ({
  QuickPanel: () => {
    if (lazyControl.quickPanel) throw new Promise(() => {});
    quickPanel();
    return <main>Quick panel</main>;
  },
}));
vi.mock("./components/BootstrapVerificationPanel", () => ({
  BootstrapVerificationCallback: () => { verification(); return <main>Confirm account verification</main>; },
}));

vi.mock("./components/AuthScreen", () => ({
  AuthScreen: (props: { onSignedIn: () => void }) => {
    auth(props);
    return <button type="button" onClick={props.onSignedIn}>Password account form</button>;
  },
}));

afterEach(() => {
  cleanup();
  lazyControl.canvas = false;
  lazyControl.quickPanel = false;
  dashboard.mockClear();
  canvas.mockClear();
  verification.mockClear();
  auth.mockClear();
  vi.restoreAllMocks();
});

describe("Quick panel route", () => {
  it.each(["/quick-panel", "/quick-panel/"])("renders the desktop quick panel without the app chrome for %s", async (pathname) => {
    render(<DashboardContent pathname={pathname} search="" />);
    expect(await screen.findByText("Quick panel")).toBeTruthy();
    expect(quickPanel).toHaveBeenCalledOnce();
    expect(dashboard).not.toHaveBeenCalled();
    quickPanel.mockClear();
  });
});

describe("route chunk loading feedback", () => {
  it("shows quick panel feedback while its view is suspended", () => {
    lazyControl.quickPanel = true;
    render(<DashboardContent pathname="/quick-panel" search="" />);
    expect(screen.getByRole("status").textContent).toBe("Loading quick panel…");
    lazyControl.quickPanel = false;
  });

  it("shows Slack canvas feedback while its view is suspended", () => {
    lazyControl.canvas = true;
    render(<DashboardContent pathname="/slack-canvas" search="" />);
    expect(screen.getByRole("status").textContent).toBe("Loading Slack canvas…");
    lazyControl.canvas = false;
  });
});

describe("Slack canvas route", () => {
  it.each(["/slack-canvas", "/slack-canvas/"])("bypasses the main chat application for %s", async (pathname) => {
    render(<DashboardContent pathname={pathname} search="?origin=source&approval=approval" />);
    expect(await screen.findByText("Read-only Slack canvas")).toBeTruthy();
    expect(canvas).toHaveBeenCalledWith({ search: "?origin=source&approval=approval" });
    expect(dashboard).not.toHaveBeenCalled();
  });

  it.each(["/auth/forgot", "/auth/forgot/", "/auth/reset", "/auth/reset/"])("shows the password form before dashboard session initialization at %s", (pathname) => {
    const navigate = vi.spyOn(window.location, "assign").mockImplementation(() => {});
    render(<DashboardContent pathname={pathname} search="?token=reset-test-token" />);
    expect(screen.getByRole("button", { name: "Password account form" })).toBeTruthy();
    expect(auth).toHaveBeenCalledOnce();
    expect(dashboard).not.toHaveBeenCalled();
    expect(canvas).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Password account form" }));
    expect(navigate).toHaveBeenCalledWith("/app/");
  });

  it("preserves the existing dashboard for other routes", async () => {
    render(<DashboardContent pathname="/threads/" search="" />);
    expect(await screen.findByText("Dashboard chat")).toBeTruthy();
    expect(canvas).not.toHaveBeenCalled();
  });

  it.each(["/app", "/app/"])("opens the bootstrap verification callback without private dashboard initialization at %s", (pathname) => {
    render(<DashboardContent pathname={pathname} search="?verify=bootstrap" />);
    expect(screen.getByText("Confirm account verification")).toBeTruthy();
    expect(verification).toHaveBeenCalledOnce();
    expect(dashboard).not.toHaveBeenCalled();
    expect(canvas).not.toHaveBeenCalled();
  });

  it("does not select the verification callback from unrelated paths or query values", async () => {
    const view = render(<DashboardContent pathname="/threads/" search="?verify=bootstrap" />);
    expect(await screen.findByText("Dashboard chat")).toBeTruthy();
    view.rerender(<DashboardContent pathname="/app/" search="?verify=unrecognized" />);
    expect(await screen.findByText("Dashboard chat")).toBeTruthy();
    expect(verification).not.toHaveBeenCalled();
  });
});
