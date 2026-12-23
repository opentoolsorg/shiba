import type { JSX } from "react";
import { AgentAvatar } from "../AgentAvatar";
import type { EmployeeRole } from "../../employee-templates";
import type { AgentAvatarChoice, AgentMascotLook, CustomAgentMascotPreset } from "@shiba/shared";
import type { PaletteBot } from "./usePaletteBots";

/** The look of one employee, from the list that the other pages use. */
export interface PaletteFace {
  id: string;
  name: string;
  role?: EmployeeRole;
  mascotPreset?: CustomAgentMascotPreset;
  look?: AgentMascotLook;
  avatar?: AgentAvatarChoice | null;
}

export function botOptionName(bot: PaletteBot): string {
  const state = bot.state === "needs_you" ? "needs you" : bot.state;
  const parts = [bot.name, state];
  if (typeof bot.unread === "number") parts.push(bot.unread > 9 ? "9+ unread" : `${bot.unread} unread`);
  if (bot.preview) parts.push(`last message: ${bot.preview}`);
  return parts.join(", ");
}

export function BotRow({ bot, shortcut, face }: { bot: PaletteBot; shortcut: string | null; face?: PaletteFace }): JSX.Element {
  const status = bot.state === "working" ? "working" : bot.state === "needs_you" ? "needs-approval" : undefined;
  const stateLabel = bot.state === "needs_you" ? "needs you" : bot.state;
  return (
    <span className="flex min-h-11 w-full items-center gap-3">
      <span className="sr-only">{botOptionName(bot)}</span>
      <AgentAvatar id={bot.agentId} name={bot.name} size={28} status={status} role={face?.role} mascotPreset={(face ?? bot.avatar)?.mascotPreset} look={(face ?? bot.avatar)?.look} avatar={face?.avatar} decorative />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-(--fg)">{bot.name} <span className="text-(--muted-foreground-2)">{stateLabel}</span></span>
        {bot.preview ? <span className="block truncate text-xs text-(--muted-foreground-2)">{bot.preview}</span> : null}
      </span>
      {typeof bot.unread === "number" ? <span className="rounded-full bg-(--primary-soft) px-2 py-0.5 text-[12px]">{bot.unread > 9 ? "9+" : bot.unread}</span> : null}
      {shortcut ? <span aria-hidden="true" className="font-mono text-[12px] text-(--muted-foreground-2)">{shortcut}</span> : null}
    </span>
  );
}
