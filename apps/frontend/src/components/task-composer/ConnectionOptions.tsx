import type { JSX } from "react";
import { Check } from "lucide-react";
import type { ComposerDraft } from "../../state/composer-draft";
import { menuCheckClass, menuRowClass, sectionLabelClass } from "./composer-ui";

export function ConnectionOptions({ connections, connectionId, onDraftChange }: {
  connections: readonly { id: string; label: string }[];
  connectionId: string;
  onDraftChange: (patch: Partial<ComposerDraft>) => void;
}): JSX.Element {
  return (
    <>
      <div className="mx-3 my-1 border-t border-(--border-1)" aria-hidden="true" />
      <p className={`px-3 pt-1.5 pb-0.5 ${sectionLabelClass}`}>Route via</p>
      <button
        type="button"
        aria-pressed={connectionId === ""}
        className={menuRowClass}
        onClick={() => onDraftChange({ connectionId: "" })}
      >
        <span className="flex-1">Auto route</span>
        {connectionId === "" ? (
          <Check aria-hidden="true" className={menuCheckClass} />
        ) : null}
      </button>
      {connections.map((connection) => (
        <button
          key={connection.id}
          type="button"
          aria-pressed={connection.id === connectionId}
          className={menuRowClass}
          onClick={() => onDraftChange({ connectionId: connection.id })}
        >
          <span className="flex-1 truncate">{connection.label}</span>
          {connection.id === connectionId ? (
            <Check aria-hidden="true" className={menuCheckClass} />
          ) : null}
        </button>
      ))}
    </>
  );
}
