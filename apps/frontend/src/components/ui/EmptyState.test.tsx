// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Inbox } from "lucide-react";
import type { JSX } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { EmptyState as SurfaceEmptyState } from "../surface";
import { EmptyState as PanelEmptyState } from "./ContextPanel";
import { EmptyState } from "./EmptyState";
import { ViewEmpty } from "./ViewChrome";

afterEach(cleanup);

function markup(node: JSX.Element): string {
  const { container, unmount } = render(node);
  const html = container.innerHTML;
  unmount();
  return html;
}

test("surface EmptyState renders the shared framed empty state", () => {
  const action = <button type="button">Add one</button>;
  expect(markup(<SurfaceEmptyState title="No agents" detail="Create one to start." action={action} />))
    .toBe(markup(<EmptyState title="No agents" description="Create one to start." action={action} framed />));
});

test("ContextPanel EmptyState renders the shared empty state filling its region", () => {
  const action = <button type="button">Connect</button>;
  expect(markup(<PanelEmptyState icon={Inbox} title="No sources" description="Connect a source." action={action} />))
    .toBe(markup(<EmptyState icon={Inbox} title="No sources" description="Connect a source." action={action} className="flex-1" />));
});

test("ViewEmpty renders the shared empty state with its sentence as the description", () => {
  render(<ViewEmpty action={<button type="button">New agent</button>}>No agents yet.</ViewEmpty>);
  expect(screen.getByText("No agents yet.").tagName).toBe("P");
  expect(screen.queryByRole("heading")).toBeNull();
  expect(screen.getByRole("button", { name: "New agent" })).toBeTruthy();
});

test("filtered variant offers a clear-filters action and keeps a secondary action beside it", () => {
  const onClearFilters = vi.fn();
  render(
    <EmptyState
      variant="filtered"
      title="No matches"
      description="Nothing matches these filters."
      onClearFilters={onClearFilters}
      secondaryAction={<a href="/docs">Read the filter guide</a>}
      headingLevel={2}
    />,
  );
  expect(screen.getByRole("heading", { level: 2, name: "No matches" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(onClearFilters).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("link", { name: "Read the filter guide" })).toBeTruthy();
});

test("an explicit primary action replaces the default clear-filters button", () => {
  render(<EmptyState variant="filtered" title="No matches" onClearFilters={() => {}} action={<button type="button">Reset view</button>} />);
  expect(screen.getByRole("button", { name: "Reset view" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
});
