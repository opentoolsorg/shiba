import { memo, useRef, useState, type JSX, type MouseEvent, type RefObject } from "react";
import { ROOM_EMPLOYEE_WORKING_TEXT } from "@shiba/shared";
import { CircleCheck, FileText } from "lucide-react";
import type { EmployeeProfile, Member, Message, SlackLink } from "../../collaboration-client";
import { DeliverablePreview } from "../DeliverablePreview";
import { viewButtonClass } from "../ui/button-classes";
import { ArtifactReviewControls } from "./ArtifactReviewControls";
import { messageElementId } from "./element-ids";
import { EmployeeAvatar } from "./EmployeeAvatar";
import type { HandoffCardStatus } from "./HandoffCard";
import { decodeMentions, type MentionDirectory, mentionsAsText } from "./mention-text";
import { MessageActions } from "./MessageActions";
import { MessageBody } from "./MessageBody";
import { MessageCards, isCardMessage } from "./MessageCards";
import { MessageReactions } from "./MessageReactions";
import { MessageRow } from "./MessageRow";
import { AiEmployeeMark, PersonAvatar } from "./PersonAvatar";
import { messageSenderLabel } from "./room-people";
import { plural } from "./room-text";
import { readWorkTaskLink } from "./work-task-link";
import { WorkCard } from "./WorkCard";

const messageTimeFormatter = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

/** The chosen name leads; the verified email stays beside it, because anyone can choose any name. */
function MessageSenderName({ message, sender }: { message: Message; sender: Member | undefined }): JSX.Element {
  const name = message.senderKind === "human" && !message.sourceSlackUserId ? sender?.displayName.trim() : "";
  const id = name && name.toLowerCase() !== message.senderUserId.trim().toLowerCase() ? message.senderUserId : "";
  return (
    <>
      <span className="min-w-0 max-w-full truncate text-sm font-semibold text-(--fg)">{id ? name : messageSenderLabel(message, sender)}</span>
      {id ? <span title={id} className="min-w-0 max-w-full truncate">{id}</span> : null}
    </>
  );
}

function MessageSenderAvatar({ message, label, profile }: { message: Message; label: string; profile?: EmployeeProfile }): JSX.Element {
  return message.senderKind === "agent" ? <EmployeeAvatar actorId={message.senderActorId} label={label} profile={profile} size={32} /> : <PersonAvatar label={label} />;
}

/** When an employee started on an answer that is not here yet. Its answer later replaces this text. */
function workingSince(message: Message): number | undefined {
  return message.senderKind === "agent" && (!message.messageKind || message.messageKind === "text") &&
    message.body.trim() === ROOM_EMPLOYEE_WORKING_TEXT ? message.createdAt : undefined;
}

/** Words of an AI employee from this chat. A run result or a mirrored message has its own text form. */
function isEmployeeAnswer(message: Message): boolean {
  return message.senderKind === "agent" && !message.sourceRunId && !message.sourceSlackEventId && !message.mirroredFrom;
}

export function ThreadMessage({ id, message, sender, mentions, selfUserId }: { id?: string; message: Message; sender: Member | undefined; mentions: MentionDirectory; selfUserId: string }): JSX.Element {
  return (
    <div>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-[12px] leading-5 text-(--muted-foreground-2)">
        <MessageSenderName message={message} sender={sender} />
        {message.senderKind === "agent" ? <AiEmployeeMark /> : null}
        <time dateTime={new Date(message.createdAt).toISOString()} className="shrink-0 tabular-nums">{messageTimeFormatter.format(new Date(message.createdAt))}</time>
      </div>
      <MessageBody id={id} tabIndex={id ? -1 : undefined} body={message.body} editedAt={message.editedAt} deletedAt={message.deletedAt} mentions={mentions} selfUserId={selfUserId} workingSince={workingSince(message)} markdown={isEmployeeAnswer(message)} />
    </div>
  );
}

interface MessageHandlers {
  react: (messageId: string) => void;
  pin: (messageId: string) => void;
  save: (messageId: string) => void;
  follow: (messageId: string) => void;
  openThread: (messageId: string) => void;
  menu: (messageId: string, open: boolean) => void;
  select: (messageId: string, selected: boolean) => void;
  edit: (item: Message) => void;
  draft: (text: string) => void;
  saveEdit: (messageId: string) => void;
  cancelEdit: () => void;
  remove: (messageId: string) => void;
  review: (item: Message) => void;
  reassign: (actorId: string, item: Message) => void;
  slackDelivery: (messageId: string, linkId: string) => void;
  openTask: (event: MouseEvent<HTMLAnchorElement>, taskId: string) => void;
}

