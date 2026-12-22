import { type AgentJob, SEO_PHRASE_MAX_CHARS, type SearchNumbers, type SeoBriefResult, type SeoRefreshResult } from "@shiba/shared";
import { type FormEvent, type JSX, type ReactNode, useState } from "react";
import { saveAsNote, startSeoBrief, startSeoRefresh } from "../../jobs-client";
import { formatTimeAgo } from "../../ui-helpers";
import { primaryButtonClass, viewButtonClass } from "../ui/button-classes";
import { Section } from "../ui/Section";
import { FilePicker } from "./FilePicker";
import { CopyButton, cardClass, Field, fieldClass } from "./job-ui";

interface SeoFormProps {
  workspaceId: string | null;
  /** The page to write about. The list of pages to refresh can fill it. */
  url: string;
  onUrl: (url: string) => void;
  fileId: string;
  onFileId: (id: string) => void;
  /** Runs after success and after failure, because a failed job is also listed. */
  onDone: (job: AgentJob | null) => void;
}

/** Starts one job, and holds its busy state and its error. */
function useJobStart(onDone: SeoFormProps["onDone"]) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(start: () => Promise<AgentJob>) {
    setBusy(true);
    setError(null);
    try {
      onDone(await start());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The job could not start.");
      onDone(null);
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, setError, run };
}

export function SeoForms({ workspaceId, url, onUrl, fileId, onFileId, onDone }: SeoFormProps): JSX.Element {
  const [phrase, setPhrase] = useState("");
  const [uploading, setUploading] = useState(false);
  const brief = useJobStart(onDone);
  const refresh = useJobStart(onDone);
  const on = (start: () => void) => (event: FormEvent) => {
    event.preventDefault();
    start();
  };

  return (
    <div className="flex flex-col gap-10">
      <form aria-label="Write a brief" className="flex flex-col gap-4" onSubmit={on(() => void brief.run(() => startSeoBrief(workspaceId, { url, phrase })))}>
        <Field label="Page address (optional)" hint="A public page of your site. Leave it empty for a new page.">
          {(control) => (
            <input {...control} className={`${fieldClass} min-h-11`} value={url} inputMode="url" autoCapitalize="none" spellCheck={false} maxLength={2000} disabled={brief.busy}
              placeholder="https://example.com/guide" onChange={(event) => onUrl(event.target.value)} />
          )}
        </Field>
        <Field label="Search phrase" hint="The words that people type to find this page. An outside search service gets them, with the name of your site.">
          {(control) => (
            <input {...control} className={`${fieldClass} min-h-11`} value={phrase} required maxLength={SEO_PHRASE_MAX_CHARS} disabled={brief.busy}
              placeholder="how to clean a wool coat" onChange={(event) => setPhrase(event.target.value)} />
          )}
        </Field>
        {brief.error ? <p role="alert" className="text-sm text-(--destructive)">{brief.error}</p> : null}
        <div>
          <button type="submit" className={primaryButtonClass} disabled={brief.busy || !phrase.trim()}>
            {brief.busy ? "Writing the brief" : "Write the brief"}
          </button>
        </div>
        {brief.busy ? <p role="status" className="text-[13px] text-(--muted-foreground-2)">Reading the page and the search results. Keep this page open.</p> : null}
      </form>
      <Section title="Not sure which page?" description="Give an export from Google Search Console. See which pages lost clicks.">
        <form aria-label="Find pages to refresh" className="flex flex-col gap-4" onSubmit={on(() => void refresh.run(() => startSeoRefresh(workspaceId, { fileId })))}>
          <FilePicker workspaceId={workspaceId} fileId={fileId} disabled={refresh.busy} uploading={uploading} onFileId={onFileId} onUploading={setUploading} onError={refresh.setError}
            hint="Open Performance, turn on Compare and export. Use the file Pages.csv. No AI reads it." />
          {refresh.error ? <p role="alert" className="text-sm text-(--destructive)">{refresh.error}</p> : null}
          <div>
            <button type="submit" className={viewButtonClass} disabled={refresh.busy || uploading || !fileId}>
              {refresh.busy ? "Reading the file" : "Find the pages"}
            </button>
          </div>
        </form>
      </Section>
    </div>
  );
}

