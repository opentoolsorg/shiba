/**
 * Asks what kind of business a workspace is for, and shows what Shiba prepares for it.
 * Nothing is saved before the second screen, where a person can correct each line.
 */
import {
  AGENT_TEMPLATES,
  BUSINESS_ABOUT_MAX_CHARS,
  BUSINESS_FACT_MAX_CHARS,
  BUSINESS_KITS,
  BUSINESS_WEBSITE_MAX_CHARS,
  type BusinessDraft,
  type BusinessType,
  OFFERED_BUSINESS_TYPES,
  STARTER_PACKS,
  type TeamStartStatus,
  WORKSPACE_BRAND_VOICE_MAX_LENGTH,
} from "@shiba/shared";
import { type JSX, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { linkedTeam } from "../linked-team";
import { teamStartKey } from "../team-start-saved";
import { teamWorkspaceRequest } from "../team-workspaces-client";
import { Field, fieldClass } from "./jobs/job-ui";
import { primaryButtonClass, viewButtonClass } from "./ui/button-classes";

function Choices<T extends string>({ legend, name, value, items, disabled, onChange, onPress }: {
  legend: string;
  name: string;
  value: T | undefined;
  items: { id: T; label: string; detail: string }[];
  disabled: boolean;
  onChange: (id: T) => void;
  /** A press with a mouse or a finger. The arrow keys also click, with a detail of 0, and only move through the list. */
  onPress: (id: T) => void;
}): JSX.Element {
  return (
    <fieldset disabled={disabled}>
      <legend className="mb-2 text-sm font-medium text-(--fg)">{legend}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {items.map((item) => (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the radio inside has the keyboard, and it must not fold the list.
          <label key={item.id} onClick={(event) => { if (event.detail > 0 && !disabled) onPress(item.id); }} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-(--radius-card) border border-(--border-1) px-3 py-2.5 hover:bg-(--secondary) has-checked:border-(--primary) has-checked:bg-(--secondary) has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--ring)">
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

interface Answers { type: BusinessType; facts: Record<string, string>; website: string; draft: BusinessDraft; draftedFrom: string; edited: boolean; skipped: readonly string[] }
/** What a person answered in this tab before a reload or "Not now". The type comes first, so without it there is nothing to keep. */
function keptAnswers(key: string): Partial<Answers> {
  try {
    const kept = JSON.parse(sessionStorage.getItem(key) ?? "null") as Answers | null;
    return kept && Object.hasOwn(STARTER_PACKS, kept.type) ? kept : {};
  } catch {
    return {};
  }
}

export function BusinessSetup({ workspaceId, actorId, status, primaryClass = primaryButtonClass, onSaved, onLater, onOtherType }: {
  workspaceId: string;
  actorId: string;
  status: TeamStartStatus;
  /** Home makes the button quiet while a person writes a message there. */
  primaryClass?: string;
  onSaved: (start: TeamStartStatus, employeesAdded: boolean) => void;
  onLater: () => void;
  /** The person picked another type than the one that the form started with, or changed it again. */
  onOtherType: () => void;
}): JSX.Element {
  // Home reads its status again when the tab gets focus. A form that is open keeps its fields.
  const [{ guidance, business, starterEmployees, aiReady }] = useState(status);
  const key = teamStartKey(workspaceId, actorId);
  const [kept] = useState<Partial<Answers>>(() => {
    const answers = keptAnswers(key);
    const linked = linkedTeam();
    // A team from the website is newer than these answers. The employees that were left out belong to the other type.
    return linked && linked !== answers.type ? { ...answers, type: linked, skipped: [] } : answers;
  });
  const [type, setType] = useState(kept.type ?? business?.type);
  const [facts, setFacts] = useState(kept.facts ?? {});
  const [website, setWebsite] = useState(kept.website ?? business?.website ?? "");
  const [draft, setDraft] = useState(kept.draft ?? EMPTY);
  const [draftedFrom, setDraftedFrom] = useState(kept.draftedFrom ?? "");
  const [edited, setEdited] = useState(kept.edited ?? false);
  const [checking, setChecking] = useState(false);
  const [skipped, setSkipped] = useState(kept.skipped ?? []);
  // After a press only the chosen type shows, so the next field and the button are in view.
  const [folded, setFolded] = useState(Boolean(kept.type));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Only a change is kept, so a form that somebody just opens does not hide a newer answer from the server.
  const answers = JSON.stringify({ type, facts, website, draft, draftedFrom, edited, skipped });
  const written = useRef(answers);
  useEffect(() => {
    if (written.current === answers) return;
    written.current = answers;
    try { sessionStorage.setItem(key, answers); } catch { /* Storage is optional. */ }
  }, [key, answers]);
  const rulesId = useId();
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
  const kit = type && BUSINESS_KITS[type];
  const base = `/api/workspaces/${workspaceId}/business`;
  const needsText = !guidance.instructions || !guidance.voice;
  // Without a key only the text about the company comes from the page. With instructions, Shiba keeps the text that is there.
  const websiteHint = !needsText || (guidance.instructions && !aiReady)
    ? "Shiba saves the address with your business."
    : aiReady
      ? `Shiba reads this one page and drafts ${guidance.instructions ? "how your company writes" : "a text about your company"}. Your AI provider gets the page's text.`
      : "Shiba reads this one page and copies its title and description.";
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
  const answered = guidance.instructions ? [] : (kit?.questions ?? []).flatMap(({ label }) => (facts[label]?.trim() ? [{ label, value: facts[label].trim() }] : []));
  const save = () =>
    run(async () => {
      const { start, created } = await teamWorkspaceRequest<{ start: TeamStartStatus; created: string[] }>(base, {
        method: "POST",
        body: JSON.stringify({
          type,
          website,
          // The first result comes from a chat with one of these employees. Home offers the ready-made jobs beside it.
          firstWork: business?.type === type ? business?.firstWork : "chat",
          about: guidance.instructions ? "" : draft.about,
          ...(answered.length ? { facts: answered } : {}),
          voice: guidance.voice ? "" : draft.voice,
          employees,
        }),
      });
      try { sessionStorage.removeItem(key); } catch { /* Storage is optional. */ }
      onSaved(start, created.length > 0);
    });

  const problem: ReactNode = error ? <p role="alert" className="text-sm text-(--destructive)">{error}</p> : null;
  if (checking && pack && kit)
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
        {guidance.instructions ? null : (
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-2 text-[13px] font-medium text-(--fg)">Facts that your AI employees need (optional)</legend>
            {kit.questions.map(({ label, example }) => (
              <Field key={label} label={label}>
                {(control) => (
                  <input {...control} className={`${fieldClass} min-h-11`} value={facts[label] ?? ""} maxLength={BUSINESS_FACT_MAX_CHARS} disabled={busy}
                    placeholder={`For example: ${example}`} onChange={(event) => setFacts({ ...facts, [label]: event.target.value })} />
                )}
              </Field>
            ))}
          </fieldset>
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
        <section aria-labelledby={rulesId}>
          <h4 id={rulesId} className="text-[13px] font-medium text-(--fg)">Rules that Shiba adds</h4>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-[13px] text-(--muted-foreground-1)">{kit.rules.map((rule) => <li key={rule}>{rule}</li>)}</ul>
          <p className="mt-1 text-[13px] text-(--muted-foreground-2)">Every AI employee reads them. You can change them in Settings, and your changes stay until you choose another type. They are not legal advice.</p>
        </section>
        {kit.keepOut ? <p role="note" className="rounded-md bg-(--secondary) px-3 py-2 text-[13px] text-(--fg)">{kit.keepOut}</p> : null}
        {problem}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primaryClass} disabled={busy}>
            {busy ? "Saving" : employees.length ? `Save and add ${employees.length} ${employees.length === 1 ? "employee" : "employees"}` : "Save"}
          </button>
          <button type="button" className={viewButtonClass} disabled={busy} onClick={() => { setChecking(false); setError(""); }}>Back</button>
        </div>
      </form>
    );

  const choose = (next: BusinessType) => {
    if (next === type) return;
    onOtherType();
    setType(next);
    setSkipped([]);
  };
  const types = (business?.type === "local-business" ? [...OFFERED_BUSINESS_TYPES, "local-business" as const] : OFFERED_BUSINESS_TYPES).filter((id) => !folded || id === type);
  return (
    <form ref={askForm} className="flex flex-col gap-5 border-t border-(--border-1) px-4 py-4 sm:px-5" onSubmit={(event) => { event.preventDefault(); void showDraft(); }}>
      <div>
        <Choices
          legend="What kind of business is it?"
          name="business-type"
          value={type}
          disabled={busy}
          items={types.map((id) => ({ id, label: STARTER_PACKS[id].name, detail: STARTER_PACKS[id].example }))}
          onChange={choose}
          onPress={(next) => {
            flushSync(() => {
              choose(next);
              setFolded(true);
            });
            // The choices above this one are gone, so the page can be too far down.
            askForm.current?.scrollIntoView({ block: "nearest" });
          }}
        />
        {folded ? (
          <button type="button" disabled={busy} className="mt-1 min-h-11 text-[13px] font-medium text-(--text-link) hover:underline focus-visible:outline-2 focus-visible:outline-(--ring)"
            onClick={() => {
              // This button goes away. The chosen type stays, so the keyboard goes on from there.
              askForm.current?.querySelector<HTMLInputElement>("input:checked")?.focus();
              setFolded(false);
            }}>
            Show all types
          </button>
        ) : null}
      </div>
      {pack ? (
          <Field
            label="Your website (optional)"
            hint={websiteHint}
          >
            {(control) => (
              <input {...control} className={`${fieldClass} min-h-11`} value={website} inputMode="url" autoCapitalize="none" spellCheck={false} maxLength={BUSINESS_WEBSITE_MAX_CHARS} disabled={busy}
                placeholder="https://example.com" onChange={(event) => setWebsite(event.target.value)} />
            )}
          </Field>
      ) : null}
      {problem}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryClass} disabled={busy || !type}>{busy ? "Reading your website" : "Continue"}</button>
        <button type="button" className={viewButtonClass} disabled={busy} onClick={onLater}>Not now</button>
      </div>
    </form>
  );
}
