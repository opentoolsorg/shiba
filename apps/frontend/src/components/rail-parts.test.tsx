// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AppNavRail } from "./AppNavRail";

vi.mock("./navigation-drawer", () => { throw new TypeError("Failed to fetch dynamically imported module"); });
afterEach(cleanup);

it("keeps the page when the drawer's code does not load, and offers a reload", async () => {
  render(<><p>The page</p><AppNavRail activeView="tasks" onNavigate={vi.fn()} variant="sheet" onClose={vi.fn()} /></>);
  expect((await screen.findByRole("alert")).textContent).toContain("The menu did not load.");
  expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
  expect(screen.getByText("The page")).toBeTruthy();
});
