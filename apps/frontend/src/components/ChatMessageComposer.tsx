import { type FormEvent, type JSX, type KeyboardEvent, type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { ArrowUp, AtSign, BookOpen, Check, Globe2, ListEnd, LoaderCircle, Mic, Monitor, Paperclip, Pencil, Plus, Square, X } from "lucide-react";
import type { ChatLookupId, ChatLookupOption } from "../chat-lookups";
import { useVoiceInput } from "../hooks/useVoiceInput";

const CREATE_CHOICES = ["image", "video", "report", "page"] as const;
export type ChatCreateChoice = typeof CREATE_CHOICES[number];

const ICON_BUTTON = "inline-flex size-9 shrink-0 items-center justify-center rounded-full text-[var(--muted-foreground-1)] transition-colors hover:bg-[var(--secondary)] hover:text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] touch:size-11";
const MENU_ITEM = "flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-[var(--secondary)] focus-visible:bg-[var(--secondary)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9";

/** A follow-up the person typed while a response was still streaming. */
export interface ChatQueueItem {
  id: string;
  text: string;
}

/**
 * Controlled queued-follow-up contract. Queueing never bypasses the approval
 * gate: a queued message is only ever a chat turn, sent one at a time when
 * the current response finishes — never "steered" into a running stream and
 * never executed without the ordinary approval flow.
 */
export interface ChatComposerQueue {
  items: readonly ChatQueueItem[];
  /** Paused after the person stops a response; resumes when they send a message. */
  paused: boolean;
  onEnqueue: (text: string) => void;
  onEditItem: (id: string) => void;
  onRemoveItem: (id: string) => void;
}

export function ChatMessageComposer({
  value,
  onChange,
  onSubmit,
  onStop,
  onRetry,
  busy,
  streaming,
  failed,
  placeholder = "What do you want to get done?",
  agentName = "Shiba",
  onAttach,
  onMention,
  mentionOpen,
  textareaRef,
  onPrepareWork,
  lookups = [],
  onToggleLookup,
  createChoice,
  onCreateChange,
  computerRunId,
  queue,
  children,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>, options?: { computerRunId?: string }) => void;
  onStop: () => void;
  onRetry: () => void;
  busy: boolean;
  streaming: boolean;
  failed: boolean;
  placeholder?: string;
  agentName?: string;
  onAttach?: () => void;
  onMention?: () => void;
  mentionOpen?: boolean;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  /** Opens the existing Work editor with this same draft; never submits or approves it. */
  onPrepareWork?: () => void;
  /** Tools the next Chat message may use; off unless the person turns them on. */
  lookups?: readonly ChatLookupOption[];
  onToggleLookup?: (id: ChatLookupId) => void;
  createChoice?: ChatCreateChoice;
  onCreateChange?: (choice?: ChatCreateChoice) => void;
  computerRunId?: string;
  queue?: ChatComposerQueue;
  children?: ReactNode;
}): JSX.Element {
  const formRef = useRef<HTMLFormElement | null>(null);
  const localTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const resolvedTextareaRef = textareaRef ?? localTextareaRef;
  const voice = useVoiceInput({
    disabled: busy || streaming,
    onTranscript: (text) => onChange(value.trim() ? `${value.trim()} ${text}` : text),
  });

  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsRef = useRef<HTMLDivElement | null>(null);
  const hasToolsMenu = Boolean(onAttach || (onToggleLookup && lookups.length) || onCreateChange);
  const activeChips = [
    ...lookups.filter((lookup) => lookup.on && onToggleLookup).map((lookup) => ({ key: lookup.id, label: lookup.label, clear: () => onToggleLookup?.(lookup.id) })),
    ...(createChoice && onCreateChange ? [{ key: "create", label: `Create ${createChoice}`, clear: () => onCreateChange(undefined) }] : []),
  ];

  useEffect(() => {
    if (!toolsOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (!toolsRef.current?.contains(event.target as Node)) setToolsOpen(false);
    };
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setToolsOpen(false);
      toolsRef.current?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.focus();
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [toolsOpen]);

  useEffect(() => {
    const area = resolvedTextareaRef.current;
    if (!area) return;
    area.style.height = "0px";
    area.style.height = `${Math.min(area.scrollHeight, 160)}px`;
  }, [resolvedTextareaRef, value]);

  // Queueing is the streaming-time path for a finished draft: the text leaves
  // the composer intact and waits its turn instead of interrupting the answer.
  const enqueueDraft = () => {
    if (!queue) return false;
    const text = value.trim();
    if (text === "") return false;
    queue.onEnqueue(text);
    onChange("");
    return true;
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (streaming) {
        enqueueDraft();
        return;
      }
      if (!busy && value.trim() !== "") {
        formRef.current?.requestSubmit();
      }
    }
  };

  return (
    <div className="w-full max-w-3xl mx-auto flex flex-col">
      <form
        ref={formRef}
        id="chat-message-composer"
        data-testid="chat-composer"
        aria-label="Chat composer"
        onSubmit={(event) => {
          if (streaming) {
            event.preventDefault();
            enqueueDraft();
            return;
          }
          const checkbox = event.currentTarget.elements.namedItem("useComputer");
          if (computerRunId && checkbox instanceof HTMLInputElement && checkbox.checked) {
            checkbox.checked = false;
            onSubmit(event, { computerRunId });
          } else onSubmit(event);
        }}
        className="w-full [container-type:inline-size] rounded-[var(--radius-card-lg)] border border-[var(--input-border)] bg-[var(--input)] shadow-[var(--shadow-card)] flex flex-col gap-0.5 px-2 py-2 relative group focus-within:border-[var(--ring)] transition-colors"
      >
        {queue && queue.items.length > 0 ? (
          <div role="group" aria-label="Queued messages" data-testid="chat-queue" className="flex flex-col gap-0.5 border-b border-[var(--line)] pb-2">
            <div className="flex items-center gap-1.5 px-1 text-[11px] text-[var(--muted-foreground-2)]">
              <ListEnd className="size-3.5" aria-hidden="true" />
              <span>{queue.items.length} queued</span>
              <span className="ml-auto truncate max-sm:hidden">
                {queue.paused ? "Paused until you send a message" : streaming ? "Sends when the response finishes" : "Sending"}
              </span>
            </div>
            <ol className="m-0 list-none p-0">
              {queue.items.map((item, index) => (
                <li key={item.id} className="group/queued flex min-h-9 items-center gap-1.5 rounded-lg py-0.5 pl-1.5 pr-0.5 hover:bg-[var(--secondary)]">
                  <span className="w-4 shrink-0 text-[11px] text-[var(--muted-foreground-3)]">{index + 1}</span>
                  <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--fg)]">{item.text}</span>
                  <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/queued:opacity-100 group-focus-within/queued:opacity-100 [@media(hover:none)]:opacity-100">
                    <button
                      type="button"
                      aria-label="Edit queued message"
                      title={value.trim() === "" ? "Move this message back into the composer" : "Clear the composer to edit"}
                      disabled={value.trim() !== ""}
                      onClick={() => queue.onEditItem(item.id)}
                      className="inline-flex size-8 items-center justify-center rounded-full text-[var(--muted-foreground-1)] hover:text-[var(--fg)] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                    >
                      <Pencil className="size-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove queued message ${index + 1}`}
                      onClick={() => queue.onRemoveItem(item.id)}
                      className="inline-flex size-8 items-center justify-center rounded-full text-[var(--muted-foreground-1)] hover:text-[var(--destructive)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        ) : null}
        <label htmlFor="chat-message" className="sr-only">Message {agentName}</label>
        <textarea
          ref={resolvedTextareaRef}
          id="chat-message"
          aria-label={`Message ${agentName}`}
          value={value}
          disabled={busy && !streaming}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          rows={1}
          maxLength={8000}
          className="max-h-40 min-h-12 w-full min-w-0 resize-none bg-transparent px-2 py-2.5 text-sm leading-5 text-[var(--fg)] placeholder:text-[var(--muted-foreground-3)] focus:outline-none disabled:opacity-60"
        />
        <div className="flex items-center gap-1 px-0.5 text-[var(--muted-foreground-1)]">
          <div ref={toolsRef} className="relative shrink-0">
            <button
              type="button"
              aria-label="Add to message"
              title={hasToolsMenu ? "Add to message" : "Attachments are not available in Chat yet"}
              aria-haspopup={hasToolsMenu ? "menu" : undefined}
              aria-expanded={hasToolsMenu ? toolsOpen : undefined}
              disabled={!hasToolsMenu}
              onClick={() => setToolsOpen((open) => !open)}
              className={`${ICON_BUTTON} disabled:cursor-not-allowed disabled:opacity-40`}
            >
              <Plus aria-hidden="true" className="size-4" />
            </button>
            {toolsOpen ? (
              <div role="menu" aria-label="Add to message" className="absolute bottom-full left-0 z-20 mb-2 w-60 rounded-xl border border-[var(--border-1)] bg-[var(--popover)] p-1.5 text-sm text-[var(--fg)] shadow-overlay">
                {onAttach ? (
                  <button type="button" role="menuitem" className={MENU_ITEM} onClick={() => { setToolsOpen(false); onAttach(); }}>
                    <Paperclip aria-hidden="true" className="size-4" />Attach a file
                  </button>
                ) : null}
                {onToggleLookup && lookups.length ? (
                  <div role="group" aria-label="Tools for this message">
                    <p className="px-2.5 pb-1 pt-2 text-xs text-[var(--muted-foreground-2)]">Tools for this message</p>
                    {lookups.map((lookup) => {
                      const Icon = lookup.id === "browser" ? Monitor : lookup.id === "web_search" ? Globe2 : BookOpen;
                      return (
                        <button
                          key={lookup.id}
                          type="button"
                          role="menuitemcheckbox"
                          aria-checked={lookup.on}
                          disabled={!lookup.available || streaming}
                          title={lookup.available
                            ? lookup.id === "browser" ? `${lookup.on ? "Turn off" : "Turn on"} the browser for Chat in this thread. Saved sign-in requires your approval.`
                            : `${lookup.on ? "Turn off" : "Turn on"} the ${lookup.label.toLowerCase()} lookup.${
                              lookup.id === "knowledge_search" ? " It searches your personal files and notes." : ""
                            } It stays on for later Chat messages until you turn it off.`
                            : lookup.unavailableReason}
                          onClick={() => onToggleLookup(lookup.id)}
                          className={MENU_ITEM}
                        >
                          <Icon aria-hidden="true" className="size-4" />
                          <span className="flex-1">{lookup.label}</span>
                          {lookup.on ? <Check aria-hidden="true" className="size-4 text-[var(--text-link)]" /> : null}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
                {onCreateChange ? (
                  <div role="group" aria-label="Create for this message">
                    <p className="px-2.5 pb-1 pt-2 text-xs text-[var(--muted-foreground-2)]">Create one output, this message only</p>
                    {CREATE_CHOICES.map((choice) => (
                      <button
                        key={choice}
                        type="button"
                        role="menuitemradio"
                        aria-checked={createChoice === choice}
                        disabled={busy || streaming}
                        onClick={() => { onCreateChange(createChoice === choice ? undefined : choice); setToolsOpen(false); }}
                        className={MENU_ITEM}
                      >
                        <span className="flex-1">{choice.charAt(0).toUpperCase() + choice.slice(1)}</span>
                        {createChoice === choice ? <Check aria-hidden="true" className="size-4 text-[var(--text-link)]" /> : null}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
          <button
            type="button"
            aria-label="Mention"
            aria-haspopup={onMention ? "menu" : undefined}
            aria-expanded={onMention ? Boolean(mentionOpen) : undefined}
            onClick={onMention}
            className={ICON_BUTTON}
          >
            <AtSign aria-hidden="true" className="size-4" />
          </button>
          <button
            type="button"
            aria-label={voice.recording ? "Stop voice input" : "Voice input"}
            disabled={busy || streaming || voice.busy}
            onClick={voice.toggle}
            className={`${ICON_BUTTON} disabled:opacity-50`}
          >
            <Mic aria-hidden="true" className={`size-4 ${voice.recording ? "text-[var(--destructive)]" : ""}`} />
          </button>
          {activeChips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              aria-label={`Turn off ${chip.label}`}
              disabled={streaming}
              onClick={chip.clear}
              className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-full bg-[var(--primary-soft)] px-2.5 text-[11px] font-medium text-[var(--text-link)] transition-colors hover:opacity-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-50 touch:min-h-11"
            >
              {chip.label}
              <X aria-hidden="true" className="size-3" />
            </button>
          ))}
          <span className="sr-only min-w-0 flex-1 truncate px-2 text-[11px] text-[var(--muted-foreground-3)] [@container(min-width:36rem)]:not-sr-only">
            {streaming ? (
              <span role="status" aria-live="polite" className="inline-flex items-center gap-1.5">
                <LoaderCircle className="size-3 animate-spin" aria-hidden="true" />
                {agentName} is responding
              </span>
            ) : "Enter to send · Shift+Enter for a new line"}
          </span>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {failed ? (
              <button
                type="button"
                onClick={onRetry}
                disabled={busy || streaming}
                className="inline-flex min-h-8 items-center rounded-full px-2 text-[11px] font-medium text-[var(--muted-foreground-1)] hover:text-[var(--fg)] transition-colors disabled:cursor-not-allowed disabled:opacity-50 touch:min-h-11"
                aria-label="Retry response"
              >
                Retry response
              </button>
            ) : null}
            {streaming ? (
              <button
                type="button"
                onClick={onStop}
                className="inline-flex min-h-8 items-center gap-1 rounded-full px-2 text-[11px] font-medium text-[var(--muted-foreground-1)] hover:bg-[var(--destructive-soft)] hover:text-[var(--destructive)] transition-colors touch:min-h-11"
                aria-label="Stop response"
              >
                <Square className="size-3" aria-hidden="true" />
                Stop
              </button>
            ) : null}
            {onPrepareWork ? (
              <button
                type="button"
                onClick={onPrepareWork}
                disabled={busy || streaming || !value.trim()}
                title="Review this draft's target, employee and instructions in Work. Execution requires human approval."
                className="inline-flex min-h-8 items-center rounded-full px-2.5 text-[11px] font-medium text-[var(--text-link)] transition-colors hover:bg-[var(--primary-soft)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] touch:min-h-11"
              >
                Review as work
              </button>
            ) : null}
            <button
              type="submit"
              disabled={value.trim() === "" || (streaming ? !queue : busy)}
              title={streaming && queue ? "Queue this message to send when the response finishes" : undefined}
              className="inline-flex size-11 items-center justify-center rounded-full bg-[var(--primary)] text-[var(--primary-text)] transition-all hover:opacity-90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
              aria-label={streaming && queue ? "Queue message" : "Send message"}
            >
              <ArrowUp className="size-4" strokeWidth={2.5} aria-hidden="true" />
            </button>
          </div>
        </div>
        {children}
        {computerRunId ? (
          <label key={computerRunId} className="flex min-h-9 items-center gap-2 border-t border-[var(--line)] px-1 pt-1.5 text-[11px] text-[var(--muted-foreground-1)] touch:min-h-11">
            <input type="checkbox" name="useComputer" disabled={busy || streaming} />
            Use this run’s cloud computer for this message
          </label>
        ) : null}
      </form>
      <p className="mt-1.5 text-center text-[11px] leading-4 text-[var(--muted-foreground-3)]">
        {agentName} can make mistakes. Check important info.
      </p>
    </div>
  );
}
