// @vitest-environment happy-dom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { DataTable, type DataTableColumn } from "./DataTable";

afterEach(cleanup);

type Run = { id: string; name: string; cost: number };

const columns: DataTableColumn<Run>[] = [
  { key: "name", header: "Run", cell: (run) => run.name },
  { key: "cost", header: "Cost", cell: (run) => `$${run.cost.toFixed(2)}`, numeric: true },
];

test("names the table, scopes column headers and lines up numeric columns", () => {
  render(<DataTable caption="Recent runs" columns={columns} rows={[{ id: "r1", name: "Weekly report", cost: 1.5 }]} getRowKey={(run) => run.id} />);
  const table = screen.getByRole("table", { name: "Recent runs" });
  const headers = within(table).getAllByRole("columnheader");
  expect(headers.map((header) => header.getAttribute("scope"))).toEqual(["col", "col"]);
  expect(headers[1]?.className).toContain("tabular-nums");
  const cost = within(table).getByRole("cell", { name: "$1.50" });
  expect(cost.className).toContain("tabular-nums");
  expect(cost.className).toContain("text-right");
});

test("an aria-label names the table when there is no caption", () => {
  render(<DataTable aria-label="Usage by day" columns={columns} rows={[]} getRowKey={(run) => run.id} />);
  expect(screen.getByRole("table", { name: "Usage by day" })).toBeTruthy();
});

test("empty rows show one full-width message", () => {
  render(<DataTable aria-label="Runs" columns={columns} rows={[]} getRowKey={(run) => run.id} emptyMessage="No runs yet." />);
  const cell = screen.getByRole("cell", { name: "No runs yet." });
  expect(cell.getAttribute("colspan")).toBe("2");
});

test("loading marks the table busy and announces a status row instead of data", () => {
  render(<DataTable aria-label="Runs" columns={columns} rows={[{ id: "r1", name: "Weekly report", cost: 1 }]} getRowKey={(run) => run.id} loading />);
  expect(screen.getByRole("table", { name: "Runs" }).getAttribute("aria-busy")).toBe("true");
  expect(screen.getByRole("status").textContent).toBe("Loading…");
  expect(screen.queryByText("Weekly report")).toBeNull();
});
