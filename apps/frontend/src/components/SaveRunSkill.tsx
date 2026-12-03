import { useEffect, useRef, useState, type JSX } from "react";
import type { RecordedSkillDraft, RunStatus } from "@shiba/shared";

function route(runId: string, sessionId?: string): string {
  const base = `/api/runs/${encodeURIComponent(runId)}/skill-draft`;
  return sessionId && sessionId !== "default" ? `${base}?${new URLSearchParams({ session: sessionId })}` : base;
}

async function postDraft(runId: string, sessionId: string | undefined, body: Record<string, unknown>): Promise<Response> {
  return fetch(route(runId, sessionId), {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
  });
}

function errorMessage(body: unknown, fallback: string): string {
  if (typeof body === "object" && body !== null && typeof (body as { error?: unknown }).error === "string") {
    return `${fallback} (${(body as { error: string }).error})`;
  }
  return fallback;
}

/** Preview and save a completed run recording as a draft skill. Saving never activates or executes it. */
export function SaveRunSkill({ runId, status, sessionId }: {
  runId: string;
  status: RunStatus;
  sessionId?: string;
}): JSX.Element | null {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<RecordedSkillDraft | null>(null);
  const [name, setName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [message, setMessage] = useState("");
  const [savedSkillId, setSavedSkillId] = useState<string | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);
  const previouslyFocusedRef = useRef<Element | null>(null);
  const saveGenerationRef = useRef(0);
  const openRef = useRef(false);

  // A different run must never inherit this run's compiled draft or edits.
  useEffect(() => {
    saveGenerationRef.current += 1;
    setOpen(false);
    setLoading(false);
    setSaving(false);
    setDraft(null);
    setName("");
    setInstructions("");
    setMessage("");
    setSavedSkillId(null);
  }, [runId, sessionId]);

  // Modal keyboard behavior: focus the dialog on open, close on Escape while no
  // save is pending, and restore focus when it closes.
  useEffect(() => {
    if (!open) return;
    openRef.current = true;
    previouslyFocusedRef.current = document.activeElement;
    const dialog = dialogRef.current;
    const focusTarget = dialog?.querySelector<HTMLElement>("button, input, textarea, [tabindex]") ?? dialog;
    focusTarget?.focus?.();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !saving) {
        event.stopPropagation();
        close();
      }
    }
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      openRef.current = false;
      const previous = previouslyFocusedRef.current;
      if (previous instanceof HTMLElement) previous.focus?.();
    };
  }, [open]);

  if (status !== "completed") return null;

  async function preview() {
    setLoading(true);
    setMessage("");
    setSavedSkillId(null);
    try {
      const response = await postDraft(runId, sessionId, {});
      const body = await response.json().catch(() => null) as { draft?: RecordedSkillDraft; error?: string } | null;
      if (!response.ok || !body?.draft) {
        setMessage(errorMessage(body, "Could not compile this run recording."));
        setOpen(true);
        return;
      }
      setDraft(body.draft);
      setName(body.draft.name);
      setInstructions(body.draft.instructions);
      setOpen(true);
    } catch {
      setMessage("Could not compile this run recording.");
      setOpen(true);
    } finally {
      setLoading(false);
    }
  }

  async function save() {
    if (!draft) return;
    const generation = saveGenerationRef.current;
    setSaving(true);
    setMessage("");
    try {
      const response = await postDraft(runId, sessionId, { save: true, name, instructions });
      // A close/reopen or run change invalidates this completion: the visible
      // dialog no longer shows the draft that was actually submitted.
      if (generation !== saveGenerationRef.current) return;
      const body = await response.json().catch(() => null) as { skill?: { id?: string }; error?: string } | null;
      if (!response.ok || !body?.skill?.id) {
        setMessage(errorMessage(body, "Could not save the skill draft."));
        return;
      }
      setSavedSkillId(body.skill.id);
      setMessage("Saved as a draft. Review and activate it separately before attaching it to a run.");
    } catch {
      if (generation !== saveGenerationRef.current) return;
      setMessage("Could not save the skill draft.");
    } finally {
      if (generation === saveGenerationRef.current) setSaving(false);
    }
  }

  function close() {
    // Invalidate any in-flight save so its completion cannot mark a later
    // reopened dialog (with different edits) as saved.
    saveGenerationRef.current += 1;
    setSaving(false);
    setOpen(false);
    setMessage("");
    setDraft(null);
    setSavedSkillId(null);
  }

  return (
    <section aria-label="Save run as skill" className="border-t border-[var(--border-1)] pt-3">
      <button
        type="button"
        className="min-h-11 border border-[var(--border-1)] px-3 text-xs font-medium text-[var(--fg)] hover:border-[var(--primary)] disabled:opacity-60"
        disabled={loading}
        onClick={() => void preview()}
      >
        {loading ? "Compiling…" : "Save as skill"}
      </button>
      <p className="mt-1 text-xs text-[var(--muted-foreground-2)]">
        Compile retained tool and browser steps into a reviewed template. It does not grant execution approval.
      </p>
      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="presentation">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="save-run-skill-title"
            ref={(node) => { dialogRef.current = node; }}
            tabIndex={-1}
            className="max-h-[calc(100dvh-2rem)] w-full max-w-3xl overflow-y-auto border border-[var(--border-1)] bg-[var(--bg)] p-4 text-[var(--fg)] shadow-overlay"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 id="save-run-skill-title" className="text-sm font-semibold">Save run as skill</h3>
                <p className="mt-1 text-xs text-[var(--muted-foreground-2)]">
                  Review the compiled draft before saving. Credentials and user-specific values are placeholders, never reusable grants.
                </p>
              </div>
              <button type="button" className="min-h-11 px-3 text-xs underline" onClick={close}>Close</button>
            </div>
            {draft ? (
              <div className="mt-4 grid gap-4">
                <label className="grid gap-1 text-xs font-medium">
                  Skill name
                  <input
                    value={name}
                    maxLength={100}
                    onChange={(event) => setName(event.target.value)}
                    className="min-h-11 border border-[var(--border-1)] bg-[var(--bg)] px-3 text-sm text-[var(--fg)]"
                  />
                </label>
                <div className="grid gap-2 md:grid-cols-2">
                  <section aria-label="Compiled actions" className="border border-[var(--border-1)] p-3">
                    <h4 className="text-xs font-semibold">Compiled actions</h4>
                    {draft.actions.length ? (
                      <ol className="mt-2 list-decimal pl-5 text-xs text-[var(--muted-foreground-1)]">
                        {draft.actions.map((action) => <li key={action.index} className="mt-1">{action.summary}</li>)}
                      </ol>
                    ) : <p className="mt-2 text-xs text-[var(--muted-foreground-2)]">No structured tool actions were retained.</p>}
                    {draft.parameters.length ? (
                      <>
                        <h4 className="mt-3 text-xs font-semibold">Fresh replay inputs</h4>
                        <ul className="mt-2 text-xs text-[var(--muted-foreground-1)]">
                          {draft.parameters.map((parameter) => (
                            <li key={parameter.name} className="mt-1"><code>{`{{${parameter.name}}}`}</code>{parameter.sensitive ? " · sensitive" : ""}</li>
                          ))}
                        </ul>
                      </>
                    ) : null}
                    {draft.warnings.map((warning) => <p key={warning} className="mt-2 text-xs text-[var(--warning-fg,var(--fg))]" role="status">{warning}</p>)}
                  </section>
                  <label className="grid content-start gap-1 text-xs font-medium">
                    Instructions
                    <textarea
                      value={instructions}
                      onChange={(event) => setInstructions(event.target.value)}
                      rows={18}
                      maxLength={16_000}
                      className="w-full border border-[var(--border-1)] bg-[var(--bg)] p-3 font-mono text-xs leading-5 text-[var(--fg)]"
                    />
                  </label>
                </div>
                {draft.truncated ? <p className="text-xs text-[var(--muted-foreground-2)]">Part of the recording was outside retention or compile limits.</p> : null}
              </div>
            ) : null}
            {message ? <p className="mt-3 text-xs text-[var(--fg)]" role={savedSkillId ? "status" : "alert"}>{message}</p> : null}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="min-h-11 border border-[var(--border-1)] bg-[var(--primary)] px-4 text-xs font-medium text-[var(--primary-foreground)] disabled:opacity-60"
                disabled={!draft || saving || savedSkillId !== null || !name.trim() || !instructions.trim()}
                onClick={() => void save()}
              >
                {saving ? "Saving…" : savedSkillId ? "Saved as draft" : "Save draft to library"}
              </button>
              <p className="text-xs text-[var(--muted-foreground-2)]">
                Drafts require human review and activation. Replaying one still queues a run for approval.
              </p>
            </div>
          </section>
        </div>
      ) : null}
    </section>
  );
}
