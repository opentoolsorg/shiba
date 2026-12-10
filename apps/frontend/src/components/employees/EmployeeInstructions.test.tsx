// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { EmployeeInstructions } from "./EmployeeInstructions";

afterEach(cleanup);

describe("EmployeeInstructions", () => {
  it("shows the full short text with its version and no edit control without a handler", () => {
    render(<EmployeeInstructions instructions={"Review invoices.\nFlag gaps."} version={3} />);
    const region = screen.getByRole("region", { name: "Instructions" });
    expect(region.textContent).toContain("Review invoices.\nFlag gaps.");
    expect(region.textContent).toContain("Version 3");
    expect(screen.queryByRole("button", { name: "Edit instructions" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
  });
  it("collapses long text, expands it in full, and keeps every character", () => {
    const long = Array.from({ length: 40 }, (_, index) => `Rule ${index + 1}: keep the ledger exact.`).join("\n");
    render(<EmployeeInstructions instructions={long} version={1} savedAt={Date.now() - 60_000} />);
    const toggle = screen.getByRole("button", { name: "Show all" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(document.getElementById("employee-instructions-text")!.className).toContain("line-clamp-6");
    expect(document.getElementById("employee-instructions-text")!.textContent).toBe(long);
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Show less" }).getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById("employee-instructions-text")!.className).not.toContain("line-clamp-6");
    expect(screen.getByText(/updated/)).toBeTruthy();
  });
  it("offers Edit instructions only when a handler is given and says so when there are none", () => {
    const onEdit = vi.fn();
    render(<EmployeeInstructions instructions="  " version={1} onEdit={onEdit} />);
    expect(screen.getByText("This employee has no instructions.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit instructions" }));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });
});
