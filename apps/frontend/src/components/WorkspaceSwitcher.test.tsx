// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AppShell } from "../layouts/AppShell";
import { WorkspaceHeaderSwitcher } from "./WorkspaceSwitcher";

afterEach(cleanup);

it("never labels an unchecked organization bootstrap as Personal", () => {
  render(
    <AppShell
      workspaceMenu={{
        workspaces: [],
        selectedWorkspaceId: "",
        authorityReady: false,
        onSelect: vi.fn(),
        onCreate: vi.fn(),
      }}
    >
      <WorkspaceHeaderSwitcher scope="personal" />
    </AppShell>,
  );
  expect(screen.getByText("Checking workspace…")).toBeTruthy();
  expect(screen.queryByText("Personal workspace")).toBeNull();
  expect(screen.queryByRole("button", { name: /Switch workspace, current:/ })).toBeNull();
});
