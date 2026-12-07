import type { JSX, ReactNode } from "react";

export type DataTableColumn<Row> = {
  key: string;
  header: ReactNode;
  cell: (row: Row) => ReactNode;
  /** Right-aligns the column and uses tabular numbers so digits line up. */
  numeric?: boolean;
  className?: string;
};

type Naming = { caption: string; "aria-label"?: never } | { caption?: never; "aria-label": string };

/**
 * A simple accessible table: column headers use `scope="col"`, it is named by a visible
 * `caption` or an `aria-label`, and loading or empty states render as a single full-width row.
 *
 * The header is sticky against the nearest scroller (normally the `PageShell` body). Set
 * `horizontalScroll` for wide tables on narrow screens; the wrapper then becomes the scroller,
 * so the header only sticks if the wrapper is also height-bound through `className`.
 */
export function DataTable<Row>({
  columns,
  rows,
  getRowKey,
  loading = false,
  loadingLabel = "Loading…",
  emptyMessage = "Nothing to show yet.",
  horizontalScroll = false,
  className = "",
  ...naming
}: {
  columns: readonly DataTableColumn<Row>[];
  rows: readonly Row[];
  getRowKey: (row: Row) => string;
  loading?: boolean;
  loadingLabel?: string;
  emptyMessage?: ReactNode;
  horizontalScroll?: boolean;
  className?: string;
} & Naming): JSX.Element {
  const align = (column: DataTableColumn<Row>) => (column.numeric ? "text-right tabular-nums" : "text-left");
  let body: ReactNode;
  if (loading) {
    body = (
      <tr>
        <td colSpan={columns.length} className="px-3 py-6 text-center text-[13px] text-[var(--muted-foreground-2)]">
          <span role="status">{loadingLabel}</span>
        </td>
      </tr>
    );
  } else if (rows.length === 0) {
    body = (
      <tr>
        <td colSpan={columns.length} className="px-3 py-6 text-center text-[13px] text-[var(--muted-foreground-2)]">{emptyMessage}</td>
      </tr>
    );
  } else {
    body = rows.map((row) => (
      <tr key={getRowKey(row)} className="border-b border-[var(--border-1)] last:border-b-0">
        {columns.map((column) => (
          <td key={column.key} className={`px-3 py-2.5 align-middle ${align(column)} ${column.className ?? ""}`.trim()}>{column.cell(row)}</td>
        ))}
      </tr>
    ));
  }
  return (
    <div className={`min-w-0 rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)] ${horizontalScroll ? "overflow-auto" : ""} ${className}`.replace(/\s+/g, " ").trim()}>
      <table aria-label={naming["aria-label"]} aria-busy={loading || undefined} className="w-full border-separate border-spacing-0 text-[13px] text-[var(--fg)]">
        {naming.caption ? <caption className="px-3 pb-1 pt-3 text-left text-[13px] font-semibold text-[var(--fg)]">{naming.caption}</caption> : null}
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} scope="col" className={`sticky top-0 z-10 border-b border-[var(--border-1)] bg-[var(--card)] px-3 py-2 text-[12px] first:rounded-tl-[var(--radius-card)] last:rounded-tr-[var(--radius-card)] font-medium text-[var(--muted-foreground-2)] ${align(column)}`}>
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{body}</tbody>
      </table>
    </div>
  );
}
