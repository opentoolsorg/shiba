import Code from "@tiptap/extension-code";
import Highlight from "@tiptap/extension-highlight";
import Link from "@tiptap/extension-link";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import TextAlign from "@tiptap/extension-text-align";
import { Placeholder } from "@tiptap/extensions";
import StarterKit from "@tiptap/starter-kit";

const LinkWithTitle = Link.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      title: { default: null },
    };
  },
});

const InlineCode = Code.extend({ excludes: "" });

const TextAlignWithoutShortcuts = TextAlign.extend({
  addKeyboardShortcuts() {
    return {};
  },
});

export function noteEditorExtensions() {
  return [
    StarterKit.configure({ code: false, link: false, trailingNode: false }),
    InlineCode,
    Placeholder.configure({ placeholder: "Write something, or press '/' for commands…", includeChildren: true }),
    TextAlignWithoutShortcuts.configure({ types: ["heading", "paragraph"] }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Highlight.configure({ multicolor: true }),
    LinkWithTitle.configure({ openOnClick: false }),
    TableKit.configure({ table: { resizable: false } }),
  ];
}
