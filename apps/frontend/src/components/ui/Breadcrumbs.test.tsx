// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Breadcrumbs } from "./ViewChrome";

afterEach(cleanup);

it("keeps parents at their own width and truncates only the current crumb", () => {
  render(<Breadcrumbs crumbs={["Personal", "Employees", "A very long employee name that cannot fit on a phone"]} />);
  const items = screen.getAllByRole("listitem");
  // Older ancestors leave the phone layout but stay readable to screen readers.
  expect(items[0]!.className).toContain("sr-only");
  expect(items[0]!.className).toContain("sm:not-sr-only");
  // The immediate parent never shrinks; the current page is the only flexible crumb.
  expect(items[1]!.className).toContain("shrink-0");
  expect(items[1]!.className).not.toContain("sr-only");
  expect(items[2]!.className).toContain("min-w-0");
  expect(screen.getByText("Personal")).toBeTruthy();
  expect(screen.getByText("A very long employee name that cannot fit on a phone").getAttribute("aria-current")).toBe("page");
});
