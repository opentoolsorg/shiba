import type { JSX } from "react";

/** `bubble` marks the reader's own message, as in the employee chat. */
export function MessageBody({ body, editedAt, deletedAt, id, tabIndex, bubble }: { bubble?: boolean; body: string; editedAt?: number | null; deletedAt?: number | null; id?: string; tabIndex?: number }): JSX.Element {
  if (deletedAt) {
    return (
      <p id={id} tabIndex={tabIndex} className="text-sm italic leading-6 text-(--muted-foreground-2)" title={`Deleted ${new Date(deletedAt).toLocaleString()}`}>
        This message was deleted.
      </p>
    );
  }
  return (
    <p id={id} tabIndex={tabIndex} className={`max-w-full whitespace-pre-wrap wrap-anywhere text-sm leading-6 text-(--fg) ${bubble ? "rounded-2xl rounded-tr-md bg-(--primary-soft) px-3.5 py-1.5" : ""}`}>
      {body}
      {editedAt ? (
        <span className="ml-1.5 text-[12px] text-(--muted-foreground-2)" title={`Edited ${new Date(editedAt).toLocaleString()}`}>
          (edited)
        </span>
      ) : null}
    </p>
  );
}
