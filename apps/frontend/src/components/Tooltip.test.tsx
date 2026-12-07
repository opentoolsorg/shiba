// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { Tooltip } from "./Tooltip";

afterEach(() => {
  cleanup();
  delete (HTMLElement.prototype as Partial<HTMLElement>).showPopover;
});

test("shows the tooltip in the top layer so it paints above an open dialog", () => {
  // happy-dom has no popover API; record which elements the browser would lift.
  const shown: HTMLElement[] = [];
  HTMLElement.prototype.showPopover = function (this: HTMLElement) {
    shown.push(this);
  };

  render(
    <Tooltip content="Copy diff">
      <button type="button">Copy</button>
    </Tooltip>,
  );
  fireEvent.focus(screen.getByRole("button", { name: "Copy" }));

  const tooltip = screen.getByRole("tooltip");
  expect(tooltip.getAttribute("popover")).toBe("manual");
  expect(new Set(shown)).toEqual(new Set([tooltip]));
});
