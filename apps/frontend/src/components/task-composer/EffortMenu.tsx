import type { ReasoningEffort } from "@shiba/shared";
import type { JSX } from "react";
import { Gauge } from "lucide-react";
import type { ComposerDraft } from "../../state/composer-draft";
import { Tooltip } from "../Tooltip";
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/Menu";
import { chevron, pillClass, pillLabelClass, sdkRowClass } from "./composer-ui";
import { formatEffort } from "./pill-labels";

export function EffortMenu({ id, supportedEfforts, selectedEffort, open, onOpenChange, onDraftChange }: {
  id: string;
  supportedEfforts: readonly ReasoningEffort[];
  selectedEffort: ComposerDraft["reasoningEffort"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDraftChange: (patch: Partial<ComposerDraft>) => void;
}): JSX.Element {
  return (
    <Menu open={open} onOpenChange={onOpenChange}>
      <Tooltip
        content={
          selectedEffort
            ? `Reasoning effort: ${formatEffort(selectedEffort)}`
            : "Reasoning effort — default"
        }
        side="top"
      >
        <MenuTrigger
          id={id}
          aria-label={`Reasoning effort: ${selectedEffort || "default"}`}
          className={`${pillClass} border border-(--border-1) bg-(--card) hover:bg-(--secondary) text-(--fg)`}
        >
          <Gauge aria-hidden="true" className="size-3.5 text-(--icon-muted) shrink-0" />
          <span className={pillLabelClass}>
            {selectedEffort ? formatEffort(selectedEffort) : "Effort"}
          </span>
          {chevron}
        </MenuTrigger>
      </Tooltip>
      <MenuContent side="top" align="start" className="w-44">
        <MenuRadioGroup value={selectedEffort} onValueChange={(level) => onDraftChange({ reasoningEffort: supportedEfforts.find((option) => option === level) ?? "" })}>
          <MenuRadioItem value="" closeOnSelect className={sdkRowClass}>
            <span className="flex-1 truncate text-left">Default</span>
          </MenuRadioItem>
          {supportedEfforts.map((level) => (
            <MenuRadioItem key={level} value={level} closeOnSelect className={sdkRowClass}>
              <span className="flex-1 truncate text-left">{formatEffort(level)}</span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}
