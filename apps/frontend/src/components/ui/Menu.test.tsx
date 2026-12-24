// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { injectTailwindUtilities, pointerClick, removeInjectedStyles } from "./pointer-test-utils";
import { Menu, MenuCheckboxItem, MenuContent, MenuGroup, MenuGroupLabel, MenuItem, MenuRadioGroup, MenuRadioItem, MenuTrigger, RowMenu } from "./Menu";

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

describe("RowMenu", () => {
  const items = (onSelect: () => void) => () => <MenuContent aria-label="Row menu"><MenuItem value="move" onSelect={onSelect}>Move</MenuItem></MenuContent>;

  it.each(["press", "ArrowDown"])("starts at the first %s, then gives the focus back to its button", async (way) => {
    const onSelect = vi.fn(), onRow = vi.fn();
    render(
      // biome-ignore lint/a11y/noStaticElementInteractions: The row only counts what reaches it.
      // biome-ignore lint/a11y/useKeyWithClickEvents: The row only counts what reaches it.
      <div onClick={onRow}><RowMenu trigger={{ "aria-label": "Move Plan.md", onClick: (event) => event.stopPropagation(), children: "…" }}>{items(onSelect)}</RowMenu></div>,
    );
    const button = () => screen.getByRole("button", { name: "Move Plan.md" });
    expect(button().getAttribute("aria-haspopup")).toBe("menu");
    button().focus();
    if (way === "press") await act(async () => { pointerClick(button()); });
    else await press(way);
    expect(document.activeElement?.closest("[role=menu]")).toBe(screen.getByRole("menu"));
    expect(onRow).not.toHaveBeenCalled();
    await act(async () => { pointerClick(screen.getByRole("menuitem", { name: "Move" })); });
    expect(onSelect).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(button());
    await act(async () => { pointerClick(button()); });
    expect(screen.getByRole("menu")).toBeTruthy();
  });

  it("takes its open state from outside, as a message with a long press does", async () => {
    const seen: boolean[] = [];
    function Message() {
      const [open, setOpen] = useState(false);
      return <>
        <button type="button" onClick={() => setOpen(true)}>Long press</button>
        <RowMenu open={open} onOpenChange={(next) => { seen.push(next); setOpen(next); }} trigger={{ children: "More" }}>{items(() => {})}</RowMenu>
      </>;
    }
    render(<Message />);
    fireEvent.click(screen.getByRole("button", { name: "Long press" }));
    expect(screen.getByRole("menu")).toBeTruthy();
    await press("Escape");
    expect(screen.queryByRole("menu")).toBeNull();
    cleanup();
    render(<Message />);
    await act(async () => { pointerClick(screen.getByRole("button", { name: "More" })); });
    expect(document.activeElement?.closest("[role=menu]")).toBe(screen.getByRole("menu"));
    expect(seen).toEqual([false, true]);
  });

  it("does not open when it is disabled", async () => {
    render(<RowMenu trigger={{ disabled: true, children: "More" }}>{items(() => {})}</RowMenu>);
    await act(async () => { pointerClick(screen.getByRole("button", { name: "More" })); });
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
