// @vitest-environment happy-dom
import { createRef } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppNavView } from "../app-navigation";
import { PhoneTabBar } from "./PhoneTabBar";

const media = (matches: boolean) => vi.stubGlobal("matchMedia", () => ({ matches, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
beforeEach(() => media(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function show(activeView: AppNavView, teamSelected = true) {
  const onNavigate = vi.fn(), onOpenMore = vi.fn();
  render(
    <PhoneTabBar activeView={activeView} teamSelected={teamSelected} needsYouCount={3} moreOpen={false} moreRef={createRef()} onNavigate={onNavigate} onOpenMore={onOpenMore} />,
  );
  return { onNavigate, onOpenMore, tabs: within(screen.getByRole("navigation", { name: "Main pages" })).getAllByRole("button") };
}
const current = (tabs: HTMLElement[]) => tabs.filter((tab) => tab.hasAttribute("aria-current")).map((tab) => tab.lastElementChild?.textContent);

it("holds the first pages for a team, reads the count and opens More", () => {
  const { tabs, onNavigate, onOpenMore } = show("home");
  expect(tabs.map((tab) => tab.textContent)).toEqual(["Home", "3Needs you, 3 waiting", "Chats", "Work", "More"]);
  expect(current(tabs)).toEqual(["Home"]);
  fireEvent.click(screen.getByRole("button", { name: /^Needs you ?, 3 waiting$/ }));
  expect(onNavigate).toHaveBeenCalledWith("operations");
  fireEvent.click(screen.getByRole("button", { name: "More" }));
  expect(onOpenMore).toHaveBeenCalledOnce();
});

it("starts with Chats for a person, who has no Home", () => {
  const { tabs } = show("threads", false);
  expect(tabs.map((tab) => tab.lastElementChild?.textContent)).toEqual(["Chats", ", 3 waiting", "Work", "More"]);
  expect(current(tabs)).toEqual(["Chats"]);
});

it("marks More on a page that is not in the bar", () => {
  expect(current(show("skills").tabs)).toEqual(["More"]);
});

it("is not drawn beside the computer menu", () => {
  media(false);
  render(<PhoneTabBar activeView="home" teamSelected needsYouCount={0} moreOpen={false} moreRef={createRef()} onNavigate={vi.fn()} onOpenMore={vi.fn()} />);
  expect(screen.queryByRole("navigation", { name: "Main pages" })).toBeNull();
});

it("goes away while the on-screen keyboard is open", () => {
  const viewport = Object.assign(new EventTarget(), { width: 390, height: 844, scale: 1 });
  vi.stubGlobal("visualViewport", viewport);
  render(<textarea aria-label="Message" />);
  show("threads");
  const resize = (height: number) => act(() => {
    viewport.height = height;
    viewport.dispatchEvent(new Event("resize"));
  });
  resize(780); // The browser's own bars, not a keyboard.
  expect(screen.queryByRole("navigation", { name: "Main pages" })).toBeTruthy();
  screen.getByRole("textbox", { name: "Message" }).focus();
  resize(480);
  expect(screen.queryByRole("navigation", { name: "Main pages" })).toBeNull();
  resize(844);
  expect(screen.queryByRole("navigation", { name: "Main pages" })).toBeTruthy();
});
