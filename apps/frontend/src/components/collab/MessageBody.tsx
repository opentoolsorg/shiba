import type { JSX } from "react";

export function MessageBody({ body, editedAt, deletedAt, id, tabIndex }: { body: string; editedAt?: number | null; deletedAt?: number | null; id?: string; tabIndex?: number }): JSX.Element {
  if (deletedAt) {
    return (
      <p id={id} tabIndex={tabIndex} className="text-sm italic text-[var(--ink-2)]" title={`Deleted ${new Date(deletedAt).toLocaleString()}`}>
        This message was deleted.
      </p>
    );
  }
  return (
    <p id={id} tabIndex={tabIndex} className="whitespace-pre-wrap break-words text-sm">
      {body}
      {editedAt ? (
        <span className="ml-1.5 text-[12px] text-[var(--ink-2)]" title={`Edited ${new Date(editedAt).toLocaleString()}`}>
          (edited)
        </span>
      ) : null}
    </p>
  );
}
