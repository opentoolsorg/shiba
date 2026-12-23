import { useEffect, useId, useRef, useState } from "react";
import { PanelLeft, PanelRight, Users } from "lucide-react";
import type { AgentAvatarChoice, AgentMascotLook, CustomAgentMascotPreset } from "@shiba/shared";
import { employeeRole, starterTasks, type EmployeeRole } from "../employee-roles";
import { AgentAvatar as BaseAvatar } from "./AgentAvatar";
import { ShibaMark } from "./ShibaMark";
import { QUIET_BUTTON } from "./ui/button-classes";
import { ViewHeader, viewButtonClass } from "./ui/ViewChrome";
import { teamWorkspaceHeaders } from "../team-workspaces-client";

const quietButton = QUIET_BUTTON;

export function AgentAvatar({ name, slug, role, agentId, mascotPreset, look, avatar, large = false, size = large ? 112 : 40 }: { name: string; slug?: string; role?: EmployeeRole; agentId?: string; mascotPreset?: CustomAgentMascotPreset; look?: AgentMascotLook; avatar?: AgentAvatarChoice; large?: boolean; size?: number }) {
  if (slug === undefined) return <span className="inline-flex shrink-0" style={{ width: size, height: size }}><ShibaMark className="size-full" small={size <= 24} decorative /></span>;
  return <BaseAvatar id={agentId ?? slug} name={name} mascotPreset={mascotPreset} look={look} avatar={avatar} role={role ?? employeeRole(slug)} size={size} decorative />;
}

/**
 * A bot page with no thread behind it. The panel is open on a bot that has never
 * been messaged, so the surface shows that bot and one action: it never borrows
 * the previous bot's conversation, title editor, drafts or composer.
 */
export function BotThreadlessState({ name, slug, role, agentId, mascotPreset, look, avatar, busy = false, state = "empty", message, onStart }: {
  name: string; slug?: string; role?: EmployeeRole; agentId?: string;
  mascotPreset?: CustomAgentMascotPreset; look?: AgentMascotLook; avatar?: AgentAvatarChoice;
  busy?: boolean;
  /** `pending` is inert while the bot's thread opens; `unavailable` says it did not open. */
  state?: "empty" | "pending" | "unavailable";
  /** A specific reason to show instead of the generic body. */
  message?: string;
  onStart: () => void;
}) {
  const text = state === "pending"
    ? { heading: `Opening ${name}…`, body: "Its newest thread is loading. Nothing from another employee is shown or sent while this finishes." }
    : state === "unavailable"
      ? { heading: `${name}'s thread could not be opened`, body: "Nothing from this employee's conversation is shown, and this employee's composer is not open. Reload to try again, or start a new chat." }
      : { heading: `What should ${name} work on?`, body: "Start a new chat, or pick an earlier one from the list. Details, Library and Computer show what this employee is and what it has done." };
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-10 text-center" aria-busy={state === "pending"}>
      <AgentAvatar agentId={agentId} name={name} mascotPreset={mascotPreset} avatar={avatar} look={look} slug={slug} role={role} large />
      <h2 className="text-base font-medium text-(--fg)">{text.heading}</h2>
      <p className="max-w-md text-sm leading-relaxed text-(--muted-foreground-2)">{message ?? text.body}</p>
      {state === "pending" ? (
        <div role="status" aria-busy="true" className="flex w-full max-w-xs flex-col gap-2"><span className="sr-only">Loading…</span><div className="skeleton h-3 w-full" aria-hidden="true" /><div className="skeleton h-3 w-2/3" aria-hidden="true" /></div>
      ) : (
        <button type="button" disabled={busy} onClick={onStart} className={viewButtonClass}>
          Start a chat with {name}
        </button>
      )}
    </div>
  );
}

