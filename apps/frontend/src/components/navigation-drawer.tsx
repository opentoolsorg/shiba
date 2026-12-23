import type { ComponentPropsWithRef, JSX, ReactNode } from "react";
import { Dialog, DialogContent } from "./ui/Dialog";

/** The menu as a drawer, on a small screen. */
export function NavigationDrawer({ containerRef, onClose, ...props }: Omit<ComponentPropsWithRef<"aside">, "ref"> & {
  containerRef?: (node: HTMLElement | null) => void;
  onClose?: () => void;
}): JSX.Element {
  return (
    <Dialog defaultOpen modal="trap-focus" onOpenChange={(next) => { if (!next) onClose?.(); }}>
      <DialogContent
        position="none"
        ref={containerRef}
        {...props}
        className="shiba-navigation-sheet fixed inset-y-0 left-0 z-50 h-dvh max-h-none w-[min(340px,calc(100vw-1rem))] max-w-none rounded-none border-y-0 border-l-0 shadow-none"
      />
    </Dialog>
  );
}

/** A person's list of chats as a drawer, on a small screen. */
export function ChatListDrawer({ onClose, children }: { onClose: () => void; children: ReactNode }): JSX.Element {
  return (
    <Dialog defaultOpen modal="trap-focus" onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent
        position="none"
        aria-label="All chats"
        className="fixed inset-y-0 left-0 z-50 h-dvh max-h-none w-auto max-w-none rounded-none border-y-0 border-l-0 bg-(--sidebar-surface) pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] shadow-overlay animate-enter-x"
      >
        {children}
      </DialogContent>
    </Dialog>
  );
}
