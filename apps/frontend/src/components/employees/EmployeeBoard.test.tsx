// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { EmployeeSurfacePlace, EmployeeSurfaceSummary } from "@shiba/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EmployeeStatus } from "../../agent-status";
import { EmployeeBoard, type EmployeeBoardProps } from "./EmployeeBoard";

afterEach(cleanup);

const mia = { id: "a", name: "Mia", role: "Support" };
const leo = { id: "b", name: "Leo", role: "Support" };
const app: EmployeeSurfacePlace = { surface: "slack", kind: "app", workspaceName: "Acme", channelName: null, problem: null };
const surface = (employeeId: string, patch: Partial<EmployeeSurfaceSummary> = {}): EmployeeSurfaceSummary =>
  ({ employeeId, access: "chat", places: [], lastAnswerAt: null, recentThreads: 0, ...patch });

function show(props: Partial<EmployeeBoardProps>, places?: EmployeeSurfaceSummary[]) {
  const actions = { onOpen: vi.fn(), onOpenRoster: vi.fn(), onChat: vi.fn(), onOpenSlack: vi.fn(), onHire: vi.fn(), refresh: vi.fn() };
  const { refresh, ...handlers } = actions;
  render(<EmployeeBoard employees={[]} {...handlers} surfaces={{ data: places ? { days: 7, incomplete: false, employees: places } : null, failed: false, refresh }} {...props} />);
  return actions;
}
const row = (name: string) => within(screen.getAllByRole("listitem").find((item) => item.textContent?.startsWith(name))!);

describe("EmployeeBoard", () => {
  it("shows the job and the newest work of each employee, or where it works in Slack", () => {
    const status: Record<string, EmployeeStatus> = { a: { kind: "needs-you", count: 1 }, b: { kind: "quiet", lastActiveAt: 1 } };
    const actions = show({ employees: [mia, leo], statusFor: ({ id }) => status[id]!, latestWorkFor: (id) => id === "a" ? "Refund reply" : null }, [
      surface("a", { places: [app] }), surface("b", { places: [app, { ...app, kind: "channel", channelName: "#support" }] }),
    ]);
    fireEvent.click(row("Mia").getByRole("button", { name: "Mia · Support Needs you · Refund reply" }));
    expect(actions.onOpen).toHaveBeenCalledWith("a");
    expect(row("Leo").getByText("Works in Slack: its own app in Acme, #support")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Chat with Leo" }));
    expect(actions.onChat).toHaveBeenCalledWith("b");
    fireEvent.click(screen.getByRole("button", { name: "Hire" }));
    expect(actions.onHire).toHaveBeenCalledOnce();
  });

  it("puts a Slack problem first, with the way to check it", () => {
    const actions = show({ employees: [mia, leo], statusFor: ({ id }) => id === "a" ? { kind: "working", count: 1 } : { kind: "loading" } }, [
      surface("a"), surface("b", { access: "manage", places: [{ ...app, problem: "Slack did not answer." }] }),
    ]);
    expect(screen.getAllByRole("listitem").map((item) => item.textContent?.slice(0, 3))).toEqual(["Leo", "Mia"]);
    expect(row("Leo").getByText(/Problem in Slack: Slack did not answer\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Check Slack for Leo" }));
    expect(actions.onOpenSlack).toHaveBeenCalledWith("b");
    expect(row("Mia").getByText("Working")).toBeTruthy();
  });

  it("offers no chat and no hire to a person who may not", () => {
    show({ employees: [mia], onHire: undefined }, [surface("a", { access: "view" })]);
    expect(screen.queryByRole("button", { name: /Chat|Hire/ })).toBeNull();
  });

  it("keeps the employees when Slack cannot be checked", () => {
    const refresh = vi.fn();
    show({ employees: [mia], surfaces: { data: null, failed: true, refresh } });
    expect(screen.getByRole("status").textContent).toContain("could not check Slack");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refresh).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Chat with Mia" })).toBeTruthy();
  });

  it("has a loading and a failed state, and shows nothing without employees", () => {
    show({ loading: true });
    expect(screen.getByRole("status", { name: "Loading employees" })).toBeTruthy();
    cleanup();
    const onRetry = vi.fn();
    show({ failed: true, onRetry });
    expect(screen.getByRole("alert").textContent).toContain("did not load");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();
    cleanup();
    show({});
    expect(screen.queryByRole("heading")).toBeNull();
  });

  it("shows eight employees and leads to the rest", () => {
    const { onOpenRoster } = show({ employees: Array.from({ length: 9 }, (_, index) => ({ id: `e${index}`, name: `Employee ${index}`, role: "Support" })) }, []);
    expect(screen.getAllByRole("listitem")).toHaveLength(8);
    fireEvent.click(screen.getByRole("button", { name: "See all 9" }));
    expect(onOpenRoster).toHaveBeenCalledOnce();
  });
});
