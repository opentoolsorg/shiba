// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HandoffCard, HandoffReport, resolveHandoffStatus } from "./HandoffCard";

afterEach(cleanup);

describe("HandoffCard", () => {
  it("shows who hands the task to whom and opens the child thread", () => {
    const open = vi.fn();
    render(
      <HandoffCard
        body="Shiba → Fixer: fix the README typo · because Fixer handles repo edits"
        status="pending approval"
        onOpenThread={open}
      />,
    );
    const card = screen.getByRole("button", { name: /Shiba → Fixer: fix the README typo/ });
    expect(screen.getByText("Waiting for approval")).toBeTruthy();
    expect(screen.getByText("Asked by Shiba")).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(card);
    expect(open).toHaveBeenCalledOnce();
  });

  it.each([["working", "Working"], ["reported", "Done"], ["cancelled", "Cancelled"]] as const)("shows status %s in plain words", (status, words) => {
    render(<HandoffCard body="Shiba → Fixer: fix the README typo" status={status} />);
    expect(screen.getByText(words)).toBeTruthy();
  });

  it("offers the review only while the task waits for approval", () => {
    const review = { label: "Review request", onOpen: vi.fn() };
    const { rerender } = render(<HandoffCard body="Shiba → Fixer: fix the README typo" status="pending approval" review={review} />);
    fireEvent.click(screen.getByRole("button", { name: "Review request" }));
    expect(review.onOpen).toHaveBeenCalledOnce();
    rerender(<HandoffCard body="Shiba → Fixer: fix the README typo" status="working" review={review} />);
    expect(screen.queryByRole("button", { name: "Review request" })).toBeNull();
  });

  it("renders a handoff report as a compact result pointer", () => {
    const open = vi.fn();
    render(<HandoffReport body="README typo is fixed." onOpenThread={open} />);
    fireEvent.click(screen.getByRole("button", { name: /reported result: README typo is fixed/ }));
    expect(open).toHaveBeenCalledOnce();
  });

  it("prefers a report, then a started run, then approval", () => {
    expect(resolveHandoffStatus({ handoffStatus: "cancelled", reported: true, runStarted: true })).toBe("cancelled");
    expect(resolveHandoffStatus({ handoffStatus: "active", reported: true, runStarted: true })).toBe("reported");
    expect(resolveHandoffStatus({ handoffStatus: "active", reported: false, runStarted: true })).toBe("working");
    expect(resolveHandoffStatus({ handoffStatus: "active", reported: false, runStarted: false })).toBe("pending approval");
  });
});
