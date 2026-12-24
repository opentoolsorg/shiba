import type { JSX } from "react";
import { Trash2 } from "lucide-react";
import type { ComposerDraft } from "../../state/composer-draft";
import { inputClass, sectionLabelClass } from "./composer-ui";
import { Popover } from "./Popover";
import type { useEnvVarEditor } from "./useEnvVarEditor";

/** The caller owns `editor`: this popover unmounts with the form, and a half-typed variable must stay. */
export function EnvVarsPopover({ envVars, editor, open, onClose, titleId, returnFocusId }: {
  envVars: ComposerDraft["envVars"];
  editor: ReturnType<typeof useEnvVarEditor>;
  open: boolean;
  onClose: () => void;
  titleId: string;
  returnFocusId: string;
}): JSX.Element {
  const { draftName, setDraftName, draftValue, setDraftValue, handleAddEnvVar, handleUpdateEnvVar, handleRemoveEnvVar } = editor;
  return (
    <Popover
      kind="env"
      open={open}
      onClose={onClose}
      labelledBy={titleId}
      returnFocusId={returnFocusId}
      className="left-0 w-80 sm:w-96"
    >
      <div className="p-3 flex flex-col gap-2.5 max-h-80 overflow-y-auto">
        <div className="flex items-center justify-between">
          <span id={titleId} className={sectionLabelClass}>
            Environment variables
          </span>
          <span className="text-[12px] text-(--muted-foreground-2) font-mono">
            Cloud only
          </span>
        </div>
        {envVars.length > 0 ? (
          <div className="flex flex-col gap-2">
            {envVars.map((row, idx) => (
              // Positional key: a name-derived key remounts the row and drops focus on every keystroke.
              // biome-ignore lint/suspicious/noArrayIndexKey: rows are controlled and positional
              <div key={idx} className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={row.name}
                  onChange={(e) => handleUpdateEnvVar(idx, "name", e.target.value)}
                  aria-label="Environment variable name"
                  placeholder="NAME"
                  className={`${inputClass} font-mono w-28 sm:w-32`}
                />
                <input
                  type="password"
                  autoComplete="off"
                  value={row.value}
                  onChange={(e) => handleUpdateEnvVar(idx, "value", e.target.value)}
                  aria-label={`Value for ${row.name || "variable"}`}
                  placeholder="value"
                  className={`${inputClass} flex-1`}
                />
                <button
                  type="button"
                  aria-label={`Remove ${row.name || "variable"}`}
                  onClick={() => handleRemoveEnvVar(idx)}
                  className="p-1.5 text-(--muted-foreground-2) hover:text-(--destructive) hover:bg-(--secondary) rounded-button transition-colors cursor-pointer shrink-0"
                >
                  <Trash2 aria-hidden="true" className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        ) : null}

        <div className="flex items-center gap-1.5 pt-0.5">
          <input
            type="text"
            value={draftName}
            aria-label="New environment variable name"
            onChange={(e) => setDraftName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleAddEnvVar();
              }
            }}
            placeholder="NAME"
            className={`${inputClass} font-mono w-28 sm:w-32`}
          />
          <input
            type="password"
            autoComplete="off"
            value={draftValue}
            aria-label="New environment variable value"
            onChange={(e) => setDraftValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleAddEnvVar();
              }
            }}
            placeholder="value"
            className={`${inputClass} flex-1`}
          />
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={handleAddEnvVar}
            className="text-xs font-medium px-2.5 py-1.5 bg-(--primary) text-(--primary-text) rounded-button hover:opacity-90 transition-opacity cursor-pointer"
          >
            Add variable
          </button>
        </div>
      </div>
    </Popover>
  );
}
