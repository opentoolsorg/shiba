import {
  type AgentJob,
  type AgentJobSummary,
  MEETING_INVITE_MAX_CHARS,
  MEETING_NOTES_MAX_CHARS,
  type MeetingPrepResult,
} from "@shiba/shared";
import { type JSX, useState } from "react";
import { startMeetingPrep } from "../../jobs-client";
import { formatTimeAgo } from "../../ui-helpers";
import { primaryButtonClass, viewButtonClass } from "../ui/button-classes";
import { Section } from "../ui/Section";
import { BriefActions } from "./BriefActions";
import { EXAMPLE_MEETING } from "./examples";
import { cardClass, Field, fieldClass, Lines, WebLink } from "./job-ui";
import { useJobStart } from "./use-job-start";

export function MeetingPrepForm({
  workspaceId,
  calls,
  onDone,
}: {
  workspaceId: string | null;
  /** Finished "Call follow-up" jobs of this person, newest first. */
  calls: AgentJobSummary[];
  onDone: (job: AgentJob | null) => void;
}): JSX.Element {
  const [invite, setInvite] = useState("");
  const [notes, setNotes] = useState("");
  const [callJobId, setCallJobId] = useState("");
  const [company, setCompany] = useState("");
  const [website, setWebsite] = useState("");
  const { busy, error, run } = useJobStart(onDone);
  // A call that somebody deleted leaves the list, and the form must not send it again.
  const chosenCall = calls.some((call) => call.id === callJobId) ? callJobId : "";

  return (
    <form
      aria-label="Meeting prep"
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(() =>
          startMeetingPrep(workspaceId, { invite, notes, callJobId: chosenCall, company, website }),
        );
      }}
    >
      <Field label="Invite" hint="Paste it from your calendar: the title, the time and the people.">
        {(control) => (
          <textarea
            {...control}
            className={`${fieldClass} min-h-28 resize-y leading-6`}
            value={invite}
            required
            maxLength={MEETING_INVITE_MAX_CHARS}
            disabled={busy}
            onChange={(event) => setInvite(event.target.value)}
          />
        )}
      </Field>
      <Field
        label="Your notes (optional)"
        hint="Notes and mail from before. Shiba keeps the brief and the lines that it quotes, not the full text."
      >
        {(control) => (
          <textarea
            {...control}
            className={`${fieldClass} min-h-40 resize-y leading-6`}
            value={notes}
            maxLength={MEETING_NOTES_MAX_CHARS}
            disabled={busy}
            onChange={(event) => setNotes(event.target.value)}
          />
        )}
      </Field>
      {calls.length ? (
        <Field label="Earlier call (optional)" hint="Shiba checks what was promised on that call.">
          {(control) => (
            <select
              {...control}
              className={`${fieldClass} min-h-11`}
              value={chosenCall}
              disabled={busy}
              onChange={(event) => setCallJobId(event.target.value)}
            >
              <option value="">No earlier call</option>
              {calls.map((call) => (
                <option key={call.id} value={call.id}>
                  {call.title}, {formatTimeAgo(call.createdAt)}
                </option>
              ))}
            </select>
          )}
        </Field>
      ) : null}
      <Field
        label="Company name (optional)"
        hint="An outside search service gets this name, with the name of the website. Shiba does not search for people."
      >
        {(control) => (
          <input
            {...control}
            className={`${fieldClass} min-h-11`}
            value={company}
            maxLength={120}
            disabled={busy}
            onChange={(event) => setCompany(event.target.value)}
          />
        )}
      </Field>
      <Field label="Company website (optional)" hint="Shiba reads this one page.">
        {(control) => (
          <input
            {...control}
            className={`${fieldClass} min-h-11`}
            value={website}
            inputMode="url"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={2000}
            disabled={busy}
            placeholder="https://example.com/about"
            onChange={(event) => setWebsite(event.target.value)}
          />
        )}
      </Field>
      {error ? (
        <p role="alert" className="text-sm text-(--destructive)">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryButtonClass} disabled={busy || !invite.trim()}>
          {busy ? "Writing the brief" : "Write the brief"}
        </button>
        {invite || notes ? null : (
          <button
            type="button"
            className={viewButtonClass}
            onClick={() => {
              setInvite(EXAMPLE_MEETING.invite);
              setNotes(EXAMPLE_MEETING.notes);
            }}
          >
            Use an example
          </button>
        )}
      </div>
      {busy ? (
        <p role="status" className="text-[13px] text-(--muted-foreground-2)">
          Reading your notes. Keep this page open.
        </p>
      ) : null}
    </form>
  );
}

