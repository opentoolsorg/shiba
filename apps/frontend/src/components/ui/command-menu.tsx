import { Command } from "cmdk";
import { Dialog, DialogBackdrop, DialogClose, DialogContent } from "./Dialog";
import { useState, type JSX, type ReactNode } from "react";

export interface CommandItem {
  id: string;
  label: string;
  hint?: string;
  run: () => void;
}

// ui-sdk keeps keyboard focus inside and makes the page behind it inert.
export function CommandDialog({
  open,
  onClose,
  children,
  wide = false,
  label = "Command menu",
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  label?: string;
}): JSX.Element | null {
  if (!open) return null;
  return <CommandDialogOpen open={open} onClose={onClose} wide={wide} label={label}>{children}</CommandDialogOpen>;
}

function CommandDialogOpen({
  open,
  onClose,
  children,
  wide = false,
  label = "Command menu",
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  label?: string;
}): JSX.Element {
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogBackdrop />
      <DialogContent
        position="none"
        initialFocus="input"
        finalFocus={() => (opener?.isConnected ? opener : null)}
        aria-label={label}
        className={`fixed left-1/2 top-[15vh] z-50 w-[calc(100%-2rem)] -translate-x-1/2 overflow-hidden rounded-[var(--radius-button)] p-0 ${wide ? "max-w-xl" : "max-w-md"}`}
      >
        {children}
        <DialogClose className="min-h-11 w-full border-t border-[var(--border-1)] px-4 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
          Close command menu
        </DialogClose>
      </DialogContent>
    </Dialog>
  );
}

export function CommandMenu({
  open,
  onClose,
  commands,
  onQueryChange,
}: {
  open: boolean;
  onClose: () => void;
  commands: CommandItem[];
  onQueryChange?: (query: string) => void;
}): JSX.Element | null {
  return (
    <CommandDialog open={open} onClose={onClose}>
      <Command label="Command menu" shouldFilter={onQueryChange === undefined}>
        <Command.Input
          placeholder="Type a command or search…"
          className="w-full bg-transparent px-4 py-3 text-base text-[var(--fg)] placeholder:text-[var(--muted-foreground-2)] border-b border-[var(--border-1)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-[var(--ring)]"
          onValueChange={onQueryChange}
        />
        <Command.List className="max-h-72 overflow-y-auto py-1.5">
          <Command.Empty className="px-4 py-6 text-center text-xs text-[var(--muted-foreground-2)]">
            No matching commands.
          </Command.Empty>
          {commands.map((item) => (
            <Command.Item
              key={item.id}
              value={item.label}
              onSelect={() => {
                onClose();
                item.run();
              }}
              className="min-h-11 w-full flex items-center justify-between px-4 py-2 text-left text-sm text-[var(--muted-foreground-2)] cursor-pointer data-[selected=true]:bg-[var(--primary-soft)] data-[selected=true]:text-[var(--fg)]"
            >
              <span>{item.label}</span>
              {item.hint ? (
                <span className="font-mono text-[12px] text-[var(--muted-foreground-2)]">
                  {item.hint}
                </span>
              ) : null}
            </Command.Item>
          ))}
        </Command.List>
      </Command>
    </CommandDialog>
  );
}
