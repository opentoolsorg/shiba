/**
 * People who asked for access, on the personal Home of the first account.
 * The card shows nothing when nobody waits or when the server refuses the list.
 */
import type { AccessRequest, AccessRequestInvited, AccessRequestList } from "@shiba/shared";
import { type JSX, useCallback, useEffect, useId, useRef, useState } from "react";
import { teamWorkspaceInvitationUrl, teamWorkspaceRequest } from "../team-workspaces-client";
import { primaryButtonClass, viewButtonClass } from "./ui/button-classes";
import { confirmAction } from "./ui/ConfirmDialog";

const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

export function AccessRequestsCard(): JSX.Element | null {
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [list, setList] = useState<AccessRequestList | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);
  const read = useCallback(async () => {
    try {
      setList(await teamWorkspaceRequest<AccessRequestList>("/api/access-requests"));
    } catch {
      // Home works without this card, so a failed read changes nothing.
    }
  }, []);
  useEffect(() => {
    void read();
    const onFocus = () => void read();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [read]);

  const act = async (id: string, work: () => Promise<void>) => {
    if (busy) return;
    setBusy(id);
    setError(null);
    setNotice(null);
    try {
      await work();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "That did not work. Try again.");
    }
    await read();
    setBusy(null);
    // The pressed button can be gone now.
    heading.current?.focus();
  };
  const invite = (request: AccessRequest) => act(request.id, async () => {
    setLink(null);
    const invited = await teamWorkspaceRequest<AccessRequestInvited>(`/api/access-requests/${request.id}/invite`, {
      method: "POST",
      body: JSON.stringify({ expectedInvitedAt: request.invitedAt }),
    });
    setLink({ email: request.email, url: teamWorkspaceInvitationUrl(invited.token, window.location.origin) });
    setNotice(invited.emailed
      ? `Invitation sent to ${request.email}. The workspace "${invited.workspaceName}" is ready.`
      : `The workspace "${invited.workspaceName}" is ready, but no email was sent. Copy the link and send it to ${request.email}.`);
  });
  const remove = async (request: AccessRequest) => {
    if (busy || !await confirmAction({
      title: `Delete the request from ${request.email}?`,
      description: request.invitedAt === null ? "They get no message. They can ask again." : "An invitation that you sent keeps working.",
      confirmLabel: "Delete request",
      cancelLabel: "Cancel",
    })) return;
    await act(request.id, async () => {
      await teamWorkspaceRequest(`/api/access-requests/${request.id}`, { method: "DELETE", headers: { "Content-Type": "application/json" } });
      setNotice(`The request from ${request.email} is deleted.`);
    });
  };
  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setNotice("Invitation link copied. It works only for that email address.");
    } catch {
      setError("The link could not be copied. Allow clipboard access, then try again.");
    }
  };

  if (!list || (list.requests.length === 0 && !notice && !error)) return null;
  const waiting = list.requests.filter((request) => request.invitedAt === null).length;
  return (
    <section aria-labelledby={titleId} className="rounded-(--radius-card) border border-(--border-1) bg-(--card)">
      <header className="px-4 pb-3 pt-4 sm:px-5">
        <h2 id={titleId} ref={heading} tabIndex={-1} className="outline-hidden text-lg font-semibold text-balance text-(--fg)">
          Requests for access
        </h2>
        <p className="mt-1 text-[13px] text-(--muted-foreground-1)">
          {waiting === 0 ? "Nobody waits for an answer." : waiting === 1 ? "1 person waits for an answer." : `${waiting}${list.more ? " or more" : ""} people wait for an answer.`}{" "}
          Invite makes a workspace for the company and emails a link. You stay an owner there until you leave it.
        </p>
      </header>
      {error ? <p role="alert" className="border-t border-(--border-1) px-4 py-3 text-[13px] text-(--destructive) sm:px-5">{error}</p> : null}
      <div role="status">
        {notice ? <p className="border-t border-(--border-1) bg-(--secondary) px-4 py-3 text-[13px] text-(--fg) wrap-anywhere sm:px-5">{notice}</p> : null}
      </div>
      {link ? (
        <div className="border-t border-(--border-1) px-4 py-3 sm:px-5">
          <button type="button" className={viewButtonClass} onClick={() => void copy(link.url)}>Copy the link for {link.email}</button>
        </div>
      ) : null}
      <ul className="divide-y divide-(--border-1) border-t border-(--border-1)">
        {list.requests.map((request) => (
          <li key={request.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-5">
            <span className="min-w-48 flex-1 wrap-anywhere">
              <span className="block text-sm font-medium text-(--fg)">{request.company}</span>
              <span className="block text-[13px] text-(--muted-foreground-1)">
                {request.name ? `${request.name}, ` : ""}{request.email}. {request.invitedAt === null ? `Asked on ${day.format(request.createdAt)}.` : `Invited on ${day.format(request.invitedAt)}, not here yet.`}
              </span>
              {request.note ? <span className="mt-1 block text-[13px] text-(--fg)">{request.note}</span> : null}
            </span>
            <span className="flex flex-wrap gap-2">
              <button type="button" disabled={busy !== null} aria-label={`${request.invitedAt === null ? "Invite" : "Send a new link to"} ${request.email}`}
                className={request.invitedAt === null ? primaryButtonClass : viewButtonClass} onClick={() => void invite(request)}>
                {busy === request.id ? "Working…" : request.invitedAt === null ? "Invite" : "Send a new link"}
              </button>
              <button type="button" disabled={busy !== null} aria-label={`Delete the request from ${request.email}`} className={viewButtonClass} onClick={() => void remove(request)}>
                Delete
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
