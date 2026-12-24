import { ArrowUp, CalendarDays, FileText, GitBranch, Link2, Loader2, MessageSquare, Plus, Settings, StickyNote, User, X } from "lucide-react";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import { isImeComposing } from "../ime";
import type { WorkTaskPatch } from "../work-mutations";
import { messageBoxFocusClass } from "./ui/button-classes";
import { addDays, toWorkDate } from "./work-dates";
import { OwnerAvatar } from "./work-pickers";
import type { TaskDetailAgent } from "./TaskDetailPanel";

export interface WorkQuickAddProps {
  /** Resolve `false` (or reject) when creation failed; successful submissions clear and failed submissions stay retryable. */
  onSubmit(text: string, patch?: WorkTaskPatch): void | boolean | Promise<boolean | void>;
  /** Workspace id enables the context search against Shiba knowledge files/notes and chats. */
  workspaceId?: string;
  /** Team create only: enables optional assignee, reviewer, schedule and dependency fields. */
  fields?: {
    owners: readonly ({ id: string; name: string } & Partial<TaskDetailAgent>)[];
    reviewers?: readonly { id: string; name: string }[];
    tasks: readonly { id: string; title: string }[];
  };
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  "aria-label"?: string;
  failureMessage?: string;
}

type Draft = {
  text: string;
  owner: string;
  reviewer: string;
  start: string;
  end: string;
  dependsOn: string[];
  status: "backlog" | "todo";
  priority: NonNullable<WorkTaskPatch["priority"]>;
  context: string[];
};

type FailedSubmission = { id: number; draft: Draft; retrying: boolean };

const emptyDraft = (): Draft => ({
  text: "",
  owner: "",
  reviewer: "",
  start: "",
  end: "",
  dependsOn: [],
  status: "todo",
  priority: "medium",
  context: [],
});

const pickerButton = "relative inline-flex h-11 min-w-0 items-center gap-1.5 rounded-full px-2 text-xs font-normal lg:h-8 text-(--muted-foreground-1) transition-colors hover:bg-(--surface-subtle) hover:text-(--fg) focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-(--ring) disabled:cursor-not-allowed disabled:opacity-50";
const popoverPanel = "absolute bottom-9 left-0 z-50 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-(--border-1) bg-(--card) p-3 shadow-lg";
const smallInput = "h-8 w-full rounded-md border border-(--border-1) bg-transparent px-2 text-xs text-(--fg) outline-hidden focus:ring-2 focus:ring-(--ring) dark:scheme-dark";

function PopoverButton({
  label,
  icon,
  count = 0,
  disabled,
  children,
  width = "w-72",
  hideLabel = false,
}: {
  label: string;
  icon: React.ReactNode;
  count?: number;
  disabled?: boolean;
  children: React.ReactNode | ((close: () => void) => React.ReactNode);
  width?: string;
  hideLabel?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <div ref={root} className="relative shrink-0">
      <button type="button" aria-label={label} aria-expanded={open} disabled={disabled} onClick={() => setOpen((value) => !value)} className={pickerButton}>
        {icon}
        <span className={`max-w-28 truncate [@container(max-width:520px)]:sr-only ${hideLabel ? "sr-only" : ""}`}>{label}</span>
        {count ? (
          <>
            <span className="grid size-4 place-items-center rounded-full bg-(--border-1) text-[10px] text-(--fg) [@container(max-width:520px)]:hidden">{count}</span>
            <span aria-hidden="true" className="absolute right-0.5 top-0.5 hidden h-[13px] min-w-[13px] items-center justify-center rounded-full bg-(--fg) px-[3px] text-[9px] font-semibold leading-none text-(--bg) [@container(max-width:520px)]:flex">{count}</span>
          </>
        ) : null}
      </button>
      {open ? (
        <div
          className={`${popoverPanel} ${width}`}
          onKeyDown={(event) => {
            if (event.key === "Enter" && event.target instanceof HTMLElement && ["INPUT", "SELECT"].includes(event.target.tagName)) event.preventDefault();
          }}
        >
          {typeof children === "function" ? children(() => setOpen(false)) : children}
        </div>
      ) : null}
    </div>
  );
}

