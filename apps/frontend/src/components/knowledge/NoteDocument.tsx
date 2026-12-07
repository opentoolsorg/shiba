import { useEffect, useRef, useState } from "react";
import { EditorContent, type Editor } from "@tiptap/react";
import type { KnowledgeNote } from "@shiba/shared";
import { AlignCenter, AlignLeft, AlignRight, Bold, ChevronRight, Italic, Heading1, Heading2, Highlighter, List, ListOrdered, ListTodo, Code, MessageSquare, Pencil, Strikethrough, Underline } from "lucide-react";
import { NoteSuggestions } from "./NoteSuggestions";
import { ToolbarControlButton, ToolbarRoot } from "../ui/Controls";

export function NoteDocument({ editor, notes, title, loading, saveStatus, readOnly = false, chatOpen = false, onToggleChat, onTitleChange, onSave }: {
  editor: Editor; notes: KnowledgeNote[]; title: string; loading: boolean; saveStatus: string; readOnly?: boolean; chatOpen?: boolean; onToggleChat?: () => void;
  onTitleChange: (value: string) => void; onSave: () => Promise<void>;
}) {
  const titleRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (titleRef.current) { titleRef.current.style.height = "auto"; titleRef.current.style.height = `${titleRef.current.scrollHeight}px`; }
  }, [title]);
  const [formatOpen, setFormatOpen] = useState(false);
  const actions = [
    { label: "Heading 1", icon: Heading1, active: editor.isActive("heading", { level: 1 }), run: () => editor.chain().focus().toggleHeading({ level: 1 }).run() },
    { label: "Heading 2", icon: Heading2, active: editor.isActive("heading", { level: 2 }), run: () => editor.chain().focus().toggleHeading({ level: 2 }).run() },
    { label: "Bold", icon: Bold, active: editor.isActive("bold"), run: () => editor.chain().focus().toggleBold().run() },
    { label: "Italic", icon: Italic, active: editor.isActive("italic"), run: () => editor.chain().focus().toggleItalic().run() },
    { label: "Underline", icon: Underline, active: editor.isActive("underline"), run: () => editor.chain().focus().toggleUnderline().run() },
    { label: "Strikethrough", icon: Strikethrough, active: editor.isActive("strike"), run: () => editor.chain().focus().toggleStrike().run() },
    { label: "Inline code", icon: Code, active: editor.isActive("code"), run: () => editor.chain().focus().toggleCode().run() },
    { label: "Highlight", icon: Highlighter, active: editor.isActive("highlight"), run: () => editor.chain().focus().toggleHighlight().run() },
    { label: "Bulleted list", icon: List, active: editor.isActive("bulletList"), run: () => editor.chain().focus().toggleBulletList().run() },
    { label: "Numbered list", icon: ListOrdered, active: editor.isActive("orderedList"), run: () => editor.chain().focus().toggleOrderedList().run() },
    { label: "Task list", icon: ListTodo, active: editor.isActive("taskList"), run: () => editor.chain().focus().toggleTaskList().run() },
    { label: "Align left", icon: AlignLeft, active: editor.isActive({ textAlign: "left" }), run: () => editor.chain().focus().setTextAlign("left").run() },
    { label: "Align center", icon: AlignCenter, active: editor.isActive({ textAlign: "center" }), run: () => editor.chain().focus().setTextAlign("center").run() },
    { label: "Align right", icon: AlignRight, active: editor.isActive({ textAlign: "right" }), run: () => editor.chain().focus().setTextAlign("right").run() },
  ];
  return <>
    <header className="flex min-h-16 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-1)] px-5">
      <span className="truncate text-sm">{title || "Untitled"}</span>
      <span className="flex items-center gap-2">
        <span role="status" className="text-xs text-[var(--knowledge-muted)]">{saveStatus}</span>
        {onToggleChat ? <button type="button" aria-label="Toggle note chat" aria-pressed={chatOpen} title="Toggle note chat" className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border-1)] bg-[var(--card)] text-[var(--muted-foreground-2)] transition-colors hover:bg-[var(--card-hover)] hover:text-[var(--fg)]" onClick={onToggleChat}><MessageSquare size={14} /></button> : null}
      </span>
    </header>
    <div className="absolute bottom-5 right-5 z-30 flex max-w-[calc(100%-2.5rem)] items-center gap-1 overflow-x-auto rounded-xl border border-[var(--border-1)] bg-[var(--card)] p-1.5 shadow-overlay">
      <button type="button" aria-label={formatOpen ? "Close formatting toolbar" : "Open formatting toolbar"} aria-expanded={formatOpen} title={formatOpen ? "Close formatting toolbar" : "Formatting"} className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--muted-foreground-2)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--fg)]" onClick={() => setFormatOpen((open) => !open)}>
        {formatOpen ? <ChevronRight size={16} /> : <Pencil size={16} />}
      </button>
      {formatOpen ? <ToolbarRoot aria-label="Note formatting" className="gap-0.5">
        {actions.map(({ label, icon: Icon, active, run }) => <ToolbarControlButton key={label} title={label} aria-label={label} aria-pressed={active} disabled={loading || readOnly}
          className={`grid size-8 min-h-8 min-w-8 place-items-center rounded-md hover:bg-[var(--surface-subtle)] disabled:opacity-40 ${active ? "bg-[var(--surface-subtle)]" : ""}`}
          onMouseDown={(event) => event.preventDefault()} onClick={run}><Icon size={15} /></ToolbarControlButton>)}
      </ToolbarRoot> : null}
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
      {loading ? <div role="status" aria-label="Loading note" className="mx-auto max-w-[708px] space-y-4 motion-safe:animate-pulse"><div className="h-10 w-2/3 rounded-xl bg-[var(--surface-subtle)]" /><div className="h-4 rounded-xl bg-[var(--surface-subtle)]" /><div className="h-4 w-4/5 rounded-xl bg-[var(--surface-subtle)]" /></div> : <div className="note-page" data-layout={chatOpen ? "panel" : undefined}>
        <textarea ref={titleRef} rows={1} aria-label="Note title" placeholder="Untitled" value={title} spellCheck={false}
          readOnly={readOnly}
          className="mb-1.5 block min-h-12 w-full resize-none overflow-hidden rounded-xl border-0 bg-transparent p-0 text-[30px] font-bold leading-[1.18] tracking-[-0.02em] outline-none placeholder:text-[var(--muted-light)] read-only:cursor-default sm:text-[38px]"
          onChange={(event) => onTitleChange(event.target.value.replace(/\n/g, " "))} onBlur={() => void onSave()}
          onKeyDown={(event) => {
            if ((event.key === "Enter" || event.key === "Tab" || (event.key === "ArrowDown" && event.currentTarget.selectionStart === title.length)) && !event.shiftKey) {
              event.preventDefault(); void onSave().then(() => editor.commands.focus());
            }
          }} />
        <p className="mb-7 text-[12.5px] text-[var(--muted-light)]">{editor.getText().trim().split(/\s+/).filter(Boolean).length} words</p>
        <EditorContent editor={editor} data-testid="composer" className="note-writing-surface [&_.ProseMirror]:min-h-[18rem] [&_.ProseMirror]:outline-none" />
      </div>}
    </div>
    {!loading && <NoteSuggestions editor={editor} notes={notes} />}
  </>;
}
