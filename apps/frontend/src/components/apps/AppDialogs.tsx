import { useEffect, useId, useRef, useState, type FormEvent, type JSX } from "react";
import {
  WORKSPACE_APP_REQUEST_NAME_MAX,
  WORKSPACE_APP_REQUEST_NOTE_MAX,
  WORKSPACE_APP_REQUEST_REASON_MAX,
  type IntegrationProviderCatalogItem,
  type WorkspaceAppRequest,
  type WorkspaceAppRequestCreate,
} from "@shiba/shared";
import { Dialog, DialogBackdrop, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogIconClose, DialogTitle } from "../ui/Dialog";
import { apiKeyHint, appButtonClass, appFieldClass, appPrimaryButtonClass } from "./app-state";

/** The app a request is for. A null key means free text: the person types the name. */
export interface AskTarget { providerKey: string | null; name: string }

/** Resolves to null when saved, or to a sentence that says what went wrong. */
type Save<T> = (input: T) => Promise<string | null>;

const titleClass = "pt-3 wrap-anywhere";
// The shared description style is small and quiet; these sentences must be easy to read.
const descriptionClass = "text-sm! leading-6! text-(--fg)!";
const labelClass = "text-[13px] font-medium text-(--fg)";

/** While a form sends, its dialog stays open, so a problem is never missed. */
interface FormBusy { busy: boolean; setBusy: (busy: boolean) => void }

export function AskForAppDialog({ target, onClose, onSend }: { target: AskTarget | null; onClose: () => void; onSend: Save<WorkspaceAppRequestCreate> }): JSX.Element {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={target !== null} onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogBackdrop />
      <DialogContent className="max-w-md" initialFocus="input, textarea">{target ? <AskForm target={target} busy={busy} setBusy={setBusy} onClose={onClose} onSend={onSend} /> : null}</DialogContent>
    </Dialog>
  );
}

function AskForm({ target, busy, setBusy, onClose, onSend }: FormBusy & { target: AskTarget; onClose: () => void; onSend: Save<WorkspaceAppRequestCreate> }): JSX.Element {
  const nameId = useId(), reasonId = useId();
  const [name, setName] = useState(target.name.slice(0, WORKSPACE_APP_REQUEST_NAME_MAX));
  const [reason, setReason] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = useRef<HTMLButtonElement>(null);
  const fixed = target.providerKey !== null;
  // The send button is gone after sending, so move focus to the one that replaced it.
  useEffect(() => { if (sent) done.current?.focus(); }, [sent]);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!name.trim()) { setError("Type the name of the app."); return; }
    setBusy(true); setError(null);
    const problem = await onSend({ providerKey: target.providerKey, name: name.trim(), reason: reason.trim() });
    setBusy(false);
    if (problem) setError(problem); else setSent(true);
  };
  if (sent) return <>
    <DialogHeader><DialogTitle className={titleClass}>Request sent</DialogTitle><DialogIconClose /></DialogHeader>
    <DialogBody><p role="status" className="text-sm text-(--muted-foreground-1)">Your team owner will see this.</p></DialogBody>
    <DialogFooter><button ref={done} type="button" onClick={onClose} className={appButtonClass}>Done</button></DialogFooter>
  </>;
  return (
    <form onSubmit={(event) => { void submit(event); }} className="flex min-h-0 flex-col" noValidate>
      <DialogHeader>
        <DialogTitle className={titleClass}>{fixed ? `Ask for ${target.name}` : "Ask for an app"}</DialogTitle>
        <DialogIconClose aria-disabled={busy} />
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">
        <DialogDescription className={descriptionClass}>Your team owner decides. Nothing is connected until they do it.</DialogDescription>
        {fixed ? null : (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={nameId} className={labelClass}>App name</label>
            <input id={nameId} value={name} maxLength={WORKSPACE_APP_REQUEST_NAME_MAX} required onChange={(event) => setName(event.target.value)} className={`${appFieldClass} h-11`} />
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={reasonId} className={labelClass}>What would you use it for? <span className="font-normal text-(--muted-foreground-2)">(optional)</span></label>
          <textarea id={reasonId} value={reason} rows={3} maxLength={WORKSPACE_APP_REQUEST_REASON_MAX} onChange={(event) => setReason(event.target.value)} className={`${appFieldClass} resize-y py-2.5`} />
        </div>
        {error ? <p role="alert" className="text-[13px] text-(--danger-fg)">{error}</p> : null}
      </DialogBody>
      <DialogFooter><button type="submit" aria-disabled={busy} className={appPrimaryButtonClass}>{busy ? "Sending…" : "Send request"}</button></DialogFooter>
    </form>
  );
}

export function NotNowDialog({ request, name, finalFocus, onClose, onSave }: {
  request: WorkspaceAppRequest | null; name: string; finalFocus: () => HTMLElement | null; onClose: () => void; onSave: Save<string>;
}): JSX.Element {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={request !== null} onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogBackdrop />
      <DialogContent className="max-w-md" initialFocus="input, textarea" finalFocus={finalFocus}>{request ? <NotNowForm name={name} busy={busy} setBusy={setBusy} onClose={onClose} onSave={onSave} /> : null}</DialogContent>
    </Dialog>
  );
}