/** One object for the life of the view whose calls reach the handlers of the latest render. */
export function useLatestHandlers(handlers: MessageHandlers): MessageHandlers {
  const latest = useRef(handlers);
  latest.current = handlers;
  const [stable] = useState(() => Object.fromEntries(Object.keys(handlers).map((key) => [
    key, (...args: never[]) => (latest.current[key as keyof MessageHandlers] as (...args: never[]) => void)(...args),
  ])) as unknown as MessageHandlers);
  return stable;
}

/** Memoized, so typing in the composer does not draw every message of the room again. */
export const RoomMessage = memo(function RoomMessage({ item, roomId, workspaceId, sender: senderMember, profile, own, grouped, pending, editing, editDraft, editBox, menuOpen, busy, selected, selectionFull, replies, threadId, toLabel, handoffStatus, routerCandidates, reviewLabel, canReassign, canEdit, canDelete, slackLinks, mentions, selfUserId, on }: {
  item: Message;
  roomId: string;
  workspaceId?: string;
  sender?: Member;
  profile?: EmployeeProfile;
  own: boolean;
  grouped: boolean;
  pending: boolean;
  editing: boolean;
  editDraft: string;
  editBox: RefObject<HTMLTextAreaElement | null>;
  menuOpen: boolean;
  busy: boolean;
  selected: boolean;
  selectionFull: boolean;
  replies: number;
  threadId?: string;
  toLabel?: string;
  handoffStatus?: HandoffCardStatus;
  routerCandidates: Array<{ actorId: string; name: string }>;
  reviewLabel?: string;
  canReassign: boolean;
  canEdit: boolean;
  canDelete: boolean;
  slackLinks: SlackLink[];
  mentions: MentionDirectory;
  selfUserId: string;
  on: MessageHandlers;
}): JSX.Element {
  const senderLabel = messageSenderLabel(item, senderMember);
  const mirrorLabel = item.mirroredFrom === "teams" ? "Teams" : "Slack";
  const agent = item.senderKind === "agent";
  const time = messageTimeFormatter.format(new Date(item.createdAt));
  const card = isCardMessage(item.messageKind) && !item.deletedAt;
  const workTask = workspaceId && !agent && !item.deletedAt ? readWorkTaskLink(item.body, workspaceId, window.location.origin) : null;
  return (
    <MessageRow
      id={messageElementId(workspaceId, roomId, item.messageId)}
      label={`${own ? "You" : senderLabel}, ${time}`}
      agent={agent}
      own={own}
      grouped={grouped}
      avatar={<MessageSenderAvatar message={item} label={!agent && senderMember?.displayName.trim() ? senderMember.displayName : senderLabel} profile={profile} />}
      onLongPress={item.deletedAt || pending ? undefined : () => on.menu(item.messageId, true)}
      actions={item.deletedAt || pending || editing ? undefined : (
        <MessageActions
          own={own}
          time={grouped ? time : undefined}
          menuOpen={menuOpen}
          onMenuOpenChange={(open) => on.menu(item.messageId, open)}
          disabled={busy}
          body={mentionsAsText(item.body, mentions)}
          selected={selected}
          selectDisabled={busy || (!selected && selectionFull)}
          onSelectedChange={(next) => on.select(item.messageId, next)}
          onReact={() => on.react(item.messageId)}
          onOpenThread={() => on.openThread(item.threadRootId || item.messageId)}
          onPin={() => on.pin(item.messageId)}
          onSave={() => on.save(item.messageId)}
          onFollow={() => on.follow(item.messageId)}
          onEdit={canEdit ? () => on.edit(item) : undefined}
          onDelete={canDelete ? () => on.remove(item.messageId) : undefined}
        />
      )}
    >
      {grouped ? null : (
        <div className={`mb-0.5 flex min-w-0 max-w-full flex-wrap items-baseline gap-x-2 text-[12px] leading-5 text-(--muted-foreground-2) ${own ? "justify-end" : ""}`}>
          {own ? <span className="font-medium">You</span> : <MessageSenderName message={item} sender={senderMember} />}
          {agent ? <AiEmployeeMark /> : null}
          <time dateTime={new Date(item.createdAt).toISOString()} className="shrink-0 tabular-nums">{time}</time>
          {item.sourceSlackUserId ? <span>via Slack</span> : null}
        </div>
      )}
      {item.threadRootId && !grouped ? (
        <button type="button" onClick={() => on.openThread(item.threadRootId ?? "")} className="mb-0.5 inline-flex min-h-6 items-center rounded text-[12px] text-(--muted-foreground-2) underline-offset-2 hover:text-(--fg) hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) touch:min-h-11">
          Replied in a thread
        </button>
      ) : null}
      {editing ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            on.saveEdit(item.messageId);
          }}
          className="w-full space-y-2"
        >
          <textarea
            aria-label="Edit message text"
            ref={editBox}
            value={editDraft}
            maxLength={5000}
            rows={3}
            onChange={(event) => on.draft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") on.cancelEdit();
            }}
            className="w-full min-w-0 resize-y rounded-xl border border-(--input-border) bg-(--input) px-3 py-2 text-base leading-6 text-(--fg) sm:text-sm"
          />
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={on.cancelEdit} className="min-h-11 rounded-full px-3 text-[13px] font-medium text-(--muted-foreground-1) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)">
              Cancel edit
            </button>
            <button type="submit" disabled={busy || !editDraft.trim() || editDraft.trim() === decodeMentions(item.body, mentions)} className={`${viewButtonClass} disabled:opacity-50`}>
              Save edit
            </button>
          </div>
        </form>
      ) : card ? null : (
        <MessageBody body={workTask?.text ?? item.body} editedAt={item.editedAt} deletedAt={item.deletedAt} bubble={own} mentions={mentions} selfUserId={selfUserId} workingSince={workingSince(item)} markdown={isEmployeeAnswer(item)} />
      )}
      {workTask && !editing ? <a href={workTask.href} onClick={(event) => on.openTask(event, workTask.taskId)} className={`${viewButtonClass} mt-1 w-fit`}>Open in All tasks</a> : null}
      {pending ? <span role="status" className="mt-0.5 text-[12px] text-(--muted-foreground-2)">Sending…</span> : null}
      {(item.attachments ?? []).length > 0 ? (
        <ul aria-label="Attachments" className={`mt-1 flex w-full flex-wrap gap-1.5 ${own ? "justify-end" : ""}`}>
          {(item.attachments ?? []).map((attachment) => (
            <li key={attachment.attachmentId} className="flex min-w-0 max-w-full flex-wrap items-center gap-x-2 rounded-lg border border-(--border-1) bg-(--card) px-3 py-1.5 text-[12px] text-(--muted-foreground-2)">
              <FileText aria-hidden="true" className="size-4 shrink-0" />
              <span className="min-w-0 wrap-anywhere font-medium text-(--fg)">{attachment.fileName}</span>
              <span>{Math.ceil(attachment.sizeBytes / 1024)} KiB{attachment.status === "mirrored" ? "" : ` · ${attachment.status}`}</span>
              {attachment.downloadUrl ? <a className="inline-flex min-h-6 items-center font-medium text-(--text-link) hover:underline touch:min-h-11" href={attachment.downloadUrl}>Download</a> : null}
              {attachment.error ? <span className="text-(--danger-fg)">{attachment.error}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {item.deletedAt ? null : (
        <MessageCards
          message={{
            messageKind: item.messageKind,
            body: mentionsAsText(item.body, mentions),
            fromLabel: agent ? (senderMember?.displayName ?? "Fixer") : senderLabel,
            toLabel,
            handoffStatus,
            routerCandidates,
          }}
          onOpenThread={threadId ? () => on.openThread(threadId) : undefined}
          review={reviewLabel ? { label: reviewLabel, onOpen: () => on.review(item) } : undefined}
          reassignDisabled={busy}
          onReassign={canReassign ? (actorId) => on.reassign(actorId, item) : undefined}
        />
      )}
      {item.mirroredFrom && !item.deletedAt ? (
        <p className="mt-0.5 text-[12px] text-(--muted-foreground-2)">
          From {mirrorLabel}. It can't be changed here. An edit in {mirrorLabel} shows here only while the channel is linked.
        </p>
      ) : null}
      {item.sourceRunId && (
        <WorkCard icon={CircleCheck} label="Result" status={{ tone: "ok", label: "Done" }} meta={`Completed run: ${item.sourceRunId}`}>
          {(item.sourceArtifactRefs ?? []).length > 0 ? (
            <ul aria-label="Result files" className="mt-2 flex flex-col gap-2">
              {item.sourceArtifactRefs?.map((artifact) => (
                <li key={`${item.messageId}-${artifact.index}`} className="flex min-w-0 flex-col items-start gap-1 text-[13px]">
                  {item.sourceHandoffId ? (
                    <>
                      <a
                        href={`/api/collaboration/rooms/${encodeURIComponent(roomId)}/handoffs/${encodeURIComponent(item.sourceHandoffId)}/artifacts/${artifact.index}${workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : ""}`}
                        className="inline-flex min-h-6 max-w-full items-center wrap-anywhere font-medium text-(--text-link) hover:underline touch:min-h-11"
                      >
                        {artifact.path}
                      </a>
                      {artifact.artifactId && artifact.version && artifact.sha256 && (
                        <ArtifactReviewControls
                          key={JSON.stringify([workspaceId, roomId, item.sourceHandoffId, artifact.artifactId, artifact.version, artifact.sha256])}
                          artifactUrl={`/api/collaboration/rooms/${encodeURIComponent(roomId)}/handoffs/${encodeURIComponent(item.sourceHandoffId)}/artifacts/${artifact.index}`}
                          workspaceId={workspaceId}
                        />
                      )}
                    </>
                  ) : <span className="wrap-anywhere">{artifact.path}</span>}
                </li>
              ))}
            </ul>
          ) : null}
        </WorkCard>
      )}
      {item.messageKind === "shared_deliverable" && item.sourceArtifactRefs?.[0] && (
        <div className="mt-1 w-full max-w-lg">
          <DeliverablePreview
            src={`/api/collaboration/rooms/${encodeURIComponent(roomId)}/shared-deliverables/${encodeURIComponent(item.messageId)}${workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : ""}`}
            path={item.sourceArtifactRefs[0].path}
            bytes={item.sourceArtifactRefs[0].bytes}
            downloadHref={`/api/collaboration/rooms/${encodeURIComponent(roomId)}/shared-deliverables/${encodeURIComponent(item.messageId)}${workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : ""}`}
          />
        </div>
      )}
      {item.sourceSlackEventId && (
        <details className="mt-0.5 max-w-full text-[12px] text-(--muted-foreground-2)">
          <summary className="min-h-6 cursor-pointer touch:min-h-11">Slack source</summary>
          <p className="wrap-anywhere">
            Workspace {item.sourceSlackTeamId} · channel {item.sourceSlackChannelId} · thread {item.sourceSlackThreadTs} · event {item.sourceSlackEventId}
          </p>
        </details>
      )}
      <MessageReactions reactions={item.reactions} />
      {replies > 0 ? (
        <button type="button" onClick={() => on.openThread(item.messageId)} className="mt-0.5 inline-flex min-h-7 items-center rounded text-[12px] font-medium text-(--text-link) underline-offset-2 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) touch:min-h-11">
          {plural(replies, "reply", "replies")}
        </button>
      ) : null}
      {selected ? <p className="mt-0.5 text-[12px] font-medium text-(--text-link)">In the next task request</p> : null}
      {own && !item.deletedAt && !item.sourceSlackEventId && !item.sourceRunId &&
        slackLinks.map((link) => (
            <button
              key={`${item.messageId}-${link.linkId}`}
              type="button"
              disabled={busy || !link.outboundConfigured}
              onClick={() => on.slackDelivery(item.messageId, link.linkId)}
              className="mt-0.5 inline-flex min-h-6 items-center rounded text-right text-[12px] text-(--muted-foreground-2) underline-offset-2 hover:text-(--fg) hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) disabled:opacity-50 touch:min-h-11"
            >
              {link.outboundConfigured
                ? `Create Slack delivery intent for #${link.channelId} (not sent)`
                : `Slack delivery disabled for #${link.channelId}`}
            </button>
          ))}
    </MessageRow>
  );
});
