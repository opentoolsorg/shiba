import { useState, type ReactNode } from "react";
import { Dialog, DialogBackdrop, DialogContent } from "./ui/Dialog";

/** ui-sdk modal semantics keep the board and app shortcuts inert while inspecting work. */
export function WorkDetailModal({
  children,
  label,
  onClose,
  compact = false,
}: {
  children: ReactNode;
  label: string;
  onClose(): void;
  compact?: boolean;
}) {
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  return (
    <Dialog defaultOpen onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogBackdrop className="bg-black/40" />
      <DialogContent
        position="none"
        initialFocus='[aria-label="Close task"]'
        finalFocus={() => {
          if (opener?.isConnected && opener !== document.body) return opener;
          return document.querySelector<HTMLElement>("[data-work-surface]");
        }}
        aria-label={label}
        onKeyDown={(event) => {
          // Keep app-level navigation shortcuts inert behind the modal.
          event.stopPropagation();
        }}
        className={`fixed inset-y-0 right-0 z-50 h-dvh max-h-none w-full rounded-none border-y-0 border-r-0 p-0 shadow-none ${compact ? "max-w-[510px]" : "max-w-[48rem]"}`}
      >
        <div className="flex h-full min-h-0 w-full flex-col overflow-hidden">
          {children}
        </div>
      </DialogContent>
    </Dialog>
  );
}
