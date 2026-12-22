import { ROOM_EMPLOYEE_WORKING_TEXT } from "@shiba/shared";
import { type JSX, useEffect, useState } from "react";
import { MarkdownPreview } from "../TaskDetailSections";
import { type MentionDirectory, mentionsAsText, splitMentions } from "./mention-text";

/** After this time an answer is late, and a sign that still moves would promise too much. */
const LIVE_SIGN_MS = 5 * 60 * 1000;
const SIGN_DOTS = [
  "motion-safe:animate-[pulse-subtle_1.6s_ease-in-out_infinite]",
  "motion-safe:animate-[pulse-subtle_1.6s_ease-in-out_200ms_infinite]",
  "motion-safe:animate-[pulse-subtle_1.6s_ease-in-out_400ms_infinite]",
];

/** The sign an AI employee shows in a chat until its answer replaces it. */
function WorkingSign({ since }: { since: number }): JSX.Element {
  const [live, setLive] = useState(() => Date.now() - since < LIVE_SIGN_MS);
  useEffect(() => {
    const left = since + LIVE_SIGN_MS - Date.now();
    setLive(left > 0);
    if (left <= 0) return;
    const timer = setTimeout(() => setLive(false), Math.min(left, LIVE_SIGN_MS));
    return () => clearTimeout(timer);
  }, [since]);
  return (
    <>
      {live ? (
        <span aria-hidden="true" data-testid="employee-working" className="mr-2 inline-flex items-center gap-1 align-middle">
          {SIGN_DOTS.map((motion) => <span key={motion} className={`size-1.5 rounded-full bg-(--text-link) ${motion}`} />)}
        </span>
      ) : null}
      <span>{ROOM_EMPLOYEE_WORKING_TEXT}</span>
      {live ? null : <span className="ml-1.5">This takes longer than usual.</span>}
    </>
  );
}

function BodyText({ body, mentions, selfUserId, bubble }: { body: string; mentions?: MentionDirectory; selfUserId?: string; bubble?: boolean }): JSX.Element {
  if (!mentions || !body.includes("@")) return <>{body}</>;
  let at = 0;
  return (
    <>
      {splitMentions(body, mentions).map((part) => {
        const key = at;
        at += typeof part === "string" ? part.length : part.token.length;
        if (typeof part === "string") return part;
        const self = part.kind === "human" && part.address === selfUserId;
        return (
          <span
            key={key}
            data-mention={self ? "self" : part.kind}
            title={part.kind === "agent" ? `AI employee · ${part.address}` : `${part.address}${self ? " (you)" : ""}`}
            className={`rounded px-1 font-medium ${self ? "bg-(--primary) text-(--primary-text)" : `text-(--text-link) ${bubble ? "bg-(--card)" : "bg-(--primary-soft)"}`}`}
          >
            @{part.label}
          </span>
        );
      })}
    </>
  );
}

/** `bubble` marks the reader's own message, as in the employee chat. */
export function MessageBody({ body, editedAt, deletedAt, id, tabIndex, bubble, mentions, selfUserId, workingSince, markdown }: {
  bubble?: boolean;
  body: string;
  editedAt?: number | null;
  deletedAt?: number | null;
  id?: string;
  tabIndex?: number;
  mentions?: MentionDirectory;
  selfUserId?: string;
  /** Set while this message is only an employee's sign that it works on an answer. */
  workingSince?: number;
  /** An AI employee writes Markdown, as in its own chat. A person's words show as they typed them. */
  markdown?: boolean;
}): JSX.Element {
  if (deletedAt) {
    return (
      <p id={id} tabIndex={tabIndex} className="text-sm italic leading-6 text-(--muted-foreground-2)" title={`Deleted ${new Date(deletedAt).toLocaleString()}`}>
        This message was deleted.
      </p>
    );
  }
  if (workingSince !== undefined) {
    return <p id={id} tabIndex={tabIndex} className="text-sm leading-6 text-(--muted-foreground-2)"><WorkingSign since={workingSince} /></p>;
  }
  if (markdown) {
    return (
      <div id={id} tabIndex={tabIndex} className="max-w-full text-sm leading-6 text-(--fg)">
        {/* Anyone chooses their own name, so a name must not become Markdown. */}
        <MarkdownPreview source={body} allowMailto={false} words={mentions ? (text) => mentionsAsText(text, mentions) : undefined} />
      </div>
    );
  }
  return (
    <p id={id} tabIndex={tabIndex} className={`max-w-full whitespace-pre-wrap wrap-anywhere text-sm leading-6 text-(--fg) ${bubble ? "rounded-2xl rounded-tr-md bg-(--primary-soft) px-3.5 py-1.5" : ""}`}>
      <BodyText body={body} mentions={mentions} selfUserId={selfUserId} bubble={bubble} />
      {editedAt ? (
        <span className="ml-1.5 text-[12px] text-(--muted-foreground-2)" title={`Edited ${new Date(editedAt).toLocaleString()}`}>
          (edited)
        </span>
      ) : null}
    </p>
  );
}
