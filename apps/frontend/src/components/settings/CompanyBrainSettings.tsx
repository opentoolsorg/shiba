import { type JSX, useId, useState } from "react";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";
import { ReadBoundary, SettingsCard } from "./SettingsPageChrome";
import { readSettingsJson, SettingsReadError, useSettingsRead } from "./settings-read";

const ENDPOINT = "/api/brain/settings";
const hintClass = "text-[12px] text-(--muted-foreground-2)";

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
    throw error;
  }
}

async function errorText(response: Response): Promise<string> {
  const body = (await response.json().catch(() => ({}))) as { error?: unknown };
  return typeof body.error === "string" ? body.error : `Request failed (${response.status}).`;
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
      setNotice({ tone: "ok", text: saved.enabled ? "Company brain is on for this workspace." : "Company brain is off for this workspace." });
    } catch (error) {
      setNotice({ tone: "err", text: error instanceof Error ? error.message : "Saving failed." });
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
          People review every fact before it is used. It is off until a workspace owner or admin turns it on.
          {initial.canEdit ? "" : " Only workspace owners and admins can change this."}
        </p>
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
