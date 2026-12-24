import { EditorContent, useEditor } from "@tiptap/react";
import type { JSX } from "react";
import { noteEditorExtensions } from "./note-editor-extensions";
import { parseNoteMarkdown } from "./note-markdown";

/** A note to read only. It uses the parser of the note editor, so each mark looks as its author saw it. */
export function NoteReader({ markdown }: { markdown: string }): JSX.Element {
  const editor = useEditor({
    extensions: noteEditorExtensions(),
    content: parseNoteMarkdown(markdown),
    editable: false,
    editorProps: { attributes: { role: "document" } },
  });
  return <EditorContent editor={editor} className="note-writing-surface" />;
}
