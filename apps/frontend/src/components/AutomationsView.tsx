import { useCallback, useEffect, useRef, useState, type JSX } from "react";
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  PanelLeft,
  Plus,
  Search,
  Webhook,
  Zap,
} from "lucide-react";
import { useSetupStatus } from "../live-status";
import { LoadErrorState } from "./LoadErrorState";
import { useCustomAgentOptions } from "./CustomAgentsView";
import { ContextPanel, MainCard, PanelNavItem, type Scope } from "./ui/ContextPanel";

export interface AutomationRecord {
  id: string;
  prompt: string;
  repoUrl: string;
  enabled: boolean;
  runCount?: number;
  lastTriggeredAt?: number;
  lastSkip?: { at: number; reason: string };
  triggers: { kind: string; cron?: string; timezone?: string }[];
  customAgentId?: string;
  nextRunAt?: number | null;
  occurrences?: {
    id: string;
    scheduledAt: number;
    status: string;
    outcome: string;
    updatedAt: number;
  }[];
}

const OCCURRENCE_LABELS: Record<string, string> = {
  "approval-pending": "Approval pending",
  "queue-outcome-unknown": "Queue outcome unknown",
  "not-queued": "Not queued",
  approved: "Approved",
  rejected: "Rejected",
  running: "Running",
  completed: "Completed",
  error: "Error",
  aborted: "Aborted",
  cancelled: "Cancelled",
  expired: "Expired",
  unknown: "Unknown",
};

function formatAutomationTime(ms: number): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(ms));
}

export const RECIPES = [
  {
    id: "pr-review",
    name: "Review opened pull requests",
    cadence: "GitHub event",
    description: "Check pull requests for bugs, regressions, and missing tests.",
    prompt:
      "Review the latest opened pull request in this repository. Check for correctness bugs, missing tests, and regressions. Fix any blocking issues you find and open a PR with the fixes.",
    triggers: [{ kind: "github", events: ["pull_request:opened"] }],
  },
  {
    id: "nightly-lint",
    name: "Nightly lint fixes",
    cadence: "0 3 * * *",
    description: "Fix lint violations each night and open a pull request.",
    prompt:
      "Run the repository's linter. Fix every violation it reports — formatting, unused imports, dead code. Open a PR with the clean tree.",
    triggers: [{ kind: "schedule", cron: "0 3 * * *" }],
  },
  {
    id: "weekly-deps",
    name: "Weekly dependency and secret scan",
    cadence: "0 9 * * 1",
    description: "Check for vulnerable dependencies and committed secrets.",
    prompt:
      "Audit dependencies for known vulnerabilities and committed secrets. Apply safe patch/minor bumps and remove any leaked credentials. Open a PR with the results.",
    triggers: [{ kind: "schedule", cron: "0 9 * * 1" }],
  },
  {
    id: "docs-sync",
    name: "Update documentation",
    cadence: "0 4 * * 6",
    description: "Update documentation to reflect the week's code changes.",
    prompt:
      "Compare the docs (README, JSDoc, API references) against the code changed in the last week. Update stale sections and open a PR.",
    triggers: [{ kind: "schedule", cron: "0 4 * * 6" }],
  },
  {
    id: "oncall-triage",
    name: "Slack incident triage",
    cadence: "Slack event",
    description: "Investigate incident reports from Slack, grouped by burst.",
    prompt:
      "An incident was reported in Slack. Investigate the repository for the likely cause, write a fix or mitigation, and open a PR. Include a root-cause note in the PR description.",
    triggers: [{ kind: "slack", textContains: ["incident", "error", "down"], burstWindowSeconds: 60 }],
  },
  {
    id: "manual-audit",
    name: "Repository audit",
    cadence: "Manual",
    description: "Queue an audit for approval when you need one.",
    prompt:
      "Audit this repository end to end: dead code, missing error handling, unsafe patterns, and inconsistent interfaces. Open a PR with the highest-impact fixes.",
    triggers: [{ kind: "manual" }],
  },
];

const STARTER_CHIPS = [
  { label: "Review pull requests", recipeId: "pr-review" },
  { label: "Nightly lint fixes", recipeId: "nightly-lint" },
  { label: "Dependency scan", recipeId: "weekly-deps" },
  { label: "Update documentation", recipeId: "docs-sync" },
];

const TRIGGER_STEPS = [
  ["Receive", "Validate the source and match the configured event."],
  ["Queue", "Create the proposed task with its repository and input."],
  ["Review", "A human approves before execution. Receiving a webhook is not approval."],
] as const;

