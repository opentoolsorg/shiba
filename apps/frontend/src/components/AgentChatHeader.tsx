import { type JSX, type ReactNode, useState } from "react";
import { ChevronRight, MoreHorizontal, PanelRight, Users } from "lucide-react";
import type { AgentAvatarChoice, AgentMascotLook, CustomAgentMascotPreset } from "@shiba/shared";
import type { EmployeeRole } from "../employee-templates";
import { AgentAvatar } from "./AgentAvatar";
import { SideQuestion } from "./SideQuestion";
import { Dialog, DialogContent, DialogTrigger } from "./ui/Dialog";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "./ui/Menu";
import { SidebarToggle } from "./ui/ViewChrome";

export type AgentChatParticipant = { id: string; name: string };
export type AgentChatMenuAction = { label: string; onSelect: () => void; destructive?: boolean };

const iconButton = "inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg px-2 text-sm text-[var(--muted-foreground-1)] transition-colors hover:bg-[var(--secondary)] hover:text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] sm:min-h-9 sm:min-w-9 touch:min-h-11 touch:min-w-11";
const popover = "absolute right-4 top-full z-20 mt-1 w-56 max-w-[calc(100%-2rem)] rounded-xl border border-[var(--border-1)] bg-[var(--popover)] p-1.5 text-sm text-[var(--fg)] shadow-overlay sm:right-6 xl:right-0 xl:max-w-none";

