import { useState, type JSX } from "react";
import { Dialog, DialogBackdrop, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogIconClose, DialogTitle } from "./ui/Dialog";

const SINGLE_KEY_STORAGE = "shiba:single-key-shortcuts";

// Fallback for when storage throws: the last choice made in this page load.
let singleKeyFallback = true;

export function singleKeyShortcutsEnabled(): boolean {
  try { return localStorage.getItem(SINGLE_KEY_STORAGE) !== "off"; } catch { return singleKeyFallback; }
}

function setSingleKeyShortcutsEnabled(enabled: boolean): void {
  singleKeyFallback = enabled;
  try { localStorage.setItem(SINGLE_KEY_STORAGE, enabled ? "on" : "off"); } catch { /* the in-memory fallback above keeps the toggle working */ }
}

export interface ShortcutItem {
  id: string;
  label: string;
  keys: string;
}

export interface ShortcutGroup {
  group: "Global" | "Navigation" | "Work" | "Chat" | "Composer";
  items: ShortcutItem[];
}

export const KEYBOARD_SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    group: "Global",
    items: [
      { id: "command", label: "Command menu", keys: "⌘K" },
      { id: "palette-jump", label: "Jump to a pinned employee", keys: "⌃1–9 or Alt+Shift+1–9" },
      { id: "palette-pin", label: "Pin the selected employee", keys: "⌘⇧P" },
      { id: "help", label: "Shortcut list", keys: "?" },
      { id: "theme", label: "Toggle theme", keys: "D" },
      { id: "settings", label: "Settings", keys: "⌘," },
      { id: "escape", label: "Close dialogs", keys: "Esc" },
    ],
  },
  {
    group: "Navigation",
    items: [
      { id: "rail", label: "Go to Employees, Chats, Work, Files, Extensions, Automations, Settings", keys: "⌥1–7" },
      { id: "sidebar", label: "Toggle sidebar", keys: "⌘B" },
      { id: "sessions-panel", label: "Collapse or expand the side panel", keys: "[" },
      { id: "new", label: "New thread", keys: "⌘⇧O" },
      { id: "next", label: "Next thread", keys: "J" },
      { id: "prev", label: "Previous thread", keys: "K" },
    ],
  },
  {
    group: "Work",
    items: [
      { id: "work-new-task", label: "New task (focus add)", keys: "C" },
    ],
  },
  {
    group: "Chat",
    items: [
      { id: "chat-focus", label: "Focus composer", keys: "/" },
    ],
  },
  {
    group: "Composer",
    items: [
      { id: "submit", label: "Send task", keys: "⌘↵" },
      { id: "newline", label: "New line", keys: "⇧↵" },
    ],
  },
];

export function ShortcutsDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}): JSX.Element | null {
  const [singleKey, setSingleKey] = useState(singleKeyShortcutsEnabled);

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }} closeOnOutsidePress={false}>
      <DialogBackdrop />
      <DialogContent className="max-w-lg rounded-xl border-[#e4e4e7] bg-white shadow-xl dark:border-zinc-800 dark:bg-[#121214]">
        <DialogHeader className="border-[#e4e4e7] dark:border-zinc-800">
          <div>
            <DialogTitle className="text-[#0a0a0a] dark:text-zinc-100">
              Keyboard shortcuts
            </DialogTitle>
            <DialogDescription className="mt-0.5 text-[#71717a] dark:text-zinc-400">
              Available across Shiba and the application shell
            </DialogDescription>
            <p className="text-xs text-[#71717a] dark:text-zinc-400 mt-0.5">
              Single-key shortcuts (?, D, J, K, C, /, [) only work with no modifier held and no text field focused.
            </p>
            <label className="mt-2 flex min-h-11 items-center gap-2 text-xs text-[#0a0a0a] dark:text-zinc-100">
              <input type="checkbox" checked={singleKey} onChange={(e) => { setSingleKey(e.target.checked); setSingleKeyShortcutsEnabled(e.target.checked); }} />
              Enable single-key shortcuts
            </label>
          </div>
          <DialogIconClose aria-label="Close shortcuts" className="rounded-md text-[#71717a] hover:bg-[#f4f4f5] hover:text-[#0a0a0a] dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100" />
        </DialogHeader>

        <DialogBody className="space-y-5">
          {KEYBOARD_SHORTCUT_GROUPS.map((group) => (
            <section key={group.group} aria-label={group.group}>
              <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#71717a] dark:text-zinc-400 mb-2">
                {group.group}
              </h4>
              <ul className="divide-y divide-[#e4e4e7]/60 dark:divide-zinc-800/60 rounded-lg border border-[#e4e4e7] dark:border-zinc-800 bg-[#f4f4f5]/30 dark:bg-zinc-900/40">
                {group.items.map((row) => (
                  <li
                    key={row.id}
                    className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                  >
                    <span className="text-[#0a0a0a] dark:text-zinc-200">
                      {row.label}
                    </span>
                    <kbd className="inline-flex items-center justify-center min-w-6 px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#0a0a0a] dark:text-zinc-200 bg-white dark:bg-zinc-800 border border-[#e4e4e7] dark:border-zinc-700 rounded shadow-2xs">
                      {row.keys}
                    </kbd>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </DialogBody>

        <DialogFooter className="border-[#e4e4e7] bg-[#f4f4f5]/40 px-5 py-3 dark:border-zinc-800 dark:bg-zinc-900/60">
          <DialogClose className="min-h-11 rounded-lg bg-[#0a0a0a] px-3.5 text-xs font-medium text-white transition-colors hover:bg-[#27272a] dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200">
            Done
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