const number = (value: number | null) => (value === null ? "not given" : value.toLocaleString("en-US", { maximumFractionDigits: 1 }));
/** One measure in words, with the earlier value when the export has one. */
function measure(name: string, now: SearchNumbers, before: SearchNumbers | null, key: keyof SearchNumbers): string | null {
  if (now[key] === null && !before?.[key]) return null;
  return before ? `${name} ${number(before[key])} before, ${number(now[key])} now` : `${name} ${number(now[key])}`;
}

export function SeoRefreshView({ result, onBrief }: { result: SeoRefreshResult; onBrief: (url: string) => void }): JSX.Element {
  return (
    <div className="flex flex-col gap-8">
      <Section title={result.periods ? "Pages that lost clicks" : "Pages close to the top"}
        description={result.periods ? `“${result.periods.now}” against “${result.periods.before}”. The largest loss is first.` : "Their average position is 4 to 20. The page that most people saw is first."}>
        {result.pages.length ? (
          <ul className="divide-y divide-(--border-1) rounded-(--radius-card) border border-(--border-1) bg-(--card)">
            {result.pages.map(({ url, now, before }, index) => (
              <li key={index} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium break-all text-(--fg)">{url}</p>
                  <p className="mt-0.5 text-[13px] leading-5 text-(--muted-foreground-2)">
                    {[measure("Clicks", now, before, "clicks"), measure("Impressions", now, before, "impressions"), measure("Position", now, before, "position")]
                      .filter(Boolean).join(". ")}.
                  </p>
                </div>
                <button type="button" className={`${viewButtonClass} shrink-0 self-start sm:self-center`} aria-label={`Write a brief for ${url}`} onClick={() => onBrief(url)}>
                  Write a brief
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-(--fg)">{result.periods ? "No page in this file lost clicks." : "No page in this file has an average position of 4 to 20."}</p>
        )}
      </Section>
      <Section title="About this file" description={`${result.file.name}, uploaded ${formatTimeAgo(result.file.uploadedAt)}. A drop can also come from the season or from fewer searches.`}>
        <Lines items={result.notes} />
      </Section>
    </div>
  );
}

const Lines = ({ items }: { items: ReactNode[] }) =>
  items.length ? (
    <ul className="flex list-disc flex-col gap-1 pl-5 text-sm leading-6 text-(--fg)">
      {items.map((item, index) => <li key={index}>{item}</li>)}
    </ul>
  ) : null;
const WebLink = ({ title, url }: { title: string; url: string }) => (
  <a href={url} target="_blank" rel="noreferrer" className="break-words underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-(--ring)">{title}</a>
);

const CHECK_WORDS = { fix: "Fix", look: "Look at", fine: "Fine" } as const;
const CHECK_ORDER = ["fix", "look", "fine"] as const;

/** The brief as one text, to send to a writer. */
export function briefText(result: SeoBriefResult): string {
  const section = (title: string, lines: string[]) => (lines.length ? [`## ${title}`, lines.map((line) => `- ${line}`).join("\n")] : []);
  const web = (item: { title: string; url: string }) => `${item.title} (${item.url})`;
  return [
    ...(result.page ? [`Page: ${result.page.url}`] : []),
    `Search phrase: ${result.phrase}`,
    "## The question", result.question,
    ...section("Title and description", [result.title, result.description]),
    "## Outline",
    ...result.outline.flatMap(({ heading, points }) => [`### ${heading}`, points.map((point) => `- ${point}`).join("\n")]),
    ...section("What a reader still misses", result.missing.map(({ text, source }) => (source ? `${text} (see ${source.title}: ${source.url})` : text))),
    ...section("Links to add", result.links.map((link) => `${web(link)}: ${link.why}`)),
    ...section("Fix on the page", (result.page?.checks ?? []).filter((check) => check.state !== "fine").map((check) => `${check.name}: ${check.detail}`)),
    ...section("Check these lines", result.toCheck),
  ].filter(Boolean).join("\n\n");
}

export function SeoBriefView({ workspaceId, result }: { workspaceId: string | null; result: SeoBriefResult }): JSX.Element {
  const [saved, setSaved] = useState<"no" | "saving" | "yes">("no");
  const [error, setError] = useState<string | null>(null);
  const text = briefText(result);
  async function save() {
    setSaved("saving");
    setError(null);
    try {
      await saveAsNote(workspaceId, { title: `Brief: ${result.phrase}`, markdown: text });
      setSaved("yes");
    } catch (cause) {
      setSaved("no");
      setError(cause instanceof Error ? cause.message : "The note could not be saved.");
    }
  }
  return (
    <div className="flex flex-col gap-8">
      <Section title="The question" description={result.page ? <>For <WebLink title={result.page.url} url={result.page.url} /></> : "For a new page."}>
        <div className="flex flex-col gap-4">
          <p className="max-w-prose text-sm leading-6 text-(--fg)">{result.question}</p>
          <div className="flex flex-wrap items-center gap-2">
            <CopyButton text={text} label="Copy the brief" />
            <button type="button" className={viewButtonClass} disabled={saved !== "no"} onClick={() => void save()}>
              {saved === "yes" ? "Saved in Notes" : saved === "saving" ? "Saving" : "Save as a note"}
            </button>
          </div>
          {error ? <p role="alert" className="text-sm text-(--destructive)">{error}</p> : null}
        </div>
      </Section>
      {result.toCheck.length ? (
        <Section title="Check these lines" description="Each one has a number, a link or a quote that is not on the page or in the search results.">
          <Lines items={result.toCheck} />
        </Section>
      ) : null}
      <Section title="Title and description" description="What a person sees in the search results.">
        <div className={cardClass}>
          <p className="text-sm font-medium text-(--fg)">{result.title}</p>
          <p className="mt-1 text-sm leading-6 text-(--fg)">{result.description}</p>
        </div>
      </Section>
      <Section title="Outline">
        <ol className="flex flex-col gap-4">
          {result.outline.map(({ heading, points }, index) => (
            <li key={index} className="flex flex-col gap-1">
              <h3 className="text-sm font-medium text-(--fg)">{heading}</h3>
              <Lines items={points} />
            </li>
          ))}
        </ol>
      </Section>
      {result.missing.length ? (
        <Section title="What a reader still misses">
          <Lines items={result.missing.map(({ text: gap, source }) => (source ? <>{gap} <span className="block text-[13px] text-(--muted-foreground-2)">Covered by <WebLink {...source} /></span></> : gap))} />
        </Section>
      ) : null}
      {result.links.length ? (
        <Section title="Links to add" description="Pages of the same site that the search found.">
          <Lines items={result.links.map(({ why, ...link }) => <><WebLink {...link} />: {why}</>)} />
        </Section>
      ) : null}
      {result.page ? (
        <Section title="The page now" description="Shiba read the page one time and changed nothing on it.">
          <ul className="flex flex-col gap-2 text-sm leading-6 text-(--fg)">
            {[...result.page.checks].sort((a, b) => CHECK_ORDER.indexOf(a.state) - CHECK_ORDER.indexOf(b.state)).map(({ name, state, detail }) => (
              <li key={name} className="flex gap-3">
                <span className={`w-14 shrink-0 text-[13px] ${state === "fix" ? "text-(--destructive)" : state === "look" ? "text-(--warning-fg)" : "text-(--muted-foreground-2)"}`}>{CHECK_WORDS[state]}</span>
                <span className="min-w-0 break-words"><span className="font-medium">{name}.</span> {detail}</span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      <Section title="What Shiba read" description="A brief helps you write. It does not promise a place in the search results.">
        <div className="flex flex-col gap-3">
          <Lines items={result.notes} />
          <Lines items={result.results.map((item) => <WebLink {...item} />)} />
        </div>
      </Section>
    </div>
  );
}