/** Receive → Queue → Review steps plus per-source credential status from /api/setup/status. */
function TriggerFlow(): JSX.Element {
  const { state } = useSetupStatus();
  const setup = state.kind === "data" ? state.data : null;
  const sources = [
    { name: "GitHub webhooks", configured: setup?.github?.webhookSecret === true },
    { name: "Slack", configured: setup?.slack?.signingSecret === true && setup.slack.botToken === true },
  ];
  return (
    <div className="space-y-3 rounded-xl border border-[#e4e4e7] bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900/40">
      <ol aria-label="From event to reviewed work" className="grid gap-3 sm:grid-cols-3">
        {TRIGGER_STEPS.map(([label, detail], index) => (
          <li key={label} className="text-xs">
            <span className="font-semibold text-[#0a0a0a] dark:text-zinc-100">{index + 1}. {label}</span>
            <p className="mt-0.5 text-[#71717a] dark:text-zinc-400">{detail}</p>
          </li>
        ))}
      </ol>
      <ul aria-label="Trigger setup status" className="flex flex-wrap gap-2 text-xs">
        {sources.map(({ name, configured }) => (
          <li key={name} className="rounded-full border border-[#e4e4e7] px-2.5 py-0.5 text-[#71717a] dark:border-zinc-800 dark:text-zinc-400">
            {name}: {state.kind === "loading" ? "Checking…" : state.kind === "error" ? "Status unavailable" : configured ? "Configured" : "Not configured"}
          </li>
        ))}
      </ul>
      <p className="text-xs text-[#71717a] dark:text-zinc-400">
        Status shows whether the deployment has the credentials set. It does not prove events are arriving.
      </p>
    </div>
  );
}

export interface AutomationsPanelProps {
  scope: Scope;
  onScopeChange: (scope: Scope) => void;
  active: string;
  onSelect: (id: string) => void;
  automations?: AutomationRecord[];
  onNewAutomation?: () => void;
  className?: string;
}

/**
 * Secondary panel for Automations.
 */
export function AutomationsPanel({
  scope,
  onScopeChange,
  active,
  onSelect,
  automations = [],
  onNewAutomation,
  className = "",
}: AutomationsPanelProps): JSX.Element {
  return (
    <ContextPanel
      title="Automations"
      scope={scope}
      onScopeChange={onScopeChange}
      className={className}
      actions={
        onNewAutomation ? (
          <button
            type="button"
            onClick={onNewAutomation}
            aria-label="New automation"
            className="flex size-7 items-center justify-center rounded-md text-[#71717a] hover:bg-[#f4f4f5] hover:text-[#0a0a0a] transition-colors dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
          >
            <Plus className="size-4" aria-hidden="true" />
          </button>
        ) : undefined
      }
    >
      <nav aria-label="Automations navigation" className="flex flex-col gap-0.5 pt-1">
        <PanelNavItem
          icon={Zap}
          label="All automations"
          active={active === "automations" || active === "all"}
          onClick={() => onSelect("automations")}
          trailing={
            automations.length > 0 ? (
              <span className="text-[11px] text-[#71717a] dark:text-zinc-400 font-mono">
                {automations.length}
              </span>
            ) : null
          }
        />
        <PanelNavItem
          icon={BookOpen}
          label="Recipes"
          active={active === "recipes"}
          onClick={() => onSelect("recipes")}
        />
        <PanelNavItem
          icon={Webhook}
          label="Triggers"
          active={active === "triggers"}
          onClick={() => onSelect("triggers")}
        />

        {automations.length > 0 ? (
          <div className="mt-3 border-t border-[#e4e4e7] pt-2 dark:border-zinc-800">
            <p className="px-2.5 py-1 text-[11px] font-medium uppercase tracking-wider text-[#71717a] dark:text-zinc-400">
              Deployed
            </p>
            <div className="flex flex-col gap-0.5">
              {automations.map((a) => (
                <PanelNavItem
                  key={a.id}
                  icon={Zap}
                  label={RECIPES.find((r) => r.id === a.id)?.name ?? a.id}
                  active={active === a.id}
                  onClick={() => onSelect(a.id)}
                  trailing={
                    <span
                      className={`size-1.5 rounded-full ${
                        a.enabled ? "bg-emerald-500" : "bg-zinc-400 dark:bg-zinc-600"
                      }`}
                    />
                  }
                />
              ))}
            </div>
          </div>
        ) : null}
      </nav>
    </ContextPanel>
  );
}

export interface AutomationsViewProps {
  initialDraft?: { prompt: string; repoUrl: string } | null;
  onDraftSaved?: () => void;
  scope?: Scope;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  selectedAutomationId?: string | null;
  onSelectAutomation?: (id: string) => void;
  /** Reports the loaded list so the context panel can show the same automations. */
  onAutomationsChange?: (automations: AutomationRecord[]) => void;
  className?: string;
}

