import type { BrainTrustedSources } from "@shiba/shared";
import { type JSX, useCallback, useEffect, useId, useState } from "react";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";
import { ReadBoundary, SettingsCard } from "./SettingsPageChrome";
import { readSettingsJson, SettingsReadError, useSettingsRead } from "./settings-read";

const ENDPOINT = "/api/brain/settings";
const TRUSTED_ENDPOINT = "/api/brain/settings/trusted";
const KIND_LABELS = { room: "Chat", file: "File", note: "Note" } as const;
const sourceKey = (source: { kind: string; id: string }) => `${source.kind}:${source.id}`;
const hintClass = "text-[12px] text-(--muted-foreground-2)";
const OFFLINE_TEXT = "Could not reach Shiba. Check your connection, then try again.";

export interface CompanyBrainSettingsResponse {
  enabled: boolean;
  canEdit: boolean;
}

/** Null when the deployment has the brain off: the route answers 404 and the card stays hidden. */
async function readBrainSettings(workspaceId: string | undefined, signal: AbortSignal): Promise<CompanyBrainSettingsResponse | null> {
  try {
    const body = (await readSettingsJson(ENDPOINT, workspaceId, signal)) as Partial<CompanyBrainSettingsResponse>;
    if (typeof body.enabled !== "boolean" || typeof body.canEdit !== "boolean") throw new SettingsReadError("Company brain settings are unavailable.", 502);
    return { enabled: body.enabled, canEdit: body.canEdit };
  } catch (error) {
    if (error instanceof SettingsReadError && error.status === 404) return null;
    // 503 here is a passing read failure, and a thrown fetch means no connection: both get a
    // Retry button (status 0), not the "unavailable" state that has none.
    if (error instanceof SettingsReadError && error.status === 503) throw new SettingsReadError("The setting could not be read right now.", 0);
    if (error instanceof TypeError) throw new SettingsReadError(OFFLINE_TEXT, 0);
    throw error;
  }
}

/** Whether a team's menu offers Company brain. False while unknown and where the deployment has the brain off. */
export function useCompanyBrainAvailable(workspaceId: string): boolean {
  const { state } = useSettingsRead(
    async (signal) => (workspaceId ? readBrainSettings(workspaceId, signal) : null),
    `brain-menu:${workspaceId}`,
  );
  // A failed read is not proof that the brain is off, so the link stays and the page says what is wrong.
  return state.kind === "error" || (state.kind === "data" && state.data !== null);
}

async function errorText(response: Response): Promise<string> {
  const body = (await response.json().catch(() => ({}))) as { error?: unknown };
  if (typeof body.error === "string") return body.error;
  if (response.status === 401) return "Your session has ended. Sign in again.";
  if (response.status === 403) return "Only workspace owners and admins can change this.";
  if (response.status >= 500) return "Saving failed. Try again in a minute.";
  return `Request failed (${response.status}).`;
}

