import type { JSX } from "react";
import { Plus } from "lucide-react";
import type { TeamWorkspaceSummary } from "@shiba/shared";
import type { AppNavView } from "../app-navigation";
import { useShellWorkspaceMenu } from "../layouts/AppShell";
import type { MenuTriggerParts } from "../lazy-menu";
import { Menu, MenuContent, MenuGroup, MenuGroupLabel, MenuItem, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "./ui/Menu";

interface WorkspaceMenuListProps {
  workspaces: TeamWorkspaceSummary[];
  selectedWorkspaceId: string;
  onSelect: (workspaceId: string) => void;
  onCreate: () => void;
}

/** The workspace switcher at the top of the menu and of a page. */
export function WorkspaceHeaderMenu({ trigger, triggerRef, ...list }: WorkspaceMenuListProps & MenuTriggerParts): JSX.Element {
  return (
    <Menu>
      <MenuTrigger {...trigger} ref={triggerRef} />
      <MenuContent flush side="bottom" align="start" className="w-60">
        <WorkspaceMenuList {...list} />
      </MenuContent>
    </Menu>
  );
}

export function AccountMenu({
  trigger, triggerRef, identity, connectionTone, connectionLabel, activeSandboxCount, workspaces, selectedWorkspaceId,
  onSelectWorkspace, onCreateWorkspace, remoteLabel, onOpenSetup, onNavigate, onSignOut, onDone,
}: MenuTriggerParts & {
  identity: { name: string; detail: string };
  connectionTone: "ok" | "pending" | "error";
  connectionLabel: string;
  activeSandboxCount: number;
  workspaces?: TeamWorkspaceSummary[];
  selectedWorkspaceId: string;
  onSelectWorkspace?: (workspaceId: string) => void;
  onCreateWorkspace?: () => void;
  remoteLabel?: string;
  onOpenSetup?: () => void;
  onNavigate: (view: AppNavView) => void;
  onSignOut?: () => void;
  /** Closes the drawer that holds this menu, after a choice. */
  onDone?: () => void;
}): JSX.Element {
  return (
    <Menu>
      <MenuTrigger {...trigger} ref={triggerRef} />
      <MenuContent flush side="top" align="end" className="w-60">
        <div className="border-b border-(--border-1) px-3 py-2 text-xs">
          <p className="truncate font-medium">{identity.name}</p>
          <p className="truncate text-(--muted-foreground-2)">{identity.detail}</p>
          <p className="pt-2" data-tone={connectionTone}>
            {connectionLabel}
          </p>
          {activeSandboxCount > 0 ? <p>{activeSandboxCount} cloud {activeSandboxCount === 1 ? "computer" : "computers"} running</p> : null}
        </div>
        {workspaces && onSelectWorkspace ? (
          <WorkspaceMenuList
            workspaces={workspaces}
            selectedWorkspaceId={selectedWorkspaceId}
            onSelect={(id) => {
              onSelectWorkspace(id);
              onDone?.();
            }}
            onCreate={onCreateWorkspace ?? (() => onNavigate("team"))}
          />
        ) : null}
        <MenuGroup className="p-1.5">
          <MenuGroupLabel className="sr-only">Account actions</MenuGroupLabel>
          {onOpenSetup ? (
            <MenuItem
              value="get-started"
              className="text-[13px]"
              onSelect={() => {
                onOpenSetup();
                onDone?.();
              }}
            >
              Get started
            </MenuItem>
          ) : null}
          <MenuItem value="remote" className="text-[13px]" onSelect={() => onNavigate("remote")}>
            Remote access<span className="ml-auto text-xs">{remoteLabel ?? "fleet"}</span>
          </MenuItem>
          <MenuItem value="settings" className="text-[13px]" onSelect={() => onNavigate("settings")}>
            Settings
          </MenuItem>
          {onSignOut ? (
            <MenuItem
              value="sign-out"
              destructive
              className="text-[13px]"
              onSelect={() => {
                onSignOut();
                onDone?.();
              }}
            >
              Sign out
            </MenuItem>
          ) : null}
        </MenuGroup>
      </MenuContent>
    </Menu>
  );
}

/** Account-menu WORKSPACES list: personal (when this account has one) plus verified workspaces, check on the current one. */
function WorkspaceMenuList({
  workspaces,
  selectedWorkspaceId,
  onSelect,
  onCreate,
}: WorkspaceMenuListProps): JSX.Element {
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
