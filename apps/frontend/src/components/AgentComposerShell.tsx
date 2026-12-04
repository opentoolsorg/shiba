import { type ComponentProps, type FormEvent, type JSX, useEffect, useRef, useState } from "react";
import { createMenuController } from "@ui-sdk/react/menu";
import type { AgentAvatarChoice, AgentMascotLook, CustomAgentMascotPreset } from "@shiba/shared";
import type { EmployeeRole } from "../employee-templates";
import { AgentAvatar } from "./AgentAvatar";
import { ChatMessageComposer, type ChatCreateChoice } from "./ChatMessageComposer";
import { Menu, MenuContent, MenuItem } from "./ui/Menu";

export type MentionableAgent = { id: string; name: string; role?: EmployeeRole; mascotPreset?: CustomAgentMascotPreset; look?: AgentMascotLook; avatar?: AgentAvatarChoice };

type ComposerProps = Omit<ComponentProps<typeof ChatMessageComposer>, "agentName" | "mentionMenu" | "textareaRef" | "children" | "placeholder" | "createChoice" | "onCreateChange" | "onSubmit"> & {
  onVideoHandoff?: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>, options: { create?: ChatCreateChoice; computerRunId?: string }) => void | Promise<boolean | void>;
};

export function AgentComposerShell({ agentName, agents, onVideoHandoff, ...composer }: ComposerProps & { agentName: string; agents: readonly MentionableAgent[] }): JSX.Element {
  const [mentionAt, setMentionAt] = useState<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [mentionMenu] = useState(() => createMenuController());
  const { value, onChange } = composer;
  const [creation, setCreation] = useState<{ choice: ChatCreateChoice; draft: string } | null>(null);
  useEffect(() => {
    if (!onVideoHandoff) return;
    setCreation({ choice: "video", draft: value });
    onVideoHandoff();
  }, [onVideoHandoff, value]);
  if (creation && creation.draft !== value && !(composer.busy && !value)) setCreation(null);
  const editDraft = (text: string) => {
    if (creation) setCreation(text.trim() && creation.draft === value ? { ...creation, draft: text } : null);
    onChange(text);
  };

  const placeCaret = (position: number) => {
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(position, position);
    });
  };

  const onMentionOpenChange = (open: boolean) => {
    if (open) {
      const at = textareaRef.current?.selectionStart ?? value.length;
      editDraft(`${value.slice(0, at)}@${value.slice(at)}`);
      setMentionAt(at);
    } else {
      if (mentionAt !== null) placeCaret(mentionAt + 1);
      setMentionAt(null);
    }
  };

  const choose = (agent: MentionableAgent) => {
    if (mentionAt === null) return;
    const token = `@${agent.name} `;
    // Replaces the "@" the open handler inserted; the menu stays mounted until this update lands.
    editDraft(`${value.slice(0, mentionAt)}${token}${value.slice(mentionAt + 1)}`);
    placeCaret(mentionAt + token.length);
    setMentionAt(null);
  };

  return (
    <ChatMessageComposer
      {...composer}
      onChange={editDraft}
      createChoice={creation?.choice}
      onCreateChange={(choice) => setCreation(choice ? { choice, draft: value } : null)}
      onSubmit={async (event, options) => {
        event.preventDefault();
        if (composer.busy || composer.streaming || !value.trim()) return;
        if (await composer.onSubmit(event, { create: creation?.choice, computerRunId: options?.computerRunId })) setCreation(null);
      }}
      agentName={agentName}
      textareaRef={textareaRef}
      mentionMenu={mentionMenu}
    >
      <Menu controller={mentionMenu} open={mentionAt !== null} onOpenChange={onMentionOpenChange}>
        <MenuContent side="top" align="start" finalFocus={() => textareaRef.current} aria-label="Mention an employee" className="w-64">
          {agents.length ? agents.map((agent) => (
            <MenuItem key={agent.id} value={agent.id} label={agent.name} onSelect={() => choose(agent)} className="gap-2">
              <AgentAvatar id={agent.id} name={agent.name} mascotPreset={agent.mascotPreset} look={agent.look} avatar={agent.avatar} role={agent.role} size={20} decorative />
              <span className="truncate">{agent.name}</span>
            </MenuItem>
          )) : <p className="px-2.5 py-2 text-[var(--muted-foreground-2)]">No employees to mention</p>}
        </MenuContent>
      </Menu>
    </ChatMessageComposer>
  );
}
