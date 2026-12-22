import { confirm } from "@ui-sdk/react/alert-dialog";
import type { ConfirmOptions } from "@ui-sdk/core/dialog";
import { type JSX, useEffect } from "react";
import { AlertDialog, AlertDialogBackdrop, AlertDialogClose, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "./Dialog";

/**
 * Asks a destructive question in the app's styled alert dialog and resolves
 * true only when the person picks the confirm action. Escape, Cancel and the
 * backdrop all resolve false. Requires `<ConfirmHost />` to be mounted once.
 * The host mounts after the dashboard, so an early question waits for it.
 */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  return hostMounted ? confirm(options) : hostMount.then(() => confirm(options));
}

let hostMounted = false;
let announceHost: () => void;
const hostMount = new Promise<void>((resolve) => { announceHost = resolve; });

const buttonBase =
  "inline-flex min-h-11 items-center justify-center rounded-button px-3.5 text-sm font-medium focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) sm:min-h-9";

/** The single alert dialog that renders every `confirmAction()` question. */
export function ConfirmHost(): JSX.Element {
  useEffect(() => {
    hostMounted = true;
    announceHost();
  }, []);
  return (
    <AlertDialog controller={confirm.controller}>
      <AlertDialogBackdrop />
      <AlertDialogContent className="max-w-md">
        {(state) => {
          const payload = state.payload as ConfirmOptions | undefined;
          return (
          <div className="flex flex-col gap-4 p-5">
            <div className="flex flex-col gap-1.5">
              <AlertDialogTitle className="text-base text-balance wrap-break-word">{payload?.title}</AlertDialogTitle>
              {payload?.description ? (
                <AlertDialogDescription className="text-sm text-pretty wrap-break-word">{payload.description}</AlertDialogDescription>
              ) : null}
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <AlertDialogClose className={`${buttonBase} border border-(--border-1) bg-(--card) text-(--fg) hover:bg-(--card-hover)`}>
                {payload?.cancelLabel ?? "Cancel"}
              </AlertDialogClose>
              <AlertDialogClose value="confirm" className={`${buttonBase} bg-[color-mix(in_oklch,var(--danger)_78%,black)] text-white hover:bg-[color-mix(in_oklch,var(--danger)_68%,black)]`}>
                {payload?.confirmLabel ?? "Delete"}
              </AlertDialogClose>
            </div>
          </div>
          );
        }}
      </AlertDialogContent>
    </AlertDialog>
  );
}
