// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { EmployeeStatus } from "../../agent-status";
import { EmployeeStatusChip, employeeStatusText } from "./EmployeeStatusChip";

afterEach(cleanup);

describe("EmployeeStatusChip", () => {
  it.each<[EmployeeStatus, string]>([
    [{ kind: "needs-you", count: 2 }, "Needs you · 2"],
    [{ kind: "working", count: 1 }, "Working · 1"],
    [{ kind: "quiet", lastActiveAt: null }, "No active work"],
    [{ kind: "unavailable" }, "Status unavailable"],
    [{ kind: "archived" }, "Archived"],
    [{ kind: "loading" }, "Checking status…"],
  ])("states %j in words", (status, text) => {
    render(<EmployeeStatusChip status={status} />);
    expect(screen.getByText(text)).toBeTruthy();
    expect(document.querySelector(`[data-employee-status="${status.kind}"]`)).toBeTruthy();
  });
  it("adds when the employee was last active and never says idle, ready, online or available", () => {
    const now = Date.now();
    const text = employeeStatusText({ kind: "quiet", lastActiveAt: now - 3 * 3600_000 });
    expect(text).toMatch(/^No active work · last active /);
    for (const status of [{ kind: "quiet", lastActiveAt: now }, { kind: "quiet", lastActiveAt: null }, { kind: "loading" }, { kind: "unavailable" }] as EmployeeStatus[]) {
      expect(employeeStatusText(status)).not.toMatch(/idle|ready|online|available for/i);
    }
  });
});