type Proof = MeetingPrepResult["open"][number]["proof"];
const PROOF_FROM = { invite: "the invite", notes: "your notes", call: "the earlier call" } as const;

function ProofLine({ proof }: { proof: Proof }): JSX.Element {
  return proof ? (
    <blockquote className="mt-2 border-l-2 border-(--border-3) pl-3 text-[13px] leading-5 text-(--muted-foreground-2)">
      {proof.quote} <span className="block">From {PROOF_FROM[proof.from]}</span>
    </blockquote>
  ) : (
    <p className="mt-2 text-[13px] text-(--warning-fg)">
      No matching line in your texts. Check this one.
    </p>
  );
}

const ownerAndDue = ({ owner, due }: { owner: string | null; due: string | null }) =>
  [owner, due].filter(Boolean).join(", ");

/** The brief as one text, to read on a phone or to share. */
export function meetingText(result: MeetingPrepResult): string {
  const section = (title: string, lines: string[]) =>
    lines.length ? [`## ${title}`, lines.map((line) => `- ${line}`).join("\n")] : [];
  const unproven = (proof: Proof) => (proof ? "" : " (check this one)");
  return [
    result.purpose,
    ...section(
      "Still open",
      result.open.map(
        (item) =>
          `${item.text}${ownerAndDue(item) ? ` (${ownerAndDue(item)})` : ""}${unproven(item.proof)}`,
      ),
    ),
    ...section("Questions to ask", result.questions),
    ...section(
      "People",
      result.people.map(({ name, about }) => (about ? `${name}: ${about}` : name)),
    ),
    ...section(
      "What happened before",
      result.history.map((item) => `${item.text}${unproven(item.proof)}`),
    ),
    ...section(
      "The company",
      result.company.map(({ text, source }) => `${text} (${source.title}: ${source.url})`),
    ),
    ...section("Check these lines", result.toCheck),
    ...section("Good to know", result.notes),
  ].join("\n\n");
}

export function MeetingPrepView({
  workspaceId,
  title,
  result,
}: {
  workspaceId: string | null;
  title: string;
  result: MeetingPrepResult;
}): JSX.Element {
  return (
    <div className="flex flex-col gap-8">
      <Section title="Why you meet">
        <div className="flex flex-col gap-4">
          <p className="max-w-prose text-sm leading-6 text-(--fg)">{result.purpose}</p>
          <BriefActions workspaceId={workspaceId} title={title} text={meetingText(result)} />
        </div>
      </Section>
      {result.toCheck.length ? (
        <Section
          title="Check these lines"
          description="Each one has a number, a link or a quote that is not in your texts or on the pages."
        >
          <Lines items={result.toCheck} />
        </Section>
      ) : null}
      <Section
        title="Still open"
        description="Shiba does not know what you finished after you wrote your notes."
      >
        {result.open.length ? (
          <ul className="flex flex-col gap-3">
            {result.open.map((item, index) => (
              <li key={index} className={cardClass}>
                <p className="text-sm font-medium text-(--fg)">{item.text}</p>
                {ownerAndDue(item) ? (
                  <p className="mt-1 text-[13px] text-(--muted-foreground-2)">
                    {ownerAndDue(item)}
                  </p>
                ) : null}
                <ProofLine proof={item.proof} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-(--muted-foreground-2)">Your texts show nothing open.</p>
        )}
      </Section>
      {result.questions.length ? (
        <Section title="Questions to ask">
          <Lines items={result.questions} />
        </Section>
      ) : null}
      {result.people.length ? (
        <Section
          title="People"
          description="From your texts and the website. Shiba did not search for them."
        >
          <Lines
            items={result.people.map(({ name, about }) => (
              <>
                <span className="font-medium">{name}</span>
                {about ? `: ${about}` : null}
              </>
            ))}
          />
        </Section>
      ) : null}
      {result.history.length ? (
        <Section title="What happened before">
          <ul className="flex flex-col gap-3">
            {result.history.map((item, index) => (
              <li key={index} className={cardClass}>
                <p className="text-sm text-(--fg)">{item.text}</p>
                <ProofLine proof={item.proof} />
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {result.company.length ? (
        <Section title="The company">
          <Lines
            items={result.company.map(({ text, source }) => (
              <>
                {text}{" "}
                <span className="block text-[13px] text-(--muted-foreground-2)">
                  From <WebLink {...source} />
                </span>
              </>
            ))}
          />
        </Section>
      ) : null}
      {result.notes.length ? (
        <Section title="Good to know">
          <Lines items={result.notes} />
        </Section>
      ) : null}
    </div>
  );
}
