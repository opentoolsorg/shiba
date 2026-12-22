import { useMemo, useState, type JSX, type KeyboardEvent, type RefObject } from "react";
import { ListboxOption, ListboxRoot } from "../ui/Listbox";
import { mentionDirectory, type MentionMember, type MentionTarget } from "./mention-text";

export type { MentionMember } from "./mention-text";
export type MentionOption = MentionTarget;

/** A name can hold spaces, so the query may too. Text that no name starts with closes the menu. */
const TRIGGER = /(^|[\s(])@([^@\n]{0,80})$/;

/** The "@query" being typed right before the caret, or null. */
export function activeMention(text: string, caret: number): { start: number; query: string } | null {
  const match = TRIGGER.exec(text.slice(0, caret));
  return match && !/\s$/.test(match[2]!) ? { start: caret - match[2]!.length - 1, query: match[2]! } : null;
}

/** Active members matching the query, names that start with it first. */
export function mentionOptions(members: readonly MentionMember[], query: string, selfUserId: string, limit = 6): MentionOption[] {
  const q = query.toLowerCase().replace(/^(user|agent):/, "");
  const starts = (option: MentionOption) => option.label.toLowerCase().startsWith(q);
  const found = mentionDirectory(members).targets.filter((option) =>
    !(option.kind === "human" && option.address === selfUserId) &&
    (starts(option) || (!/\s/.test(q) && (option.label.toLowerCase().includes(q) || option.address.toLowerCase().includes(q)))));
  return [...found.filter(starts), ...found.filter((option) => !starts(option))].slice(0, limit);
}

/** Wires a textarea to the menu: arrows move, Enter/Tab insert, Escape closes. */
export function useMentionAutocomplete(opts: {
  members: readonly MentionMember[]; selfUserId: string; value: string; setValue: (value: string) => void; input: RefObject<HTMLTextAreaElement | null>;
}) {
  const { members, selfUserId, value, setValue, input } = opts;
  const [caret, setCaret] = useState(0);
  const [index, setIndex] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const mention = activeMention(value, caret);
  const query = mention && dismissed !== `${mention.start}:${value.length}` ? mention.query : null;
  const options = useMemo(() => query === null ? [] : mentionOptions(members, query, selfUserId), [members, query, selfUserId]);
  const open = options.length > 0;
  const active = Math.min(index, Math.max(0, options.length - 1));
  const insert = (option: MentionOption) => {
    if (!mention) return;
    // The box shows the name. `encodeMentions` puts the token back before the server gets it.
    const rest = value.slice(caret);
    const next = `${value.slice(0, mention.start)}@${option.label}${rest.startsWith(" ") ? "" : " "}${rest}`;
    const position = mention.start + option.label.length + 2;
    setValue(next); setCaret(position); setIndex(0);
    requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(position, position); });
  };
  return {
    open, options, active, insert,
    onChange: (next: string, position: number) => { setValue(next); setCaret(position); setIndex(0); setDismissed(null); },
    onSelect: (position: number) => setCaret(position),
    onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (!open) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setIndex((active + (event.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
      } else if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault(); insert(options[active]!);
      } else if (event.key === "Escape" && mention) {
        event.preventDefault(); setDismissed(`${mention.start}:${value.length}`);
      }
    },
  };
}

export function MentionMenu({ options, active, onPick }: { options: MentionOption[]; active: number; onPick: (option: MentionOption) => void }): JSX.Element | null {
  if (options.length === 0) return null;
  return (
    <ListboxRoot activation="manual" virtualFocus aria-label="Mention suggestions" value={options[active]?.token ?? null} onValueChange={(next: string | null) => { const option = options.find((item) => item.token === next); if (option) onPick(option); }} className="absolute bottom-full left-3 z-20 mb-2 w-72 max-w-[calc(100%-1.5rem)] rounded-xl border border-(--border-1) bg-(--popover) p-1.5 text-sm text-(--fg) shadow-overlay">
      {options.map((option, i) => (
        <ListboxOption key={option.token} value={option.token} aria-selected={i === active}
          onMouseDown={(event) => { event.preventDefault(); onPick(option); }}
          className={`flex min-h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 text-left touch:min-h-11 ${i === active ? "bg-(--secondary)" : ""}`}>
          <span className="min-w-0 shrink-0 max-w-[60%] truncate">{option.label}</span>
          {/* Anyone can choose any name, so the verified email stands beside it. */}
          <span title={option.kind === "human" ? option.address : undefined} className="min-w-0 truncate text-[12px] text-(--muted-foreground-2)">{option.kind === "agent" ? "AI employee" : option.address}</span>
        </ListboxOption>
      ))}
    </ListboxRoot>
  );
}
