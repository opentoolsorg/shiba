import { useEffect, useRef, type FormEvent, type JSX, type RefObject } from "react";
import { ArrowUp, AtSign, Camera, Paperclip, X } from "lucide-react";
import { isImeComposing } from "../../ime";
import { composerBoxClass, composerIconButtonClass, composerSendButtonClass } from "../ui/button-classes";
import { MentionMenu, useMentionAutocomplete, type MentionMember } from "./MentionAutocomplete";

const MAX_HEIGHT = 160;

export function RoomComposer({ value, onChange, onSubmit, members, selfUserId, input, fileInput, file, onFile, onScreenshot, replying, onStopReplying, busy, hint, placeholder = "Message this group…" }: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
  members: MentionMember[];
  selfUserId: string;
  input: RefObject<HTMLTextAreaElement | null>;
  fileInput: RefObject<HTMLInputElement | null>;
  file: File | null;
  onFile: (file: File | null) => void;
  onScreenshot?: () => void;
  /** The open thread takes the next message, so the box says so. */
  replying: boolean;
  onStopReplying: () => void;
  busy: boolean;
  /** Who reads the message, and what an AI employee does with it. */
  hint: string;
  placeholder?: string;
}): JSX.Element {
  const form = useRef<HTMLFormElement>(null);
  const mentions = useMentionAutocomplete({ members, selfUserId, value, setValue: onChange, input });
  useEffect(() => {
    const area = input.current;
    if (!area) return;
    area.style.height = "0px";
    area.style.height = `${Math.min(area.scrollHeight, MAX_HEIGHT)}px`;
  }, [input, value]);

  const startMention = () => {
    const at = input.current?.selectionStart ?? value.length;
    const token = at > 0 && !/\s/.test(value[at - 1]!) ? " @" : "@";
    mentions.onChange(`${value.slice(0, at)}${token}${value.slice(at)}`, at + token.length);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(at + token.length, at + token.length);
    });
  };
  const removeFile = () => {
    if (fileInput.current) fileInput.current.value = "";
    onFile(null);
    input.current?.focus();
  };

  return (
    <div className="mx-auto w-full max-w-3xl shrink-0 px-2 pb-[max(0.5rem,var(--shiba-page-bottom))] @3xl:px-4">
      <form ref={form} onSubmit={onSubmit} className={`${composerBoxClass} relative flex flex-col gap-1 px-2.5 py-2`}>
        <MentionMenu options={mentions.options} active={mentions.active} onPick={mentions.insert} />
        {replying ? (
          <p className="flex items-center gap-1 px-2 text-[12px] font-medium text-(--text-link)">
            Replying in the thread
            <button type="button" aria-label="Reply to the room instead" title="Reply to the room instead" onClick={onStopReplying} className="inline-flex size-6 items-center justify-center rounded-full hover:bg-(--secondary) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) touch:size-11">
              <X aria-hidden="true" className="size-3" />
            </button>
          </p>
        ) : null}
        <textarea
          ref={input}
          aria-label="Message"
          value={value}
          onChange={(event) => mentions.onChange(event.target.value, event.target.selectionStart)}
          onSelect={(event) => mentions.onSelect(event.currentTarget.selectionStart)}
          onKeyDown={(event) => {
            // Enter that only commits text from an input method belongs to that input method.
            if (isImeComposing(event.nativeEvent)) return;
            mentions.onKeyDown(event);
            if (event.defaultPrevented || event.key !== "Enter" || event.shiftKey) return;
            event.preventDefault();
            if (!busy && value.trim()) form.current?.requestSubmit();
          }}
          maxLength={5000}
          rows={1}
          placeholder={replying ? "Reply in this thread…" : placeholder}
          className="max-h-40 min-h-10 w-full min-w-0 resize-none bg-transparent px-2 pb-1 pt-2 text-base leading-6 text-(--fg) placeholder:text-(--muted-foreground-3) focus:outline-hidden sm:text-[15px]"
        />
        <div className="flex min-w-0 items-center gap-1">
          <label
            title={file ? file.name : "Attach a file"}
            className={file
              ? "inline-flex min-h-9 min-w-0 cursor-pointer items-center gap-1.5 rounded-full bg-(--secondary) px-3 text-[12px] font-medium text-(--fg) has-focus-visible:outline-solid has-focus-visible:outline-2 has-focus-visible:outline-(--ring) touch:min-h-11"
              : `${composerIconButtonClass} cursor-pointer has-focus-visible:outline-solid has-focus-visible:outline-2 has-focus-visible:outline-(--ring)`}
          >
            <Paperclip aria-hidden="true" className="size-4 shrink-0" />
            {file ? <span className="truncate">{file.name}</span> : null}
            <input ref={fileInput} type="file" className="sr-only" aria-label="Attach file" onChange={(event) => onFile(event.currentTarget.files?.[0] ?? null)} />
          </label>
          {file ? (
            <button type="button" aria-label={`Remove ${file.name}`} title="Remove file" onClick={removeFile} className={composerIconButtonClass}>
              <X aria-hidden="true" className="size-3.5" />
            </button>
          ) : null}
          <button type="button" aria-label="Mention" title="Mention a person or an AI employee" onClick={startMention} className={composerIconButtonClass}>
            <AtSign aria-hidden="true" className="size-4" />
          </button>
          {onScreenshot ? (
            <button type="button" aria-label="Screenshot" title="Screenshot" onClick={onScreenshot} className={composerIconButtonClass}>
              <Camera aria-hidden="true" className="size-4" />
            </button>
          ) : null}
          <span aria-hidden="true" className={`ml-auto hidden truncate px-2 text-[12px] text-(--muted-foreground-3) @2xl/chat:inline ${value.trim() ? "" : "invisible"}`}>↵ send · ⇧↵ new line</span>
          <button type="submit" aria-label="Send" title="Send" disabled={busy || !value.trim()} className={`${composerSendButtonClass} @max-2xl/chat:ml-auto`}>
            <ArrowUp aria-hidden="true" className="size-4" strokeWidth={2.5} />
          </button>
        </div>
      </form>
      <p className="mt-1 text-center text-[12px] leading-4 text-(--muted-foreground-3)">
        {hint}
      </p>
    </div>
  );
}
