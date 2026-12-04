// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "./Menu";

afterEach(cleanup);

describe("Menu", () => {
  it("moves focus into the menu, arrows between items, and Escape returns focus", async () => {
    const first = vi.fn();
    render(
      <Menu>
        <MenuTrigger>Actions</MenuTrigger>
        <MenuContent aria-label="Actions">
          <MenuItem value="rename" onSelect={first}>Rename</MenuItem>
          <MenuItem value="duplicate">Duplicate</MenuItem>
        </MenuContent>
      </Menu>,
    );
    const trigger = screen.getByRole("button", { name: "Actions" });
    trigger.focus();
    fireEvent.click(trigger);
    const menu = await screen.findByRole("menu", { name: "Actions" });
    const rename = screen.getByRole("menuitem", { name: "Rename" });
    const duplicate = screen.getByRole("menuitem", { name: "Duplicate" });
    expect(menu.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(rename);
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(duplicate);
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(document.activeElement).toBe(rename);
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "Actions" })).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(first).not.toHaveBeenCalled();
  });
});
