import type { JSX } from "react";

/** Lines with a number, a link or a quote that the model added. A person decides if they are true. */
export function LinesToCheck({ lines }: { lines: readonly string[] }): JSX.Element | null {
  if (!lines.length) return null;
  return <div className="rounded-(--radius-card) border border-(--border-2) bg-(--panel) p-3 text-xs text-(--fg)">
    <p className="font-medium">Check these lines. They have a number, a link or a quote that you did not write.</p>
    <ul className="mt-2 flex list-disc flex-col gap-1 pl-4">{lines.map((line, index) => <li key={index} className="wrap-break-word">{line}</li>)}</ul>
  </div>;
}