function ComposerAssignee({ draft, owners, disabled, patch }: { draft: Draft; owners: readonly ({ id: string; name: string } & Partial<TaskDetailAgent>)[]; disabled: boolean; patch(value: Partial<Draft>): void }) {
  const [query, setQuery] = useState("");
  const selected = owners.find((owner) => owner.id === draft.owner);
  const filtered = owners.filter((owner) => owner.name.toLowerCase().includes(query.trim().toLowerCase()));
  const people = filtered.filter((owner) => owner.id.startsWith("human:"));
  const agents = filtered.filter((owner) => !owner.id.startsWith("human:"));
  const ownerRow = (owner: { id: string; name: string } & Partial<TaskDetailAgent>, close: () => void) => (
    <button key={owner.id} type="button" onClick={() => { patch({ owner: draft.owner === owner.id ? "" : owner.id }); close(); }} className={`flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs hover:bg-(--surface-subtle) ${draft.owner === owner.id ? "bg-(--surface-subtle)" : ""}`}>
      <OwnerAvatar owner={owner} agents={owners} size={18} />
      <span className="min-w-0 flex-1 truncate">{owner.name}</span>
      {draft.owner === owner.id ? <span aria-hidden>✓</span> : null}
    </button>
  );
  return (
    <PopoverButton label={selected?.name ?? "Assignee"} icon={<User className="size-3.5" />} disabled={disabled}>
      {(close) => (
        <div className="grid gap-2">
          <input aria-label="Search assignees" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Assign to..." className={smallInput} />
          <div className="max-h-56 overflow-y-auto">
            <button type="button" onClick={() => { patch({ owner: "" }); close(); }} className={`flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs hover:bg-(--surface-subtle) ${draft.owner ? "" : "bg-(--surface-subtle)"}`}>
              <OwnerAvatar owner={null} agents={[]} size={18} />
              <span className="min-w-0 flex-1">Unassigned</span>
              {!draft.owner ? <span aria-hidden>✓</span> : null}
            </button>
            {people.length ? <p className="px-2 pb-1 pt-2 text-[11px] text-(--muted-foreground-2)">People</p> : null}
            {people.map((owner) => ownerRow(owner, close))}
            {agents.length ? <p className="px-2 pb-1 pt-2 text-[11px] text-(--muted-foreground-2)">AI employees</p> : null}
            {agents.map((owner) => ownerRow(owner, close))}
            {!filtered.length ? <p className="px-2 py-3 text-xs text-(--muted-foreground-2)">No one found.</p> : null}
          </div>
        </div>
      )}
    </PopoverButton>
  );
}

function DateChoice({ label, value, current, onPick }: { label: string; value: string; current: string; onPick(value: string): void }) {
  return (
    <button type="button" onClick={() => onPick(value)} aria-pressed={current === value} className={`rounded-md px-2 py-1 text-left text-xs hover:bg-(--surface-subtle) ${current === value ? "bg-(--surface-subtle)" : ""}`}>
      {label}
    </button>
  );
}

function ComposerSchedule({ draft, disabled, patch }: { draft: Draft; disabled: boolean; patch(value: Partial<Draft>): void }) {
  const today = toWorkDate(new Date());
  const tomorrow = addDays(today, 1);
  const nextWeek = addDays(today, 7);
  const count = Number(Boolean(draft.start)) + Number(Boolean(draft.end));
  const label = count ? `Schedule (${count})` : "Schedule";
  return (
    <PopoverButton label={label} icon={<CalendarDays className="size-3.5" />} disabled={disabled} count={count}>
      <div className="grid gap-3">
        {([["start", "Start"], ["end", "Due"]] as const).map(([key, title]) => (
          <div key={key} className="grid gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-(--fg)">{title}</span>
              {(key === "start" ? draft.start : draft.end) ? (
                <button type="button" onClick={() => patch({ [key]: "" })} className="text-xs text-(--muted-foreground-2) hover:text-(--fg)">Clear</button>
              ) : null}
            </div>
            <div className="grid grid-cols-3 gap-1">
              <DateChoice label="Today" value={today} current={key === "start" ? draft.start : draft.end} onPick={(value) => patch({ [key]: value })} />
              <DateChoice label="Tomorrow" value={tomorrow} current={key === "start" ? draft.start : draft.end} onPick={(value) => patch({ [key]: value })} />
              <DateChoice label="Next week" value={nextWeek} current={key === "start" ? draft.start : draft.end} onPick={(value) => patch({ [key]: value })} />
            </div>
            <input
              type="date"
              aria-label={`${title} date`}
              value={key === "start" ? draft.start : draft.end}
              min={key === "end" ? draft.start || undefined : undefined}
              max={key === "start" ? draft.end || undefined : undefined}
              onChange={(event) => patch({ [key]: event.target.value })}
              className={smallInput}
            />
          </div>
        ))}
      </div>
    </PopoverButton>
  );
}

