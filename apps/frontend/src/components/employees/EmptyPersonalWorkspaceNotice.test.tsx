// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EmptyPersonalWorkspaceNotice } from "./EmptyPersonalWorkspaceNotice";

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
});

describe("empty personal workspace notice", () => {
  it("says the workspace is empty and where access comes from", () => {
    render(<EmptyPersonalWorkspaceNotice />);
    const notice = screen.getByRole("complementary", { name: "Empty personal workspace" });
    expect(notice.textContent).toContain("Your personal workspace has no employees.");
    expect(notice.textContent).toContain("Hire one here, or get access from the Team members view.");
  });

  it("dismisses for the tab session and stays dismissed on the next render", () => {
    const first = render(<EmptyPersonalWorkspaceNotice />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss notice" }));
    expect(screen.queryByRole("complementary", { name: "Empty personal workspace" })).toBeNull();
    expect(window.sessionStorage.getItem("shiba.emptyPersonalWorkspaceNotice")).toBe("1");
    first.unmount();
    render(<EmptyPersonalWorkspaceNotice />);
    expect(screen.queryByRole("complementary", { name: "Empty personal workspace" })).toBeNull();
  });
});
