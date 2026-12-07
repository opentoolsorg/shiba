// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { LibraryItem } from "@shiba/shared";
import { LibraryCard } from "./cards";

afterEach(cleanup);

const item: LibraryItem = {
  id: "file_1",
  type: "documents",
  title: "Quarterly brief.md",
  mime: "text/markdown",
  createdAt: 1,
  description: "",
  source: { kind: "knowledge-file", label: "Knowledge" },
};

it("pairs the selected checkmark with the accent background and its contrasting foreground", () => {
  const card = (selected: boolean) => <LibraryCard item={item} view="grid" selectMode selected={selected} onToggle={() => {}} />;
  const { rerender } = render(card(true));
  const button = screen.getByRole("button", { name: "Select Quarterly brief.md", pressed: true });
  expect(button.nextElementSibling?.classList.contains("bg-[var(--accent)]")).toBe(true);
  expect(button.nextElementSibling?.classList.contains("text-[var(--accent-contrast)]")).toBe(true);

  rerender(card(false));
  const deselected = screen.getByRole("button", { name: "Select Quarterly brief.md", pressed: false });
  expect(deselected.nextElementSibling?.classList.contains("text-[var(--accent-contrast)]")).toBe(false);
});
