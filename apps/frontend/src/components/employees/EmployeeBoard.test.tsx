// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { EmployeeSurfacePlace, EmployeeSurfaceSummary } from "@shiba/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EmployeeBoard, type EmployeeBoardProps } from "./EmployeeBoard";

afterEach(cleanup);

const row = (id: string, name: string, work: Partial<EmployeeBoardProps["rows"][number]> = {}) =>
  ({ employee: { id, name, role: "Support" }, open: 0, needsViewer: 0, working: 0, ...work });
const app: EmployeeSurfacePlace = { surface: "slack", kind: "app", workspaceName: "Acme", channelName: null, problem: null };
const surface = (employeeId: string, patch: Partial<EmployeeSurfaceSummary> = {}): EmployeeSurfaceSummary =>
  ({ employeeId, access: "chat", places: [], lastAnswerAt: null, recentThreads: 0, ...patch });

function show(props: Partial<EmployeeBoardProps>, employees?: EmployeeSurfaceSummary[]) {
  const actions = { onOpen: vi.fn(), onOpenRoster: vi.fn(), onChat: vi.fn(), onOpenSlack: vi.fn(), refresh: vi.fn() };
  render(<EmployeeBoard rows={[]} {...actions} surfaces={{ data: employees ? { days: 7, incomplete: false, employees } : null, failed: false, refresh: actions.refresh }} {...props} />);
  return actions;
}
const card = (name: string) => within(screen.getByText(name).closest("li")!);

describe("EmployeeBoard", () => {
  it("shows a member where each employee works, and no setup", () => {
    const actions = show({ rows: [row("a", "Mia"), row("b", "Leo")] }, [
      surface("a", { places: [app, { ...app, kind: "channel", channelName: "#support" }], lastAnswerAt: Date.now() - 120_000, recentThreads: 3 }), surface("b"),
    ]);
    expect(card("Mia").getByText("Works in Slack: its own app in Acme, #support")).toBeTruthy();
    expect(card("Mia").getByText("Slack · Acme +1")).toBeTruthy();
    expect(card("Mia").getByText("Last answer 2m ago · 3 threads in 7 days")).toBeTruthy();
    expect(card("Leo").queryByText(/Slack/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Put in Slack|Check Slack/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Chat with Leo" }));
    expect(actions.onChat).toHaveBeenCalledWith("b");
    fireEvent.click(screen.getByRole("button", { name: /Mia Support/ }));
    expect(actions.onOpen).toHaveBeenCalledWith("a");
  });

  it("gives a manager the setup and puts a problem first", () => {
    const actions = show({ rows: [row("a", "Mia", { working: 1 }), row("b", "Leo")] }, [
      surface("a", { access: "manage" }), surface("b", { access: "manage", places: [{ ...app, problem: "Slack did not answer." }] }),
    ]);
    expect(screen.getAllByRole("listitem").map((item) => within(item).getByText(/^(Mia|Leo)$/).textContent)).toEqual(["Leo", "Mia"]);
    expect(card("Leo").getByText("Slack did not answer.", { exact: false }).textContent).toContain("Problem in Slack: ");
    fireEvent.click(screen.getByRole("button", { name: "Check Slack for Leo" }));
    fireEvent.click(screen.getByRole("button", { name: "Put in Slack: Mia" }));
    expect(actions.onOpenSlack.mock.calls).toEqual([["b"], ["a"]]);
  });

  it("offers no chat to a person who may only view the employee", () => {
    show({ rows: [row("a", "Mia")] }, [surface("a", { access: "view" })]);
    expect(screen.queryByRole("button", { name: /Chat/ })).toBeNull();
  });

  it("keeps the employees when Slack cannot be checked", () => {
    const refresh = vi.fn();
    show({ rows: [row("a", "Mia")], surfaces: { data: null, failed: true, refresh } });
    expect(screen.getByRole("status").textContent).toContain("could not check Slack");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refresh).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Chat with Mia" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Put in Slack/ })).toBeNull();
  });

  it("has a loading, a failed and an empty state", () => {
    show({ loading: true });
    expect(screen.getByRole("status", { name: "Loading employees" })).toBeTruthy();
    cleanup();
    const onRetry = vi.fn();
    show({ failed: true, onRetry });
    expect(screen.getByRole("alert").textContent).toContain("did not load");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();
    cleanup();
    const { onOpenRoster } = show({});
    fireEvent.click(screen.getByRole("button", { name: "Create employee" }));
    expect(onOpenRoster).toHaveBeenCalledOnce();
    cleanup();
    show({ canCreate: false });
    expect(screen.getByText("An owner or admin of this workspace can create one.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows six employees and leads to the rest", () => {
    show({ rows: Array.from({ length: 8 }, (_, index) => row(`e${index}`, `Employee ${index}`)) }, []);
    expect(screen.getAllByRole("listitem")).toHaveLength(6);
    expect(screen.getByRole("button", { name: "See all 8" })).toBeTruthy();
  });
});
