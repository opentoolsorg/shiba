import { useId, useState, type JSX } from "react";
import { ChevronDown, Plus } from "lucide-react";
import type { TeamWorkspaceSummary } from "@shiba/shared";
import { useShellWorkspaceMenu } from "../layouts/AppShell";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "./ui/Menu";

export interface WorkspaceSwitcherProps {
  workspaces: TeamWorkspaceSummary[];
  loading?: boolean;
  selectedWorkspaceId: string;
  onSelect: (workspaceId: string) => void;
  onManage: () => void;
}

function workspaceChoiceLabel(name: string, shared: boolean): string {
  return `${name} · ${shared ? "Shared" : "Private"}`;
}

export function WorkspaceSwitcher({
  workspaces,
  loading,
  selectedWorkspaceId,
  onSelect,
  onManage,
}: WorkspaceSwitcherProps): JSX.Element {
  const selectorId = useId();
  const personalAllowed = useShellWorkspaceMenu()?.personalAllowed !== false;
  const unknownSelection = Boolean(selectedWorkspaceId && !workspaces.some((item) => item.workspaceId === selectedWorkspaceId));
  // The select only stages a choice; switching waits for the explicit Switch click, so arrow
  // keys moving through options (Windows fires change per step) never switch repeatedly.
  const [staged, setStaged] = useState<{ from: string; to: string } | null>(null);
  const pending = staged && staged.from === selectedWorkspaceId ? staged.to : null;
  const knownSelection = pending ?? selectedWorkspaceId;
  const changed = pending !== null && pending !== selectedWorkspaceId;
  return (
    <div className="min-w-0 border-b border-(--line) p-3 text-(--ink)">
      <label
        htmlFor={selectorId}
        className="mb-1 block font-mono text-[12px] text-(--ink-2)"
      >
        Switch workspace
      </label>
      <div className="flex min-w-0 gap-1">
        <select
          id={selectorId}
          value={knownSelection}
          disabled={loading}
          onChange={(event) => setStaged({ from: selectedWorkspaceId, to: event.target.value })}
          aria-busy={loading}
          className="min-h-11 min-w-0 flex-1 border border-(--line) bg-(--card) px-2 text-xs focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--navy)"
        >
          {personalAllowed || !knownSelection ? <option value="">{loading ? "Checking workspaces…" : personalAllowed ? workspaceChoiceLabel("Personal", false) : "Choose a workspace"}</option> : null}
          {unknownSelection ? <option value={selectedWorkspaceId}>{loading ? "Checking selected workspace…" : "Workspace unavailable"}</option> : null}
          {workspaces.map((item) => (
            <option key={item.workspaceId} value={item.workspaceId}>
              {workspaceChoiceLabel(item.name, true)} · {item.membership.role}
            </option>
          ))}
        </select>
        {changed ? (
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              setStaged(null);
              if (pending !== null) onSelect(pending);
            }}
            className="min-h-11 border border-(--line) bg-(--fg) px-2 text-xs text-(--bg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--navy)"
          >
            Switch
          </button>
        ) : null}
        <button
          type="button"
          onClick={onManage}
          className="min-h-11 border border-(--line) px-2 text-xs hover:bg-(--panel-2) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--navy)"
          aria-label="Manage team workspaces"
        >
          Team
        </button>
      </div>
      {loading && (
        <p role="status" className="mt-1 text-xs text-(--ink-2)">
          Checking memberships…
        </p>
      )}
      <p className="mt-1 text-[12px] leading-4 text-(--ink-2)">Changes apply across the app.</p>
    </div>
  );
}

/**
 * Side-panel workspace header. Inside the app shell it opens the account menu's workspace list;
 * without a shell workspace menu (isolated renders) it stays a plain label.
 */
export function WorkspaceHeaderSwitcher({
  scope,
  workspaceName,
  className = "",
}: {
  scope: "personal" | "workspace";
  workspaceName?: string;
  className?: string;
}): JSX.Element {
  const menu = useShellWorkspaceMenu();
  const checking = menu?.authorityReady === false;
  const selected = menu?.workspaces.find((item) => item.workspaceId === menu.selectedWorkspaceId);
  const name = checking
    ? "Checking workspace…"
    : scope === "workspace"
      ? workspaceName || selected?.name || "Team workspace"
      : "Personal workspace";
  const label = (
    <>
      <span
        className="grid size-6 shrink-0 place-items-center rounded-md bg-(--secondary) text-[12px] font-semibold text-(--muted-foreground-1)"
        aria-hidden="true"
      >
        {name.slice(0, 1).toUpperCase()}
      </span>
      <span className="min-w-0 flex-1 truncate text-left text-[13px] font-medium">{name}</span>
    </>
  );
  return (
    <div className={`shrink-0 ${className}`.trim()}>
      {menu && !checking ? (
        <Menu>
          <MenuTrigger
            aria-haspopup="menu"
            aria-label={`Switch workspace, current: ${name}`}
            className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md px-1 text-(--fg) hover:bg-(--shiba-hover) focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-(--ring) sm:min-h-9 touch:min-h-11"
          >
            {label}
            <ChevronDown
              className="size-3.5 shrink-0 text-(--muted-foreground-2)"
              aria-hidden="true"
            />
          </MenuTrigger>
          <MenuContent flush side="bottom" align="start" className="w-60">
            <WorkspaceMenuList
              workspaces={menu.workspaces}
              selectedWorkspaceId={menu.selectedWorkspaceId}
              onSelect={menu.onSelect}
              onCreate={menu.onCreate}
            />
          </MenuContent>
        </Menu>
      ) : (
        <div className="flex min-w-0 items-center gap-2 px-1">{label}</div>
      )}
    </div>
  );
}

/** Account-menu WORKSPACES list: personal (when this account has one) plus verified workspaces, check on the current one. */
export function WorkspaceMenuList({
  workspaces,
  selectedWorkspaceId,
  onSelect,
  onCreate,
}: {
  workspaces: TeamWorkspaceSummary[];
  selectedWorkspaceId: string;
  onSelect: (workspaceId: string) => void;
  onCreate: () => void;
}): JSX.Element {
  const personalAllowed = useShellWorkspaceMenu()?.personalAllowed !== false;
  return (
    <MenuGroup className="border-b border-(--border-1) p-1.5">
      <MenuGroupLabel className="text-[12px] font-semibold text-(--muted-foreground-3)">Workspaces</MenuGroupLabel>
      <MenuRadioGroup value={selectedWorkspaceId} onValueChange={(workspaceId) => onSelect(workspaceId)}>
        {personalAllowed ? (
          <MenuRadioItem value="" closeOnSelect className="text-[13px]">
            <span className="flex-1 truncate">Personal workspace</span>
          </MenuRadioItem>
        ) : null}
        {workspaces.map((item) => (
          <MenuRadioItem key={item.workspaceId} value={item.workspaceId} closeOnSelect className="text-[13px]">
            <span className="flex-1 truncate">{item.name}</span>
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
      <MenuItem value="create-workspace" className="text-[13px]" onSelect={onCreate}>
        <Plus className="size-3.5" aria-hidden="true" />
        <span>Create workspace</span>
      </MenuItem>
    </MenuGroup>
  );
}
