// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { injectTailwindUtilities, pointerClick, removeInjectedStyles } from "./pointer-test-utils";
import { Menu, MenuCheckboxItem, MenuContent, MenuGroup, MenuGroupLabel, MenuItem, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "./Menu";

afterEach(() => { cleanup(); removeInjectedStyles(); });

const press = async (key: string) => {
  await act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key }); });
};

function Example({ onRename, onDuplicate, onWeb, onCreate }: { onRename: () => void; onDuplicate: () => void; onWeb: (on: boolean) => void; onCreate: (value: string) => void }) {
  return (
    <Menu>
      <MenuTrigger>Actions</MenuTrigger>
      <MenuContent>
        <MenuItem value="rename" onSelect={onRename}>Rename</MenuItem>
        <MenuItem value="duplicate" onSelect={onDuplicate}>Duplicate</MenuItem>
        <MenuGroup>
          <MenuGroupLabel>Tools</MenuGroupLabel>
          <MenuCheckboxItem value="web" checked={false} onCheckedChange={onWeb}>Web</MenuCheckboxItem>
        </MenuGroup>
        <MenuGroup>
          <MenuGroupLabel>Create</MenuGroupLabel>
          <MenuRadioGroup value="image" onValueChange={onCreate}>
            <MenuRadioItem value="image">Image</MenuRadioItem>
            <MenuRadioItem value="video">Video</MenuRadioItem>
          </MenuRadioGroup>
        </MenuGroup>
      </MenuContent>
    </Menu>
  );
}

const renderExample = () => {
  const handlers = { onRename: vi.fn(), onDuplicate: vi.fn(), onWeb: vi.fn(), onCreate: vi.fn() };
  render(<Example {...handlers} />);
  const trigger = screen.getByRole("button", { name: "Actions" });
  trigger.focus();
  return { trigger, ...handlers };
};

describe("Menu", () => {
  it("opens with ArrowDown, moves with the arrows and selects with Enter, closing back onto the trigger", async () => {
    const { trigger, onRename, onDuplicate } = renderExample();
    await press("ArrowDown");
    expect(screen.getByRole("menu")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Rename" }));
    await press("ArrowDown");
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Duplicate" }));
    await press("Enter");
    expect(onDuplicate).toHaveBeenCalledOnce();
    expect(onRename).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("closes on Escape and returns focus to the trigger", async () => {
    const { trigger } = renderExample();
    await press("ArrowDown");
    await press("Escape");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("keeps the menu open for a checkbox and exposes the radio choice as checked", async () => {
    const { onWeb, onCreate } = renderExample();
    await press("ArrowDown");
    const web = screen.getByRole("menuitemcheckbox", { name: "Web" });
    await act(async () => { web.focus(); });
    await press("Enter");
    expect(onWeb).toHaveBeenCalledWith(true, expect.anything());
    expect(screen.getByRole("menu")).toBeTruthy();
    expect(screen.getByRole("menuitemradio", { name: "Image" }).getAttribute("aria-checked")).toBe("true");
    await act(async () => { screen.getByRole("menuitemradio", { name: "Video" }).focus(); });
    await press("Enter");
    expect(onCreate).toHaveBeenCalledWith("video", expect.anything());
  });

  it("selects with a real pointer sequence even when an ancestor disables pointer events", async () => {
    const onSelect = vi.fn();
    render(
      <div className="pointer-events-none">
        <Menu>
          <MenuTrigger className="pointer-events-auto">Actions</MenuTrigger>
          <MenuContent>
            <MenuItem value="copy" onSelect={onSelect}>Copy</MenuItem>
          </MenuContent>
        </Menu>
      </div>,
    );
    await act(async () => { pointerClick(screen.getByRole("button", { name: "Actions" })); });
    const menu = screen.getByRole("menu");
    await injectTailwindUtilities(document.body.innerHTML);
    expect(getComputedStyle(menu).pointerEvents).toBe("auto");
    await act(async () => { pointerClick(screen.getByRole("menuitem", { name: "Copy" })); });
    expect(onSelect).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
