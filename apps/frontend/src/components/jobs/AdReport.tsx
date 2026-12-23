import { AD_REPORT_DAYS, type AdMetrics, type AdReportInput, type AdReportResult, type AgentJob } from "@shiba/shared";
import { type JSX, useState } from "react";
import { tidyCampaignLinks } from "../../campaign-links";
import { startAdReport } from "../../jobs-client";
import { formatTimeAgo } from "../../ui-helpers";
import { primaryButtonClass } from "../ui/button-classes";
import { Section } from "../ui/Section";
import { EXAMPLE_ADS } from "./examples";
import { FilePicker } from "./FilePicker";
import { CopyButton, DataGrid, Field, fieldClass } from "./job-ui";

export function AdReportForm({ workspaceId, fileId, onFileId, onDone }: {
  workspaceId: string | null;
  fileId: string;
  onFileId: (id: string) => void;
  /** Runs after success and after failure, because a failed job is also listed. */
  onDone: (job: AgentJob | null) => void;
}): JSX.Element {
  const [days, setDays] = useState<AdReportInput["days"]>(7);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      onDone(await startAdReport(workspaceId, { fileId, days }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The job could not start.");
      onDone(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-10">
      <form
        aria-label="Ads"
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <FilePicker workspaceId={workspaceId} fileId={fileId} disabled={busy} uploading={uploading} example={EXAMPLE_ADS} onFileId={onFileId} onUploading={setUploading} onError={setError}
          hint="A CSV from one ad account, split by day, with campaign and spend. Include twice as many days as you compare." />
        <Field label="Compare" hint="Your AI provider gets the campaign names and the totals, not the full file.">
          {(control) => (
            <select {...control} className={`${fieldClass} min-h-11`} value={days} disabled={busy}
              onChange={(event) => setDays(Number(event.target.value) as AdReportInput["days"])}>
              {AD_REPORT_DAYS.map((count) => <option key={count} value={count}>Last {count} days with the {count} days before</option>)}
            </select>
          )}
        </Field>
        {error ? <p role="alert" className="text-sm text-(--destructive)">{error}</p> : null}
        <div>
          <button type="submit" className={primaryButtonClass} disabled={busy || uploading || !fileId}>
            {busy ? "Making the report" : "Make the report"}
          </button>
        </div>
        {busy ? <p role="status" className="text-[13px] text-(--muted-foreground-2)">Reading the file. Keep this page open.</p> : null}
      </form>
      <CampaignLinks />
    </div>
  );
}

/** Works in the browser only. No AI and no request. */
function CampaignLinks(): JSX.Element {
  const [text, setText] = useState("");
  const links = tidyCampaignLinks(text);
  const tidy = links.flatMap((link) => (link.tidy ? [link.tidy] : []));
  return (
    <Section title="Tidy campaign links" description="Tracking tags get one form, so a report counts each campaign once.">
      <div className="flex flex-col gap-4">
        <Field label="Links, one on each line">
          {(control) => (
            <textarea {...control} className={`${fieldClass} min-h-24 resize-y leading-6`} value={text}
              placeholder="https://example.com/?utm_source=Facebook&utm_campaign=Spring Sale" onChange={(event) => setText(event.target.value)} />
          )}
        </Field>
        {links.length ? (
          <ul className="flex flex-col gap-3 text-[13px] leading-5">
            {links.map((link, index) => (
              <li key={index}>
                <p className="break-all text-(--fg)">{link.tidy ?? link.original}</p>
                {link.tidy === null ? <p className="text-(--warning-fg)">This is not a web link.</p> : null}
                {link.missing.length ? <p className="text-(--warning-fg)">Add {link.missing.join(", ")}.</p> : null}
              </li>
            ))}
          </ul>
        ) : null}
        {tidy.length ? <div><CopyButton text={tidy.join("\n")} label="Copy tidy links" /></div> : null}
      </div>
    </Section>
  );
}

const number = (value: number | null) => (value === null ? "Not available" : value.toLocaleString("en-US", { maximumFractionDigits: 2 }));
const over = (value: number | null, by: number | null) => (value === null || !by ? null : value / by);
/** A dash is wrong here: "new" and "no change" are different facts. */
function changeWords(now: number | null, before: number | null): string {
  if (now === null || before === null) return "";
  if (now === before) return "No change";
  if (before === 0) return "New";
  const percent = ((now - before) / before) * 100;
  return `${percent > 0 ? "+" : "\u2212"}${number(Math.abs(percent))}%`;
}
const dayWords = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });

export function AdReportView({ result }: { result: AdReportResult }): JSX.Element {
  const { total, currency, previous, period, campaigns } = result;
  const inMoney = currency ? ` (${currency})` : "";
  const measures: [string, (metrics: AdMetrics) => number | null][] = [
    [`Spend${inMoney}`, (metrics) => metrics.spend],
    ["Impressions", (metrics) => metrics.impressions],
    ["Clicks", (metrics) => metrics.clicks],
    [`Cost for each click${inMoney}`, (metrics) => over(metrics.spend, metrics.clicks)],
    ["Results", (metrics) => metrics.results],
    [`Cost for each result${inMoney}`, (metrics) => over(metrics.spend, metrics.results)],
    [`Sales from ads${inMoney}`, (metrics) => metrics.revenue],
  ];
  // A period with no clicks has no cost for each click. Keep the row, because the other period can have one.
  const shown = measures.filter(([, read]) => read(total.now) !== null || (total.before && read(total.before) !== null));
  return (
    <div className="flex flex-col gap-8">
      <Section title="What changed" description={`${dayWords(period.from)} to ${dayWords(period.to)}${previous ? `, against ${dayWords(previous.from)} to ${dayWords(previous.to)}` : ""}.`}>
        <div className="flex flex-col gap-4">
          <p className="max-w-prose text-sm leading-6 text-(--fg)">
            {result.summary ?? "Shiba could not check a summary against the numbers, so here are the numbers alone."}
          </p>
          <DataGrid caption="All campaigns" columns={["", "This period", ...(previous ? ["Before", "Change"] : [])]}
            rows={shown.map(([label, read]) => [
              label,
              number(read(total.now)),
              ...(total.before ? [number(read(total.before)), changeWords(read(total.now), read(total.before))] : []),
            ])} />
          {result.summary ? <div><CopyButton text={result.summary} label="Copy summary" /></div> : null}
        </div>
      </Section>
      <Section title="Campaigns" description="The highest spend is first.">
        <DataGrid caption="Campaigns" columns={["Campaign", ...shown.flatMap(([label]) => (previous ? [label, "Change"] : [label]))]}
          rows={campaigns.map((item) => [
            item.name,
            ...shown.flatMap(([, read]) => {
              const now = read(item.now);
              return previous ? [number(now), changeWords(now, item.before ? read(item.before) : null)] : [number(now)];
            }),
          ])} />
      </Section>
      <Section title="About this file" description={`${result.file.name}, uploaded ${formatTimeAgo(result.file.uploadedAt)}. Shiba added up the days in the file and changed nothing in your ad account.`}>
        {result.notes.length ? (
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm leading-6 text-(--fg)">
            {result.notes.map((note) => <li key={note}>{note}</li>)}
          </ul>
        ) : null}
      </Section>
    </div>
  );
}
