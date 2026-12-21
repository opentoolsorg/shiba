import { type FormEvent, type JSX, type KeyboardEvent, type ReactNode, type RefObject, useEffect, useId, useRef } from "react";
import { ArrowUp, AtSign, BookOpen, Globe2, ListChecks, ListEnd, LoaderCircle, Mic, Monitor, Paperclip, Pencil, Plus, Square, X } from "lucide-react";
import type { RunAttachment } from "@shiba/shared";
import type { ChatLookupId, ChatLookupOption } from "../chat-lookups";
import { useVoiceInput } from "../hooks/useVoiceInput";
import { isImeComposing } from "../ime";
import { formatBytes } from "../ui-helpers";
import { ComposerModelNotice, useComposerModelGate } from "./ComposerModelGate";
import type { MenuController } from "@ui-sdk/react/menu";
import { Menu, MenuCheckboxItem, MenuContent, MenuGroup, MenuGroupLabel, MenuItem, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "./ui/Menu";

const CREATE_CHOICES = ["image", "video", "report", "page", "spreadsheet", "slides", "document", "chart"] as const;
export type ChatCreateChoice = typeof CREATE_CHOICES[number];

const ICON_BUTTON = "inline-flex size-9 shrink-0 items-center justify-center rounded-full text-(--muted-foreground-1) transition-colors hover:bg-(--secondary) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) touch:size-11";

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
  onAttachFiles,
  attachments = [],
  attachmentsUploading = false,
  onRemoveAttachment,
  mentionMenu,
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
  onAttachFiles?: (files: File[]) => void;
  attachments?: readonly RunAttachment[];
  attachmentsUploading?: boolean;
  onRemoveAttachment?: (name: string) => void;
  /** Connects the Mention button to a menu the parent renders; without it there is no Mention button. */
  mentionMenu?: MenuController;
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
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const localTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const resolvedTextareaRef = textareaRef ?? localTextareaRef;
  // With no usable model the draft stays editable, but nothing sends or queues.
  const { blocked: modelBlocked } = useComposerModelGate();
  const modelReasonId = useId();
  const voice = useVoiceInput({
    disabled: busy || streaming,
    onTranscript: (text) => onChange(value.trim() ? `${value.trim()} ${text}` : text),
  });

  const hasToolsMenu = Boolean(onAttachFiles || (onToggleLookup && lookups.length) || onCreateChange);
  const activeChips = [
    ...lookups.filter((lookup) => lookup.on && onToggleLookup).map((lookup) => ({ key: lookup.id, label: lookup.label, clear: () => onToggleLookup?.(lookup.id) })),
    ...(createChoice && onCreateChange ? [{ key: "create", label: `Create ${createChoice}`, clear: () => onCreateChange(undefined) }] : []),
  ];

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
    if (event.key === "Enter" && !event.shiftKey && !isImeComposing(event.nativeEvent)) {
      event.preventDefault();
      if (modelBlocked) return;
      if (streaming) {
        enqueueDraft();
        return;
      }
      if (!busy && !attachmentsUploading && value.trim() !== "") {
        formRef.current?.requestSubmit();
      }
    }
  };

  return (
    <div className="w-full max-w-3xl mx-auto flex flex-col">
      <ComposerModelNotice id={modelReasonId} className="mb-2" />
      <form
        ref={formRef}
        id="chat-message-composer"
        data-testid="chat-composer"
        aria-label="Chat composer"
        onSubmit={(event) => {
          if (modelBlocked) {
            event.preventDefault();
            return;
          }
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
        className="w-full @container rounded-[24px] border border-(--input-border) bg-(--input) shadow-composer flex flex-col gap-1 px-2.5 pt-2 pb-2 relative group transition-[border-color,box-shadow] focus-within:border-[color-mix(in_oklch,var(--ring)_60%,var(--input-border))] focus-within:shadow-[0_0_0_4px_color-mix(in_oklch,var(--ring)_14%,transparent),0_8px_24px_-12px_color-mix(in_oklch,var(--fg)_18%,transparent)]"
      >
        {queue && queue.items.length > 0 ? (
          <div role="group" aria-label="Queued messages" data-testid="chat-queue" className="flex flex-col gap-0.5 border-b border-(--line) pb-2">
            <div className="flex items-center gap-1.5 px-1 text-[12px] text-(--muted-foreground-2)">
              <ListEnd className="size-3.5" aria-hidden="true" />
              <span>{queue.items.length} queued</span>
              <span className="ml-auto truncate max-sm:hidden">
                {queue.paused ? "Paused until you send a message" : streaming ? "Sends when the response finishes" : "Sending"}
              </span>
            </div>
            <ol className="m-0 list-none p-0">
              {queue.items.map((item, index) => (
                <li key={item.id} className="group/queued flex min-h-9 touch:min-h-11 items-center gap-1.5 rounded-lg py-0.5 pl-1.5 pr-0.5 hover:bg-(--secondary)">
                  <span className="w-4 shrink-0 text-[12px] text-(--muted-foreground-3)">{index + 1}</span>
                  <span className="min-w-0 flex-1 truncate text-[13px] text-(--fg)">{item.text}</span>
                  <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/queued:opacity-100 group-focus-within/queued:opacity-100 [@media(hover:none)]:opacity-100">
                    <button
                      type="button"
                      aria-label="Edit queued message"
                      title={value.trim() === "" ? "Move this message back into the composer" : "Clear the composer to edit"}
                      disabled={value.trim() !== ""}
                      onClick={() => queue.onEditItem(item.id)}
                      className="inline-flex size-8 touch:size-11 items-center justify-center rounded-full text-(--muted-foreground-1) hover:text-(--fg) disabled:opacity-50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
                    >
                      <Pencil className="size-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove queued message ${index + 1}`}
                      onClick={() => queue.onRemoveItem(item.id)}
                      className="inline-flex size-8 touch:size-11 items-center justify-center rounded-full text-(--muted-foreground-1) hover:text-(--destructive) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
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
        {attachments.length > 0 || attachmentsUploading ? (
          <fieldset className="m-0 flex min-w-0 flex-wrap items-center gap-1.5 border-0 px-1 pt-1" aria-label="Attached files">
            {attachments.map((file) => (
              <span
                key={file.name}
                className="inline-flex items-center gap-1 rounded-button border border-(--border-1) bg-(--card) px-2 py-0.5 text-[12px] font-medium text-(--fg)"
              >
                <Paperclip aria-hidden="true" className="size-2.5 text-(--muted-foreground-2)" />
                <span className="max-w-48 truncate">{file.name}</span>
                <span className="text-(--muted-foreground-2)">({formatBytes(file.size)})</span>
                {onRemoveAttachment ? (
                  <button
                    type="button"
                    aria-label={`Remove ${file.name}`}
                    onClick={() => onRemoveAttachment(file.name)}
                    className="inline-flex size-5 items-center justify-center rounded-full text-(--muted-foreground-2) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
                  >
                    <X aria-hidden="true" className="size-2.5" />
                  </button>
                ) : null}
              </span>
            ))}
            {attachmentsUploading ? <span role="status" className="text-[12px] font-medium text-(--muted-foreground-2)">Uploading…</span> : null}
          </fieldset>
        ) : null}
        <textarea
          ref={resolvedTextareaRef}
          id="chat-message"
          data-composer-input
          aria-label={`Message ${agentName}`}
          value={value}
          disabled={busy && !streaming}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          rows={1}
          maxLength={8000}
          className="max-h-48 min-h-14 w-full min-w-0 resize-none bg-transparent px-2 pt-2 pb-1 text-[15px] leading-6 text-(--fg) placeholder:text-(--muted-foreground-3) focus:outline-hidden disabled:opacity-60"
        />
        <div className="flex items-center gap-1 px-0.5 text-(--muted-foreground-1)">
          <Menu>
            <MenuTrigger
              disabled={!hasToolsMenu}
              aria-label="Add to message"
              title={hasToolsMenu ? "Add to message" : "Attachments are not available in Chat yet"}
              className={`${ICON_BUTTON} disabled:cursor-not-allowed disabled:opacity-40`}
            >
              <Plus aria-hidden="true" className="size-4" />
            </MenuTrigger>
            <MenuContent side="top" align="start" className="w-60">
              {onAttachFiles ? (
                <MenuItem value="attach" disabled={attachmentsUploading} onSelect={() => fileInputRef.current?.click()}>
                  <Paperclip aria-hidden="true" className="size-4" />Attach a file
                </MenuItem>
              ) : null}
              {onToggleLookup && lookups.length ? (
                <MenuGroup>
                  <MenuGroupLabel>Tools for this message</MenuGroupLabel>
                  {lookups.map((lookup) => {
                    const Icon = lookup.id === "browser" ? Monitor : lookup.id === "web_search" ? Globe2 : BookOpen;
                    return (
                      <MenuCheckboxItem
                        key={lookup.id}
                        value={lookup.id}
                        checked={lookup.on}
                        onCheckedChange={() => onToggleLookup(lookup.id)}
                        disabled={!lookup.available || streaming}
                        title={lookup.available
                          ? lookup.id === "browser" ? `${lookup.on ? "Turn off" : "Turn on"} the browser for Chat in this thread. Saved sign-in requires your approval.`
                          : `${lookup.on ? "Turn off" : "Turn on"} the ${lookup.label.toLowerCase()} lookup.${
                            lookup.id === "knowledge_search" ? " It searches your personal files and notes." : ""
                          } It stays on for later Chat messages until you turn it off.`
                          : lookup.unavailableReason}
                      >
                        <Icon aria-hidden="true" className="size-4" />
                        {lookup.label}
                      </MenuCheckboxItem>
                    );
                  })}
                </MenuGroup>
              ) : null}
              {onCreateChange ? (
                <MenuGroup>
                  <MenuGroupLabel>Create one output, this message only</MenuGroupLabel>
                  <MenuRadioGroup value={createChoice ?? ""} onValueChange={(choice) => onCreateChange(CREATE_CHOICES.find((option) => option === choice))}>
                    {CREATE_CHOICES.map((choice) => (
                      <MenuRadioItem
                        key={choice}
                        value={choice}
                        closeOnSelect
                        disabled={busy || streaming}
                        onClick={() => { if (createChoice === choice) onCreateChange(undefined); }}
                        onKeyDown={(event) => { if (createChoice === choice && (event.key === "Enter" || event.key === " ")) onCreateChange(undefined); }}
                      >
                        {choice.charAt(0).toUpperCase() + choice.slice(1)}
                      </MenuRadioItem>
                    ))}
                  </MenuRadioGroup>
                </MenuGroup>
              ) : null}
            </MenuContent>
          </Menu>
          {mentionMenu ? (
            <MenuTrigger controller={mentionMenu} aria-label="Mention" className={ICON_BUTTON}>
              <AtSign aria-hidden="true" className="size-4" />
            </MenuTrigger>
          ) : null}
          <button
            type="button"
            aria-label={voice.recording ? "Stop voice input" : "Voice input"}
            disabled={busy || streaming || voice.busy}
            onClick={voice.toggle}
            className={`${ICON_BUTTON} disabled:opacity-50`}
          >
            <Mic aria-hidden="true" className={`size-4 ${voice.recording ? "text-(--destructive)" : ""}`} />
          </button>
          {activeChips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              aria-label={`Turn off ${chip.label}`}
              disabled={streaming}
              onClick={chip.clear}
              className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-full bg-(--primary-soft) px-2.5 text-[12px] font-medium text-(--text-link) transition-colors hover:opacity-80 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) disabled:cursor-not-allowed disabled:opacity-50 touch:min-h-11"
            >
              {chip.label}
              <X aria-hidden="true" className="size-3" />
            </button>
          ))}
          <span className="sr-only min-w-0 flex-1 truncate px-2 text-[12px] text-(--muted-foreground-3) [@container(min-width:36rem)]:not-sr-only">
            {streaming ? (
              <span role="status" aria-live="polite" className="inline-flex items-center gap-1.5">
                <LoaderCircle className="size-3 animate-spin" aria-hidden="true" />
                {agentName} is responding
                {queue && !modelBlocked && value.trim() !== "" ? <span aria-hidden="true" data-testid="composer-key-hint">· ↵ queue</span> : null}
              </span>
            ) : value.trim() !== "" && !modelBlocked && !busy ? (
              <span aria-hidden="true" data-testid="composer-key-hint">↵ send · ⇧↵ new line</span>
            ) : null}
          </span>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {failed ? (
              <button
                type="button"
                onClick={onRetry}
                disabled={busy || streaming}
                className="inline-flex min-h-8 items-center rounded-full px-2 text-[12px] font-medium text-(--muted-foreground-1) hover:text-(--fg) transition-colors disabled:cursor-not-allowed disabled:opacity-50 touch:min-h-11"
                aria-label="Retry response"
              >
                Retry response
              </button>
            ) : null}
            {streaming ? (
              <button
                type="button"
                onClick={onStop}
                className="inline-flex min-h-8 items-center gap-1 rounded-full px-2 text-[12px] font-medium text-(--muted-foreground-1) hover:bg-(--destructive-soft) hover:text-(--destructive) transition-colors touch:min-h-11"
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
                disabled={busy || !value.trim()}
                title="Review the employee, target and instructions before anything runs. Execution requires human approval."
                className="inline-flex min-h-9 min-w-9 justify-center items-center gap-1.5 rounded-full border border-(--border-1) bg-(--card) px-2.5 [@container(min-width:26rem)]:px-3 text-[13px] font-medium text-(--fg) transition-colors hover:border-[color-mix(in_oklch,var(--primary)_40%,var(--border-1))] hover:bg-(--primary-soft) disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) touch:min-h-11"
              >
                <ListChecks className="size-3.5" aria-hidden="true" />
                <span className="sr-only [@container(min-width:26rem)]:not-sr-only">Turn into task</span>
              </button>
            ) : null}
            <button
              type="submit"
              disabled={modelBlocked || attachmentsUploading || value.trim() === "" || (streaming ? !queue : busy)}
              aria-describedby={modelBlocked ? modelReasonId : undefined}
              title={streaming && queue && !modelBlocked ? "Queue this message to send when the response finishes" : undefined}
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-(--primary) text-(--primary-text) transition hover:opacity-90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
              aria-label={streaming && queue ? "Queue message" : "Send message"}
            >
              <ArrowUp className="size-4" strokeWidth={2.5} aria-hidden="true" />
            </button>
          </div>
        </div>
        {children}
        {onAttachFiles ? (
          <input
            ref={fileInputRef}
            type="file"
            multiple
            tabIndex={-1}
            className="sr-only"
            aria-hidden="true"
            onChange={(event) => {
              const files = event.target.files ? Array.from(event.target.files) : [];
              if (files.length > 0) onAttachFiles(files);
              event.target.value = "";
            }}
          />
        ) : null}
        {computerRunId ? (
          <label key={computerRunId} className="flex min-h-9 items-center gap-2 border-t border-(--line) px-1 pt-1.5 text-[12px] text-(--muted-foreground-1) touch:min-h-11">
            <input type="checkbox" name="useComputer" disabled={busy || streaming} />
            Use this run’s cloud computer for this message
          </label>
        ) : null}
      </form>
      <p className="mt-1.5 text-center text-[12px] leading-4 text-(--muted-foreground-3)">
        {agentName} can make mistakes. Check important info.
      </p>
    </div>
  );
}