function ComposerDependencies({ draft, tasks, disabled, patch }: { draft: Draft; tasks: readonly { id: string; title: string }[]; disabled: boolean; patch(value: Partial<Draft>): void }) {
  const [query, setQuery] = useState("");
  const persistedTasks = tasks.filter((task) => !task.id.startsWith("pending-"));
  const filtered = persistedTasks.filter((task) => (task.title || "Untitled task").toLowerCase().includes(query.trim().toLowerCase()));
  const toggle = (id: string) => patch({ dependsOn: draft.dependsOn.includes(id) ? draft.dependsOn.filter((entry) => entry !== id) : [...draft.dependsOn, id] });
  return (
    <PopoverButton label={draft.dependsOn.length ? `Depends on (${draft.dependsOn.length})` : "Depends on"} icon={<GitBranch className="size-3.5" />} count={draft.dependsOn.length} disabled={disabled}>
      <div className="grid gap-2">
        <input aria-label="Search dependencies" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search tasks" className={smallInput} />
        <div className="max-h-56 overflow-y-auto">
          {filtered.map((task) => (
            <button key={task.id} type="button" onClick={() => toggle(task.id)} className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs hover:bg-(--surface-subtle)">
              <span className={`grid size-3.5 place-items-center rounded border text-[10px] ${draft.dependsOn.includes(task.id) ? "border-(--primary) bg-(--primary) text-(--primary-text)" : "border-(--border-3)"}`}>{draft.dependsOn.includes(task.id) ? "✓" : ""}</span>
              <span className="min-w-0 flex-1 truncate">{task.title || "Untitled task"}</span>
            </button>
          ))}
          {!filtered.length ? <p className="px-2 py-3 text-xs text-(--muted-foreground-2)">No matching tasks</p> : null}
        </div>
      </div>
    </PopoverButton>
  );
}

type ContextHit = { kind: "file" | "note" | "chat"; id: string; label: string };

const CONTEXT_HIT_ICONS = { file: FileText, note: StickyNote, chat: MessageSquare } as const;

