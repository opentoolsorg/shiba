import {
  RESPONSE_STYLE_GUIDANCE,
  RESPONSE_STYLE_PRESETS,
  WORKSPACE_BRAND_LOGO_MAX_BYTES,
  WORKSPACE_BRAND_LOGO_TYPES,
  WORKSPACE_BRAND_VOICE_MAX_LENGTH,
  WORKSPACE_INSTRUCTIONS_MAX_LENGTH,
  type ResponseStylePreset,
  type WorkspaceBehaviourResponse,
  type WorkspaceBehaviourSettings as BehaviourSettings,
} from "@shiba/shared";
import { type JSX, useEffect, useId, useState } from "react";
import { keepAnswer, readAhead } from "../../last-answers";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";
import { ReadBoundary, SettingsCard, SettingsNote, settingsActionClass } from "./SettingsPageChrome";
import { readSettingsJson, SettingsReadError, useSettingsRead } from "./settings-read";

const ENDPOINT = "/api/workspace-behaviour";
const memoryKeyOf = (workspaceId: string | undefined) => `settings-behaviour:${workspaceId ?? "personal"}`;
const fieldClass = "min-h-11 w-full rounded-md border border-(--border-2) bg-(--input) px-3 py-2 text-sm text-(--fg) disabled:opacity-70 sm:min-h-0 touch:min-h-11";
const labelClass = "text-[12px] font-medium text-(--fg)";
const hintClass = "text-[12px] text-(--muted-foreground-2)";

async function readBehaviour(workspaceId: string | undefined, signal: AbortSignal): Promise<WorkspaceBehaviourResponse> {
  const body = (await readSettingsJson(ENDPOINT, workspaceId, signal)) as Partial<WorkspaceBehaviourResponse>;
  if (!body.settings || typeof body.canEdit !== "boolean") throw new SettingsReadError("Workspace behaviour settings are unavailable.", 502);
  return body as WorkspaceBehaviourResponse;
}

export const readBehaviourAhead = (workspaceId: string | undefined, signal: AbortSignal) =>
  readAhead(memoryKeyOf(workspaceId), signal, () => readBehaviour(workspaceId, signal));

interface Draft {
  instructions: string;
  responseStyle: ResponseStylePreset;
  primaryColor: string;
  accentColor: string;
  fontFamily: string;
  voice: string;
}

const draftFrom = (settings: BehaviourSettings): Draft => ({
  instructions: settings.instructions,
  responseStyle: settings.responseStyle,
  primaryColor: settings.brand.primaryColor ?? "",
  accentColor: settings.brand.accentColor ?? "",
  fontFamily: settings.brand.fontFamily ?? "",
  voice: settings.brand.voice ?? "",
});

async function errorText(response: Response): Promise<string> {
  const body = (await response.json().catch(() => ({}))) as { error?: unknown };
  return typeof body.error === "string" ? body.error : `Request failed (${response.status}).`;
}

/** Loads the logo through the workspace selector so restricted members see it too. */
function useLogoPreview(workspaceId: string | undefined, sha256: string | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!sha256) { setUrl(null); return; }
    const controller = new AbortController();
    let objectUrl: string | null = null;
    fetch(`${ENDPOINT}/logo`, { credentials: "same-origin", cache: "no-store", signal: controller.signal, headers: teamWorkspaceHeaders(workspaceId) })
      .then(async (response) => {
        if (!response.ok || controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(await response.blob());
        setUrl(objectUrl);
      })
      .catch(() => {});
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [workspaceId, sha256]);
  return url;
}

function ColorField({ label, value, disabled, onChange }: { label: string; value: string; disabled: boolean; onChange: (value: string) => void }): JSX.Element {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className={labelClass}>{label}</label>
      <div className="flex items-center gap-2">
        <input type="color" aria-hidden="true" tabIndex={-1} disabled={disabled} value={/^#[0-9a-fA-F]{6}$/.test(value) ? value : "#000000"}
          onChange={(event) => onChange(event.target.value)} className="h-11 w-11 shrink-0 cursor-pointer rounded-md border border-(--border-2) bg-(--input) p-1 disabled:cursor-default sm:h-9 touch:h-11" />
        <input id={id} value={value} disabled={disabled} placeholder="#1f6feb" maxLength={7} spellCheck={false}
          onChange={(event) => onChange(event.target.value.trim())} className={`${fieldClass} font-mono`} />
      </div>
    </div>
  );
}

