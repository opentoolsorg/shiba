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
  type WorkspaceAiKeyCheck,
  type WorkspaceAiStatus,
} from "@shiba/shared";
import { Check, ChevronDown } from "lucide-react";
import { forgetAnswers, keepAnswer, readAhead, recallAnswer } from "../last-answers";
import { teamWorkspaceHeaders, teamWorkspaceRequest } from "../team-workspaces-client";
import { LoadErrorState } from "./LoadErrorState";
import { ProviderLogo } from "./ProviderLogo";
import { fieldClass, primaryButtonClass, viewButtonClass } from "./ui/button-classes";
import { confirmAction } from "./ui/ConfirmDialog";

const API = "/api/org/model-keys";
const LABEL = "flex min-w-0 flex-col gap-1.5 text-xs font-medium text-(--fg)";
/** The provider's own pages for an account, for credit and for a key. `site` is the name that a person sees there. */
const ACCOUNT_PAGES: Record<OrgModelProvider, { site: string; account: string; credit: string; key: string }> = {
  anthropic: { site: "the Claude Console", account: "https://platform.claude.com/", credit: "https://platform.claude.com/spending/billing", key: "https://platform.claude.com/keys/api-keys" },
  openai: { site: "the OpenAI Platform", account: "https://platform.openai.com/signup", credit: "https://platform.openai.com/settings/organization/billing", key: "https://platform.openai.com/api-keys" },
  google: { site: "Google AI Studio", account: "https://aistudio.google.com/", credit: "https://aistudio.google.com/billing", key: "https://aistudio.google.com/api-keys" },
  openrouter: { site: "OpenRouter", account: "https://openrouter.ai/sign-up", credit: "https://openrouter.ai/settings/credits", key: "https://openrouter.ai/keys" },
  xai: { site: "the xAI Console", account: "https://console.x.ai/", credit: "https://console.x.ai/team/default/billing", key: "https://console.x.ai/team/default/api-keys" },
  deepseek: { site: "the DeepSeek Platform", account: "https://platform.deepseek.com/", credit: "https://platform.deepseek.com/top_up", key: "https://platform.deepseek.com/api_keys" },
  mistral: { site: "the Mistral Console", account: "https://console.mistral.ai/", credit: "https://admin.mistral.ai/organization/billing", key: "https://console.mistral.ai/api-keys" },
  // OpenCode has one address for all three. Its own menu leads to the credit and the keys.
  opencode: { site: "the OpenCode Console", account: "https://opencode.ai/console", credit: "https://opencode.ai/console", key: "https://opencode.ai/console" },
};
const HINT = "text-[12px] text-(--muted-foreground-1)";
const SUMMARY = "flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-md text-[13px] font-medium text-(--fg) focus-visible:outline-2 focus-visible:outline-(--ring) [&::-webkit-details-marker]:hidden";

/** Shows that a summary opens and closes. */
const Arrow = () => <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 -rotate-90 text-(--icon-muted) transition-transform group-open:rotate-0 motion-reduce:transition-none" />;

interface ActionResult { ok: boolean; message: string; saved?: true; /** The AI answered with the saved key, so the first result is next. */ connected?: true }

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

interface KeyStep { text: string; link: string; href: string }

function keySteps(provider: OrgModelProvider): KeyStep[] {
  const { site, account, credit, key } = ACCOUNT_PAGES[provider];
  return [
    { text: "Open an account for your company.", link: `Open ${site}`, href: account },
    {
      // A Google key also answers without billing, but then Google may use and read the messages.
      text: provider === "google"
        ? "Set up billing and add credit. Without billing, people at Google may read your messages."
        : "Add credit with a card. Without credit, the AI does not answer.",
      link: "Add credit",
      href: credit,
    },
    { text: "Make a key, and copy it at once. The page can show it only one time.", link: "Make a key", href: key },
  ];
}

/** For the person who manages the AI account. It has no company name and no key in it. */
const helperMessage = (provider: OrgModelProvider): string => [
  `Please help us to connect an AI key from ${ORG_MODEL_PROVIDER_LABELS[provider]} to Shiba.`,
  "",
  ...keySteps(provider).map(({ text, href }, index) => `${index + 1}. ${text} ${href}`),
  "",
  "Then do one of these two things:",
  "- Ask me to invite you to Shiba as an admin. Open Settings, then AI and spending, and paste the key there.",
  "- Give me the key with a password manager.",
  "Never send the key by email or chat.",
].join("\n");

