/**
 * The AI provider key, models and daily limit of a team workspace. The key
 * goes to the Worker once and never comes back; this panel sees its last four
 * characters at most, and a member sees none of it.
 */
import { type FormEvent, type JSX, useCallback, useEffect, useId, useRef, useState } from "react";
import {
  ORG_MODEL_PROVIDER_LABELS,
  ORG_MODEL_PROVIDERS,
  type OrgModelProvider,
  WORKSPACE_AI_DEFAULT_MODELS,
  WORKSPACE_AI_MAX_DAILY_REPLIES,
  type WorkspaceAiStatus,
} from "@shiba/shared";
import { forgetAnswers, keepAnswer, readAhead, recallAnswer } from "../last-answers";
import { teamWorkspaceHeaders, teamWorkspaceRequest } from "../team-workspaces-client";
import { LoadErrorState } from "./LoadErrorState";
import { primaryButtonClass, viewButtonClass } from "./ui/button-classes";
import { confirmAction } from "./ui/ConfirmDialog";

const API = "/api/org/model-keys";
const FIELD =
  "min-h-11 w-full min-w-0 rounded-lg border border-(--border-1) bg-(--card) px-3 text-[13px] text-(--fg) placeholder-(--muted-foreground-3) focus:outline-hidden focus:ring-1 focus:ring-(--ring) disabled:opacity-50";
const LABEL = "flex min-w-0 flex-col gap-1.5 text-xs font-medium text-(--fg)";
/** Where each provider makes a key. */
const KEY_PAGES: Record<OrgModelProvider, string> = {
  anthropic: "https://platform.claude.com/settings/keys",
  openai: "https://platform.openai.com/api-keys",
  google: "https://aistudio.google.com/apikey",
  openrouter: "https://openrouter.ai/settings/keys",
  xai: "https://console.x.ai",
};
const HINT = "text-[12px] text-(--muted-foreground-1)";

interface ActionResult { ok: boolean; message: string; saved?: true; /** A new key works, so the setup on Home can go on. */ connected?: true }

interface Form {
  provider: OrgModelProvider;
  apiKey: string;
  model: string;
  backgroundModel: string;
  dailyReplyLimit: string;
}

function formFor(status: WorkspaceAiStatus, provider: OrgModelProvider): Form {
  const saved = status.provider === provider ? status : WORKSPACE_AI_DEFAULT_MODELS[provider];
  return {
    provider,
    apiKey: "",
    model: saved?.model ?? "",
    backgroundModel: saved?.backgroundModel ?? "",
    dailyReplyLimit: String(status.dailyReplyLimit),
  };
}

const memoryKeyOf = (workspaceId: string) => `workspace-ai:${workspaceId}`;

async function readStatus(workspaceId: string, signal?: AbortSignal): Promise<WorkspaceAiStatus> {
  return (await teamWorkspaceRequest<{ settings: WorkspaceAiStatus }>(`${API}/settings`, { headers: teamWorkspaceHeaders(workspaceId), signal })).settings;
}
export const readWorkspaceAiAhead = (workspaceId: string, signal: AbortSignal) =>
  readAhead(memoryKeyOf(workspaceId), signal, () => readStatus(workspaceId, signal));

