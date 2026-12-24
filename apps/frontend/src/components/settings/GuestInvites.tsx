import type { GuestInvitation, KnowledgeFile, KnowledgeNote } from "@shiba/shared";
import { type FormEvent, type JSX, useCallback, useEffect, useId, useRef, useState } from "react";
import { teamWorkspaceHeaders, teamWorkspaceRequest } from "../../team-workspaces-client";
import { dangerButtonClass, fieldClass, primaryButtonClass } from "../ui/button-classes";
import { confirmAction } from "../ui/ConfirmDialog";
import { CopyButton } from "../ui/CopyButton";

const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

/** Why the guest can or cannot open the item now. */
function guestStatus({ itemName, formerInviter, openedAt, expiresAt }: GuestInvitation): string {
  if (itemName === null) return "The item is archived or not in the workspace. The link does not open.";
  if (formerInviter !== null) return `${itemName}. The link does not open, because ${formerInviter} is no longer an owner or admin.`;
  return `${itemName}. ${openedAt === null ? "Not opened." : `Opened on ${day.format(openedAt)}.`} Ends on ${day.format(expiresAt)}.`;
}

const itemOf = (guest: GuestInvitation) => guest.itemName ?? "the archived item";

/** Guests of the workspace, for an owner or admin. A guest reads one file or note with a link and has no account. */
export function GuestInvites({ workspaceId, allowed }: { workspaceId: string; allowed: boolean }): JSX.Element {
  const titleId = useId();
  // Null until the list is here, so the page does not say "none" while it does not know.
  const [guests, setGuests] = useState<GuestInvitation[] | null>(null);
  const [files, setFiles] = useState<KnowledgeFile[] | null>(null);
  const [notes, setNotes] = useState<KnowledgeNote[] | null>(null);
  const [email, setEmail] = useState("");
  const [item, setItem] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<{ guestId: string; email: string; url: string } | null>(null);
  const path = `/api/governance/${workspaceId}/guests`;

  const request = useCallback(
    <T,>(url: string, init: RequestInit = {}) => teamWorkspaceRequest<T>(url, { ...init, headers: teamWorkspaceHeaders(workspaceId) }),
    [workspaceId],
  );
  const failed = useCallback((caught: unknown) => setError((shown) => shown ?? (caught instanceof Error ? caught.message : "That did not work. Try again.")), []);
  const lastLoad = useRef(0);
  const loadGuests = useCallback(() => {
    const load = ++lastLoad.current;
    // A slow answer must not replace a newer list.
    return request<{ guests: GuestInvitation[] }>(path).then((list) => { if (load === lastLoad.current) setGuests(list.guests); }, failed);
  }, [failed, path, request]);

  useEffect(() => {
    void loadGuests();
    if (!allowed) return;
    void request<{ files: KnowledgeFile[] }>("/api/files?scope=workspace&limit=200").then((list) => setFiles(list.files), failed);
    void request<{ notes: KnowledgeNote[] }>("/api/notes?scope=workspace").then((list) => setNotes(list.notes), failed);
  }, [allowed, failed, loadGuests, request]);

  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    await work().catch(failed);
    // Also after a failure, because another person can have changed the list.
    await loadGuests();
    setBusy(false);
  };

  const invite = (event: FormEvent) => {
    event.preventDefault();
    const to = email.trim();
    const [resourceKind, resourceId] = item.split(":");
    void act(async () => {
      const created = await request<{ guestId: string; token: string; emailed: boolean }>(path, {
        method: "POST",
        body: JSON.stringify({ email: to, resourceKind, resourceId }),
      });
      setLink({ guestId: created.guestId, email: to, url: `${window.location.origin}/guest/#${created.token}` });
      setEmail((typed) => (typed.trim() === to ? "" : typed));
      setNotice(created.emailed
        ? `The invitation to ${to} is on its way. You can also copy the link.`
        : `The link for ${to} is ready, but no email was sent. Copy the link and send it.`);
    });
  };

  const remove = async (guest: GuestInvitation) => {
    if (!await confirmAction({
      title: `Remove ${guest.email}?`,
      description: `Their link to ${itemOf(guest)} stops at once. A file that they downloaded stays with them.`,
      confirmLabel: "Remove guest",
      cancelLabel: "Cancel",
    })) return;
    await act(async () => {
      await request(`${path}/${guest.guestId}`, { method: "DELETE" });
      setLink((shown) => (shown?.guestId === guest.guestId ? null : shown));
      setNotice(`${guest.email} can no longer open ${itemOf(guest)}.`);
    });
  };

  const empty = files?.length === 0 && notes?.length === 0;
  return (
    <section aria-labelledby={titleId} className="mt-3 flex flex-col gap-3">
      <div>
        <h2 id={titleId} className="text-base font-semibold">Guests</h2>
        <p className="text-xs text-(--muted-foreground-2)">
          A guest needs no account. The link opens one workspace file or note, to read only, for 7 days. Everybody who has the link can open it.
        </p>
      </div>
      {allowed ? (
        <form onSubmit={invite} className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <label className="flex flex-col gap-1 text-xs">
            Email
            <input type="email" required className={fieldClass} value={email} onChange={(event) => setEmail(event.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            File or note
            <select required className={fieldClass} value={item} onChange={(event) => setItem(event.target.value)}>
              <option value="">{empty ? "No workspace files or notes" : "Choose"}</option>
              {files?.length ? <optgroup label="Files">{files.map((file) => <option key={file.id} value={`file:${file.id}`}>{file.name}</option>)}</optgroup> : null}
              {notes?.length ? <optgroup label="Notes">{notes.map((note) => <option key={note.id} value={`note:${note.id}`}>{note.title}</option>)}</optgroup> : null}
            </select>
          </label>
          <button type="submit" className={primaryButtonClass} disabled={busy}>{busy ? "Working…" : "Invite guest"}</button>
        </form>
      ) : (
        <p className="text-xs text-(--muted-foreground-2)">Turn on Guest invites to invite a guest. The links below do not open now.</p>
      )}
      {error ? <p role="alert" className="text-xs text-(--destructive)">{error}</p> : null}
      <div role="status" className="text-xs wrap-anywhere">{notice}</div>
      {link ? (
        <div className="flex flex-wrap gap-2">
          <input readOnly aria-label={`Link for ${link.email}`} className={`${fieldClass} min-w-48 flex-1`} value={link.url} onFocus={(event) => event.currentTarget.select()} />
          <CopyButton key={link.guestId} text={link.url} label={`Copy the link for ${link.email}`} />
        </div>
      ) : null}
      {guests?.length ? (
        <ul className="divide-y divide-(--border-1) rounded-lg border border-(--border-1)">
          {guests.map((guest) => (
            <li key={guest.guestId} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <span className="min-w-48 flex-1 wrap-anywhere">
                <span className="block">{guest.email}</span>
                <span className="block text-xs text-(--muted-foreground-2)">{guestStatus(guest)}</span>
              </span>
              <button type="button" className={dangerButtonClass} disabled={busy} aria-label={`Remove ${guest.email} from ${itemOf(guest)}`} onClick={() => void remove(guest)}>Remove</button>
            </li>
          ))}
        </ul>
      ) : guests ? <p className="text-xs text-(--muted-foreground-2)">No guests.</p> : null}
    </section>
  );
}