function AskSomebodyElse({ provider }: { provider: OrgModelProvider }): JSX.Element {
  const [copied, setCopied] = useState<boolean | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(helperMessage(provider));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="grid justify-items-start gap-2 border-t border-(--border-1) pt-3 text-[13px] text-(--fg)">
      <p>Does somebody else manage your AI account?</p>
      <button type="button" className={viewButtonClass} onClick={() => void copy()}>Copy a message for that person</button>
      <span role="status" className={HINT}>{copied ? "Copied. Send it to that person." : ""}</span>
      {copied === false ? (
        <label className={`${LABEL} w-full`}>
          The message could not be copied. Select the text and copy it yourself.
          <textarea readOnly rows={10} className={fieldClass} value={helperMessage(provider)} onFocus={(event) => event.target.select()} />
        </label>
      ) : null}
    </div>
  );
}

/** What a person without a key needs. It folds away when a key is saved. */
function KeySteps({ provider, dailyReplyLimit, saved }: { provider: OrgModelProvider; dailyReplyLimit: number; saved: boolean }): JSX.Element {
  return (
    <details open={saved ? undefined : true} className={`group min-w-0 ${saved ? "border-t border-(--border-1) pt-1" : "self-start rounded-lg bg-(--surface-subtle) px-4 pb-4 pt-1"}`}>
      <summary className={SUMMARY}><Arrow />How to get a key from {ORG_MODEL_PROVIDER_LABELS[provider]}</summary>
      <div className="grid gap-3 text-[13px] leading-5 text-(--muted-foreground-1)">
        <ol className="grid gap-3">
          {keySteps(provider).map(({ text, link, href }, index) => (
            <li key={link} className="flex gap-2.5">
              <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded-full border border-(--border-1) bg-(--card) text-[11px] font-medium tabular-nums text-(--fg)">{index + 1}</span>
              <div className="min-w-0">
                <p>{text}</p>
                <a href={href} target="_blank" rel="noreferrer" className="inline-flex min-h-8 items-center font-medium text-(--text-link) hover:underline touch:min-h-11">
                  {link}<span className="sr-only"> (opens a new tab)</span>
                </a>
              </div>
            </li>
          ))}
        </ol>
        <p>A ChatGPT or Claude subscription is not an AI key, and it does not pay for one.</p>
        <p>A daily limit protects your company: AI employees give at most {dailyReplyLimit.toLocaleString("en-US")} replies a day in total.</p>
        {saved ? <AskSomebodyElse provider={provider} /> : null}
      </div>
    </details>
  );
}

