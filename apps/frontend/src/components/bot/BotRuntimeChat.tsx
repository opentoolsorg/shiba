import { type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Activity, Bot, Check, Copy, Eraser, ListChecks, LoaderCircle, Send, ShieldCheck, Users } from "lucide-react";
import { EMPLOYEE_RUNTIME_MESSAGE_MAX_LENGTH, EMPLOYEE_RUNTIME_SUMMARY_TRIGGER_MESSAGES } from "@shiba/shared";
import type { AgentAvatarChoice, AgentMascotLook, CustomAgentMascotPreset, CustomAgentRoleTemplateId, EmployeeRuntimeConversationSummary, EmployeeRuntimeDelegation, EmployeeRuntimeDelegationExchange, EmployeeRuntimeErrorCode, EmployeeRuntimeExecution, EmployeeRuntimeMessage, EmployeeRuntimeState, EmployeeRuntimeStreamEvent, EmployeeRuntimeToolActivity } from "@shiba/shared";
import { joinDraft, runtimeDraftKey, runtimeDrafts, takeQueuedMessage } from "../../runtime-drafts";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";
import { createCompletionDrivenPoll, documentVisibilityPause, POLL_REQUEST_TIMEOUT_MS } from "../../polling";
import { employeeRole, employeeRoleLabel, starterTasks, type EmployeeRole } from "../../employee-roles";
import { AgentAvatar } from "../AgentAvatar";
import { AiSettingsButton, isKeyProblem } from "../AiSettingsButton";
import { messageBoxFocusClass } from "../ui/button-classes";
import { MarkdownPreview } from "../TaskDetailSections";
import { QUIET_BUTTON } from "../ui/button-classes";
import { DelegationExchangeCard } from "./DelegationExchangeCard";
import { RuntimeApprovals } from "./RuntimeApprovals";
import { ComposerModelNotice, useComposerModelGate } from "../ComposerModelGate";

type ChatMessage = Pick<EmployeeRuntimeMessage, "id" | "role" | "content" | "executionId">;

/** A turn without a full answer, with the reason that the server gave. */
class TurnError extends Error {
  constructor(message: string, readonly code?: EmployeeRuntimeErrorCode) {
    super(message);
  }
}

function runtimeMessage(id: string, role: "user" | "assistant", content: string): ChatMessage {
  return { id, role, content };
}

const ROUTE_ERROR_SENTENCES: Record<string, string> = {
  employee_archived: "This employee is archived. Restore it to chat.",
};

/** Some routes answer with a code such as `not_found`. A person sees words, never the code. */
function plainError(error: string | undefined, fallback: string): string {
  if (!error) return fallback;
  return ROUTE_ERROR_SENTENCES[error] ?? (/^[a-z0-9_]+$/.test(error) ? fallback : error);
}

/** Prompts for an empty chat: the employee's own examples, or else one job from its role. */
function chatStarters(role: EmployeeRole | undefined, own: readonly string[] | undefined): readonly string[] {
  if (own?.length) return [...own, "Explain what this employee can help with"];
  return [
    "Explain what this employee can help with",
    (role && starterTasks(role)[0]) ?? "Draft a plan for my next task",
    "Summarize what you remember about our work",
  ];
}

async function readSse(response: Response, onEvent: (event: EmployeeRuntimeStreamEvent, eventId?: number) => void): Promise<void> {
  if (!response.body) throw new Error("The runtime stream is unavailable.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    pending += decoder.decode(part.value, { stream: true });
    let end = pending.indexOf("\n\n");
    while (end >= 0) {
      const raw = pending.slice(0, end);
      pending = pending.slice(end + 2);
      const lines = raw.split("\n");
      const data = lines.find((line) => line.startsWith("data: "));
      const idLine = lines.find((line) => line.startsWith("id: "));
      if (data) onEvent(JSON.parse(data.slice(6)) as EmployeeRuntimeStreamEvent, idLine ? Number(idLine.slice(4)) : undefined);
      end = pending.indexOf("\n\n");
    }
  }
}

function employeeLabel(id: string, names: Readonly<Record<string, string>> | undefined): string {
  return names?.[id] ?? `Employee ${id.replace(/^cag-/, "").slice(0, 6)}`;
}

function toolLabel(name: string): string {
  return name.replace(/_/g, " ");
}

function MessageCopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      title={copied ? "Copied" : label}
      onClick={() => {
        if (!navigator.clipboard?.writeText) return;
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1200);
        }).catch(() => undefined);
      }}
      className="inline-flex size-11 items-center justify-center rounded-full text-(--muted-foreground-2) opacity-100 transition-opacity hover:bg-(--secondary) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) sm:size-8 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100"
    >
      {copied ? <Check className="size-3.5" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
    </button>
  );
}

function StepsFold({ fold, children }: { fold: boolean; children: ReactNode }) {
  if (!fold) return children;
  return <details className="min-w-0">
    <summary className="inline-flex min-h-9 cursor-pointer items-center px-1 text-[12px] text-(--muted-foreground-2) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) touch:min-h-11">Steps and context</summary>
    <div className="max-h-60 overflow-y-auto">{children}</div>
  </details>;
}

