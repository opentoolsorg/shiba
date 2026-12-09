/**
 * The dialog behind the chat composer's "Connect a model to send" button.
 * It embeds the same provider list as Settings ▸ Providers, so the person
 * connects without leaving the thread, and closes by itself once a model is
 * ready.
 */
import { type JSX, useEffect } from "react";
import { lazyView } from "../lazy-view";
import { Dialog, DialogBackdrop, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogIconClose, DialogTitle } from "./ui/Dialog";

const ProvidersView = lazyView(() =>
  import("./ProvidersView").then((m) => ({ default: m.ProvidersView })),
);

export function ConnectModelDialog({
  open,
  ready,
  onOpenChange,
  onProviderStateChanged,
}: {
  open: boolean;
  /** Live readiness; the dialog closes when it turns true. */
  ready: boolean;
  onOpenChange: (open: boolean) => void;
  onProviderStateChanged: () => void;
}): JSX.Element {
  useEffect(() => {
    if (open && ready) onOpenChange(false);
  }, [open, ready, onOpenChange]);
  return (
    <Dialog open={open} onOpenChange={(next) => onOpenChange(next)}>
      <DialogBackdrop />
      <DialogContent className="max-w-2xl">
        <DialogHeader className="items-center py-2 pr-2">
          <div className="min-w-0">
            <DialogTitle>Connect a model</DialogTitle>
            <DialogDescription className="mt-1">
              Sign in with an AI account or paste an API key. You can send once a model is connected.
            </DialogDescription>
          </div>
          <DialogIconClose aria-label="Close connect a model" />
        </DialogHeader>
        <DialogBody>
          <ProvidersView embedded onProviderStateChanged={onProviderStateChanged} />
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
