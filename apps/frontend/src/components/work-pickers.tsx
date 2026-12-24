import type { JSX, ReactNode } from "react";
import type { TeamWorkReviewerCandidate } from "../team-work-items";
import { AgentAvatar } from "./AgentAvatar";
import type { TaskDetailAgent } from "./TaskDetailPanel";
import { MenuContent, MenuGroup, MenuRadioGroup, MenuRadioItem, MenuSeparator, RowMenu } from "./ui/Menu";
import { WorkStatusGlyph, type PlanningStatus } from "./work-status";

const menuItemClass = "min-h-8 py-1 text-[13px]";
const sectionLabel = "px-3 pb-1 pt-2 text-xs text-(--muted-foreground-2)";
const triggerClass = "grid size-11 shrink-0 cursor-pointer place-items-center rounded-full transition-opacity hover:bg-(--surface-subtle) focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-(--ring) disabled:cursor-not-allowed disabled:opacity-50 sm:size-7 lg:size-6 touch:size-11";

export interface WorkStatusPickerOption {
  value: PlanningStatus;
  label: string;
}

export function WorkStatusMenuPicker({
  value,
  options,
  onChange,
  disabled,
  label,
}: {
  value: PlanningStatus;
  options: readonly WorkStatusPickerOption[];
  onChange(value: PlanningStatus): void;
  disabled?: boolean;
  label: string;
}): JSX.Element {
  const current = options.find((option) => option.value === value) ?? { value, label };
  return (
    <RowMenu
      trigger={{
        "aria-label": `${label}: ${current.label}`,
        title: `${label}: ${current.label}`,
        disabled,
        onClick: (event) => event.stopPropagation(),
        className: triggerClass,
        children: <WorkStatusGlyph status={value} size={16} />,
      }}
    >
      {() => (
        <MenuContent flush side="bottom" align="start" className="min-w-52" onClick={(event) => event.stopPropagation()}>
          <MenuRadioGroup value={value} onValueChange={(next) => onChange(next as PlanningStatus)}>
            <div className={sectionLabel}>Status</div>
            {options.map((option) => (
              <MenuRadioItem key={option.value} value={option.value} closeOnSelect className={menuItemClass}>
                <WorkStatusGlyph status={option.value} size={16} />
                <span className="flex-1">{option.label}</span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuContent>
      )}
    </RowMenu>
  );
}

export function OwnerAvatar({ owner, agents, size = 20, forceAgent = false }: { owner: TeamWorkReviewerCandidate | null; agents: readonly (Partial<TaskDetailAgent> & { id: string })[]; size?: number; forceAgent?: boolean }): JSX.Element {
  if (!owner) {
    return <span aria-hidden="true" className="block shrink-0 rounded-full border border-dashed border-(--border-3)" style={{ width: size, height: size }} />;
  }
  const agent = agents.find((item) => item.id === owner.id);
  if (forceAgent || agent || owner.id.startsWith("agent:")) {
    return <AgentAvatar id={owner.id} name={owner.name} mascotPreset={agent?.mascotPreset} look={agent?.look} role={agent?.role} size={size} decorative />;
  }
  return (
    <span aria-hidden="true" className="grid shrink-0 place-items-center rounded-full bg-(--border-1) text-[10px] font-semibold text-(--fg)" style={{ width: size, height: size }}>
      {owner.name.trim().slice(0, 1).toUpperCase() || "?"}
    </span>
  );
}

export function WorkOwnerMenuPicker({
  value,
  owners,
  agents,
  viewerActorId,
  onChange,
  disabled,
  label = "Owner",
  trigger,
}: {
  value?: string;
  owners: readonly TeamWorkReviewerCandidate[];
  agents: readonly TaskDetailAgent[];
  viewerActorId?: string;
  onChange(ownerId: string | null): void;
  disabled?: boolean;
  label?: string;
  trigger?: ReactNode;
}): JSX.Element {
  const selected = owners.find((owner) => owner.id === value) ?? (value ? { id: value, name: value } : null);
  const humans = owners.filter((owner) => owner.id.startsWith("human:"));
  const ownerAgents = owners.filter((owner) => !owner.id.startsWith("human:"));
  return (
    <RowMenu
      trigger={{
        "aria-label": `${label}: ${selected?.name ?? "Unassigned"}`,
        title: `${label}: ${selected?.name ?? "Unassigned"}`,
        disabled,
        onClick: (event) => event.stopPropagation(),
        className: triggerClass,
        children: trigger ?? <OwnerAvatar owner={selected} agents={agents} />,
      }}
    >
      {() => (
        <MenuContent flush side="bottom" align="end" className="min-w-56" onClick={(event) => event.stopPropagation()}>
          <MenuRadioGroup value={selected?.id ?? ""} onValueChange={(next) => onChange(next || null)}>
            {humans.length ? (
              <MenuGroup>
                <div className={sectionLabel}>People</div>
                {humans.map((owner) => (
                  <MenuRadioItem key={owner.id} value={owner.id} closeOnSelect className={menuItemClass}>
                    <OwnerAvatar owner={owner} agents={agents} />
                    <span className="flex-1 truncate">{owner.name}{owner.id === viewerActorId ? " (you)" : ""}</span>
                  </MenuRadioItem>
                ))}
              </MenuGroup>
            ) : null}
            {ownerAgents.length ? (
              <MenuGroup>
                <div className={sectionLabel}>AI employees</div>
                {ownerAgents.map((owner) => (
                  <MenuRadioItem key={owner.id} value={owner.id} closeOnSelect className={menuItemClass}>
                    <OwnerAvatar owner={owner} agents={agents} />
                    <span className="flex-1 truncate">{owner.name}</span>
                  </MenuRadioItem>
                ))}
              </MenuGroup>
            ) : null}
            <MenuSeparator />
            <MenuRadioItem value="" closeOnSelect className={menuItemClass}>
              <OwnerAvatar owner={null} agents={agents} />
              <span className="flex-1">Unassigned</span>
            </MenuRadioItem>
          </MenuRadioGroup>
        </MenuContent>
      )}
    </RowMenu>
  );
}