export function AgentPageHeader({ name, slug, role, agentId, mascotPreset, look, detailsOpen, onToggleDetails, onExpandSidebar, onShareWithTeam }: { name: string; slug?: string; role?: EmployeeRole; agentId?: string; mascotPreset?: CustomAgentMascotPreset; look?: AgentMascotLook; detailsOpen: boolean; onToggleDetails: () => void; onExpandSidebar?: () => void; onShareWithTeam?: () => void }) {
  const [participantsOpen, setParticipantsOpen] = useState(false);
  const headerRef = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!participantsOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (!headerRef.current?.contains(event.target as Node)) setParticipantsOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setParticipantsOpen(false);
      headerRef.current?.querySelector<HTMLButtonElement>('[aria-label="Participants"]')?.focus();
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [participantsOpen]);
  return <div ref={headerRef} className="relative"><ViewHeader section="Employees" view={name} leading={<>{onExpandSidebar ? <button type="button" className={`${quietButton} hidden lg:inline-flex`} aria-label="Expand sidebar" onClick={onExpandSidebar}><PanelLeft aria-hidden="true" className="size-4" /></button> : null}<AgentAvatar agentId={agentId} name={name} mascotPreset={mascotPreset} look={look} slug={slug} role={role} size={28} /></>}>
    {onShareWithTeam ? <button type="button" className={`${quietButton} gap-2 text-xs`} onClick={() => onShareWithTeam()} aria-describedby={`${id}-share-context`}><Users aria-hidden="true" className="size-4" />Start shared conversation</button> : null}
    <button type="button" className={quietButton} aria-label="Participants" aria-expanded={participantsOpen} aria-controls={`${id}-participants`} onClick={() => setParticipantsOpen(!participantsOpen)}><Users aria-hidden="true" className="size-4" /><span className="ml-2 hidden sm:inline">You and agent</span></button>
    <button type="button" className={quietButton} aria-label="Toggle employee details" aria-expanded={detailsOpen} aria-controls="agent-details" onClick={onToggleDetails}><PanelRight aria-hidden="true" className="size-4" /></button>
  </ViewHeader>{onShareWithTeam ? <p id={`${id}-share-context`} className="border-b border-(--border-1) px-4 py-2 text-xs text-(--muted-foreground-2)">A shared conversation starts separately. Your private history is not automatically included; choose what to share in the team chat.</p> : null}{participantsOpen ? <div id={`${id}-participants`} className="absolute right-4 top-full z-20 w-60 rounded-xl border border-(--border-1) bg-(--popover) p-4 text-sm text-(--fg) shadow-overlay"><p className="font-medium">Participants</p><p className="mt-3">You</p><p className="mt-2">{name}</p><p className="mt-3 text-xs text-(--muted-foreground-2)">You and this agent work in your Shiba workspace.</p></div> : null}</div>;
}

export function AgentConversationEmpty({ name, slug, role, agentId, mascotPreset, look, examples = [], onPrefill, prefillDisabled = false }: { name: string; slug?: string; role?: EmployeeRole; agentId?: string; mascotPreset?: CustomAgentMascotPreset; look?: AgentMascotLook; examples?: readonly string[]; onPrefill: (prompt: string) => void; prefillDisabled?: boolean }) {
  return <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-10 text-center"><AgentAvatar agentId={agentId} name={name} mascotPreset={mascotPreset} look={look} slug={slug} role={role} large /><h2 className="shiba-agent-display mt-2 max-w-xl text-balance text-[clamp(30px,4vw,42px)] leading-[1.12] text-(--fg)">{name}</h2><p className="max-w-md text-sm leading-6 text-(--muted-foreground-1)">This is the beginning of your conversation. Messages are stored in your Shiba workspace.</p><p className="max-w-md text-xs leading-relaxed text-(--muted-foreground-2)">Planning can start now. Every sandbox execution requires human approval. Publishing completed changes requires a separate approval.</p>{examples.length ? <div className="mt-4 flex max-w-xl flex-wrap justify-center gap-2">{examples.map((prompt) => <button type="button" key={prompt} disabled={prefillDisabled} title={prefillDisabled ? "Clear your draft to use an example" : undefined} className="inline-flex min-h-11 items-center rounded-full px-3 text-left text-xs font-normal text-(--muted-foreground-1) transition-colors hover:bg-(--secondary) hover:text-(--fg) disabled:cursor-not-allowed disabled:opacity-50" onClick={() => onPrefill(prompt)}>{prompt}</button>)}</div> : null}</div>;
}
