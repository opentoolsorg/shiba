import type { JSX } from "react";
import { ChevronRight, Sparkles, X } from "lucide-react";
import type { SavedSkill } from "../../saved";
import { MenuCheckboxItem, MenuItem, MenuSub, MenuSubContent, MenuSubTrigger } from "../ui/Menu";
import { menuIconClass, sdkRowClass } from "./composer-ui";

export function SkillChips({ selectedSkills, onToggleSkill }: {
  selectedSkills: readonly SavedSkill[];
  onToggleSkill?: (id: string) => void;
}): JSX.Element {
  return (
    <fieldset className="flex items-center gap-1.5 flex-wrap" aria-label="Attached skills">
      {selectedSkills.map((skill) => (
        <span
          key={skill.id}
          className="inline-flex items-center gap-1 text-[12px] font-medium px-2 py-0.5 rounded-button border border-(--primary-soft) bg-(--primary-soft) text-(--text-link)"
        >
          <Sparkles aria-hidden="true" className="size-2.5" />
          {skill.name}
          <button
            type="button"
            aria-label={`Remove skill ${skill.name}`}
            onClick={() => onToggleSkill?.(skill.id)}
            className="hover:text-(--fg) cursor-pointer"
          >
            <X aria-hidden="true" className="size-2.5" />
          </button>
        </span>
      ))}
    </fieldset>
  );
}

export function SkillsSubmenu({ skills, selectedSkillIds, onToggleSkill }: {
  skills: readonly SavedSkill[];
  selectedSkillIds: readonly string[];
  onToggleSkill?: (id: string) => void;
}): JSX.Element {
  return (
    <MenuSub>
      <MenuSubTrigger className={sdkRowClass}>
        <Sparkles aria-hidden="true" className={menuIconClass} />
        <span className="flex-1">Skills</span>
        {selectedSkillIds.length > 0 ? (
          <span className="font-mono text-[12px] text-(--text-link) font-semibold">
            {selectedSkillIds.length}
          </span>
        ) : null}
        <ChevronRight aria-hidden="true" className="size-3.5 text-(--icon-muted)" />
      </MenuSubTrigger>
      <MenuSubContent className="w-64">
        {skills.length === 0 ? (
          <MenuItem value="no-saved-skills" disabled className={sdkRowClass}>
            No saved skills — add them in the Skills view.
          </MenuItem>
        ) : (
          skills.map((skill) => (
            <MenuCheckboxItem
              key={skill.id}
              value={skill.id}
              checked={selectedSkillIds.includes(skill.id)}
              onCheckedChange={() => onToggleSkill?.(skill.id)}
              className={sdkRowClass}
            >
              <span className="flex-1 truncate">{skill.name}</span>
              <span className="font-mono text-[12px] text-(--muted-foreground-2)">v{skill.activeVersion ?? skill.version}</span>
            </MenuCheckboxItem>
          ))
        )}
      </MenuSubContent>
    </MenuSub>
  );
}
