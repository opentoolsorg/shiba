import type { JSX } from "react";
import { FileText, FolderGit2, Lock } from "lucide-react";
import type { ComposerDraft } from "../../state/composer-draft";
import { Tooltip } from "../Tooltip";
import { Menu, MenuContent, MenuItem, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/Menu";
import { chevron, inputClass, menuIconClass, pillClass, pillLabelClass, sdkRowClass } from "./composer-ui";

export function WorkTargetSelect({ appToolsWork, executionTargetKind, disabled, onDraftChange }: {
  appToolsWork: boolean;
  executionTargetKind: ComposerDraft["executionTargetKind"];
  disabled: boolean;
  onDraftChange: (patch: Partial<ComposerDraft>) => void;
}): JSX.Element {
  return (
    <label className="flex items-center gap-2 text-xs text-(--muted-foreground-2)">
      Work target
      <select aria-label="Work target" value={appToolsWork ? "app-tools" : executionTargetKind}
        disabled={disabled}
        onChange={(event) => {
          const value = event.target.value;
          onDraftChange(value === "artifact-workspace" || value === "repository"
            ? { appToolsWork: false, executionTargetKind: value }
            : { appToolsWork: value === "app-tools" });
        }} className={inputClass}>
        <option value="repository">Repository task</option>
        <option value="artifact-workspace">Artifact workspace</option>
        <option value="app-tools">Employee tools and supplied context</option>
      </select>
    </label>
  );
}

export function WorkTargetMenu({ id, executionTargetKind, open, onOpenChange, onDraftChange }: {
  id: string;
  executionTargetKind: ComposerDraft["executionTargetKind"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDraftChange: (patch: Partial<ComposerDraft>) => void;
}): JSX.Element {
  return (
    <Menu open={open} onOpenChange={onOpenChange}>
      <Tooltip content="Choose where this task produces its work" side="top">
        <MenuTrigger
          id={id}
          aria-label={`Work in: ${executionTargetKind === "repository" ? "Repository" : "Artifact workspace"}`}
          className={`${pillClass} bg-(--secondary) hover:bg-(--secondary-hover) font-sans text-(--fg)`}
        >
          {executionTargetKind === "repository" ? <FolderGit2 aria-hidden="true" className="size-3.5 shrink-0 text-(--icon-muted)" /> : <FileText aria-hidden="true" className="size-3.5 shrink-0 text-(--icon-muted)" />}
          <span className={pillLabelClass}>{executionTargetKind === "repository" ? "Repository" : "Artifact workspace"}</span>
          {chevron}
        </MenuTrigger>
      </Tooltip>
      <MenuContent side="top" align="start" className="w-72">
        <MenuRadioGroup value={executionTargetKind} onValueChange={(kind) => onDraftChange({ executionTargetKind: kind === "artifact-workspace" ? "artifact-workspace" : "repository" })}>
          <MenuRadioItem value="repository" closeOnSelect className={sdkRowClass}>
            <FolderGit2 aria-hidden="true" className={menuIconClass} />
            <span className="flex-1 min-w-0"><span className="block font-medium">Repository</span><span className="block text-[12px] text-(--muted-foreground-2)">Work in an approved GitHub repository</span></span>
          </MenuRadioItem>
          <MenuRadioItem value="artifact-workspace" closeOnSelect className={sdkRowClass}>
            <FileText aria-hidden="true" className={menuIconClass} />
            <span className="flex-1 min-w-0"><span className="block font-medium">Artifact workspace</span><span className="block text-[12px] text-(--muted-foreground-2)">Create reviewable files without a repository</span></span>
          </MenuRadioItem>
        </MenuRadioGroup>
        <MenuItem value="connected-app" disabled className={sdkRowClass}>
          <Lock aria-hidden="true" className={menuIconClass} />
          <span className="flex-1 min-w-0"><span className="block font-medium">Connected app</span><span className="block text-[12px] text-(--muted-foreground-2)">Unavailable — no permissioned write adapter</span></span>
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