export function AgentChatHeader({
  agent,
  participants,
  panelOpen,
  onTogglePanel,
  actions = [],
  workspaceLabel = "Workspace",
  onOpenAgents,
  sideQuestion,
  onOpenTaskDetails,
  thread,
  threadAccessory,
  sidebarCollapsed = false,
  onToggleSidebar,
}: {
  agent: { id: string; name: string; role?: EmployeeRole; mascotPreset?: CustomAgentMascotPreset; look?: AgentMascotLook; avatar?: AgentAvatarChoice };
  participants: readonly AgentChatParticipant[];
  panelOpen: boolean;
  onTogglePanel: () => void;
  actions?: readonly AgentChatMenuAction[];
  workspaceLabel?: string;
  onOpenAgents?: () => void;
  onOpenTaskDetails?: () => void;
  sideQuestion?: { employeeId: string; threadId: string };
  /** The open thread, so a reloaded or linked conversation says which one it is. */
  thread?: { name: string; state?: "idle" | "working" | "waiting" };
  threadAccessory?: ReactNode;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
}): JSX.Element {
  const [participantsOpen, setParticipantsOpen] = useState(false);
  const count = participants.length;

  return (
    <header className="relative flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-[var(--border-1)] bg-[var(--chrome)] px-4 py-1 sm:flex-nowrap">
      <div className={`flex min-w-0 items-center gap-2.5 ${thread ? "max-sm:w-full" : "flex-1"}`}>
      {onToggleSidebar ? <SidebarToggle collapsed={sidebarCollapsed} onToggle={onToggleSidebar} /> : null}
      <nav aria-label="Breadcrumb" className="min-w-0">
        <ol className="flex min-w-0 items-center gap-1.5 text-sm text-[var(--muted-foreground-2)]">
          <li className="hidden shrink-0 sm:block">{workspaceLabel}</li>
          <li aria-hidden="true" className="hidden sm:block"><ChevronRight className="size-3.5" /></li>
          <li className="shrink-0">
            {onOpenAgents ? (
              <button type="button" onClick={onOpenAgents} className="rounded hover:text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]">Employees</button>
            ) : "Employees"}
          </li>
          <li aria-hidden="true" className="shrink-0"><ChevronRight className="size-3.5" /></li>
          {thread ? (
            <li className="shrink-0">
              <span className="flex items-center gap-2" title={agent.name}>
                <AgentAvatar id={agent.id} name={agent.name} mascotPreset={agent.mascotPreset} look={agent.look} avatar={agent.avatar} role={agent.role} size={20} decorative />
                <span className="max-w-24 truncate sm:max-w-40">{agent.name}</span>
              </span>
            </li>
          ) : null}
          {thread ? (
            <>
              <li aria-hidden="true" className="shrink-0"><ChevronRight className="size-3.5" /></li>
              <li aria-current="page" className="flex min-w-0 items-center gap-2 font-medium text-[var(--fg)]">
                <h1 className="truncate text-[14px] font-semibold tracking-[-0.01em] text-[var(--fg)]">{thread.name || "Untitled thread"}</h1>
                <span className={`flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[12px] font-medium tabular-nums ${thread.state === "working" ? "border-[color-mix(in_oklch,var(--success)_30%,transparent)] bg-[color-mix(in_oklch,var(--success)_12%,transparent)] text-[var(--success-fg)]" : thread.state === "waiting" ? "border-[color-mix(in_oklch,var(--warning-fg)_30%,transparent)] bg-[color-mix(in_oklch,var(--warning-fg)_12%,transparent)] text-[var(--warning-fg)]" : "border-[var(--border-1)] bg-[var(--panel)] text-[var(--muted-foreground-2)]"}`}>
                    <span aria-hidden="true" className={`size-1.5 rounded-full ${thread.state === "working" ? "bg-[var(--success)]" : thread.state === "waiting" ? "bg-[var(--warning-fg)]" : "bg-[var(--muted-foreground-2)]"}`} />
                    {thread.state === "working" ? "Working" : thread.state === "waiting" ? "Waiting for approval" : "Idle"}
                  </span>
              </li>
            </>
          ) : (
            <li aria-current="page" className="flex min-w-0 items-center gap-2 font-medium text-[var(--fg)]">
              <AgentAvatar id={agent.id} name={agent.name} mascotPreset={agent.mascotPreset} look={agent.look} avatar={agent.avatar} role={agent.role} size={20} decorative />
              <span className="truncate">{agent.name}</span>
            </li>
          )}
        </ol>
      </nav>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {threadAccessory}
        {onOpenTaskDetails ? <button type="button" onClick={onOpenTaskDetails} className={iconButton}>Task details</button> : null}
        {sideQuestion ? <SideQuestion key={`${sideQuestion.employeeId}:${sideQuestion.threadId}`} {...sideQuestion} /> : null}
        {actions.length ? (
          <Menu onOpenChange={(open) => { if (open) setParticipantsOpen(false); }}>
            <MenuTrigger aria-label="Conversation actions" className={iconButton}>
              <MoreHorizontal aria-hidden="true" className="size-4" />
            </MenuTrigger>
            <MenuContent align="end" className="w-56 max-w-[calc(100vw-2rem)]">
              {actions.map((action) => (
                <MenuItem key={action.label} value={action.label} destructive={action.destructive} onSelect={action.onSelect}>
                  {action.label}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        ) : null}
        <div className="xl:relative">
          <Dialog open={participantsOpen} onOpenChange={setParticipantsOpen} modal={false} closeOnOutsidePress>
          <DialogTrigger className={`${iconButton} border border-[var(--border-1)]`} aria-label={`${count} ${count === 1 ? "participant" : "participants"}`}>
            <Users aria-hidden="true" className="size-4" />
            <span className="tabular-nums text-xs">{count}</span>
          </DialogTrigger>
            <DialogContent inline position="none" initialFocus="content" tabIndex={-1} aria-label="Participants" className={`${popover} p-3`}>
              <p className="font-medium">Participants</p>
              <ul className="mt-2 space-y-2">
                {participants.map((participant) => (
                  <li key={participant.id} className="flex items-center gap-2">
                    <AgentAvatar id={participant.id} name={participant.name} mascotPreset={participant.id === agent.id ? agent.mascotPreset : undefined} look={participant.id === agent.id ? agent.look : undefined} size={20} decorative />
                    <span className="truncate">{participant.name}</span>
                  </li>
                ))}
              </ul>
            </DialogContent>
          </Dialog>
        </div>
        <button type="button" className={iconButton} aria-label={panelOpen ? "Hide details panel" : "Show details panel"} aria-pressed={panelOpen} onClick={onTogglePanel}>
          <PanelRight aria-hidden="true" className="size-4" />
        </button>
      </div>
    </header>
  );
}
