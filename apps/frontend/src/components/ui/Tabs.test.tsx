// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { Tabs, TabsList, TabsPanel, TabsTab } from "./Tabs";

afterEach(cleanup);

test("arrow keys move selection, Home and End jump, and the panel follows", async () => {
  render(
    <Tabs defaultValue="one">
      <TabsList aria-label="Example sections">
        <TabsTab value="one">One</TabsTab>
        <TabsTab value="two">Two</TabsTab>
        <TabsTab value="three">Three</TabsTab>
      </TabsList>
      <TabsPanel value="one">First panel</TabsPanel>
      <TabsPanel value="two">Second panel</TabsPanel>
      <TabsPanel value="three">Third panel</TabsPanel>
    </Tabs>,
  );
  const one = screen.getByRole("tab", { name: "One" });
  one.focus();
  fireEvent.keyDown(one, { key: "ArrowRight" });
  await waitFor(() => expect(screen.getByRole("tab", { name: "Two" }).getAttribute("aria-selected")).toBe("true"));
  expect(screen.getByText("Second panel")).toBeTruthy();
  fireEvent.keyDown(document.activeElement ?? screen.getByRole("tab", { name: "Two" }), { key: "End" });
  await waitFor(() => expect(screen.getByRole("tab", { name: "Three" }).getAttribute("aria-selected")).toBe("true"));
  expect(screen.getByText("Third panel")).toBeTruthy();
  fireEvent.keyDown(document.activeElement ?? screen.getByRole("tab", { name: "Three" }), { key: "Home" });
  await waitFor(() => expect(screen.getByRole("tab", { name: "One" }).getAttribute("aria-selected")).toBe("true"));
  expect(screen.getByText("First panel")).toBeTruthy();
});