/** Sources whose facts skip review. Owners and admins add and remove them; members only read. */
function TrustedSources({ workspaceId }: { workspaceId?: string }): JSX.Element {
  const [data, setData] = useState<BrainTrustedSources | null>(null);
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(TRUSTED_ENDPOINT, { credentials: "same-origin", cache: "no-store", signal, headers: teamWorkspaceHeaders(workspaceId) });
      if (!response.ok) throw new Error(await errorText(response));
      setData((await response.json()) as BrainTrustedSources);
      setError(null);
    } catch (cause) {
      if (signal?.aborted) return;
      setError(cause instanceof Error ? cause.message : "Trusted sources did not load.");
    }
  }, [workspaceId]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function change(kind: string, id: string, trusted: boolean): Promise<void> {
    setBusy(true); setError(null);
    try {
      const response = await fetch(TRUSTED_ENDPOINT, {
        method: "PUT", credentials: "same-origin",
        headers: { "Content-Type": "application/json", ...teamWorkspaceHeaders(workspaceId) },
        body: JSON.stringify({ kind, id, trusted }),
      });
      if (!response.ok) throw new Error(await errorText(response));
      setData((await response.json()) as BrainTrustedSources);
      setChoice("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Saving failed.");
    } finally { setBusy(false); }
  }

  const picked = data?.candidates.find((item) => sourceKey(item) === choice);
  return (
    <section aria-label="Trusted sources" className="mt-2 flex flex-col gap-2 border-t border-(--border-1) pt-3">
      <p className="text-sm font-medium text-(--fg)">Trusted sources</p>
      <p className={hintClass}>Facts from these sources are accepted without review. You can undo any of them.</p>
      {data?.sources.length ? (
        <ul className="flex flex-col gap-1">
          {data.sources.map((source) => (
            <li key={sourceKey(source)} className="flex min-h-9 items-center justify-between gap-2 rounded-lg border border-(--border-1) px-3 py-1.5 text-sm text-(--fg)">
              <span>{KIND_LABELS[source.kind]}: {source.name ?? "A source you cannot open"}</span>
              {data.canEdit ? (
                <button type="button" disabled={busy} onClick={() => void change(source.kind, source.id, false)}
                  className="rounded-md border border-(--border-1) px-2 py-1 text-xs disabled:opacity-50">
                  Remove
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : data ? <p className={hintClass}>No trusted sources. Every fact waits for review.</p> : null}
      {data?.canEdit ? (
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Source to trust" value={choice} disabled={busy || !data.candidates.length}
            onChange={(event) => setChoice(event.target.value)}
            className="min-h-9 rounded-lg border border-(--border-1) bg-(--card) px-2 text-sm text-(--fg)">
            <option value="">{data.candidates.length ? "Pick a shared chat, file or note" : "No sources to add"}</option>
            {data.candidates.map((item) => (
              <option key={sourceKey(item)} value={sourceKey(item)}>{`${KIND_LABELS[item.kind]}: ${item.name}`}</option>
            ))}
          </select>
          <button type="button" disabled={busy || !picked} onClick={() => picked && void change(picked.kind, picked.id, true)}
            className="min-h-9 rounded-lg border border-(--border-1) px-3 text-xs font-medium text-(--fg) disabled:opacity-50">
            Trust
          </button>
        </div>
      ) : null}
      {error ? <p role="alert" className="text-xs text-(--destructive)">{error}</p> : null}
    </section>
  );
}

function CompanyBrainForm({ workspaceId, initial }: { workspaceId?: string; initial: CompanyBrainSettingsResponse }): JSX.Element {
  const [enabled, setEnabled] = useState(initial.enabled);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const hintId = useId();

  async function save(next: boolean): Promise<void> {
    setBusy(true); setNotice(null);
    try {
      const response = await fetch(ENDPOINT, {
        method: "PUT", credentials: "same-origin",
        headers: { "Content-Type": "application/json", ...teamWorkspaceHeaders(workspaceId) },
        body: JSON.stringify({ enabled: next }),
      });
      if (!response.ok) throw new Error(await errorText(response));
      const saved = (await response.json()) as CompanyBrainSettingsResponse;
      setEnabled(saved.enabled);
      setNotice({
        tone: "ok",
        text: saved.enabled
          ? "Company brain is on for this workspace. Review the facts it finds in Memory → Company brain."
          : "Company brain is off for this workspace.",
      });
    } catch (error) {
      // fetch throws a TypeError when the request never reaches the server.
      setNotice({ tone: "err", text: error instanceof TypeError ? OFFLINE_TEXT : error instanceof Error ? error.message : "Saving failed." });
    } finally { setBusy(false); }
  }

  return (
    <SettingsCard title="Company brain">
      <div className="flex flex-col gap-2 px-4 py-4">
        <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-(--border-1) px-3 py-2.5">
          <input type="checkbox" checked={enabled} disabled={!initial.canEdit || busy} aria-describedby={hintId}
            onChange={(event) => void save(event.target.checked)} className="mt-0.5" />
          <span className="text-sm text-(--fg)">Let Shiba learn facts from this workspace's files, notes and synced chats</span>
        </label>
        <p id={hintId} className={hintClass}>
          People review every fact before it is used, unless it comes from a trusted source. It is off until a workspace owner or admin turns it on.
          It reads files and notes saved after it is on, and synced chats from their start.
          {initial.canEdit ? "" : " Only workspace owners and admins can change this."}
        </p>
        {enabled ? <TrustedSources workspaceId={workspaceId} /> : null}
        {notice ? <p role={notice.tone === "err" ? "alert" : "status"} className={`text-xs ${notice.tone === "err" ? "text-(--destructive)" : "text-(--muted-foreground-1)"}`}>{notice.text}</p> : null}
      </div>
    </SettingsCard>
  );
}

/** Per-workspace switch for the company brain. Hidden when the deployment has the brain off. */
export function CompanyBrainSettings({ workspaceId }: { workspaceId?: string }): JSX.Element | null {
  const { state, reload } = useSettingsRead((signal) => readBrainSettings(workspaceId, signal), `brain:${workspaceId ?? "personal"}`);
  // Nothing while loading or when the deployment has no brain, so the page does not flash a card.
  if (state.kind === "loading" || (state.kind === "data" && !state.data)) return null;
  return (
    <ReadBoundary state={state} onRetry={reload} what="Company brain">
      {(data) => (data ? <CompanyBrainForm key={workspaceId ?? "personal"} workspaceId={workspaceId} initial={data} /> : null)}
    </ReadBoundary>
  );
}
