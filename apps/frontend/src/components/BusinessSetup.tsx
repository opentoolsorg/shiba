/**
 * Asks what kind of business a workspace is for, and shows what Shiba prepares for it.
 * Nothing is saved before the second screen, where a person can correct each line.
 */
import {
  AGENT_TEMPLATES,
  BUSINESS_ABOUT_MAX_CHARS,
  BUSINESS_TYPES,
  BUSINESS_WEBSITE_MAX_CHARS,
  type BusinessDraft,
  type BusinessType,
  type FirstWorkId,
  STARTER_PACKS,
  type TeamStartStatus,
  WORKSPACE_BRAND_VOICE_MAX_LENGTH,
} from "@shiba/shared";
import { type JSX, type ReactNode, useEffect, useRef, useState } from "react";
import { teamWorkspaceRequest } from "../team-workspaces-client";
import { FIRST_WORK } from "./first-work";
import { Field, fieldClass } from "./jobs/job-ui";
import { primaryButtonClass, viewButtonClass } from "./ui/button-classes";

function Choices<T extends string>({ legend, name, value, items, disabled, onChange }: {
  legend: string;
  name: string;
  value: T | undefined;
  items: { id: T; label: string; detail: string }[];
  disabled: boolean;
  onChange: (id: T) => void;
}): JSX.Element {
  return (
    <fieldset disabled={disabled}>
      <legend className="mb-2 text-sm font-medium text-(--fg)">{legend}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {items.map((item) => (
          <label key={item.id} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-(--radius-card) border border-(--border-1) px-3 py-2.5 hover:bg-(--secondary) has-checked:border-(--primary) has-checked:bg-(--secondary) has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--ring)">
            <input type="radio" name={name} value={item.id} checked={value === item.id} onChange={() => onChange(item.id)} className="mt-1 size-4 shrink-0 accent-(--primary) outline-hidden" />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-(--fg)">{item.label}</span>
              <span className="block text-[13px] text-(--muted-foreground-1)">{item.detail}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const template = (id: string) => AGENT_TEMPLATES.find((item) => item.id === id);
const EMPTY: BusinessDraft = { about: "", voice: "", note: null };

export function BusinessSetup({ workspaceId, status, primaryClass = primaryButtonClass, onSaved, onLater }: {
  workspaceId: string;
  status: TeamStartStatus;
  /** Home makes the button quiet while a person writes a message there. */
  primaryClass?: string;
  onSaved: (start: TeamStartStatus, employeesAdded: boolean) => void;
  onLater: () => void;
}): JSX.Element {
  // Home reads its status again when the tab gets focus. A form that is open keeps its fields.
  const [{ guidance, business, starterEmployees, aiReady }] = useState(status);
  const [type, setType] = useState<BusinessType | undefined>(business?.type);
  const [firstWork, setFirstWork] = useState<FirstWorkId | undefined>(business?.firstWork);
  const [website, setWebsite] = useState(business?.website ?? "");
  const [draft, setDraft] = useState<BusinessDraft>(EMPTY);
  const [draftedFrom, setDraftedFrom] = useState("");
  const [edited, setEdited] = useState(false);
  const [checking, setChecking] = useState(false);
  const [skipped, setSkipped] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const checkHeading = useRef<HTMLHeadingElement>(null);
  const askForm = useRef<HTMLFormElement>(null);
  const wasChecking = useRef(false);
  // The button that was pressed is gone, so the keyboard goes on from the new screen.
  useEffect(() => {
    if (checking) checkHeading.current?.focus();
    else if (wasChecking.current) askForm.current?.querySelector<HTMLInputElement>("input:checked")?.focus();
    wasChecking.current = checking;
  }, [checking]);

  const pack = type && STARTER_PACKS[type];
  const base = `/api/workspaces/${workspaceId}/business`;
  const needsText = !guidance.instructions || !guidance.voice;
  const websiteHint = !needsText
    ? "Shiba saves the address with your business."
    : aiReady
      ? "Shiba reads this one page and drafts a text about your company. Your AI provider gets the page's text."
      : "Shiba reads this one page and copies its title and description. It writes a fuller text when your company's AI key is connected.";
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const showDraft = () =>
    run(async () => {
      const address = website.trim();
      // The words of a person stay. Another address gives a new draft only while nobody changed the text.
      if (address && address !== draftedFrom && needsText && !edited) {
        setDraft(
          await teamWorkspaceRequest<{ draft: BusinessDraft }>(`${base}/draft`, { method: "POST", body: JSON.stringify({ website: address }) }).then(
            ({ draft: next }) => next,
            (failure: unknown) => ({ ...draft, note: failure instanceof Error ? failure.message : "Shiba could not read the page. Write the text yourself." }),
          ),
        );
        setDraftedFrom(address);
      }
      setChecking(true);
    });
  const employees = pack ? pack.employees.filter((id) => !skipped.includes(id) && !starterEmployees[id]) : [];
  const edit = (change: Partial<BusinessDraft>) => {
    setDraft({ ...draft, ...change });
    setEdited(true);
  };
  const save = () =>
    run(async () => {
      const { start, created } = await teamWorkspaceRequest<{ start: TeamStartStatus; created: string[] }>(base, {
        method: "POST",
        body: JSON.stringify({ type, website, firstWork, about: guidance.instructions ? "" : draft.about, voice: guidance.voice ? "" : draft.voice, employees }),
      });
      onSaved(start, created.length > 0);
    });

  const problem: ReactNode = error ? <p role="alert" className="text-sm text-(--destructive)">{error}</p> : null;
  if (checking && pack)
    return (
      <form className="flex flex-col gap-5 border-t border-(--border-1) px-4 py-4 sm:px-5" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <div>
          <h3 ref={checkHeading} tabIndex={-1} className="outline-hidden text-sm font-semibold text-(--fg)">Check this before you save</h3>
          <p className="mt-1 text-[13px] text-(--muted-foreground-1)">Every AI employee and ready-made job reads the text. You can change it later in Settings.</p>
        </div>
        {draft.note ? <p role="status" className="rounded-md bg-(--secondary) px-3 py-2 text-[13px] text-(--fg)">{draft.note}</p> : null}
        {guidance.instructions ? (
          <p className="text-[13px] text-(--muted-foreground-1)">Your workspace already has instructions, so Shiba keeps them.</p>
        ) : (
          <Field label="About your company" hint="What you sell, for whom and where. Leave out private details.">
            {(control) => (
              <textarea {...control} className={`${fieldClass} min-h-28 resize-y leading-6`} value={draft.about} maxLength={BUSINESS_ABOUT_MAX_CHARS} disabled={busy}
                onChange={(event) => edit({ about: event.target.value })} />
            )}
          </Field>
        )}
        {guidance.voice ? null : (
          <Field label="How you write (optional)" hint="For example: short sentences, friendly, no slang.">
            {(control) => (
              <textarea {...control} className={`${fieldClass} min-h-16 resize-y leading-6`} value={draft.voice} maxLength={WORKSPACE_BRAND_VOICE_MAX_LENGTH} disabled={busy}
                onChange={(event) => edit({ voice: event.target.value })} />
            )}
          </Field>
        )}
        <fieldset>
          <legend className="text-[13px] font-medium text-(--fg)">AI employees to add</legend>
          <p className="mt-1 text-[13px] text-(--muted-foreground-2)">They write drafts. They get no app and no tool until you give one.</p>
          <ul className="mt-2 divide-y divide-(--border-1) rounded-(--radius-card) border border-(--border-1)">
            {pack.employees.map((id) => (
              <li key={id}>
                <label className="flex min-h-11 cursor-pointer items-start gap-3 px-3 py-2.5">
                  <input type="checkbox" checked={!skipped.includes(id) && !starterEmployees[id]} disabled={busy || Boolean(starterEmployees[id])} className="mt-1 size-4 shrink-0 accent-(--primary)"
                    onChange={(event) => setSkipped(event.target.checked ? skipped.filter((item) => item !== id) : [...skipped, id])} />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-(--fg)">{template(id)?.name}</span>
                    <span className="block text-[13px] text-(--muted-foreground-1)">{starterEmployees[id] === "active" ? "Already in your workspace." : starterEmployees[id] ? "Removed from this workspace before. If it is archived, restore it in Employees." : template(id)?.description}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
        {problem}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primaryClass} disabled={busy}>
            {busy ? "Saving" : employees.length ? `Save and add ${employees.length} ${employees.length === 1 ? "employee" : "employees"}` : "Save"}
          </button>
          <button type="button" className={viewButtonClass} disabled={busy} onClick={() => { setChecking(false); setError(""); }}>Back</button>
        </div>
      </form>
    );

  return (
    <form ref={askForm} className="flex flex-col gap-5 border-t border-(--border-1) px-4 py-4 sm:px-5" onSubmit={(event) => { event.preventDefault(); void showDraft(); }}>
      <Choices
        legend="What kind of business is it?"
        name="business-type"
        value={type}
        disabled={busy}
        items={BUSINESS_TYPES.map((id) => ({ id, label: STARTER_PACKS[id].name, detail: STARTER_PACKS[id].example }))}
        onChange={(next) => {
          setType(next);
          setSkipped([]);
          if (firstWork && firstWork !== "chat" && !STARTER_PACKS[next].jobs.includes(firstWork)) setFirstWork(undefined);
        }}
      />
      {pack ? (
        <>
          <Choices
            legend="What should Shiba do first?"
            name="first-work"
            value={firstWork}
            disabled={busy}
            items={[...pack.jobs, "chat" as const].map((id) => ({ id, label: FIRST_WORK[id].choice, detail: FIRST_WORK[id].result }))}
            onChange={setFirstWork}
          />
          <Field
            label="Your website (optional)"
            hint={websiteHint}
          >
            {(control) => (
              <input {...control} className={`${fieldClass} min-h-11`} value={website} inputMode="url" autoCapitalize="none" spellCheck={false} maxLength={BUSINESS_WEBSITE_MAX_CHARS} disabled={busy}
                placeholder="https://example.com" onChange={(event) => setWebsite(event.target.value)} />
            )}
          </Field>
        </>
      ) : null}
      {problem}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryClass} disabled={busy || !type || !firstWork}>{busy ? "Reading your website" : "Continue"}</button>
        <button type="button" className={viewButtonClass} disabled={busy} onClick={onLater}>Not now</button>
      </div>
    </form>
  );
}