export function WorkspaceAiPanel({ workspaceId, canManage, managers, onChatWithEmployee, onOpenHome }: {
  workspaceId: string;
  canManage: boolean;
  /** Owners and admins a member can ask. */
  managers: readonly string[];
  /** Opens a chat. It is the main button after the AI answered. Absent while the workspace has no employee. */
  onChatWithEmployee?: () => void;
  /** Offered after the AI answered, because the setup goes on there. */
  onOpenHome?: () => void;
}): JSX.Element {
  const titleId = useId();
  const limitHintId = useId();
  const keyHintId = useId();
  const [status, setStatus] = useState<WorkspaceAiStatus | null>(() => recallAnswer(memoryKeyOf(workspaceId)) ?? null);
  const [form, setForm] = useState<Form | null>(() => status && formFor(status, status.provider ?? ORG_MODEL_PROVIDERS[0]));
  /** The person typed in the form, so an answer that was still on its way must not replace their text. */
  const typed = useRef(false);
  /** Counts the saves and removals. A read that started before one of them is older, so its answer is dropped. */
  const changes = useRef(0);
  const [busy, setBusy] = useState<"test" | "save" | "remove" | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [result, setResult] = useState<ActionResult | null>(null);
  const actions = useRef<HTMLDivElement>(null);
  // The steps fold away on a save, so the page moves. The buttons and the answer stay in view.
  useEffect(() => {
    if (result) actions.current?.scrollIntoView?.({ block: "nearest" });
  }, [result]);

  const request = useCallback(
    <T,>(path: string, init: RequestInit = {}) =>
      teamWorkspaceRequest<T>(`${API}${path}`, { ...init, headers: teamWorkspaceHeaders(workspaceId) }),
    [workspaceId],
  );
  const show = useCallback((next: WorkspaceAiStatus) => {
    typed.current = false;
    setStatus(keepAnswer(memoryKeyOf(workspaceId), next));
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
          setStatus(keepAnswer(memoryKeyOf(workspaceId), settings));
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
    const people = status.managers ?? managers;
    const ask = people.length > 0 ? people.join(" or ") : "a workspace owner or admin";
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
    const needsModel = WORKSPACE_AI_DEFAULT_MODELS[form.provider] === null;
    const ready = (stored !== undefined || apiKey !== "") && form.model.trim() !== "";
    const set = (change: Partial<Form>) => {
      typed.current = true;
      setResult(null);
      setForm({ ...form, ...change });
    };

    const check = () =>
      request<WorkspaceAiKeyCheck>("/test", {
        method: "POST",
        body: JSON.stringify({
          provider: form.provider,
          ...(apiKey ? { apiKey } : {}),
          model: form.model,
          backgroundModel: form.backgroundModel,
        }),
      });
    const test = () =>
      act("test", async () => {
        const { ok, message } = await check();
        const inUse = stored && !apiKey && status.provider === form.provider && status.model === form.model;
        return { ok, message, ...(ok && inUse ? { connected: true } : {}) };
      });
    const save = (event: FormEvent) => {
      event.preventDefault();
      void act("save", async () => {
        let checked: WorkspaceAiKeyCheck | undefined;
        if (apiKey) {
          // The server checks the key with these models, and stores it only if the provider does not refuse it.
          ({ check: checked } = await request<{ check: WorkspaceAiKeyCheck }>(`/${form.provider}`, {
            method: "PUT",
            body: JSON.stringify({ apiKey, model: form.model, backgroundModel: form.backgroundModel }),
          }));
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
        if (!checked) return { ok: true, message: "Saved.", saved: true };
        return checked.ok
          ? { ok: true, message: `Saved. ${checked.message}`, connected: true }
          : { ok: true, message: `Saved, but the check is still open. ${checked.message} To check again, press Test.` };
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

    const goesOn = result?.connected === true && Boolean(onChatWithEmployee ?? onOpenHome);

    content = (
      <form onSubmit={save} className="grid gap-4">
        <fieldset className="m-0 min-w-0 border-0 p-0" disabled={busy !== null}>
          <legend className="mb-1.5 p-0 text-xs font-medium text-(--fg)">AI provider</legend>
          <div className="grid grid-cols-1 gap-2 @2xs:grid-cols-2 @2xl:grid-cols-4">
            {ORG_MODEL_PROVIDERS.map((id) => {
              // Shiba takes the first one itself when nobody chooses, and has models ready for it.
              const note = status.provider === id ? "In use"
                : status.keys?.some((key) => key.provider === id && key.configured) ? "Key saved"
                : id === ORG_MODEL_PROVIDERS[0] && status.provider === null ? "A good first choice" : null;
              return (
                <label key={id} className="group relative flex min-h-14 min-w-0 cursor-pointer items-center gap-2.5 rounded-lg border border-(--border-1) px-2.5 py-2 hover:bg-(--surface-subtle) has-checked:border-(--ring) has-checked:bg-(--primary-soft) has-disabled:cursor-default has-disabled:opacity-50 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--ring)">
                  <input
                    type="radio"
                    name={`${titleId}-provider`}
                    value={id}
                    checked={form.provider === id}
                    className="sr-only"
                    onChange={() => {
                      typed.current = true;
                      setResult(null);
                      setForm({ ...formFor(status, id), dailyReplyLimit: form.dailyReplyLimit });
                    }}
                  />
                  <ProviderLogo id={id} label={ORG_MODEL_PROVIDER_LABELS[id]} />
                  <span className="flex min-w-0 flex-col">
                    <span className="text-[13px] font-medium text-(--fg)">{ORG_MODEL_PROVIDER_LABELS[id]}</span>
                    {note ? <span className={HINT}>{note}</span> : null}
                  </span>
                  <Check aria-hidden="true" className="absolute right-1.5 top-1.5 hidden size-3.5 text-(--text-link) group-has-checked:block" />
                </label>
              );
            })}
          </div>
        </fieldset>
        <div className={`grid gap-4 ${stored ? "" : "@2xl:grid-cols-[minmax(0,1fr)_minmax(0,20rem)] @2xl:gap-6"}`}>
        <div className="grid min-w-0 content-start gap-4">
        <div className="grid gap-1.5">
        <label className={LABEL}>
          AI key
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            className={fieldClass}
            value={form.apiKey}
            disabled={busy !== null}
            placeholder={stored ? `Saved. Ends in ${stored.last4 ?? "····"}` : `Paste your ${label} key`}
            aria-describedby={apiKey || !stored ? keyHintId : undefined}
            onChange={(event) => set({ apiKey: event.target.value })}
          />
        </label>
        {apiKey || !stored ? (
          <p id={keyHintId} className={HINT}>
            Save asks the AI for one very short answer. Your AI account pays for it. A key that does not work is not saved.
          </p>
        ) : null}
        </div>
        <details open={needsModel || undefined} className="group min-w-0 border-t border-(--border-1) pt-1">
          <summary className={SUMMARY}>
            <Arrow />
            <span className="shrink-0">Models and daily limit</span>
            <span className="ml-auto min-w-0 truncate pl-2 text-xs font-normal text-(--muted-foreground-1) group-open:hidden">{form.model || "No model"}</span>
          </summary>
          {form.provider === "opencode" ? (
            <p className={`${HINT} pt-2`}>Use an OpenCode model that works with “chat/completions”, such as glm-5.3 or kimi-k3.1-pro. Its Claude, GPT and Gemini models do not work here.</p>
          ) : null}
          <div className="grid gap-4 pt-2 sm:grid-cols-2">
          <label className={LABEL}>
            Model for replies
            <input
              className={fieldClass}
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
              className={fieldClass}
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
              className={fieldClass}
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
        <div ref={actions} className="grid scroll-my-4 gap-3">
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={goesOn ? `${viewButtonClass} disabled:opacity-50` : primaryButtonClass} disabled={busy !== null || !ready || !limitValid}>
            {busy === "save" ? (apiKey ? "Checking the key…" : "Saving…") : "Save"}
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
        {/* It is always in the page, because a screen reader can miss a status that arrives together with its text. */}
        <p role="status" className={result?.ok ? "text-xs text-(--fg)" : "sr-only"}>{result?.ok ? result.message : ""}</p>
        {result && !result.ok ? <p role="alert" className="text-xs text-red-600 dark:text-red-400">{result.message}</p> : null}
        {goesOn || (result?.saved && status.provider && onChatWithEmployee) ? (
          <div className="flex flex-wrap gap-2">
            {onChatWithEmployee ? <button type="button" className={goesOn ? primaryButtonClass : viewButtonClass} onClick={onChatWithEmployee}>Chat with an employee</button> : null}
            {goesOn && onOpenHome ? <button type="button" className={onChatWithEmployee ? viewButtonClass : primaryButtonClass} onClick={onOpenHome}>Go on at Home</button> : null}
          </div>
        ) : null}
        </div>
        {!ready ? (
          <p className={HINT}>
            {stored === undefined && apiKey === "" ? `Paste your ${label} key` : "Type the name of a model"}
            {stored === undefined && apiKey === "" && form.model.trim() === "" ? " and type the name of a model" : ""} to save or test.
          </p>
        ) : null}
        {stored ? null : <AskSomebodyElse key={form.provider} provider={form.provider} />}
        </div>
        <KeySteps key={form.provider} provider={form.provider} dailyReplyLimit={status.dailyReplyLimit} saved={stored !== undefined} />
        </div>
      </form>
    );
  }

  return (
    <section aria-labelledby={titleId} className="@container min-w-0 rounded-xl border border-(--border-1) bg-(--card) p-4 shadow-card sm:p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-x-6 gap-y-1 border-b border-(--border-1) pb-3">
        <div className="min-w-0">
          <h3 id={titleId} className="text-sm font-semibold text-(--fg)">AI for this workspace</h3>
          <p className="mt-0.5 text-xs text-(--muted-foreground-1)">
            Your company pays its AI provider directly. Messages to AI employees go to that provider.
          </p>
        </div>
        {canManage && status?.provider ? (
          <p className="text-xs tabular-nums text-(--muted-foreground-1)">{status.repliesToday} of {status.dailyReplyLimit.toLocaleString("en-US")} replies used today</p>
        ) : null}
      </div>
      {content}
    </section>
  );
}
