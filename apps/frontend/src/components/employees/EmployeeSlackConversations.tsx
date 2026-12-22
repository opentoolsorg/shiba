import { type JSX, useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { useSlackConversations, useSlackTranscript } from "../../employee-surfaces";
import { formatTimeAgo } from "../../ui-helpers";
import { MarkdownPreview } from "../TaskDetailSections";
import { CardSkeleton } from "../surface";
import { ACTION, MUTED } from "./employee-styles";

interface Props {
  employeeId: string;
  employeeName: string;
  workspaceId?: string;
}

const time = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const BOX = "flex flex-col gap-3 rounded-button border border-(--border-1) p-4";
const FOCUS = "focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--ring)";

/** A read that failed. The words before it stay on the screen when there are any. */
function ReadProblem({ text, onRetry }: { text: string; onRetry: () => void }): JSX.Element {
  return <div role="alert" className="flex flex-wrap items-center gap-3 text-xs text-(--warning-fg)">
    <span>{text}</span>
    <button type="button" className={ACTION} onClick={onRetry}>Try again</button>
  </div>;
}

function Transcript({ employeeId, employeeName, workspaceId, conversationId, onBack }: Props & { conversationId: string; onBack: () => void }): JSX.Element {
  const { data, failed, gone, refresh } = useSlackTranscript(employeeId, workspaceId, conversationId);
  const heading = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  return <>
    <button type="button" onClick={onBack} className={`inline-flex min-h-11 items-center gap-1.5 self-start pr-2 text-xs text-(--muted-foreground-1) hover:text-(--fg) ${FOCUS}`}>
      <ArrowLeft className="size-4" aria-hidden="true" />Back to conversations
    </button>
    <h4 ref={heading} tabIndex={-1} className="text-sm font-medium text-(--fg) outline-hidden">Conversation{data ? ` in ${data.placeName}` : ""}</h4>
    {gone ? <p role="status" className={`text-xs ${MUTED}`}>You cannot see this conversation now. The channel may be private, or the conversation is erased.</p>
      : failed ? <ReadProblem text={data ? "New messages did not load." : "The conversation did not load."} onRetry={refresh} /> : null}
    {!data && !failed ? <CardSkeleton label="Loading conversation" /> : null}
    {data?.truncated ? <p className={`text-xs ${MUTED}`}>Older messages are not shown.</p> : null}
    {data ? <ol aria-label="Messages" className="flex flex-col gap-4">
      {data.messages.map((message) => <li key={message.id} className={`min-w-0 text-sm ${message.from === "employee" ? "rounded-button bg-(--panel) p-3" : "px-3"}`}>
        <p className="mb-1 flex flex-wrap items-baseline gap-x-2 text-xs">
          <span className="font-medium text-(--fg)">{message.from === "employee" ? employeeName : message.name ?? "A Slack user"}</span>
          <time dateTime={new Date(message.at).toISOString()} className={MUTED}>{time.format(message.at)}</time>
        </p>
        {message.from === "employee"
          ? <div className="flex flex-col gap-2 wrap-break-word"><MarkdownPreview source={message.text} allowMailto={false} /></div>
          : <p className="whitespace-pre-wrap wrap-break-word">{message.text}</p>}
      </li>)}
    </ol> : null}
  </>;
}

/** What people asked an employee in public Slack channels. The Worker decides what may be shown, at each read. */
export function EmployeeSlackConversations({ employeeId, employeeName, workspaceId }: Props): JSX.Element {
  const [openId, setOpenId] = useState<string | null>(null);
  const { data, failed, refresh } = useSlackConversations(employeeId, workspaceId);
  const returnTo = useRef<string | null>(null);
  const hidden = data?.hidden;
  return <section aria-labelledby="slack-conversations" className={BOX}>
    <div>
      <h3 id="slack-conversations" className="text-sm font-medium text-(--fg)">Recent conversations in public channels</h3>
      <p className={`mt-1 text-xs ${MUTED}`}>Only people who manage {employeeName} can see this. Direct messages and private channels are never shown.</p>
    </div>
    {openId ? <Transcript key={openId} employeeId={employeeId} employeeName={employeeName} workspaceId={workspaceId} conversationId={openId} onBack={() => { returnTo.current = openId; setOpenId(null); }} /> : <>
      {failed ? <ReadProblem text={data ? "The list is not up to date." : "The conversations did not load."} onRetry={refresh} /> : null}
      {!data && !failed ? <CardSkeleton label="Loading conversations" /> : null}
      {data && data.conversations.length === 0 ? <p className="text-xs">No conversations in public channels yet. Mention {employeeName} in a public channel to start one.</p> : null}
      {data?.conversations.length ? <ul aria-label="Conversations" className="flex flex-col divide-y divide-(--border-1)">
        {data.conversations.map((conversation) => <li key={conversation.id}>
          <button type="button" onClick={() => setOpenId(conversation.id)}
            ref={(button) => {
              if (!button || returnTo.current !== conversation.id) return;
              returnTo.current = null;
              button.focus({ preventScroll: true });
            }}
            className={`flex min-h-11 w-full min-w-0 items-center gap-3 rounded-(--radius-button) px-1 py-2.5 text-left hover:bg-(--card-hover) ${FOCUS}`}>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-(--fg)">{conversation.opening || "(no text)"}</span>
              <span className={`mt-0.5 block truncate text-xs ${MUTED}`}>
                {[conversation.placeName, conversation.startedBy, `${conversation.messageCount} message${conversation.messageCount === 1 ? "" : "s"}`, formatTimeAgo(conversation.lastAt)].filter(Boolean).join(" · ")}
              </span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-(--icon-muted)" aria-hidden="true" />
          </button>
        </li>)}
      </ul> : null}
      {hidden?.count ? <p className={`text-xs ${MUTED}`}>
        {hidden.count === 1 ? "1 conversation is" : `${hidden.count} conversations are`} in private channels, or in channels that Shiba could not check{hidden.lastAt === null ? "" : `, the last one ${formatTimeAgo(hidden.lastAt)}`}. You cannot open {hidden.count === 1 ? "it" : "them"} here.
      </p> : null}
    </>}
  </section>;
}