export function WorkspaceAiPanel({ workspaceId, canManage, managers, onChatWithEmployee, onOpenHome }: {
  workspaceId: string;
  canManage: boolean;
  /** Owners and admins a member can ask. */
  managers: readonly string[];
  /** Opens a chat, offered after a save. Absent while the workspace has no employee. */
  onChatWithEmployee?: () => void;
  /** Offered after a new key works, because the setup goes on there. */
  onOpenHome?: () => void;
}): JSX.Element {
  const titleId = useId();
  const limitHintId = useId();
  const [status, setStatus] = useState<WorkspaceAiStatus | null>(() => recallAnswer(memoryKeyOf(workspaceId)) ?? null);
  const [form, setForm] = useState<Form | null>(() => status && formFor(status, status.provider ?? ORG_MODEL_PROVIDERS[0]));
  /** The person typed in the form, so an answer that was still on its way must not replace their text. */
  const typed = useRef(false);
  /** Counts the saves and removals. A read that started before one of them is older, so its answer is dropped. */
  const changes = useRef(0);
  const [busy, setBusy] = useState<"test" | "save" | "remove" | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [result, setResult] = useState<ActionResult | null>(null);

  const request = useCallback(
    <T,>(path: string, init: RequestInit = {}) =>
      teamWorkspaceRequest<T>(`${API}${path}`, { ...init, headers: teamWorkspaceHeaders(workspaceId) }),
    [workspaceId],
  );
  const show = useCallback((next: WorkspaceAiStatus) => {
    keepAnswer(memoryKeyOf(workspaceId), next);
    typed.current = false;
    setStatus(next);
    setForm(formFor(next, next.provider ?? ORG_MODEL_PROVIDERS[0]));
    setLoadError(null);
  }, [workspaceId]);
  const load = useCallback(
    async (signal?: AbortSignal) => {
      const started = changes.current;
      try {
        const settings = await readStatus(workspaceId, signal);
        if (signal?.aborted || started !== changes.current) return;
        if (typed.current) {
          keepAnswer(memoryKeyOf(workspaceId), settings);
          setStatus(settings);
          setLoadError(null);
        } else show(settings);
      } catch (cause) {
        if (signal?.aborted || started !== changes.current) return;
        forgetAnswers(memoryKeyOf(workspaceId));
        setLoadError(cause instanceof Error ? cause.message : "The AI settings are unavailable.");
      }
    },
    [workspaceId, show],
  );
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const act = async (action: "test" | "save" | "remove", work: () => Promise<ActionResult>) => {
    if (action !== "test") changes.current++;
    setBusy(action);
    setResult(null);
    try {
      setResult(await work());
    } catch (cause) {
      setResult({ ok: false, message: cause instanceof Error ? cause.message : "That did not work. Try again." });
    } finally {
      setBusy(null);
    }
  };

  let content: JSX.Element;
  if (loadError !== null) {
    content = <LoadErrorState message={loadError} onRetry={() => void load()} />;
  } else if (!status || !form) {
    content = <p role="status" className={HINT}>Loading AI settings…</p>;
  } else if (!canManage) {
    const ask = managers.length > 0 ? managers.join(" or ") : "a workspace owner or admin";
    content = (
      <p className="text-xs text-(--fg)">
        {status.provider
          ? `This workspace uses ${ORG_MODEL_PROVIDER_LABELS[status.provider]}${status.model ? ` (${status.model})` : ""}. ${status.repliesToday} of ${status.dailyReplyLimit} AI replies are used today. To change this, ask ${ask}.`
          : `No AI key is connected yet. Ask ${ask} to connect one.`}
      </p>
    );
  } else {
    const label = ORG_MODEL_PROVIDER_LABELS[form.provider];
    const stored = status.keys?.find((key) => key.provider === form.provider && key.configured);
    const limit = Number(form.dailyReplyLimit);
    const limitValid = /^\d+$/.test(form.dailyReplyLimit) && limit <= WORKSPACE_AI_MAX_DAILY_REPLIES;
    const apiKey = form.apiKey.trim();
    // The defaults are right for a first key. xAI has none, so its model needs an answer.
    const openDetails = status.provider !== null || WORKSPACE_AI_DEFAULT_MODELS[form.provider] === null;
    const ready = (stored !== undefined || apiKey !== "") && form.model.trim() !== "";
    const set = (change: Partial<Form>) => {
      typed.current = true;
      setResult(null);
      setForm({ ...form, ...change });
    };

    const check = () =>
      request<{ ok: boolean; message: string }>("/test", {
        method: "POST",
        body: JSON.stringify({
          provider: form.provider,
          ...(apiKey ? { apiKey } : {}),
          model: form.model,
          backgroundModel: form.backgroundModel,
        }),
      });
    const test = () => act("test", check);
    const save = (event: FormEvent) => {
      event.preventDefault();
      void act("save", async () => {
        if (apiKey) {
          await request(`/${form.provider}`, { method: "PUT", body: JSON.stringify({ apiKey }) });
          // The key is stored from here on, even if the choice below is refused.
          setStatus({
            ...status,
            keys: [
              ...(status.keys ?? []).filter((key) => key.provider !== form.provider),
              { provider: form.provider, configured: true, last4: apiKey.slice(-4) },
            ],
          });
          setForm({ ...form, apiKey: "" });
        }
        const { settings } = await request<{ settings: WorkspaceAiStatus }>("/settings", {
          method: "PUT",
          body: JSON.stringify({
            provider: form.provider,
            model: form.model,
            backgroundModel: form.backgroundModel,
            dailyReplyLimit: limit,
          }),
        });
        show(settings);
        if (!apiKey) return { ok: true, message: "Saved.", saved: true };
        // A wrong key stops every reply, so a new one is checked at once. The provider can also be busy, so it stays saved.
        const checked = await check().catch(() => null);
        return checked
          ? checked.ok
            ? { ok: true, message: `Saved. ${checked.message}`, saved: true, connected: true }
            : { ok: false, message: `Saved, but it does not work yet. ${checked.message}` }
          : { ok: true, message: "Saved, but Shiba could not check the key now. Press Test in a minute.", saved: true };
      });
    };
    const remove = async () => {
      const confirmed = await confirmAction({
        title: `Remove the ${label} key?`,
        description: "AI employees in this workspace stop replying if this is the provider in use.",
        confirmLabel: "Remove key",
        cancelLabel: "Cancel",
      });
      if (!confirmed) return;
      await act("remove", async () => {
        await request(`/${form.provider}`, { method: "DELETE" });
        await load();
        return { ok: true, message: `The ${label} key is removed.` };
      });
    };

    content = (
      <form onSubmit={save} className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className={LABEL}>
            AI provider
            <select
              className={FIELD}
              value={form.provider}
              disabled={busy !== null}
              onChange={(event) => {
                typed.current = true;
                setResult(null);
                setForm({ ...formFor(status, event.target.value as OrgModelProvider), dailyReplyLimit: form.dailyReplyLimit });
              }}
            >
              {ORG_MODEL_PROVIDERS.map((id) => (
                <option key={id} value={id}>{ORG_MODEL_PROVIDER_LABELS[id]}</option>
              ))}
            </select>
          </label>
          <label className={LABEL}>
            API key
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              className={FIELD}
              value={form.apiKey}
              disabled={busy !== null}
              placeholder={stored ? `Saved. Ends in ${stored.last4 ?? "····"}` : `Paste your ${label} key`}
              onChange={(event) => set({ apiKey: event.target.value })}
            />
          </label>
        </div>
        {stored ? null : (
          <p className={HINT}>
            A key lets Shiba use your company's account at {label}. An admin of that account can make one.{" "}
            <a href={KEY_PAGES[form.provider]} target="_blank" rel="noreferrer" className="font-medium text-(--text-link) hover:underline">Get a key from {label}<span className="sr-only"> (opens a new tab)</span></a>
          </p>
        )}
        <details open={openDetails || undefined}>
          <summary className="flex min-h-11 w-fit cursor-pointer items-center text-[13px] font-medium text-(--text-link) hover:underline">Models and daily limit</summary>
          <div className="grid gap-4 pt-2 sm:grid-cols-2">
          <label className={LABEL}>
            Model for replies
            <input
              className={FIELD}
              value={form.model}
              maxLength={128}
              spellCheck={false}
              disabled={busy !== null}
              placeholder="Model name from your provider"
              onChange={(event) => set({ model: event.target.value })}
            />
          </label>
          <label className={LABEL}>
            Model for summaries and memory
            <input
              className={FIELD}
              value={form.backgroundModel}
              maxLength={128}
              spellCheck={false}
              disabled={busy !== null}
              placeholder="Same as replies"
              onChange={(event) => set({ backgroundModel: event.target.value })}
            />
          </label>
          <label className={LABEL}>
            AI replies allowed each day
            <input
              inputMode="numeric"
              className={FIELD}
              value={form.dailyReplyLimit}
              disabled={busy !== null}
              aria-invalid={!limitValid}
              aria-describedby={limitHintId}
              onChange={(event) => set({ dailyReplyLimit: event.target.value })}
            />
          </label>
          <p id={limitHintId} className={`${HINT} self-end pb-3 tabular-nums`}>
            {limitValid
              ? `${status.repliesToday} used today. The count restarts at midnight UTC.`
              : `Use a whole number from 0 to ${WORKSPACE_AI_MAX_DAILY_REPLIES.toLocaleString("en-US")}.`}
          </p>
          </div>
        </details>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primaryButtonClass} disabled={busy !== null || !ready || !limitValid}>
            {busy === "save" ? "Saving…" : "Save"}
          </button>
          <button type="button" className={`${viewButtonClass} disabled:opacity-50`} disabled={busy !== null || !ready} onClick={() => void test()}>
            {busy === "test" ? "Testing…" : "Test"}
          </button>
          {stored ? (
            <button type="button" className={`${viewButtonClass} disabled:opacity-50`} disabled={busy !== null} onClick={() => void remove()}>
              {busy === "remove" ? "Removing…" : "Remove key"}
            </button>
          ) : null}
        </div>
        {!ready ? (
          <p className={HINT}>
            {stored === undefined && apiKey === "" ? `Paste your ${label} key` : "Type the name of a model"}
            {stored === undefined && apiKey === "" && form.model.trim() === "" ? " and type the name of a model" : ""} to save or test.
          </p>
        ) : null}
        {result ? (
          <p role={result.ok ? "status" : "alert"} className={`text-xs ${result.ok ? "text-(--fg)" : "text-red-600 dark:text-red-400"}`}>
            {result.message}
          </p>
        ) : null}
        {result?.saved && status.provider && (onChatWithEmployee || onOpenHome) ? (
          <div className="flex flex-wrap gap-2">
            {result.connected && onOpenHome ? <button type="button" className={primaryButtonClass} onClick={onOpenHome}>Go on at Home</button> : null}
            {onChatWithEmployee ? <button type="button" className={viewButtonClass} onClick={onChatWithEmployee}>Chat with an employee</button> : null}
          </div>
        ) : null}
      </form>
    );
  }

  return (
    <section aria-labelledby={titleId} className="min-w-0 rounded-xl border border-(--border-1) bg-(--card) p-5 shadow-card">
      <div className="mb-4 border-b border-(--border-1) pb-3">
        <h3 id={titleId} className="text-sm font-semibold text-(--fg)">AI for this workspace</h3>
        <p className="mt-0.5 text-xs text-(--muted-foreground-1)">
          Your company pays its AI provider directly. Messages to AI employees go to that provider.
        </p>
      </div>
      {content}
    </section>
  );
}