function BehaviourForm({ workspaceId, initial, canEdit }: { workspaceId?: string; initial: BehaviourSettings; canEdit: boolean }): JSX.Element {
  const [settings, setSettings] = useState(initial);
  const [draft, setDraft] = useState<Draft>(() => draftFrom(initial));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const logoUrl = useLogoPreview(workspaceId, settings.brand.logo?.sha256);
  const ids = { instructions: useId(), style: useId(), font: useId(), voice: useId(), logo: useId() };
  const disabled = !canEdit || busy;
  const dirty = JSON.stringify(draft) !== JSON.stringify(draftFrom(settings));
  // The form can open on the last answer. A newer one replaces it, but never over text that the person changed.
  if (initial.version > settings.version && !dirty && !busy) {
    setSettings(initial);
    setDraft(draftFrom(initial));
  }

  const apply = (next: BehaviourSettings, text: string) => {
    keepAnswer(memoryKeyOf(workspaceId), { settings: next, canEdit });
    setSettings(next);
    setDraft(draftFrom(next));
    setNotice({ tone: "ok", text });
  };

  /** Someone else saved first, so the server refused. Fields that this person changed keep their value, the others take the newer one. */
  async function takeNewer(): Promise<never> {
    const newest = await readBehaviour(workspaceId, new AbortController().signal);
    const opened = draftFrom(settings);
    const newer = draftFrom(newest.settings);
    for (const key of Object.keys(opened) as Array<keyof Draft>) if (draft[key] !== opened[key]) Object.assign(newer, { [key]: draft[key] });
    keepAnswer(memoryKeyOf(workspaceId), newest);
    setSettings(newest.settings);
    setDraft(newer);
    throw new Error("Someone else changed these settings. Your own changes are still here. Check the page, then try again.");
  }

  async function save(): Promise<void> {
    setBusy(true); setNotice(null);
    try {
      const response = await fetch(ENDPOINT, {
        method: "PUT", credentials: "same-origin",
        headers: { "Content-Type": "application/json", ...teamWorkspaceHeaders(workspaceId) },
        body: JSON.stringify({
          expectedVersion: settings.version, instructions: draft.instructions, responseStyle: draft.responseStyle,
          brand: { primaryColor: draft.primaryColor, accentColor: draft.accentColor, fontFamily: draft.fontFamily, voice: draft.voice },
        }),
      });
      if (response.status === 409) await takeNewer();
      if (!response.ok) throw new Error(await errorText(response));
      apply(((await response.json()) as WorkspaceBehaviourResponse).settings, "Saved. Employees use these settings from their next reply.");
    } catch (error) {
      setNotice({ tone: "err", text: error instanceof Error ? error.message : "Saving failed." });
    } finally { setBusy(false); }
  }

  async function uploadLogo(file: File | undefined): Promise<void> {
    if (!file) return;
    if (!(WORKSPACE_BRAND_LOGO_TYPES as readonly string[]).includes(file.type)) { setNotice({ tone: "err", text: "Upload a PNG, JPEG or WebP logo." }); return; }
    if (file.size > WORKSPACE_BRAND_LOGO_MAX_BYTES) { setNotice({ tone: "err", text: `The logo must be at most ${WORKSPACE_BRAND_LOGO_MAX_BYTES / 1024} KB.` }); return; }
    setBusy(true); setNotice(null);
    try {
      const response = await fetch(`${ENDPOINT}/logo?expectedVersion=${settings.version}`, {
        method: "PUT", credentials: "same-origin", headers: { "Content-Type": file.type, ...teamWorkspaceHeaders(workspaceId) }, body: file,
      });
      if (response.status === 409) await takeNewer();
      if (!response.ok) throw new Error(await errorText(response));
      apply(((await response.json()) as WorkspaceBehaviourResponse).settings, "Logo saved.");
    } catch (error) {
      setNotice({ tone: "err", text: error instanceof Error ? error.message : "The logo could not be saved." });
    } finally { setBusy(false); }
  }

  async function removeLogo(): Promise<void> {
    setBusy(true); setNotice(null);
    try {
      const response = await fetch(`${ENDPOINT}/logo?expectedVersion=${settings.version}`, { method: "DELETE", credentials: "same-origin", headers: teamWorkspaceHeaders(workspaceId) });
      if (response.status === 409) await takeNewer();
      if (!response.ok) throw new Error(await errorText(response));
      apply(((await response.json()) as WorkspaceBehaviourResponse).settings, "Logo removed.");
    } catch (error) {
      setNotice({ tone: "err", text: error instanceof Error ? error.message : "The logo could not be removed." });
    } finally { setBusy(false); }
  }

  const set = <K extends keyof Draft>(key: K) => (value: Draft[K]) => setDraft((current) => ({ ...current, [key]: value }));

  return (
    <>
      {!canEdit ? <SettingsNote>Only workspace owners and admins can change these settings. You can see what every employee here receives.</SettingsNote> : null}
      <SettingsCard title="Workspace instructions">
        <div className="flex flex-col gap-2 px-4 py-4">
          <label htmlFor={ids.instructions} className={labelClass}>Instructions every employee receives</label>
          <textarea id={ids.instructions} rows={7} value={draft.instructions} disabled={disabled} maxLength={WORKSPACE_INSTRUCTIONS_MAX_LENGTH}
            onChange={(event) => set("instructions")(event.target.value)} className={fieldClass}
            placeholder="For example: We sell to hospitals in the UK. Use British spelling and never quote prices without a link to the price list." />
          <p className={hintClass}>
            {draft.instructions.length.toLocaleString()} / {WORKSPACE_INSTRUCTIONS_MAX_LENGTH.toLocaleString()} characters. Employees treat this as standing workspace guidance: their own instructions and the current request take priority, and it never approves an action or grants access.
          </p>
        </div>
      </SettingsCard>
      <SettingsCard title="Response style">
        <fieldset className="m-0 flex flex-col gap-2 border-0 px-4 py-4" aria-describedby={ids.style}>
          <legend className="sr-only">Response style</legend>
          {RESPONSE_STYLE_PRESETS.map((preset) => (
            <label key={preset} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-(--border-1) px-3 py-2.5 has-checked:border-(--ring)">
              <input type="radio" name="workspace-response-style" value={preset} checked={draft.responseStyle === preset} disabled={disabled}
                onChange={() => set("responseStyle")(preset)} className="mt-0.5" />
              <span className="flex flex-col">
                <span className="text-sm text-(--fg)">{RESPONSE_STYLE_GUIDANCE[preset].label}</span>
                <span className={hintClass}>{RESPONSE_STYLE_GUIDANCE[preset].description}</span>
              </span>
            </label>
          ))}
          <p id={ids.style} className={hintClass}>An employee can override this in its own profile.</p>
        </fieldset>
      </SettingsCard>
      <SettingsCard title="Brand kit">
        <div className="grid grid-cols-1 gap-4 px-4 py-4 sm:grid-cols-2">
          <ColorField label="Primary color" value={draft.primaryColor} disabled={disabled} onChange={set("primaryColor")} />
          <ColorField label="Accent color" value={draft.accentColor} disabled={disabled} onChange={set("accentColor")} />
          <div className="flex flex-col gap-1 sm:col-span-2">
            <label htmlFor={ids.font} className={labelClass}>Font family</label>
            <input id={ids.font} value={draft.fontFamily} disabled={disabled} maxLength={80} placeholder="Inter"
              onChange={(event) => set("fontFamily")(event.target.value)} className={fieldClass} />
            <p className={hintClass}>A font name only. Readers without the font see the system font.</p>
          </div>
          <div className="flex flex-col gap-1 sm:col-span-2">
            <label htmlFor={ids.voice} className={labelClass}>Voice and tone</label>
            <textarea id={ids.voice} rows={3} value={draft.voice} disabled={disabled} maxLength={WORKSPACE_BRAND_VOICE_MAX_LENGTH}
              onChange={(event) => set("voice")(event.target.value)} className={fieldClass} placeholder="Plain, confident and kind. No jargon or exclamation marks." />
          </div>
          <div className="flex flex-col gap-2 sm:col-span-2">
            <span id={ids.logo} className={labelClass}>Logo</span>
            <div className="flex flex-wrap items-center gap-3">
              {logoUrl ? <img src={logoUrl} alt="Workspace logo" className="max-h-12 max-w-60 rounded border border-(--border-1) bg-(--bg) p-1" /> : <span className={hintClass}>No logo set.</span>}
              {canEdit ? (
                <>
                  <label className={`${settingsActionClass} cursor-pointer ${busy ? "pointer-events-none opacity-60" : ""}`}>
                    {settings.brand.logo ? "Replace logo" : "Upload logo"}
                    <input type="file" accept={WORKSPACE_BRAND_LOGO_TYPES.join(",")} aria-describedby={ids.logo} disabled={disabled} className="sr-only"
                      onChange={(event) => { void uploadLogo(event.target.files?.[0]); event.target.value = ""; }} />
                  </label>
                  {settings.brand.logo ? <button type="button" className={settingsActionClass} disabled={disabled} onClick={() => void removeLogo()}>Remove logo</button> : null}
                </>
              ) : null}
            </div>
            <p className={hintClass}>PNG, JPEG or WebP, up to {WORKSPACE_BRAND_LOGO_MAX_BYTES / 1024} KB. Generated pages use the colors, font and logo.</p>
          </div>
        </div>
      </SettingsCard>
      {canEdit ? (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={settingsActionClass} disabled={disabled || !dirty} onClick={() => void save()}>{busy ? "Saving…" : "Save behaviour settings"}</button>
          {notice ? <p role={notice.tone === "err" ? "alert" : "status"} className={`text-xs ${notice.tone === "err" ? "text-(--destructive)" : "text-(--muted-foreground-1)"}`}>{notice.text}</p> : null}
        </div>
      ) : null}
    </>
  );
}

/** Workspace instructions, response style and brand kit. Owners/admins edit; members read. */
export function WorkspaceBehaviourSettings({ workspaceId }: { workspaceId?: string }): JSX.Element {
  const { state, reload } = useSettingsRead((signal) => readBehaviour(workspaceId, signal), `behaviour:${workspaceId ?? "personal"}`, memoryKeyOf(workspaceId));
  return (
    <ReadBoundary state={state} onRetry={reload} what="Workspace behaviour" loadingClass="min-h-dvh">
      {(data) => <BehaviourForm key={workspaceId ?? "personal"} workspaceId={workspaceId} initial={data.settings} canEdit={data.canEdit} />}
    </ReadBoundary>
  );
}
