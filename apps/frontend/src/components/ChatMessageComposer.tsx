import { type FormEvent, type JSX, type KeyboardEvent, type ReactNode, type RefObject, useEffect, useRef } from "react";
import { ArrowUp, AtSign, BookOpen, Globe2, ListEnd, LoaderCircle, Mic, Monitor, Pencil, Plus, Square, X } from "lucide-react";
import type { ChatLookupId, ChatLookupOption } from "../chat-lookups";
import { useVoiceInput } from "../hooks/useVoiceInput";

const CREATE_CHOICES = ["image", "video", "report", "page"] as const;
export type ChatCreateChoice = typeof CREATE_CHOICES[number];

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
        className="w-full [container-type:inline-size] rounded-[var(--radius-card-lg)] border border-[var(--input-border)] bg-[var(--input)] shadow-[var(--shadow-card)] flex flex-col px-2 py-2 relative group focus-within:border-[var(--ring)] transition-colors"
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
        <div className="flex items-end gap-1">
          <button
            type="button"
            aria-label="Add to message"
            title={onAttach ? "Add to message" : "Attachments are not available in Chat yet"}
            disabled={!onAttach}
            onClick={onAttach}
            className="mb-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-full text-[var(--muted-foreground-1)] transition-colors hover:bg-[var(--secondary)] hover:text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-40 touch:size-11"
          >
            <Plus aria-hidden="true" className="size-4" />
          </button>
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
          className="max-h-40 min-h-10 min-w-0 flex-1 resize-none bg-transparent px-1 py-2.5 text-sm leading-5 text-[var(--fg)] placeholder:text-[var(--muted-foreground-3)] focus:outline-none disabled:opacity-60"
        />
        <button
              type="submit"
              disabled={value.trim() === "" || (streaming ? !queue : busy)}
              title={streaming && queue ? "Queue this message to send when the response finishes" : undefined}
              className="inline-flex items-center justify-center size-11 rounded-full bg-[var(--primary)] text-[var(--primary-text)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 transition-all active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
              aria-label={streaming && queue ? "Queue message" : "Send message"}
          >
            <ArrowUp className="size-4" strokeWidth={2.5} aria-hidden="true" />
          </button>
        </div>
        <div className="flex items-center gap-1 overflow-x-auto px-1 pb-0.5 pt-1 text-[var(--muted-foreground-1)]">
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              aria-label={voice.recording ? "Stop voice input" : "Voice input"}
              disabled={busy || streaming || voice.busy}
              onClick={voice.toggle}
              className="inline-flex size-9 items-center justify-center rounded-full hover:bg-[var(--secondary)] text-[var(--muted-foreground-1)] hover:text-[var(--fg)] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] disabled:opacity-50 touch:size-11"
            >
              <Mic aria-hidden="true" className={`size-3.5 ${voice.recording ? "text-[var(--destructive)]" : ""}`} />
            </button>
            <button
              type="button"
              aria-label="Mention"
              aria-haspopup={onMention ? "menu" : undefined}
              aria-expanded={onMention ? Boolean(mentionOpen) : undefined}
              onClick={onMention}
              className="inline-flex size-9 items-center justify-center rounded-full hover:bg-[var(--secondary)] text-[var(--muted-foreground-1)] hover:text-[var(--fg)] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] touch:size-11"
            >
              <AtSign aria-hidden="true" className="size-3.5" />
            </button>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {onToggleLookup && lookups.length ? (
              <div role="group" aria-label="Tools for this message" className="flex shrink-0 items-center gap-1">
                {lookups.map((lookup) => {
                  const Icon = lookup.id === "browser" ? Monitor : lookup.id === "web_search" ? Globe2 : BookOpen;
                  return (
                    <button
                      key={lookup.id}
                      type="button"
                      aria-pressed={lookup.on}
                      disabled={!lookup.available || streaming}
                      title={lookup.available
                        ? lookup.id === "browser" ? `${lookup.on ? "Turn off" : "Turn on"} the browser for Chat in this thread. Saved sign-in requires your approval.`
                        : `${lookup.on ? "Turn off" : "Turn on"} the ${lookup.label.toLowerCase()} lookup.${
                          lookup.id === "knowledge_search" ? " It searches your personal files and notes." : ""
                        } It stays on for later Chat messages until you turn it off.`
                        : lookup.unavailableReason}
                      onClick={() => onToggleLookup(lookup.id)}
                      className={`inline-flex min-h-8 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-50 touch:min-h-11 ${
                        lookup.on
                          ? "bg-[var(--primary-soft)] text-[var(--text-link)]"
                          : "bg-[var(--surface-muted)]/50 text-[var(--muted-foreground-1)] hover:bg-[var(--secondary)] hover:text-[var(--fg)]"
                      }`}
                    >
                      <Icon aria-hidden="true" className="size-3" />
                      {lookup.label}
                    </button>
                  );
                })}
              </div>
            ) : null}
            {onCreateChange ? (
              <select
                aria-label="Create for this message"
                title="Choose one output for this message only. Choose None to clear."
                value={createChoice ?? ""}
                onChange={(event) => onCreateChange(CREATE_CHOICES.find((choice) => choice === event.target.value))}
                disabled={busy || streaming}
                className="min-h-8 max-w-full rounded-full border border-transparent bg-[var(--surface-muted)]/50 px-2.5 text-[11px] font-medium text-[var(--muted-foreground-1)] hover:text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] disabled:opacity-50 touch:min-h-11"
              >
                <option value="">Create: None</option>
                {CREATE_CHOICES.map((choice) => <option key={choice} value={choice}>{choice.charAt(0).toUpperCase() + choice.slice(1)}</option>)}
              </select>
            ) : null}
          </div>
          <span className="sr-only min-w-0 shrink-0 whitespace-nowrap text-[10px] font-mono text-[var(--muted-foreground-3)] [@container(min-width:42rem)]:not-sr-only">
            {streaming ? (
              <span role="status" aria-live="polite" className="inline-flex items-center gap-1.5">
                <LoaderCircle className="size-3 animate-spin" aria-hidden="true" />
                SHIBA IS RESPONDING
              </span>
            ) : lookups.some((lookup) => lookup.on)
              ? `CHAT MODE · ${lookups.filter((lookup) => lookup.on).map((lookup) => lookup.id === "browser" ? "BROWSER" : `${lookup.label.toUpperCase()} LOOKUP`).join(" + ")}`
              : "CHAT MODE"}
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
          </div>
        </div>
        {children}
        {computerRunId ? (
          <label key={computerRunId} className="flex min-h-9 items-center gap-2 border-t border-[var(--line)] px-1 pt-1.5 text-[11px] text-[var(--muted-foreground-1)] touch:min-h-11">
            <input type="checkbox" name="useComputer" disabled={busy || streaming} />
            Use this run’s cloud computer for this message
          </label>
        ) : null}
        {onPrepareWork ? (
          <aside aria-label="Turn this draft into work" className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-[var(--line)] px-1 pt-2 text-[11px] leading-4 text-[var(--muted-foreground-2)]">
            <p className="min-w-0 flex-1 basis-56">Ready to delegate? Review this draft’s target, employee and instructions in Work. Execution requires human approval.</p>
            <button type="button" onClick={onPrepareWork} disabled={busy || streaming || !value.trim()}
              className="min-h-8 shrink-0 rounded-[var(--radius-control)] px-2 font-medium text-[var(--text-link)] transition-colors hover:bg-[var(--primary-soft)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] touch:min-h-11">
              Review as work
            </button>
          </aside>
        ) : null}
      </form>
      <p className="mt-1.5 text-center text-[11px] leading-4 text-[var(--muted-foreground-3)]">
        {agentName} can make mistakes. Check important info.
      </p>
    </div>
  );
}