/** Lightweight provider-independent employee conversation. No sandbox, repository, or coding harness is created here. */
export function BotRuntimeChat({ agentId, workspaceId, conversationId, variant = "panel", draft: controlledDraft, onDraftChange, onPrepareWork, employeeNames, employee, starters = chatStarters(employee?.role, employee?.starterMessages), beforeComposer, foldSteps = false, onSent, onTurnEnd, onOpenAiSettings }: {
  agentId: string;
  workspaceId?: string;
  conversationId: string;
  variant?: "panel" | "main";
  draft?: string;
  onDraftChange?: (value: string) => void;
  /**
   * Opens the task review; nothing runs until a human approves it. With an empty
   * draft, `seed` carries the latest reply (or your latest message) to start the task from.
   */
  onPrepareWork?: (seed?: string) => void;
  employeeNames?: Readonly<Record<string, string>>;
  employee?: { id: string; name: string; slug?: string; role?: EmployeeRole; roleTemplateId?: CustomAgentRoleTemplateId; mascotPreset?: CustomAgentMascotPreset; look?: AgentMascotLook; avatar?: AgentAvatarChoice; starterMessages?: readonly string[] };
  /** Empty-thread prompts; an empty list hides them when the caller shows its own. */
  starters?: readonly string[];
  /** Rendered just above the composer, such as the first-run guide. */
  beforeComposer?: ReactNode;
  /** Keeps the context, the tools it used and the delegations closed under one line, for a page that has its own panel beside the chat. */
  foldSteps?: boolean;
  /** Called with the text of each message the person sends. */
  onSent?: (text: string) => void;
  /** Called when a sent message was answered or refused. */
  onTurnEnd?: () => void;
  /** Opens the AI settings after a refused key. Only for a person who may change them. */
  onOpenAiSettings?: () => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pendingUser, setPendingUser] = useState<ChatMessage | null>(null);
  const [streamingText, setStreamingText] = useState("");
  const [toolEvents, setToolEvents] = useState<EmployeeRuntimeToolActivity[]>([]);
  const [activeExecution, setActiveExecution] = useState<EmployeeRuntimeExecution | null>(null);
  const [executions, setExecutions] = useState<EmployeeRuntimeExecution[]>([]);
  const [delegations, setDelegations] = useState<EmployeeRuntimeDelegation[]>([]);
  const displayName = employee?.name ?? employeeNames?.[agentId] ?? "Employee";
  const displayRole = employee?.role ?? employeeRole(employee?.slug ?? agentId, employee?.roleTemplateId);
  const draftRef = useRef<HTMLTextAreaElement | null>(null);
  const messageList = useRef<HTMLDivElement | null>(null);
  /** False while the reader looks at older messages, so new text does not pull them away. */
  const atNewest = useRef(true);
  const [conversationSummary, setConversationSummary] = useState<EmployeeRuntimeConversationSummary | null>(null);
  const [canRecover, setCanRecover] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const draftKey = runtimeDraftKey(workspaceId, agentId, conversationId);
  const [localDraft, setLocalDraft] = useState(() => runtimeDrafts.get(draftKey) ?? "");
  const draft = controlledDraft ?? localDraft;
  const draftId = useId();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setErrorText] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<EmployeeRuntimeErrorCode>();
  const setError = useCallback((text: string | null, code?: EmployeeRuntimeErrorCode) => {
    setErrorText(text);
    setErrorCode(code);
  }, []);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [replyAnnouncement, setReplyAnnouncement] = useState("");
  const loadRequest = useRef(0);
  const mounted = useRef(true);
  const currentDraftKey = useRef(draftKey);
  currentDraftKey.current = draftKey;
  const latestDraft = useRef(draft);
  latestDraft.current = draft;
  const replyFailedMessage = `${displayName} couldn't reply. Try again.`;
  // A missing model is the server's answer, not a guess: say why sending is
  // blocked here instead of letting the send fail after the fact.
  const modelGate = useComposerModelGate();
  const modelReasonId = useId();
  const limitNoteId = useId();

  const setDraft = useCallback((value: string) => {
    if (onDraftChange) {
      onDraftChange(value);
      return;
    }
    if (value) runtimeDrafts.set(draftKey, value);
    else runtimeDrafts.delete(draftKey);
    setLocalDraft(value);
  }, [draftKey, onDraftChange]);

  const runtimePath = useCallback((suffix: string) => `/api/custom-agents/${encodeURIComponent(agentId)}/runtime${suffix}`, [agentId]);
  const readExchange = useCallback(async (delegationId: string): Promise<EmployeeRuntimeDelegationExchange | null> => {
    const response = await fetch(`${runtimePath("/delegation")}?delegationId=${encodeURIComponent(delegationId)}&conversationId=${encodeURIComponent(conversationId)}`, {
      credentials: "same-origin", cache: "no-store", headers: teamWorkspaceHeaders(workspaceId),
    });
    if (response.status === 404) return null;
    const body = await response.json().catch(() => null) as EmployeeRuntimeDelegationExchange | null;
    if (!response.ok || !body || !Array.isArray(body.messages)) throw new Error(`Exchange could not be loaded (${response.status}).`);
    return body;
  }, [runtimePath, conversationId, workspaceId]);
  const load = useCallback(async (signal?: AbortSignal) => {
    const request = ++loadRequest.current;
    setLoading(true);
    setLoadError(null);
    try {
      const response = await fetch(`${runtimePath("/state")}?conversationId=${encodeURIComponent(conversationId)}`, {
        credentials: "same-origin", cache: "no-store", headers: teamWorkspaceHeaders(workspaceId), signal,
      });
      const body = await response.json().catch(() => ({})) as Partial<EmployeeRuntimeState> & { error?: string };
      if (!response.ok || !Array.isArray(body.messages)) throw new Error(plainError(body.error, `The chat could not be loaded (${response.status}).`));
      if (request === loadRequest.current) {
        setMessages(body.messages.filter((message) => message.role === "user" || message.role === "assistant"));
        setExecutions(Array.isArray(body.executions) ? body.executions : []);
        setDelegations(Array.isArray(body.delegations) ? body.delegations : []);
        setConversationSummary(body.conversationSummary ?? null);
        setCanRecover(body.permissions?.canRecover === true);
      }
    } catch (cause) {
      if (request === loadRequest.current && !signal?.aborted) setLoadError(cause instanceof Error ? cause.message : "The chat could not be loaded.");
    } finally {
      if (request === loadRequest.current) setLoading(false);
    }
  }, [conversationId, runtimePath, workspaceId]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!onDraftChange) setLocalDraft(runtimeDrafts.get(draftKey) ?? "");
  }, [draftKey, onDraftChange]);

  useEffect(() => {
    const area = draftRef.current;
    if (!area) return;
    area.style.height = "0px";
    area.style.height = `${Math.min(area.scrollHeight, 256)}px`;
  }, [draft]);

  useEffect(() => {
    atNewest.current = true;
    setConfirmingClear(false);
    setMessages([]);
    setPendingUser(null);
    setStreamingText("");
    setToolEvents([]);
    setActiveExecution(null);
    setExecutions([]);
    setDelegations([]);
    setConversationSummary(null);
    setCanRecover(false);
    void load();
  }, [load]);

  const finishTurn = useCallback(async () => {
    setPendingUser(null);
    setStreamingText("");
    setActiveExecution(null);
    await load();
  }, [load]);

  const consumeExecutionStream = useCallback(async (initialRequest: { path: string; body: Record<string, unknown> }, knownExecutionId: string | null = null): Promise<TurnError | null> => {
    let executionId: string | null = knownExecutionId;
    let lastSeq = 0;
    let terminalType: "done" | "error" | null = null;
    let terminalError: string | null = null;
    let terminalCode: EmployeeRuntimeErrorCode | undefined;
    let request = initialRequest;
    let lastDisconnect: unknown = null;
    for (let attempt = 0; attempt < 4 && !terminalType; attempt += 1) {
      try {
        const response = await fetch(runtimePath(request.path), {
          method: "POST", credentials: "same-origin",
          headers: { "content-type": "application/json", ...teamWorkspaceHeaders(workspaceId) },
          body: JSON.stringify(request.body),
        });
        if (!response.ok) {
          const payload = await response.json().catch(() => ({})) as { error?: string; code?: EmployeeRuntimeErrorCode };
          throw new TurnError(plainError(payload.error, `The employee did not answer (${response.status}).`), payload.code);
        }
        await readSse(response, (event, eventId) => {
          if (typeof eventId === "number" && Number.isFinite(eventId)) lastSeq = Math.max(lastSeq, eventId);
          if (event.type === "execution") { executionId = event.execution.id; setActiveExecution(event.execution); }
          if (event.type === "delta") setStreamingText((current) => current + event.text);
          if (event.type === "tool") {
            setToolEvents((current) => [...current.filter((item) => !(item.toolCallId === event.tool.toolCallId && item.state === event.tool.state)), event.tool]);
          }
          if (event.type === "done" || event.type === "error") {
            terminalType = event.type;
            terminalError = event.type === "error" ? event.error : null;
            terminalCode = event.type === "error" ? event.code : undefined;
          }
        });
        if (!terminalType) {
          if (!executionId) throw new Error("Runtime stream disconnected before execution started.");
          request = { path: "/chat/stream/resume", body: { conversationId, executionId, afterSeq: lastSeq } };
        }
      } catch (cause) {
        lastDisconnect = cause;
        if (!executionId || attempt === 3) throw cause;
        request = { path: "/chat/stream/resume", body: { conversationId, executionId, afterSeq: lastSeq } };
      }
    }
    if (!terminalType) throw lastDisconnect instanceof Error ? lastDisconnect : new Error("Runtime stream disconnected before completion.");
    if (terminalType !== "error") return null;
    // The runtime sends a generic "Employee inference failed." on stream errors; show it in plain language.
    return new TurnError(!terminalError || terminalError === "Employee inference failed." ? replyFailedMessage : terminalError, terminalCode);
  }, [conversationId, replyFailedMessage, runtimePath, workspaceId]);

  const autoResumeAttempts = useRef(new Set<string>());
  /** True from the moment that this chat follows a reply again, so a queued message waits for its end. */
  const resuming = useRef(false);

  useEffect(() => {
    if (loading || busy || activeExecution) return;
    const running = executions.find((execution) => execution.status === "running" && execution.recoverable !== true && execution.resumable === true);
    if (!running || autoResumeAttempts.current.has(running.id)) return;
    autoResumeAttempts.current.add(running.id);
    resuming.current = true;
    setBusy(true);
    // An error stays until this reply ends: after a refused second send it says why the text is back in the composer.
    setStreamingText("");
    setToolEvents([]);
    setActiveExecution(running);
    void (async () => {
      try {
        const streamError = await consumeExecutionStream({ path: "/chat/stream/resume", body: { conversationId, executionId: running.id, afterSeq: 0 } }, running.id);
        setError(streamError?.message ?? null, streamError?.code);
        if (!streamError) setReplyAnnouncement(`${displayName} replied.`);
        await finishTurn();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Runtime stream could not be resumed.");
        await finishTurn();
      } finally {
        resuming.current = false;
        setBusy(false);
      }
    })();
  }, [activeExecution, busy, consumeExecutionStream, conversationId, displayName, executions, finishTurn, loading, setError]);

  /** Sends the text of the message box, or `queued`: a message that the person sent from another page. */
  const send = async (queued?: string) => {
    const text = (queued ?? draft).trim();
    if (!text || busy || activeExecution) return;
    // The notice above the composer already says what to do; nothing is sent.
    if (modelGate.blocked) return;
    if (text.length > EMPLOYEE_RUNTIME_MESSAGE_MAX_LENGTH) {
      setError(`A message can have ${EMPLOYEE_RUNTIME_MESSAGE_MAX_LENGTH.toLocaleString()} characters or fewer. Make it shorter and send it again.`);
      return;
    }
    setBusy(true);
    setError(null);
    setReplyAnnouncement("");
    atNewest.current = true;
    if (queued === undefined) setDraft("");
    setPendingUser(runtimeMessage(`local-user-${Date.now()}`, "user", text));
    onSent?.(text);
    setStreamingText("");
    setToolEvents([]);
    // A failure hands the typed text back unless the person already started a new draft.
    const restoreDraft = () => {
      if (!mounted.current || currentDraftKey.current !== draftKey) return;
      if (queued !== undefined) setDraft(joinDraft(latestDraft.current, text));
      else if (!latestDraft.current.trim()) setDraft(text);
    };
    try {
      const streamError = await consumeExecutionStream({ path: "/chat/stream", body: { conversationId, message: text, mode: "chat" } });
      if (streamError) {
        setError(streamError.message, streamError.code);
        // The person sends it again after the key works.
        if (isKeyProblem(streamError.code)) restoreDraft();
      } else {
        setReplyAnnouncement(`${displayName} replied.`);
      }
      await finishTurn();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : replyFailedMessage, cause instanceof TurnError ? cause.code : undefined);
      restoreDraft();
      await finishTurn();
    } finally {
      setBusy(false);
      onTurnEnd?.();
    }
  };
  // A message sent on Home goes out once, when the chat is ready for it. Otherwise it waits in the message box.
  // No dependency list: each render has a new `send`, and an empty queue makes this free.
  useEffect(() => {
    if (loading || busy || activeExecution || modelGate.checking || resuming.current) return;
    const queued = takeQueuedMessage(draftKey);
    if (!queued) return;
    if (queued.late || loadError || modelGate.blocked) setDraft(joinDraft(latestDraft.current, queued.text));
    else void send(queued.text);
  });

  const recover = async () => {
    setRecovering(true);
    setError(null);
    try {
      const response = await fetch(runtimePath("/recover"), {
        method: "POST", credentials: "same-origin",
        headers: { "content-type": "application/json", ...teamWorkspaceHeaders(workspaceId) },
        body: JSON.stringify({ conversationId }),
      });
      const payload = await response.json().catch(() => ({})) as { error?: string; failed?: number };
      if (!response.ok) throw new Error(plainError(payload.error, `Recovery failed (${response.status}).`));
      if (payload.failed) throw new Error("Interrupted work could not be recovered. Inspect the employee runtime execution state.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Recovery failed.");
    } finally {
      setRecovering(false);
    }
  };

  const clear = async () => {
    setError(null);
    try {
      const response = await fetch(runtimePath("/clear"), {
        method: "POST", credentials: "same-origin",
        headers: { "content-type": "application/json", ...teamWorkspaceHeaders(workspaceId) },
        body: JSON.stringify({ conversationId }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(plainError(payload.error, `Clear failed (${response.status}).`));
      }
      setConfirmingClear(false);
      setMessages([]);
      setExecutions([]);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Clear failed.");
    }
  };

  const cancel = async () => {
    if (!activeExecution) return;
    setError(null);
    try {
      const response = await fetch(runtimePath("/cancel"), {
        method: "POST", credentials: "same-origin",
        headers: { "content-type": "application/json", ...teamWorkspaceHeaders(workspaceId) },
        body: JSON.stringify({ executionId: activeExecution.id, conversationId }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(plainError(payload.error, `Cancellation failed (${response.status}).`));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Cancellation failed.");
    }
  };

  // It jumps and never glides, so it needs no reduced-motion variant.
  useLayoutEffect(() => {
    const list = messageList.current;
    if (list && atNewest.current) list.scrollTop = list.scrollHeight;
  }, [messages, pendingUser, streamingText]);
  // An approval or a taller composer takes room from the list, so the newest message is held in view.
  useEffect(() => {
    const list = messageList.current;
    if (!list || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => { if (atNewest.current) list.scrollTop = list.scrollHeight; });
    observer.observe(list);
    return () => observer.disconnect();
  }, []);

  const main = variant === "main";
  const visible = [
    // A message that got no answer and went out again shows once.
    ...messages.filter((message, index) => message.role !== "user" || (message.content !== pendingUser?.content && (messages[index + 1]?.role !== "user" || messages[index + 1]?.content !== message.content))),
    ...(pendingUser ? [pendingUser] : []),
    ...(streamingText ? [runtimeMessage("local-assistant-stream", "assistant", streamingText)] : []),
  ];
  const summaryBoundaryIndex = conversationSummary ? messages.findIndex((message) => message.id === conversationSummary.throughMessageId) : -1;
  const liveContextMessages = summaryBoundaryIndex >= 0 ? messages.length - summaryBoundaryIndex - 1 : messages.length;
  const contextPercent = Math.min(100, Math.round((liveContextMessages / EMPLOYEE_RUNTIME_SUMMARY_TRIGGER_MESSAGES) * 100));
  const uniqueTools = [...new Set(toolEvents.map((event) => event.toolName))];
  const pendingDelegations = delegations.filter((delegation) => delegation.status === "pending");
  const latestDelegation = [...delegations].sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null;
  const delegationToolActive = activeExecution !== null && toolEvents.some((event) => event.toolName === "delegate_agent");
  // Only a chat that works, or waits for somebody, has a status. The tools are under "Steps and context".
  const runtimeStatus = activeExecution
    ? latestDelegation?.status === "pending"
      ? `Asking ${employeeLabel(latestDelegation.childEmployeeId, employeeNames)}…`
      : "Working…"
    : pendingDelegations.length
      ? "Waiting for another employee"
      : null;
  const charactersLeft = EMPLOYEE_RUNTIME_MESSAGE_MAX_LENGTH - draft.length;
  const limitNote = charactersLeft < 0
    ? `This message is too long. Remove ${(-charactersLeft).toLocaleString()} ${charactersLeft === -1 ? "character" : "characters"}.`
    : charactersLeft <= EMPLOYEE_RUNTIME_MESSAGE_MAX_LENGTH / 10
      ? `${charactersLeft.toLocaleString()} characters left.`
      : contextPercent > 80
        ? "This chat is long. Shiba soon makes a short summary of the older messages."
        : null;

  useEffect(() => {
    if (!delegationToolActive) return;
    const poll = createCompletionDrivenPoll({ intervalMs: 1500, waitFirst: true, load: () => load(AbortSignal.timeout(POLL_REQUEST_TIMEOUT_MS)), pause: documentVisibilityPause() });
    return () => poll.stop();
  }, [delegationToolActive, load]);

  // Without recovery a person sends the message again, and then the old interruption no longer matters.
  const interrupted = canRecover ? executions.some((execution) => execution.recoverable === true) : executions[0]?.recoverable === true;
  const emptyThread = !loading && !loadError && visible.length === 0;
  const latestReply = [...messages].reverse().find((message) => message.role === "assistant");
  const latestUserMessage = [...messages].reverse().find((message) => message.role === "user");
  const workSeed = latestReply?.content ?? latestUserMessage?.content ?? "";
  const prepareWork = () => {
    if (!onPrepareWork) return;
    if (draft.trim()) onPrepareWork();
    else onPrepareWork(workSeed);
  };
  const showOperatingContext = visible.length > 0 || executions.length > 0 || Boolean(conversationSummary) || toolEvents.length > 0 || delegations.length > 0 || activeExecution !== null;

  return (
    <div className={`flex min-h-0 flex-col ${main ? "flex-1" : ""}`}>
      {error || (loadError && visible.length > 0) ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-[color-mix(in_oklch,var(--destructive)_30%,transparent)] bg-(--destructive-soft) px-3 py-2 text-[12px] text-(--destructive-fg)">
          <p role="alert" className="min-w-0 flex-1">{error ?? loadError}</p>
          <AiSettingsButton code={errorCode} onOpen={onOpenAiSettings} />
        </div>
      ) : null}
      {interrupted ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-(--border-1) bg-(--warning-subtle) px-3 py-2 text-[12px] text-(--fg)">
          <span>{canRecover ? "Some work was interrupted. You can recover it." : "The last reply was interrupted. Send your message again."}</span>
          {canRecover ? (
            <button type="button" disabled={recovering || busy} onClick={() => void recover()} className="min-h-11 rounded-full border border-(--border-1) px-3 font-medium disabled:opacity-50">
              {recovering ? "Recovering…" : "Recover interrupted work"}
            </button>
          ) : null}
        </div>
      ) : null}

      <div className={main ? `mt-1 grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto] gap-3 ${showOperatingContext && !foldSteps ? "xl:grid-cols-[minmax(0,1fr)_300px]" : ""}` : "mt-1 flex flex-col gap-3"}>
        <div className="flex min-h-0 min-w-0 flex-col">
          <div
            ref={messageList}
            onScroll={({ currentTarget: list }) => { atNewest.current = list.scrollHeight - list.scrollTop - list.clientHeight < 48; }}
            className={`min-h-0 flex-1 overflow-y-auto px-1 py-3 ${main ? "" : "max-h-72"}`}
          >
            {loading && visible.length === 0 ? <p role="status" className="text-[12px] text-(--muted-foreground-2)">Loading the chat…</p> : null}
            {!loading && loadError && visible.length === 0 ? (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[color-mix(in_oklch,var(--destructive)_30%,transparent)] bg-(--destructive-soft) px-3 py-2 text-[12px] text-(--destructive-fg)">
                <span className="min-w-0 flex-1">{loadError}</span>
                <button type="button" onClick={() => void load()} className={`${QUIET_BUTTON} border border-(--border-1) bg-(--panel) text-xs text-(--fg)`}>Retry</button>
              </div>
            ) : null}
            {emptyThread ? (
              <div className={`flex h-full flex-col items-center px-6 py-3 text-center ${main ? "justify-center" : "min-h-56 justify-center"}`}>
                <AgentAvatar id={employee?.id ?? agentId} name={displayName} role={displayRole} mascotPreset={employee?.mascotPreset} look={employee?.look} avatar={employee?.avatar} size={80} decorative />
                <p className="mt-4 text-[13px] text-(--muted-foreground-2)">{employeeRoleLabel(displayRole)}</p>
                <p className="shiba-agent-display mt-3 max-w-xl text-balance wrap-anywhere text-[clamp(28px,3.5vw,38px)] leading-[1.1] text-(--fg)">{displayName}</p>
                <p className="mt-3 max-w-2xl text-[13px] leading-6 text-(--muted-foreground-1)">Ask a question, draft a plan, or go on from an earlier message. No work starts until you approve it.</p>
                {starters.length > 0 ? <div role="group" className="mt-4 flex max-w-2xl flex-row flex-wrap items-center justify-center gap-2" aria-label="Conversation starters">
                  {starters.map((starter) => (
                    <button
                      key={starter}
                      type="button"
                      onClick={() => {
                        if (!draft.trim()) setDraft(starter);
                        else if (!draft.includes(starter)) setDraft(`${draft}\n\n${starter}`);
                      }}
                      className="inline-flex min-h-11 max-w-full items-center rounded-[22px] border border-(--border-1) bg-(--card) px-3.5 py-1.5 text-[12px] text-(--muted-foreground-1) transition-colors hover:border-(--input-border) hover:bg-(--secondary) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) sm:min-h-9 touch:min-h-11"
                    >
                      {/* An example can be long, and the message box shows all of it. */}
                      <span className="line-clamp-3 min-w-0 whitespace-pre-line wrap-anywhere text-left">{starter}</span>
                    </button>
                  ))}
                </div> : null}
              </div>
            ) : null}
            {/* role="log" is implicitly polite; streaming deltas stay silent and the status below announces each finished reply once. */}
            <ol role="log" aria-live="off" aria-label={`Conversation with ${displayName}`} className="flex flex-col gap-4">
              {visible.map((message) => {
                const user = message.role === "user";
                const execution = message.executionId ? executions.find((item) => item.id === message.executionId) : undefined;
                // The alert above already says it right after the turn; this line stays after a reload.
                const cutNote = !user && execution?.code && execution.error !== error ? execution.error : undefined;
                return (
                  <li key={message.id} className={`group flex w-full min-w-0 flex-col ${user ? "items-end pl-10" : "items-start pr-10"}`}>
                    <div className={`flex max-w-full items-end gap-1 ${user ? "flex-row-reverse" : ""}`}>
                      <div className="min-w-0">
                        <p className="inline-flex items-center gap-1.5 text-[12px] text-(--muted-foreground-2)">
                          {user ? null : <Bot className="size-3" aria-hidden="true" />}
                          {user ? "You" : displayName}
                        </p>
                        {user ? (
                          <p className="mt-1 max-w-full whitespace-pre-wrap wrap-break-word wrap-anywhere rounded-2xl rounded-tr-md bg-(--surface-subtle) px-4 py-2.5 text-sm leading-6 text-(--fg)">{message.content}</p>
                        ) : (
                          <div className="mt-1 max-w-[min(100%,72ch)] rounded-2xl border border-(--border-1) bg-(--card) px-4 py-3 text-sm leading-6 text-(--fg) shadow-plate wrap-anywhere [&_a]:text-(--text-link) [&_code]:font-mono [&_li]:leading-6 [&_ol]:flex [&_ol]:flex-col [&_ol]:gap-1 [&_ul]:flex [&_ul]:flex-col [&_ul]:gap-1">
                            <MarkdownPreview source={message.content} allowMailto={false} />
                          </div>
                        )}
                        {cutNote ? <p className="mt-1 text-[12px] leading-5 text-(--muted-foreground-2)">{cutNote}</p> : null}
                      </div>
                      <MessageCopyButton text={message.content} label={`Copy ${user ? "your" : "employee"} message`} />
                    </div>
                  </li>
                );
              })}
            </ol>
            <p role="status" className="sr-only">{replyAnnouncement}</p>
          </div>

          {runtimeStatus ? (
            <div className="mt-2 flex min-h-11 shrink-0 flex-wrap items-center gap-2 px-3 text-[13px] text-(--muted-foreground-1)" role="status" aria-label="Current employee activity">
              {activeExecution ? <LoaderCircle className="size-3.5 motion-safe:animate-spin text-(--text-link)" aria-hidden="true" /> : null}
              <span className="min-w-0 flex-1 truncate">{runtimeStatus}</span>
              {activeExecution ? <button type="button" className={`${QUIET_BUTTON} border border-(--border-1) bg-(--panel) text-xs`} onClick={() => void cancel()}>Stop<span className="sr-only"> generating</span></button> : null}
            </div>
          ) : null}

          <RuntimeApprovals agentId={agentId} name={displayName} workspaceId={workspaceId} executionIds={executions.map((item) => item.id)} revision={`${conversationId}:${executions[0]?.id ?? ""}:${executions[0]?.status ?? ""}`} />
          {beforeComposer ? <div className="mt-2 shrink-0">{beforeComposer}</div> : null}
          <ComposerModelNotice id={modelReasonId} className="mt-2 shrink-0" />
          <div className={`sticky bottom-3 z-10 mt-2 shrink-0 overflow-hidden rounded-[28px] border border-(--input-border) bg-(--input) shadow-overlay ${messageBoxFocusClass}`}>
            <div className="flex shrink-0 items-end gap-1 px-2 py-2">
              <label htmlFor={draftId} className="sr-only">Runtime message</label>
              <textarea
                ref={draftRef}
                id={draftId}
                data-composer-input
                value={draft}
                rows={1}
                aria-describedby={[limitNote && limitNoteId, modelGate.blocked && modelReasonId].filter(Boolean).join(" ") || undefined}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  // Safari sends the Enter that commits IME text with isComposing false and keyCode 229.
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
                    event.preventDefault();
                    if (modelGate.blocked) return;
                    void send();
                  }
                }}
                placeholder="What do you want to get done?"
                className="max-h-64 min-h-10 min-w-0 flex-1 resize-none border-0 bg-transparent px-3 py-2.5 text-sm leading-5 text-(--fg) placeholder:text-(--muted-foreground-2) focus-visible:outline-hidden"
              />
              <button type="button" disabled={busy || activeExecution !== null || !draft.trim() || modelGate.blocked} aria-describedby={modelGate.blocked ? modelReasonId : undefined} onClick={() => void send()} aria-label="Send runtime message" className="mb-0.5 inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-(--primary) text-(--primary-text) transition-colors hover:bg-(--accent-hover) disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)">
                <Send className="size-4" aria-hidden="true" />
                <span className="sr-only">{busy || activeExecution ? "Sending…" : "Send runtime message"}</span>
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2 px-3 pb-1.5 pt-0.5">
              {limitNote ? <span id={limitNoteId} className={`text-[12px] ${charactersLeft < 0 ? "text-(--destructive-fg)" : "text-(--muted-foreground-2)"}`}>{limitNote}</span> : null}
              <div className="ml-auto flex flex-wrap items-center gap-1">
                {onPrepareWork ? (
                  <button
                    type="button"
                    onClick={prepareWork}
                    disabled={busy || activeExecution !== null || (!draft.trim() && !workSeed)}
                    title="Review the employee, target and instructions before anything runs. Execution requires human approval."
                    className={`${QUIET_BUTTON} gap-1.5 px-2 text-[12px] disabled:opacity-50 sm:min-h-8 touch:min-h-11`}
                  >
                    <ListChecks className="size-3.5" aria-hidden="true" />
                    Turn into task
                  </button>
                ) : null}
                {confirmingClear ? (
                  <>
                    <button type="button" disabled={busy || activeExecution !== null} onClick={() => void clear()} className="min-h-11 rounded-full border border-(--destructive) px-4 text-[12px] font-medium text-(--destructive) disabled:opacity-50">Clear all messages</button>
                    <button type="button" onClick={() => setConfirmingClear(false)} className={`${QUIET_BUTTON} text-xs sm:min-h-8 touch:min-h-11`}>Keep conversation</button>
                  </>
                ) : (
                  <button type="button" disabled={busy || activeExecution !== null || messages.length === 0} onClick={() => setConfirmingClear(true)} className={`${QUIET_BUTTON} gap-1.5 px-2 text-[12px] disabled:opacity-50 sm:min-h-8 touch:min-h-11`}>
                    <Eraser className="size-3.5" aria-hidden="true" />
                    Clear chat
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {showOperatingContext ? <StepsFold fold={foldSteps}><aside className={main ? "flex min-h-0 flex-col gap-3 overflow-y-auto xl:max-h-full" : "flex flex-col gap-3"} aria-label="Employee operating context">
          <section className="rounded-(--radius-panel) border border-(--border-1) bg-(--card) px-3 py-2.5 text-[12px] text-(--fg) shadow-plate">
            <div className="flex items-center gap-2 text-[12px] text-(--muted-foreground-2)" role="group" aria-label="Runtime context monitor">
              <ShieldCheck className="size-3.5 shrink-0 text-(--text-link)" aria-hidden="true" />
              <span className="shrink-0 font-medium text-(--fg)">Context</span>
              <span className="shrink-0 font-mono">{liveContextMessages}/{EMPLOYEE_RUNTIME_SUMMARY_TRIGGER_MESSAGES} unsummarized</span>
              <span className="h-1.5 min-w-10 flex-1 overflow-hidden rounded-full bg-(--panel)" role="progressbar" aria-label="Unsummarized runtime context" aria-valuemin={0} aria-valuemax={EMPLOYEE_RUNTIME_SUMMARY_TRIGGER_MESSAGES} aria-valuenow={Math.min(liveContextMessages, EMPLOYEE_RUNTIME_SUMMARY_TRIGGER_MESSAGES)}>
                <span className="block h-full rounded-full bg-(--primary) transition-[width] duration-200" style={{ width: `${contextPercent}%` }} />
              </span>
            </div>
            <p className="mt-2 text-[12px] leading-relaxed text-(--muted-foreground-2)">{conversationSummary ? `${conversationSummary.messageCount} earlier messages compacted into working memory.` : "Older messages compact automatically as the thread grows."}</p>
            {conversationSummary ? (
              <details className="mt-2 border-t border-(--border-1) pt-2">
                <summary className="cursor-pointer select-none font-medium">Working context summary · {conversationSummary.messageCount} messages</summary>
                <p className="mt-2 whitespace-pre-wrap leading-relaxed text-(--muted-foreground-2)">{conversationSummary.summary}</p>
              </details>
            ) : null}
          </section>

          {toolEvents.length > 0 ? (
            <section className="max-h-56 overflow-y-auto rounded-(--radius-panel) border border-(--border-1) bg-(--card) px-3 py-2.5 text-[12px] text-(--fg) shadow-plate" aria-label="Runtime tool activity">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="inline-flex items-center gap-2 font-medium">
                  <Activity className="size-3.5 text-(--text-link)" aria-hidden="true" />
                  Worked{uniqueTools.length ? `, called ${uniqueTools.length} tool${uniqueTools.length === 1 ? "" : "s"}` : ""}
                </span>
                <span className="font-mono text-[12px] text-(--muted-foreground-2)">{activeExecution ? "live trace" : "turn receipt"}</span>
              </div>
              <ol className="mt-2 flex flex-col gap-1.5">
                {toolEvents.map((event) => (
                  <li key={`${event.toolCallId}:${event.state}`} className="rounded-lg bg-(--panel) px-2.5 py-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`size-1.5 rounded-full ${event.state === "error" ? "bg-(--destructive)" : event.state === "result" ? "bg-(--success)" : "bg-(--primary)"}`} aria-hidden="true" />
                      <span className="font-medium">{toolLabel(event.toolName)}</span>
                      <span className="font-mono text-[12px] text-(--muted-foreground-2)">{event.state}</span>
                      {event.error ? <span className="text-(--destructive)">{event.error}</span> : null}
                    </div>
                    {event.input !== undefined || event.output !== undefined ? (
                      <details className="mt-1 text-(--muted-foreground-2)">
                        <summary className="inline-flex min-h-11 cursor-pointer select-none items-center text-[12px]">Inspect payload</summary>
                        <pre className="mt-1 max-h-36 overflow-auto whitespace-pre-wrap wrap-break-word rounded bg-(--bg) p-2 font-mono text-[12px]">
                          {JSON.stringify({ ...(event.input !== undefined ? { input: event.input } : {}), ...(event.output !== undefined ? { output: event.output } : {}) }, null, 2)}
                        </pre>
                      </details>
                    ) : null}
                  </li>
                ))}
              </ol>
            </section>
          ) : null}

          {delegations.length > 0 ? (
            <section className="rounded-(--radius-panel) border border-(--border-1) bg-(--card) p-2.5 shadow-plate" aria-label="Employee delegation activity">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-1">
                <p className="inline-flex items-center gap-2 text-[12px] font-medium text-(--fg)">
                  <Users className="size-3.5 text-(--text-link)" aria-hidden="true" />
                  Employee delegation
                </p>
                <span className="font-mono text-[12px] text-(--muted-foreground-2)">
                  {pendingDelegations.length ? `${pendingDelegations.length} pending` : `${delegations.length} recorded`}
                </span>
              </div>
              <ol className="mt-2 flex max-h-144 flex-col gap-2 overflow-y-auto pr-1">
                {[...delegations].sort((a, b) => b.updatedAt - a.updatedAt).map((delegation) => (
                  <DelegationExchangeCard
                    key={delegation.id}
                    delegation={delegation}
                    askerName={displayName}
                    targetName={employeeLabel(delegation.childEmployeeId, employeeNames)}
                    readExchange={readExchange}
                  />
                ))}
              </ol>
            </section>
          ) : null}
        </aside></StepsFold> : null}
      </div>
    </div>
  );
}