function NotNowForm({ name, busy, setBusy, onClose, onSave }: FormBusy & { name: string; onClose: () => void; onSave: Save<string> }): JSX.Element {
  const noteId = useId();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    const problem = await onSave(note.trim());
    setBusy(false);
    if (problem) setError(problem); else onClose();
  };
  return (
    <form onSubmit={(event) => { void submit(event); }} className="flex min-h-0 flex-col">
      <DialogHeader><DialogTitle className={titleClass}>Not now for {name}</DialogTitle><DialogIconClose aria-disabled={busy} /></DialogHeader>
      <DialogBody className="flex flex-col gap-4">
        <DialogDescription className={descriptionClass}>The people who asked will see your answer.</DialogDescription>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={noteId} className={labelClass}>Short note <span className="font-normal text-(--muted-foreground-2)">(optional)</span></label>
          <textarea id={noteId} value={note} rows={3} maxLength={WORKSPACE_APP_REQUEST_NOTE_MAX} onChange={(event) => setNote(event.target.value)} className={`${appFieldClass} resize-y py-2.5`} />
        </div>
        {error ? <p role="alert" className="text-[13px] text-(--danger-fg)">{error}</p> : null}
      </DialogBody>
      <DialogFooter><button type="submit" aria-disabled={busy} className={appPrimaryButtonClass}>{busy ? "Sending…" : "Send answer"}</button></DialogFooter>
    </form>
  );
}

/** The person says yes to sharing before any sign-in opens. `onContinue` runs inside the click, so the new window is allowed. */
export function ShareAppDialog({ item, workspaceName, replacesOld, onClose, onContinue }: {
  item: IntegrationProviderCatalogItem | null; workspaceName?: string; replacesOld: boolean; onClose: () => void; onContinue: (item: IntegrationProviderCatalogItem) => void;
}): JSX.Element {
  const hint = item ? apiKeyHint(item) : null;
  const workspace = workspaceName ?? "this workspace";
  return (
    <Dialog open={item !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogBackdrop />
      <DialogContent className="max-w-md">{item ? <>
        <DialogHeader><DialogTitle className={titleClass}>Share {item.name} with {workspace}?</DialogTitle><DialogIconClose /></DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          <DialogDescription className={descriptionClass}>People and employees you allow in {workspace} can use this account. Every action still asks for approval.</DialogDescription>
          {replacesOld ? <p className="text-sm text-(--fg)">The old unfinished account is removed first. After you sign in, choose again who can use it.</p> : null}
          <p className="text-[13px] text-(--muted-foreground-1)">Sign in with an account that you are allowed to share.{hint ? ` ${hint}` : ""}</p>
        </DialogBody>
        <DialogFooter>
          <DialogClose className={appButtonClass}>Cancel</DialogClose>
          <button type="button" className={appPrimaryButtonClass} onClick={() => onContinue(item)}>Continue to sign in</button>
        </DialogFooter>
      </> : null}</DialogContent>
    </Dialog>
  );
}
