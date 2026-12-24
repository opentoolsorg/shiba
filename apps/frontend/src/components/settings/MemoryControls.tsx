import { MEMORY_WIPE_CONFIRMATION } from "@shiba/shared";
import { type JSX, useId, useState } from "react";
import { SettingsCard, settingsActionClass } from "./SettingsPageChrome";

/**
 * Export or wipe the signed-in person's own memory: saved facts and session
 * summaries. Nobody else's memory is included, and a wipe needs the typed phrase.
 */
export function MemoryControls(): JSX.Element {
  const [phrase, setPhrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const inputId = useId();
  const confirmed = phrase.trim().toLowerCase() === MEMORY_WIPE_CONFIRMATION;

  async function wipe(): Promise<void> {
    setBusy(true); setNotice(null);
    try {
      const response = await fetch("/api/memory/wipe", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: MEMORY_WIPE_CONFIRMATION }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: unknown; deletedFacts?: unknown; deletedSessions?: unknown; complete?: unknown };
      if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : `Wipe failed (${response.status}).`);
      setPhrase("");
      setNotice({
        tone: "ok",
        text: `Deleted ${Number(body.deletedFacts ?? 0)} facts and ${Number(body.deletedSessions ?? 0)} session summaries.${body.complete === false ? " Some facts remain; run the wipe again." : ""}`,
      });
    } catch (error) {
      setNotice({ tone: "err", text: error instanceof Error ? error.message : "Wipe failed." });
    } finally { setBusy(false); }
  }

  return (
    <SettingsCard title="Your memory">
      <div className="flex flex-col gap-4 px-4 py-4">
        <p className="text-xs leading-5 text-(--muted-foreground-1)">
          Facts and session summaries saved for your account. Exports and wipes cover only your own memory, never another person's or an employee's.
        </p>
        <div className="flex flex-wrap gap-2">
          <a className={settingsActionClass} href="/api/memory/export?format=json" download>Export as JSON</a>
          <a className={settingsActionClass} href="/api/memory/export?format=markdown" download>Export as Markdown</a>
        </div>
        <div className="flex flex-col gap-2 rounded-lg border border-(--border-1) px-3 py-3">
          <label htmlFor={inputId} className="text-[12px] font-medium text-(--fg)">
            Wipe memory. This permanently deletes your saved facts and session summaries. Type <span className="font-mono">{MEMORY_WIPE_CONFIRMATION}</span> to confirm.
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input id={inputId} value={phrase} disabled={busy} autoComplete="off" spellCheck={false} onChange={(event) => setPhrase(event.target.value)}
              className="min-h-11 min-w-56 rounded-md border border-(--border-2) bg-(--input) px-3 py-2 text-sm text-(--fg) sm:min-h-0 touch:min-h-11" />
            <button type="button" disabled={!confirmed || busy} onClick={() => void wipe()}
              className={`${settingsActionClass} text-(--destructive) disabled:opacity-50`}>{busy ? "Wiping…" : "Wipe memory"}</button>
          </div>
        </div>
        {notice ? <p role={notice.tone === "err" ? "alert" : "status"} className={`text-xs ${notice.tone === "err" ? "text-(--destructive)" : "text-(--muted-foreground-1)"}`}>{notice.text}</p> : null}
      </div>
    </SettingsCard>
  );
}
