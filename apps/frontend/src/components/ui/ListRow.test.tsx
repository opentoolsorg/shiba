// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ListGroup, ListRow } from "./ListRow";

afterEach(cleanup);

test("renders every slot in a labelled list", () => {
  render(
    <ListGroup aria-label="Agents">
      <ListRow media={<span>AV</span>} title="Researcher" description="Finds sources" meta="3 runs" />
    </ListGroup>,
  );
  const item = within(screen.getByRole("list", { name: "Agents" })).getByRole("listitem");
  for (const text of ["AV", "Researcher", "Finds sources", "3 runs"]) expect(within(item).getByText(text)).toBeTruthy();
  expect(within(item).queryByRole("button")).toBeNull();
  expect(within(item).queryByRole("link")).toBeNull();
});

test("onClick makes the row a button and keeps actions as separate controls", () => {
  const onOpen = vi.fn();
  const onArchive = vi.fn();
  render(
    <ListGroup aria-label="Agents">
      <ListRow title="Researcher" onClick={onOpen} selected actions={<button type="button" aria-label="Archive Researcher" onClick={onArchive}>x</button>} />
    </ListGroup>,
  );
  const row = screen.getByRole("button", { name: "Researcher" });
  expect(row.getAttribute("aria-current")).toBe("true");
  expect(row.contains(screen.getByRole("button", { name: "Archive Researcher" }))).toBe(false);
  fireEvent.click(row);
  fireEvent.click(screen.getByRole("button", { name: "Archive Researcher" }));
  expect(onOpen).toHaveBeenCalledTimes(1);
  expect(onArchive).toHaveBeenCalledTimes(1);
});

test("href makes the row a link, and a disabled row is a disabled button", () => {
  render(
    <ListGroup aria-label="Runs">
      <ListRow title="Weekly report" href="/app/runs/r1" />
      <ListRow title="Archived" href="/app/runs/r2" disabled />
    </ListGroup>,
  );
  expect(screen.getByRole("link", { name: "Weekly report" }).getAttribute("href")).toBe("/app/runs/r1");
  expect((screen.getByRole("button", { name: "Archived" }) as HTMLButtonElement).disabled).toBe(true);
});
