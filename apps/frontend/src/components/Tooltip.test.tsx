// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { Tooltip } from "./Tooltip";
import { WorkDetailModal } from "./WorkDetailModal";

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

test("Escape dismisses a tooltip before the work inspector", () => {
  const onClose = vi.fn();
  render(
    <WorkDetailModal label="Task inspector" onClose={onClose}>
      <Tooltip content="Copy diff">
        <button type="button">Copy</button>
      </Tooltip>
    </WorkDetailModal>,
  );

  const copy = screen.getByRole("button", { name: "Copy" });
  fireEvent.focus(copy);
  expect(screen.getByRole("tooltip")).toBeTruthy();

  fireEvent.keyDown(copy, { key: "Escape" });
  expect(screen.queryByRole("tooltip")).toBeNull();
  expect(screen.getByRole("dialog", { name: "Task inspector" })).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();

  fireEvent.keyDown(copy, { key: "Escape" });
  expect(onClose).toHaveBeenCalledTimes(1);
});
