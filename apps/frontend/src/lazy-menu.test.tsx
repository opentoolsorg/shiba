// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "./components/ui/Menu";
import { lazyMenu, type MenuTriggerParts } from "./lazy-menu";

afterEach(cleanup);

describe("a menu whose code arrives after the first paint", () => {
  function ActionsMenu({ trigger, triggerRef, onPick }: MenuTriggerParts & { onPick: () => void }) {
    return <Menu><MenuTrigger {...trigger} ref={triggerRef} /><MenuContent><MenuItem value="edit" onSelect={onPick}>Edit</MenuItem></MenuContent></Menu>;
  }
  /** Holds the menu's code back until the test lets it arrive. */
  function open() {
    let arrive!: () => void;
    let fail!: () => void;
    const load = vi.fn(() => new Promise<{ default: typeof ActionsMenu }>((resolve, reject) => {
      arrive = () => resolve({ default: ActionsMenu });
      fail = () => reject(new Error("offline"));
    }));
    const Actions = lazyMenu(load);
    const onPick = vi.fn();
    render(<Actions trigger={{ children: "Actions" }} onPick={onPick} />);
    return { load, onPick, arrive: () => act(async () => arrive()), fail: () => act(async () => fail()) };
  }
  const trigger = () => screen.getByRole("button", { name: "Actions" });

  it.each([
    ["a click", () => fireEvent.click(trigger())],
    ["the first half of a mouse click", () => fireEvent.pointerDown(trigger(), { button: 0, pointerType: "mouse" })],
    ["an arrow key", () => fireEvent.keyDown(trigger(), { key: "ArrowDown" })],
  ])("keeps %s that comes before the code, and opens the menu", async (_name, press) => {
    const { onPick, arrive } = open();
    expect(trigger().getAttribute("aria-haspopup")).toBe("menu");
    press();
    expect(screen.queryByRole("menu")).toBeNull();
    await arrive();
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    expect(onPick).toHaveBeenCalledOnce();
  });

  it("keeps the keyboard focus, and stays closed when nobody pressed", async () => {
    const { arrive } = open();
    trigger().focus();
    const standIn = trigger();
    await arrive();
    expect(trigger()).not.toBe(standIn);
    expect(document.activeElement).toBe(trigger());
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
  });

  it("does not open, or take the focus, when the person went on to another field before the code came", async () => {
    render(<input aria-label="Message" />);
    const { arrive } = open();
    trigger().focus();
    fireEvent.click(trigger());
    screen.getByRole("textbox", { name: "Message" }).focus();
    await arrive();
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Message" }));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("asks for the code again when the first load failed", async () => {
    const { load, arrive, fail } = open();
    fireEvent.click(trigger());
    await fail();
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(trigger());
    expect(load).toHaveBeenCalledTimes(2);
    await arrive();
    expect(await screen.findByRole("menuitem", { name: "Edit" })).toBeTruthy();
  });
});