function safeHttpUrl(text: string): string | null {
  try {
    const url = new URL(text.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function linkLabel(href: string): string {
  try {
    const url = new URL(href);
    return `${url.host}${url.pathname === "/" ? "" : url.pathname}`;
  } catch {
    return href;
  }
}

async function searchContextHits(workspaceId: string, query: string, signal: AbortSignal): Promise<ContextHit[]> {
  const params = new URLSearchParams({ q: query, types: "chats,knowledge", limit: "12" });
  const response = await fetch(`/api/search?${params}`, { headers: { "X-Shiba-Workspace": workspaceId }, signal });
  if (!response.ok) return [];
  const body = await response.json() as {
    chats?: { roomId?: string; title?: string }[];
    knowledge?: { sourceKind?: string; sourceId?: string; sourceName?: string }[];
  };
  const hits: ContextHit[] = [];
  for (const hit of body.knowledge ?? []) {
    const kind = hit.sourceKind === "file" ? "file" : "note";
    if (hit.sourceId && hit.sourceName) hits.push({ kind, id: hit.sourceId, label: hit.sourceName });
  }
  for (const hit of body.chats ?? []) {
    if (hit.roomId && hit.title) hits.push({ kind: "chat", id: hit.roomId, label: hit.title });
  }
  const seen = new Set<string>();
  return hits.filter((hit) => {
    const key = `${hit.kind}:${hit.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 12);
}

function contextReference(kind: ContextHit["kind"] | "link", value: string): string {
  return `${kind}:${value}`;
}

function displayContextReference(reference: string): string {
  const match = /^(file|note|chat|link):([\s\S]*)$/.exec(reference);
  if (!match) return reference;
  return match[1] === "link" ? linkLabel(match[2] ?? "") : (match[2] ?? reference);
}

function ComposerContext({ draft, workspaceId, disabled, patch }: { draft: Draft; workspaceId?: string; disabled: boolean; patch(value: Partial<Draft>): void }) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{ query: string; hits: ContextHit[] }>({ query: "", hits: [] });
  const text = query.trim();
  const link = safeHttpUrl(text);
  useEffect(() => {
    if (!workspaceId || link || text.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void searchContextHits(workspaceId, text, controller.signal).then((hits) => {
        if (!controller.signal.aborted) setResult({ query: text, hits });
      }).catch(() => {
        if (!controller.signal.aborted) setResult({ query: text, hits: [] });
      });
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [link, text, workspaceId]);
  const hits = !link && text.length >= 2 && result.query === text ? result.hits : [];
  return (
    <PopoverButton label="Add context" icon={<Plus className="size-4" />} count={draft.context.length} disabled={disabled || draft.context.length >= 8} width="w-80" hideLabel>
      {(close) => {
        const add = (reference: string) => {
          patch({ context: [...new Set([...draft.context, reference])].slice(0, 8) });
          setQuery("");
          close();
        };
        return (
          <div className="grid gap-2">
            <input
              aria-label="Find a file, note, chat or paste a link"
              value={query}
              placeholder="Find a file, note, chat or paste a link"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && link) {
                  event.preventDefault();
                  add(contextReference("link", link));
                }
              }}
              className={smallInput}
            />
            <div className="max-h-64 overflow-y-auto">
              {link ? (
                <button type="button" onClick={() => add(contextReference("link", link))} className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs hover:bg-(--surface-subtle)">
                  <Link2 className="size-3.5 shrink-0 text-(--muted-foreground-2)" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">Add link {linkLabel(link)}</span>
                </button>
              ) : null}
              {!link && hits.map((hit) => {
                const Icon = CONTEXT_HIT_ICONS[hit.kind];
                return (
                  <button key={`${hit.kind}:${hit.id}`} type="button" onClick={() => add(contextReference(hit.kind, hit.label))} className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs hover:bg-(--surface-subtle)">
                    <Icon className="size-3.5 shrink-0 text-(--muted-foreground-2)" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{hit.label}</span>
                    <span className="text-[10px] capitalize text-(--muted-foreground-2)">{hit.kind}</span>
                  </button>
                );
              })}
              {!link && text.length >= 2 ? (
                <button type="button" onClick={() => add(contextReference("note", text))} className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs hover:bg-(--surface-subtle)">
                  <StickyNote className="size-3.5 shrink-0 text-(--muted-foreground-2)" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">Add note “{text}”</span>
                </button>
              ) : null}
              {!link && !text ? <p className="px-2 py-3 text-xs text-(--muted-foreground-2)">Type to search.</p> : null}
              {!link && text.length === 1 ? <p className="px-2 py-3 text-xs text-(--muted-foreground-2)">Type to search.</p> : null}
              {!link && workspaceId && text.length >= 2 && result.query === text && !hits.length ? <p className="px-2 py-3 text-xs text-(--muted-foreground-2)">No context found.</p> : null}
            </div>
          </div>
        );
      }}
    </PopoverButton>
  );
}

function ComposerSettings({ draft, reviewers, disabled, patch }: { draft: Draft; reviewers: readonly { id: string; name: string }[]; disabled: boolean; patch(value: Partial<Draft>): void }) {
  return (
    <PopoverButton label="Task settings" icon={<Settings className="size-3.5" />} disabled={disabled} hideLabel>
      <div className="grid gap-3">
        <h3 className="text-sm font-medium text-(--fg)">Task settings</h3>
        <div role="group" aria-label="Status" className="grid gap-1.5">
          <span className="text-xs text-(--muted-foreground-2)">Status</span>
          <div className="flex gap-1">
            {(["backlog", "todo"] as const).map((status) => (
              <button key={status} type="button" aria-pressed={draft.status === status} onClick={() => patch({ status })} className={`h-7 rounded-full px-2 text-xs ${draft.status === status ? "bg-(--surface-subtle) text-(--fg)" : "text-(--muted-foreground-1) hover:bg-(--surface-subtle)"}`}>{status === "todo" ? "Todo" : "Backlog"}</button>
            ))}
          </div>
        </div>
        <div role="group" aria-label="Priority" className="grid gap-1.5">
          <span className="text-xs text-(--muted-foreground-2)">Priority</span>
          <div className="flex flex-wrap gap-1">
            {(["none", "low", "medium", "high", "urgent"] as const).map((priority) => (
              <button key={priority} type="button" aria-pressed={draft.priority === priority} onClick={() => patch({ priority })} className={`h-7 rounded-full px-2 text-xs capitalize ${draft.priority === priority ? "bg-(--surface-subtle) text-(--fg)" : "text-(--muted-foreground-1) hover:bg-(--surface-subtle)"}`}>{priority}</button>
            ))}
          </div>
        </div>
        <label className="grid gap-1.5 text-xs text-(--muted-foreground-2)">
          Reviewer
          <select value={draft.reviewer} onChange={(event) => patch({ reviewer: event.target.value })} className={smallInput}>
            <option value="">No reviewer</option>
            {reviewers.map((reviewer) => <option key={reviewer.id} value={reviewer.id}>{reviewer.name}</option>)}
          </select>
        </label>
      </div>
    </PopoverButton>
  );
}

function requestFor(draft: Draft): { title: string; patch: WorkTaskPatch } | { error: string } {
  const lines = draft.text.split(/\r?\n/);
  const title = lines[0]?.trim() ?? "";
  if (!title) return { error: "Describe the task first." };
  if (title.length > 200) return { error: "Keep the first line under 200 characters." };
  if (draft.start && draft.end && draft.start > draft.end) return { error: "Start date must be on or before the end date." };
  const objective = lines.slice(1).join("\n").trim();
  const dependsOn = draft.dependsOn.filter((id) => !id.startsWith("pending-"));
  return {
    title,
    patch: {
      status: draft.status,
      priority: draft.priority,
      ...(draft.owner ? { ownerId: draft.owner } : {}),
      ...(draft.reviewer ? { reviewerId: draft.reviewer } : {}),
      ...(draft.start ? { startDate: draft.start } : {}),
      ...(draft.end ? { endDate: draft.end } : {}),
      ...(dependsOn.length ? { waitingOn: dependsOn } : {}),
      ...(draft.context.length ? { context: draft.context } : {}),
      ...(objective ? { objective } : {}),
    },
  };
}

export function WorkQuickAdd({
  workspaceId,
  onSubmit,
  fields,
  disabled = false,
  placeholder = "Describe a task",
  className = "",
  "aria-label": ariaLabel,
  failureMessage = "Retry with your saved draft and settings.",
}: WorkQuickAddProps) {
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [error, setError] = useState("");
  const [failedSubmissions, setFailedSubmissions] = useState<FailedSubmission[]>([]);
  const input = useRef<HTMLTextAreaElement>(null);
  const nextFailedId = useRef(0);
  const retrying = useRef(new Set<number>());
  const owners = fields?.owners ?? [];
  const reviewers = fields?.reviewers ?? owners;

  useEffect(() => {
    const node = input.current;
    if (!node) return;
    node.style.height = "0px";
    node.style.height = `${Math.min(160, Math.max(44, node.scrollHeight))}px`;
  }, [draft.text]);

  const patch = (value: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...value }));
    setError("");
  };

  async function create(source: Draft): Promise<boolean> {
    const request = requestFor(source);
    if ("error" in request) return false;
    try {
      const result = onSubmit(request.title, request.patch);
      return result instanceof Promise ? (await result) !== false : result !== false;
    } catch {
      return false;
    }
  }

  async function submit() {
    if (disabled) return;
    const request = requestFor(draft);
    if ("error" in request) {
      setError(request.error);
      return;
    }
    const submitted = { ...draft, dependsOn: [...draft.dependsOn], context: [...draft.context] };
    setDraft(emptyDraft());
    setError("");
    input.current?.focus();
    if (await create(submitted)) return;
    const failed = { id: nextFailedId.current++, draft: submitted, retrying: false };
    setFailedSubmissions((current) => [...current, failed].sort((a, b) => a.id - b.id));
  }

  async function retrySubmission(submission: FailedSubmission) {
    if (disabled || submission.retrying || retrying.current.has(submission.id)) return;
    retrying.current.add(submission.id);
    setFailedSubmissions((current) => current.map((item) => item.id === submission.id ? { ...item, retrying: true } : item));
    const created = await create(submission.draft);
    retrying.current.delete(submission.id);
    if (created) setFailedSubmissions((current) => current.filter((item) => item.id !== submission.id));
    else setFailedSubmissions((current) => current.map((item) => item.id === submission.id ? { ...item, retrying: false } : item));
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !isImeComposing(event.nativeEvent)) {
      event.preventDefault();
      void submit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.currentTarget.blur();
    }
  };

  return (
    <div className={`@container mx-auto w-full min-w-0 max-w-4xl ${className}`.trim()} data-testid="work-task-composer">
      <form
        className={`rounded-2xl border border-(--border-1) bg-(--card) px-3 py-2 shadow-card ${messageBoxFocusClass}`}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label className="block cursor-text">
          <span className="sr-only">{ariaLabel || placeholder}</span>
          <textarea
            ref={input}
            value={draft.text}
            rows={1}
            disabled={disabled}
            placeholder={placeholder}
            aria-label={ariaLabel || placeholder}
            aria-invalid={error ? true : undefined}
            onChange={(event) => patch({ text: event.target.value })}
            onKeyDown={handleKeyDown}
            className="block max-h-40 min-h-11 w-full resize-none overflow-y-auto bg-transparent px-0.5 py-1 text-sm leading-6 text-(--fg) outline-none placeholder:text-(--muted-foreground-3) disabled:cursor-not-allowed"
          />
        </label>
        {draft.context.length ? (
          <div className="flex flex-wrap gap-1 pt-1">
            {draft.context.map((context, index) => (
              <button key={context} type="button" aria-label={`Remove ${displayContextReference(context)}`} disabled={disabled} onClick={() => patch({ context: draft.context.filter((_, itemIndex) => itemIndex !== index) })} className="inline-flex h-7 max-w-full items-center gap-1 rounded-md bg-(--surface-subtle) px-2 text-xs text-(--fg)">
                <span className="truncate">{displayContextReference(context)}</span>
                <X className="size-3" aria-hidden />
              </button>
            ))}
          </div>
        ) : null}
        <div className="flex flex-nowrap items-center gap-1 pt-1">
          {fields ? (
            <>
              <ComposerContext draft={draft} workspaceId={workspaceId} disabled={disabled} patch={patch} />
              <ComposerAssignee draft={draft} owners={owners} disabled={disabled} patch={patch} />
              <ComposerSchedule draft={draft} disabled={disabled} patch={patch} />
              <ComposerDependencies draft={draft} tasks={fields.tasks} disabled={disabled} patch={patch} />
              <ComposerSettings draft={draft} reviewers={reviewers} disabled={disabled} patch={patch} />
            </>
          ) : null}
          <span className="min-w-0 flex-1" />
          {draft.owner.startsWith("agent:") && draft.dependsOn.length ? <span className="hidden text-[11px] text-(--muted-foreground-2) sm:inline">Waiting on dependencies</span> : null}
          <button
            type="submit"
            disabled={disabled || !draft.text.trim()}
            aria-label="Add task"
            className="grid size-11 shrink-0 place-items-center rounded-full bg-(--primary) text-(--primary-text) transition hover:opacity-90 lg:size-8 touch:size-11 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-(--ring) disabled:cursor-not-allowed disabled:opacity-35"
          >
            <ArrowUp className="size-4" aria-hidden />
          </button>
        </div>
        {error ? <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</p> : null}
        {failedSubmissions.length ? (
          <div className="mt-2 grid gap-2">
            {failedSubmissions.map((submission) => {
              const title = submission.draft.text.split(/\r?\n/, 1)[0]?.trim() || "Untitled task";
              return (
                <div key={submission.id} className="flex items-center justify-between gap-3 rounded-md border border-(--border-1) bg-(--surface-subtle) px-3 py-2">
                  <p role="alert" className="min-w-0 text-xs text-red-600 dark:text-red-400">Couldn’t add “{title}”. {failureMessage}</p>
                  <button type="button" disabled={disabled || submission.retrying} aria-label={`${submission.retrying ? "Retrying" : "Retry"} ${title}`} onClick={() => void retrySubmission(submission)} className="inline-flex h-7 items-center gap-1 rounded-full bg-(--card) px-2 text-xs text-(--fg) shadow-sm disabled:opacity-50">
                    {submission.retrying ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}
                    {submission.retrying ? "Retrying…" : "Retry"}
                  </button>
                </div>
              );
            })}
          </div>
        ) : null}
      </form>
    </div>
  );
}
