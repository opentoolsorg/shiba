import type { ComputerDisplay } from "@shiba/shared";
import type { JSX } from "react";
import type { ComposerDraft } from "../../state/composer-draft";
import { inputClass } from "./composer-ui";

export function CloudComputerOptions({ idFor, computer, onComputerChange, computerDisplayOptions, computerDisplay, onDraftChange }: {
  idFor: (name: string) => string;
  computer: boolean;
  onComputerChange: (value: boolean) => void;
  computerDisplayOptions: readonly ComputerDisplay[];
  computerDisplay: ComputerDisplay;
  onDraftChange: (patch: Partial<ComposerDraft>) => void;
}): JSX.Element {
  return (
    <div className="flex min-h-11 flex-wrap items-center gap-2 self-start text-xs text-(--fg)">
      <label className="flex min-h-11 cursor-pointer items-center gap-2">
        <input
          type="checkbox"
          checked={computer}
          onChange={(event) => onComputerChange(event.target.checked)}
          aria-labelledby={idFor("cloud-computer-label")}
          aria-describedby={idFor("cloud-computer-hint")}
          className="size-4 shrink-0 accent-(--primary)"
        />
        <span>
          <span id={idFor("cloud-computer-label")} className="block font-medium">Cloud computer</span>
          <span id={idFor("cloud-computer-hint")} className="block text-(--muted-foreground-2)">
            Watch or take control of a temporary desktop after approval.
          </span>
        </span>
      </label>
      {computer && computerDisplayOptions.length > 0 ? (
        <label className="flex min-h-11 items-center gap-2 text-(--muted-foreground-1)">
          Display
          <select
            aria-label="Cloud computer display size"
            value={computerDisplay ?? computerDisplayOptions[1] ?? computerDisplayOptions[0]}
            onChange={(event) => onDraftChange({ computerDisplay: event.target.value as ComputerDisplay })}
            className={inputClass}
          >
            {computerDisplayOptions.map((display) => <option key={display} value={display}>{display.replace("x", "×")}</option>)}
          </select>
        </label>
      ) : null}
    </div>
  );
}
