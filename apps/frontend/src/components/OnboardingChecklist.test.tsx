// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHECKLIST_ITEMS, enableChecklist, markChecklistDone, orderChecklistItems, readChecklist } from "../onboarding-checklist";
import { OnboardingChecklist } from "./OnboardingChecklist";

afterEach(cleanup);
beforeEach(() => window.localStorage.clear());

const open = () => fireEvent.click(screen.getByRole("button", { name: /Get started, \d+ of 7 done/ }));

describe("OnboardingChecklist", () => {
  it("stays hidden until setup is finished or skipped", () => {
    render(<OnboardingChecklist scope="acct" derivedDone={[]} onOpenItem={() => {}} />);
    expect(screen.queryByRole("button", { name: /Get started/ })).toBeNull();
  });

  it("shows the one-time tooltip once enabled and records it on Got it", () => {
    enableChecklist("acct", false);
    render(<OnboardingChecklist scope="acct" derivedDone={[]} onOpenItem={() => {}} />);
    expect(screen.getByText("Your setup checklist lives here")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    expect(readChecklist("acct").tooltipSeen).toBe(true);
    cleanup();
    render(<OnboardingChecklist scope="acct" derivedDone={[]} onOpenItem={() => {}} />);
    expect(screen.queryByText("Your setup checklist lives here")).toBeNull();
  });

  it("counts derived completion without a click and never completes on click alone", () => {
    enableChecklist("acct", true);
    const onOpenItem = vi.fn();
    render(<OnboardingChecklist scope="acct" derivedDone={["provider"]} onOpenItem={onOpenItem} />);
    expect(screen.getByRole("button", { name: "Get started, 2 of 7 done" })).toBeTruthy();
    open();
    fireEvent.click(screen.getByRole("button", { name: /Connect Slack/ }));
    expect(onOpenItem).toHaveBeenCalledWith("slack");
    // Navigating to a surface is not completing the step; done stays invite/click-free.
    expect(readChecklist("acct").done).toEqual(["first-task"]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("strikes through done items and never re-asks for them", () => {
    enableChecklist("acct", false);
    render(<OnboardingChecklist scope="acct" derivedDone={["provider"]} onOpenItem={() => {}} />);
    open();
    const provider = screen.getByRole("button", { name: /Connect a provider/ });
    expect(provider.querySelector(".line-through")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Connect Slack/ }).querySelector(".line-through")).toBeNull();
  });

  it("hides forever once dismissed", () => {
    enableChecklist("acct", false);
    render(<OnboardingChecklist scope="acct" derivedDone={[]} onOpenItem={() => {}} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Hide checklist" }));
    expect(readChecklist("acct").dismissed).toBe(true);
    expect(screen.queryByRole("button", { name: /Get started/ })).toBeNull();
  });

  it("hides when derived state completes every remaining item", () => {
    enableChecklist("acct", false);
    render(<OnboardingChecklist scope="acct" derivedDone={CHECKLIST_ITEMS.map((item) => item.id)} onOpenItem={() => {}} />);
    expect(screen.queryByRole("button", { name: /Get started/ })).toBeNull();
  });

  it("leads with inviting a teammate when the supplied order puts it first", () => {
    enableChecklist("acct", false);
    render(<OnboardingChecklist scope="acct" derivedDone={[]} onOpenItem={() => {}} items={orderChecklistItems(true)} />);
    open();
    const entries = screen.getByRole("dialog").querySelectorAll("li button");
    expect(entries[0]?.textContent).toBe("Invite a teammate");
    expect(orderChecklistItems(false)[0]?.id).toBe("first-task");
  });

  it("never completes the first task item by clicking it, only by a prepared draft", () => {
    enableChecklist("acct", false);
    const onOpenItem = vi.fn();
    render(<OnboardingChecklist scope="acct" derivedDone={[]} onOpenItem={onOpenItem} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: /Prepare your first task/ }));
    expect(onOpenItem).toHaveBeenCalledWith("first-task");
    expect(readChecklist("acct").done).toEqual([]);
  });

  it("never completes the desktop item by clicking it, only by derived paired state", () => {
    enableChecklist("acct", false);
    const onOpenItem = vi.fn();
    render(<OnboardingChecklist scope="acct" derivedDone={[]} onOpenItem={onOpenItem} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: /Connect a computer/ }));
    expect(onOpenItem).toHaveBeenCalledWith("desktop");
    expect(readChecklist("acct").done).toEqual([]);
  });

  it("never completes the invite item by clicking it, only by a created invitation", () => {
    enableChecklist("acct", false);
    const onOpenItem = vi.fn();
    render(<OnboardingChecklist scope="acct" derivedDone={[]} onOpenItem={onOpenItem} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: /Invite a teammate/ }));
    expect(onOpenItem).toHaveBeenCalledWith("invite");
    expect(readChecklist("acct").done).toEqual([]);
    markChecklistDone("acct", "invite");
    expect(readChecklist("acct").done).toEqual(["invite"]);
  });

});