export function AutomationsView({
  initialDraft,
  onDraftSaved,
  scope = "personal",
  sidebarCollapsed = false,
  onToggleSidebar,
  selectedAutomationId = null,
  onSelectAutomation,
  onAutomationsChange,
  className = "",
}: AutomationsViewProps): JSX.Element {
  const [draftPrompt, setDraftPrompt] = useState(initialDraft?.prompt ?? "");
  const [draftRepo, setDraftRepo] = useState(initialDraft?.repoUrl ?? "");
  const [draftId, setDraftId] = useState("");
  const [draftCron, setDraftCron] = useState("");
  const [draftVisible, setDraftVisible] = useState(Boolean(initialDraft));
  useEffect(() => {
    if (!initialDraft) return;
    setDraftPrompt(initialDraft.prompt);
    setDraftRepo(initialDraft.repoUrl);
    setDraftVisible(true);
  }, [initialDraft]);
  const [copiedEndpoint, setCopiedEndpoint] = useState<string | null>(null);
  const [automations, setAutomations] = useState<AutomationRecord[] | null>(null);
  useEffect(() => {
    if (automations) onAutomationsChange?.(automations);
  }, [automations, onAutomationsChange]);
  const [repoUrl, setRepoUrl] = useState("");
  const [customAgentId, setCustomAgentId] = useState("");
  const { agents: customAgents } = useCustomAgentOptions();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editingScheduleId, setEditingScheduleId] = useState<string | null>(null);
  const [editCron, setEditCron] = useState("");
  const [editTimezone, setEditTimezone] = useState("UTC");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<"automations" | "recipes" | "triggers">("automations");
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const revealedRef = useRef<string | null>(null);
  useEffect(() => {
    if (selectedAutomationId === "automations" || selectedAutomationId === "recipes" || selectedAutomationId === "triggers") {
      setTab(selectedAutomationId);
      return;
    }
    const selected = automations?.find((a) => a.id === selectedAutomationId);
    if (!selected || revealedRef.current === selected.id) return;
    revealedRef.current = selected.id;
    setTab("automations");
    setQuery("");
    setCollapsed((current) => ({ ...current, [selected.enabled ? "enabled" : "disabled"]: false }));
    window.requestAnimationFrame(() =>
      document.getElementById(`automation-row-${selected.id}`)?.scrollIntoView?.({ block: "nearest" }),
    );
  }, [selectedAutomationId, automations]);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const copyTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    },
    [],
  );

  const copyToClipboard = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(null);
      setCopiedEndpoint(label);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedEndpoint(null), 2000);
    } catch {
      setCopiedEndpoint(null);
      setNotice("Could not copy the endpoint. Select and copy it instead.");
    }
  };

  const refresh = useCallback(() => {
    setLoadError(null);
    fetch("/api/automations")
      .then(async (r) => {
        if (!r.ok) throw new Error(`Automations could not be loaded (${r.status}).`);
        return (await r.json()) as { automations?: AutomationRecord[] };
      })
      .then((body) => setAutomations(body.automations ?? []))
      .catch((error: unknown) => {
        setLoadError(error instanceof Error ? error.message : "Automations could not be loaded.");
      });
  }, []);
  useEffect(refresh, [refresh]);

  const saveDraft = async () => {
    setBusyId("suggestion-draft");
    setNotice(null);
    try {
      const response = await fetch("/api/automations", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: draftId.trim(), prompt: draftPrompt.trim(), repoUrl: draftRepo.trim(), enabled: false, triggers: [{ kind: "schedule", cron: draftCron.trim() }] }),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) { setNotice(body.error ?? "Could not save automation."); return; }
      setDraftVisible(false);
      onDraftSaved?.();
      setNotice("Automation saved disabled. Enable it when you are ready; each run requires approval.");
      refresh();
    } catch { setNotice("Could not save automation. Please try again."); }
    finally { setBusyId(null); }
  };

  const deployRecipe = async (recipe: (typeof RECIPES)[number]) => {
    if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+/.test(repoUrl.trim())) {
      setNotice("Enter a GitHub repository URL first.");
      return;
    }
    setBusyId(recipe.id);
    setNotice(null);
    try {
      const response = await fetch("/api/automations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: recipe.id,
          prompt: recipe.prompt,
          repoUrl: repoUrl.trim(),
          triggers: recipe.triggers,
          enabled: true,
          ...(customAgentId ? { customAgentId } : {}),
        }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) setNotice(body.error ?? `Could not create automation (${response.status}).`);
      else {
        setNotice(`Created "${recipe.name}".`);
        setReviewId(null);
        refresh();
      }
    } catch {
      setNotice("Could not create automation: the backend could not be reached.");
    } finally {
      setBusyId(null);
    }
  };

  const triggerNow = async (id: string) => {
    setBusyId(`run-${id}`);
    setNotice(null);
    try {
      const response = await fetch(`/api/automations/${encodeURIComponent(id)}/run`, {
        method: "POST",
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        fired?: number;
        skipped?: number;
      };
      if (!response.ok) setNotice(body.error ?? `Could not queue run (${response.status}).`);
      else {
        setNotice(
          body.fired ? `Approval queued for "${id}".` : `Skipped "${id}". Check its last skip reason.`,
        );
        refresh();
      }
    } catch {
      setNotice("Could not queue run: the backend could not be reached.");
    } finally {
      setBusyId(null);
    }
  };

  const setAutomationEnabled = async (id: string, enabled: boolean) => {
    setBusyId(`toggle-${id}`);
    setNotice(null);
    try {
      const response = await fetch(`/api/automations/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) setNotice(body.error ?? `Could not update automation (${response.status}).`);
      else refresh();
    } catch {
      setNotice("Could not update automation: the backend could not be reached.");
    } finally {
      setBusyId(null);
    }
  };

  const startScheduleEdit = (automation: AutomationRecord) => {
    const schedule = automation.triggers.find((trigger) => trigger.kind === "schedule");
    setEditingScheduleId(automation.id);
    setEditCron(schedule?.cron ?? "");
    setEditTimezone(schedule?.timezone ?? "UTC");
    setNotice(null);
  };

  const saveSchedule = async (id: string) => {
    setBusyId(`schedule-${id}`);
    setNotice(null);
    try {
      const response = await fetch(`/api/automations/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          schedule: { cron: editCron.trim(), timezone: editTimezone.trim() || "UTC" },
        }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setNotice(body.error ?? `Could not update schedule (${response.status}).`);
        return;
      }
      setEditingScheduleId(null);
      setNotice(`Schedule updated for "${id}". Future runs still require approval.`);
      refresh();
    } catch {
      setNotice("Could not update schedule: the backend could not be reached.");
    } finally {
      setBusyId(null);
    }
  };

  const matches = (value: string) => value.toLowerCase().includes(query.trim().toLowerCase());
  const filtered =
    automations?.filter((a) =>
      matches(`${a.id} ${a.repoUrl} ${a.prompt} ${a.triggers.map((t) => t.kind).join(" ")}`),
    ) ?? [];
  const recipes = RECIPES.filter((recipe) =>
    matches(`${recipe.name} ${recipe.description} ${recipe.cadence}`),
  );

  const scopeLabel = scope === "workspace" ? "Workspace" : "Personal";
  const reviewing = RECIPES.find((recipe) => recipe.id === reviewId);
  const tabLabel = tab === "automations" ? "All" : tab === "recipes" ? "Recipes" : "Triggers";

  return (
    <MainCard className={className}>
      {/* 48px Header */}
      <header className="flex min-h-[48px] shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-[#e4e4e7] px-4 py-0.5 select-none dark:border-zinc-800">
        <div className="flex items-center gap-2.5 min-w-0">
          {onToggleSidebar ? (
            <button
              type="button"
              onClick={onToggleSidebar}
              aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!sidebarCollapsed}
              className="flex size-7 items-center justify-center rounded-md text-[#71717a] hover:bg-[#f4f4f5] hover:text-[#0a0a0a] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)] dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 min-h-11"
            >
              <PanelLeft className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}

          <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 min-w-0">
            <ol className="flex items-center gap-1.5 min-w-0">
              <li className="flex items-center gap-1.5 min-w-0">
                <span className="text-[14px] text-[#71717a] dark:text-zinc-400 truncate">{scopeLabel}</span>
              </li>
              <li className="flex items-center gap-1.5 min-w-0">
                <ChevronRight className="size-3.5 text-[#71717a] dark:text-zinc-500 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                <span className="text-[14px] text-[#71717a] dark:text-zinc-400 truncate">Automations</span>
              </li>
              <li className="flex items-center gap-1.5 min-w-0">
                <ChevronRight className="size-3.5 text-[#71717a] dark:text-zinc-500 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                <h1 className="text-[14px] font-medium text-[#0a0a0a] dark:text-zinc-100 truncate" aria-current="page">
                  {tabLabel}
                </h1>
              </li>
            </ol>
            {automations && automations.length > 0 ? (
              <span className="ml-2 rounded-full bg-[#f4f4f5] dark:bg-zinc-800 px-2 py-0.5 text-xs text-[#71717a] dark:text-zinc-400 tabular-nums">
                {automations.length}
              </span>
            ) : null}
          </nav>
        </div>

        <div className="ml-auto flex flex-wrap items-center justify-between gap-2 max-sm:w-full sm:justify-end">
          <label className="relative flex w-full items-center sm:w-48">
            <Search className="absolute left-2.5 size-3.5 text-[#71717a] dark:text-zinc-400 pointer-events-none" />
            <input
              type="text"
                            aria-label="Search automations"
              placeholder="Search automations…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="h-8 w-full rounded-lg border border-[#e4e4e7] bg-white pl-8 pr-2.5 text-xs text-[#0a0a0a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 min-h-11"
            />
          </label>

          <div
            className="flex items-center gap-0.5 rounded-lg bg-[#f4f4f5] p-0.5 dark:bg-zinc-800"
            role="group"
            aria-label="Automation views"
          >
            {(["automations", "recipes", "triggers"] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={tab === value}
                onClick={() => { setTab(value); onSelectAutomation?.(value); }}
                className={
                  "rounded px-2.5 py-1 text-xs capitalize transition-colors  min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]" +
                  (tab === value
                    ? "bg-white font-medium text-[#0a0a0a] shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:bg-zinc-900 dark:text-zinc-100"
                    : "text-[#71717a] hover:text-[#0a0a0a] dark:text-zinc-400 dark:hover:text-zinc-200")
                }
              >
                {value === "automations" ? "All" : value === "recipes" ? "Recipes" : "Triggers"}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              setQuery("");
              setTab("recipes");
            }}
            className="flex h-8 items-center gap-1.5 rounded-lg border border-[#e4e4e7] bg-white px-2.5 text-[13px] font-medium text-[#0a0a0a] transition-colors hover:bg-[#f4f4f5] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800 min-h-11"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            New automation
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-4 lg:p-6 min-h-0 text-[#0a0a0a] dark:text-zinc-100">
        <div className="mx-auto flex max-w-5xl flex-col gap-6">
          {notice ? (
            <p
              role="status"
              className="rounded-xl border border-[#e4e4e7] bg-[#f4f4f5] dark:border-zinc-800 dark:bg-zinc-900 px-4 py-3 text-sm text-[#0a0a0a] dark:text-zinc-100"
            >
              {notice}
            </p>
          ) : null}

          {draftVisible ? (
            <form aria-label="Suggested automation" className="space-y-3 border border-[var(--border-1)] p-4" onSubmit={(event) => { event.preventDefault(); void saveDraft(); }}>
              <h2 className="text-lg">Make this task a routine</h2>
              <label className="block">Automation name<input className="block w-full" required pattern="[a-zA-Z0-9_-]+" value={draftId} onChange={(event) => setDraftId(event.target.value)} /></label>
              <label className="block">Routine prompt<textarea className="block w-full" required value={draftPrompt} onChange={(event) => setDraftPrompt(event.target.value)} /></label>
              <label className="block">Routine repository URL<input className="block w-full" required value={draftRepo} onChange={(event) => setDraftRepo(event.target.value)} /></label>
              <label className="block">Schedule (cron, UTC)<input className="block w-full" required placeholder="Minute hour day month weekday" value={draftCron} onChange={(event) => setDraftCron(event.target.value)} /></label>
              <p className="text-xs">Saved disabled. Every run requires approval.</p>
              <button type="submit" disabled={busyId === "suggestion-draft"}>Save disabled automation</button>
              <button type="button" onClick={() => setDraftVisible(false)}>Cancel</button>
            </form>
          ) : null}
          {tab === "automations" ? (
            <section aria-label="Deployed automations" className="space-y-6">
              {/* Header Hero Area */}
              <div className="rounded-xl border border-[#e4e4e7] bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900/40 text-center">
                <h2 className="font-serif text-2xl font-normal text-[#0a0a0a] dark:text-zinc-100">
                  What are we automating today?
                </h2>
                <p className="mt-1.5 text-xs text-[#71717a] dark:text-zinc-400 max-w-md mx-auto">
                  Queue recurring tasks from a schedule, GitHub webhook, or Slack alert. All runs require your approval.
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  {STARTER_CHIPS.map((chip) => (
                    <button
                      key={chip.recipeId}
                      type="button"
                      onClick={() => {
                        const rec = RECIPES.find((r) => r.id === chip.recipeId);
                        if (rec) setQuery(rec.name);
                        setTab("recipes");
                      }}
                      className="rounded-full border border-[#e4e4e7] bg-white px-3 py-1 text-xs font-medium text-[#71717a] hover:border-zinc-400 hover:text-[#0a0a0a] transition-colors dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-100 min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-semibold text-[#0a0a0a] dark:text-zinc-100">
                  Your automations
                </h3>
                <button
                  type="button"
                  onClick={refresh}
                  className="h-8 rounded-lg border border-[#e4e4e7] bg-white px-2.5 text-xs font-medium text-[#0a0a0a] hover:bg-[#f4f4f5] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800 min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                >
                  Refresh
                </button>
              </div>

              {loadError !== null ? (
                <LoadErrorState message={loadError} onRetry={refresh} />
              ) : automations === null ? (
                <p role="status" className="py-12 text-center text-sm text-[#71717a] dark:text-zinc-400">
                  Loading automations…
                </p>
              ) : filtered.length === 0 ? (
                <div className="flex flex-col items-center gap-2 py-16 text-center text-[#71717a] dark:text-zinc-400 rounded-xl border border-dashed border-[#e4e4e7] dark:border-zinc-800 bg-white dark:bg-zinc-900/20">
                  <Zap aria-hidden="true" className="size-6 text-[#71717a] dark:text-zinc-400" />
                  <p className="text-sm">
                    {query.trim()
                      ? "No automations match your search."
                      : "No automations yet. Start with a recipe."}
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {[true, false].map((enabled) => {
                    const group = filtered.filter((a) => a.enabled === enabled);
                    const key = enabled ? "enabled" : "disabled";
                    if (!group.length) return null;

                    return (
                      <div
                        key={key}
                        className="rounded-xl border border-[#e4e4e7] bg-white dark:border-zinc-800 dark:bg-zinc-900/40 overflow-hidden"
                      >
                        <button
                          type="button"
                          aria-expanded={!collapsed[key]}
                          aria-controls={`automation-group-${key}`}
                          onClick={() =>
                            setCollapsed((current) => ({ ...current, [key]: !current[key] }))
                          }
                          className="flex min-h-11 w-full items-center justify-between px-4 text-left text-xs font-semibold text-[#0a0a0a] dark:text-zinc-100 hover:bg-[#f4f4f5] dark:hover:bg-zinc-800/50 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                        >
                          <div className="flex items-center gap-2">
                            {collapsed[key] ? (
                              <ChevronRight aria-hidden="true" className="size-3.5 text-[#71717a]" />
                            ) : (
                              <ChevronDown aria-hidden="true" className="size-3.5 text-[#71717a]" />
                            )}
                            <span>{enabled ? "Enabled" : "Disabled"}</span>
                            <span className="rounded-full bg-[#f4f4f5] dark:bg-zinc-800 px-2 py-0.5 text-[11px] text-[#71717a] dark:text-zinc-400 font-mono">
                              {group.length}
                            </span>
                          </div>
                        </button>

                        <div id={`automation-group-${key}`} hidden={collapsed[key]}>
                          <div className="divide-y divide-[#e4e4e7] border-t border-[#e4e4e7] dark:divide-zinc-800 dark:border-zinc-800">
                            {group.map((a) => {
                              const schedules = a.triggers.filter((trigger) => trigger.kind === "schedule");
                              const schedule = schedules.length === 1 ? schedules[0] : undefined;
                              const latestOccurrence = a.occurrences?.at(-1);
                              return (
                              <div
                                key={a.id}
                                id={`automation-row-${a.id}`}
                                className="flex flex-wrap items-center gap-3 py-3 px-4 hover:bg-[#f4f4f5] dark:hover:bg-zinc-800/40 transition-colors"
                              >
                                <div className="flex min-w-0 flex-[1_1_16rem] items-start gap-3">
                                  <Zap aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[#71717a] dark:text-zinc-400" />
                                  <div className="min-w-0 [overflow-wrap:anywhere]">
                                    <p className="text-sm font-medium text-[#0a0a0a] dark:text-zinc-100">
                                      {RECIPES.find((recipe) => recipe.id === a.id)?.name ?? a.id}
                                    </p>
                                    <p className="text-xs text-[#71717a] dark:text-zinc-400">
                                      {a.repoUrl}
                                      {a.customAgentId ? ` · Employee: ${a.customAgentId}` : ""}
                                      {schedule?.cron ? ` · ${schedule.cron} (${schedule.timezone ?? "UTC"})` : ""}
                                      {a.lastSkip ? ` · Last skip: ${a.lastSkip.reason}` : ""}
                                    </p>
                                    {(schedule && typeof a.nextRunAt === "number") || latestOccurrence ? (
                                      <p className="mt-0.5 text-xs text-[#71717a] dark:text-zinc-400">
                                        {schedule && typeof a.nextRunAt === "number" ? `Next run: ${formatAutomationTime(a.nextRunAt)}` : ""}
                                        {schedule && typeof a.nextRunAt === "number" && latestOccurrence ? " · " : ""}
                                        {latestOccurrence ? `Latest: ${OCCURRENCE_LABELS[latestOccurrence.outcome] ?? latestOccurrence.outcome}` : ""}
                                      </p>
                                    ) : null}
                                  </div>
                                </div>
                                <span className="text-xs text-[#71717a] dark:text-zinc-400">
                                  {a.triggers.map((t) => t.kind).join(" + ")} · {a.runCount ?? 0} runs
                                </span>
                                <button
                                  type="button"
                                  aria-label={`${a.enabled ? "Disable" : "Enable"} ${a.id}`}
                                  disabled={busyId !== null}
                                  onClick={() => void setAutomationEnabled(a.id, !a.enabled)}
                                  className="h-8 rounded-lg border border-[#e4e4e7] bg-white px-2.5 text-xs font-medium text-[#0a0a0a] hover:bg-[#f4f4f5] disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800 min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                                >
                                  {busyId === `toggle-${a.id}`
                                    ? "Updating…"
                                    : a.enabled
                                    ? "Disable"
                                    : "Enable"}
                                </button>
                                {a.triggers.some((t) => t.kind === "manual") ? (
                                  <button
                                    type="button"
                                    disabled={busyId !== null}
                                    onClick={() => void triggerNow(a.id)}
                                    className="h-8 rounded-lg border border-[#e4e4e7] bg-white px-2.5 text-xs font-medium text-[#0a0a0a] hover:bg-[#f4f4f5] disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800 min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                                  >
                                    {busyId === `run-${a.id}` ? "Queuing…" : "Run now"}
                                  </button>
                                ) : null}
                                {schedule ? (
                                  <button
                                    type="button"
                                    aria-label={`Edit schedule for ${a.id}`}
                                    aria-expanded={editingScheduleId === a.id}
                                    aria-controls={`schedule-editor-${a.id}`}
                                    disabled={busyId !== null}
                                    onClick={() => editingScheduleId === a.id ? setEditingScheduleId(null) : startScheduleEdit(a)}
                                    className="h-8 rounded-lg border border-[#e4e4e7] bg-white px-2.5 text-xs font-medium text-[#0a0a0a] hover:bg-[#f4f4f5] disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800 min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                                  >
                                    Edit schedule
                                  </button>
                                ) : null}
                                {editingScheduleId === a.id ? (
                                  <form
                                    id={`schedule-editor-${a.id}`}
                                    aria-label={`Edit schedule for ${a.id}`}
                                    className="flex w-full flex-wrap items-end gap-2 rounded-lg border border-[#e4e4e7] bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900"
                                    onSubmit={(event) => { event.preventDefault(); void saveSchedule(a.id); }}
                                  >
                                    <label className="min-w-48 flex-1 text-xs font-medium text-[#0a0a0a] dark:text-zinc-100">
                                      Schedule (cron)
                                      <input
                                        required
                                        value={editCron}
                                        onChange={(event) => setEditCron(event.target.value)}
                                        placeholder="0 9 * * 1-5"
                                        className="mt-1 h-8 min-h-11 w-full rounded-lg border border-[#e4e4e7] bg-white px-2.5 text-xs text-[#0a0a0a] dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
                                      />
                                    </label>
                                    <label className="min-w-44 flex-1 text-xs font-medium text-[#0a0a0a] dark:text-zinc-100">
                                      Time zone (IANA)
                                      <input
                                        required
                                        value={editTimezone}
                                        onChange={(event) => setEditTimezone(event.target.value)}
                                        placeholder="America/New_York"
                                        className="mt-1 h-8 min-h-11 w-full rounded-lg border border-[#e4e4e7] bg-white px-2.5 text-xs text-[#0a0a0a] dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
                                      />
                                    </label>
                                    <p className="w-full text-xs text-[#71717a] dark:text-zinc-400">
                                      Changes apply to future scheduled occurrences only. Every run still requires approval.
                                    </p>
                                    <div className="flex gap-2">
                                      <button
                                        type="submit"
                                        disabled={busyId !== null}
                                        className="h-8 rounded-lg bg-[#0a0a0a] px-3 text-xs font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 min-h-11"
                                      >
                                        {busyId === `schedule-${a.id}` ? "Saving…" : "Save schedule"}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busyId !== null}
                                        onClick={() => setEditingScheduleId(null)}
                                        className="h-8 rounded-lg border border-[#e4e4e7] bg-white px-3 text-xs font-medium text-[#0a0a0a] disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 min-h-11"
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  </form>
                                ) : null}
                              </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          ) : tab === "recipes" ? (
            <section aria-label="Automation recipes" className="space-y-6">
              <div className="rounded-xl border border-[#e4e4e7] bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900/40">
                <h3 className="text-base font-semibold text-[#0a0a0a] dark:text-zinc-100">
                  Start with a recipe
                </h3>
                <p className="mt-1 text-xs text-[#71717a] dark:text-zinc-400">
                  Choose a repository and an optional employee to handle the workload.
                </p>

                <div className="mt-4 flex flex-wrap gap-3">
                  <input
                    type="url"
                                        aria-label="Repository URL"
                    value={repoUrl}
                    onChange={(e) => setRepoUrl(e.target.value)}
                    placeholder="https://github.com/owner/repo"
                    className="h-9 min-w-0 flex-1 basis-64 rounded-lg border border-[#e4e4e7] bg-white px-3 text-xs text-[#0a0a0a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 min-h-11"
                  />
                  <select
                    aria-label="Employee for new automations"
                    value={customAgentId}
                    onChange={(e) => setCustomAgentId(e.target.value)}
                    className="h-9 rounded-lg border border-[#e4e4e7] bg-white px-3 text-xs text-[#0a0a0a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 max-w-full min-h-11"
                  >
                    <option value="">No employee</option>
                    {customAgents.map((agent) => (
                      <option key={agent.id} value={agent.id}>
                        {agent.config.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {reviewing ? (
                <section
                  aria-label="Review recipe"
                  className="space-y-3 rounded-xl border border-[#e4e4e7] bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900/40"
                >
                  <h3 className="text-base font-semibold text-[#0a0a0a] dark:text-zinc-100">
                    Review “{reviewing.name}”
                  </h3>
                  <p className="text-xs text-[#71717a] dark:text-zinc-400">Trigger: {reviewing.cadence}</p>
                  <p className="text-xs text-[#71717a] dark:text-zinc-400">
                    Repository: {repoUrl.trim() || "Not set"} · Employee: {customAgents.find((agent) => agent.id === customAgentId)?.config.name ?? "No employee"}
                  </p>
                  <pre className="whitespace-pre-wrap rounded-lg border border-[#e4e4e7] bg-[#fafafa] p-3 text-xs text-[#0a0a0a] dark:border-zinc-800 dark:bg-zinc-800/60 dark:text-zinc-100">
                    {reviewing.prompt}
                  </pre>
                  <p className="text-xs text-[#71717a] dark:text-zinc-400">
                    Runs wait for your approval before execution. Creating the automation does not approve any run.
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => void deployRecipe(reviewing)}
                      className="h-8 rounded-lg bg-[#0a0a0a] px-3 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
                    >
                      {busyId === reviewing.id ? "Creating…" : "Confirm and create"}
                    </button>
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => setReviewId(null)}
                      className="h-8 rounded-lg border border-[#e4e4e7] bg-white px-3 text-xs font-medium text-[#0a0a0a] hover:bg-[#f4f4f5] disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
                    >
                      Cancel
                    </button>
                  </div>
                </section>
              ) : null}

              {loadError ? <LoadErrorState message={loadError} onRetry={refresh} /> : null}

              <div className="rounded-xl border border-[#e4e4e7] bg-white dark:border-zinc-800 dark:bg-zinc-900/40 overflow-hidden divide-y divide-[#e4e4e7] dark:divide-zinc-800">
                {recipes.map((recipe) => {
                  const deployed = automations?.some((a) => a.id === recipe.id) ?? false;
                  return (
                    <div
                      key={recipe.id}
                      className="flex flex-wrap sm:flex-nowrap items-center gap-3 p-4 hover:bg-[#f4f4f5] dark:hover:bg-zinc-800/40 transition-colors"
                    >
                      <Zap aria-hidden="true" className="size-4 shrink-0 text-[#71717a]" />
                      <div className="flex-1 min-w-0">
                        <h4 className="text-sm font-medium text-[#0a0a0a] dark:text-zinc-100">
                          {recipe.name}
                        </h4>
                        <p className="mt-0.5 text-xs text-[#71717a] dark:text-zinc-400">
                          {recipe.description}
                        </p>
                      </div>
                      <span className="text-xs text-[#71717a] dark:text-zinc-400 whitespace-nowrap">
                        {recipe.cadence}
                      </span>
                      <button
                        type="button"
                        disabled={
                          busyId !== null || deployed || automations === null || loadError !== null
                        }
                        onClick={() => setReviewId(recipe.id)}
                        className="h-8 rounded-lg border border-[#e4e4e7] bg-white px-3 text-xs font-medium text-[#0a0a0a] hover:bg-[#f4f4f5] disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800 min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                      >
                        {deployed ? "Created" : "Use recipe"}
                      </button>
                    </div>
                  );
                })}
              </div>

              {recipes.length === 0 ? (
                <p className="py-10 text-center text-sm text-[#71717a] dark:text-zinc-400">
                  No recipes match your search.
                </p>
              ) : null}
            </section>
          ) : (
            <section aria-label="Inbound triggers" className="space-y-6">
              <div>
                <h3 className="text-base font-semibold text-[#0a0a0a] dark:text-zinc-100">
                  Inbound triggers
                </h3>
                <p className="mt-1 text-xs text-[#71717a] dark:text-zinc-400">
                  Connect repository webhooks and Slack messages to trigger automated runs.
                </p>
              </div>

              <TriggerFlow />

              {[
                {
                  name: "GitHub webhooks",
                  description:
                    "Receive repository events. Configure GITHUB_WEBHOOK_SECRET for HMAC-SHA256 signature verification.",
                  endpoints: [["Webhook", "/api/github/webhook"]],
                },
                {
                  name: "Slack",
                  description: "Mention @shiba or use /shiba. Review approval requests in Slack.",
                  endpoints: [
                    ["Commands", "/api/slack/command"],
                    ["Events", "/api/slack/events"],
                    ["Interactivity", "/api/slack/interact"],
                  ],
                },
              ]
                .filter((item) =>
                  matches(`${item.name} ${item.description} ${item.endpoints.flat().join(" ")}`),
                )
                .map((item) => (
                  <div
                    key={item.name}
                    className="rounded-xl border border-[#e4e4e7] bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900/40 space-y-4"
                  >
                    <div>
                      <h4 className="text-sm font-semibold text-[#0a0a0a] dark:text-zinc-100">
                        {item.name}
                      </h4>
                      <p className="text-xs leading-relaxed text-[#71717a] dark:text-zinc-400 mt-0.5">
                        {item.description}
                      </p>
                    </div>

                    <div className="divide-y divide-[#e4e4e7] border-t border-[#e4e4e7] dark:divide-zinc-800 dark:border-zinc-800 pt-2">
                      {item.endpoints.map(([label, endpoint]) => (
                        <div
                          key={endpoint}
                          className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                        >
                          <div className="min-w-0 text-xs">
                            <span className="text-[#71717a] dark:text-zinc-400 font-medium">
                              {label}
                            </span>
                            <code className="block break-all mt-0.5 font-mono text-[11px] text-[#0a0a0a] dark:text-zinc-200">
                              {endpoint}
                            </code>
                          </div>
                          <button
                            type="button"
                            aria-label={`Copy ${label?.toLowerCase()} endpoint`}
                            onClick={() => void copyToClipboard(endpoint!, endpoint!)}
                            className="h-7 rounded-md border border-[#e4e4e7] bg-white px-2.5 text-xs font-medium text-[#0a0a0a] hover:bg-[#f4f4f5] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800 min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                          >
                            {copiedEndpoint === endpoint ? "Copied" : "Copy"}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
            </section>
          )}
        </div>
      </div>
    </MainCard>
  );
}
