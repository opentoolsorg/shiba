
import {
  type JSX,
  type SyntheticEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AnthropicIcon,
  ArrowUp,
  Bot,
  Check,
  Cloud,
  Cpu,
  Eraser,
  FolderGit2,
  Home,
  Laptop,
  Lock,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { Tooltip } from "./Tooltip";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "./ui/Menu";
import { messageBoxFocusClass } from "./ui/button-classes";
import { normalizeRepositoryInput, REPOSITORY_INPUT_ERROR } from "../repository-input";
import { AgentConversationEmpty } from "./AgentExperience";
import type { SavedSkill } from "../saved";
import { HARNESS_REASONING_EFFORTS, type ComputerDisplay, type ConnectedComputer, type CustomAgentRoleTemplateId } from "@shiba/shared";
import { hasComposerInput, parseArtifactDeliverables } from "../execution-target-input";
import { describeTaskRoute } from "../supported-task-routes";
import { useDictation } from "../hooks/useDictation";
import type { ComposerDraft } from "../state/composer-draft";
import { ArtifactOutputFiles } from "./task-composer/ArtifactOutputFiles";
import { AttachFilesButton, AttachmentChips } from "./task-composer/Attachments";
import { CloudComputerOptions } from "./task-composer/CloudComputerOptions";
import { chevron, inputClass, menuCheckClass, menuIconClass, menuRowClass, pillClass, pillLabelClass, sdkRowClass, sectionLabelClass } from "./task-composer/composer-ui";
import { ConnectionOptions } from "./task-composer/ConnectionOptions";
import { DictationButton } from "./task-composer/DictationButton";
import { EffortMenu } from "./task-composer/EffortMenu";
import { EnvVarsPopover } from "./task-composer/EnvVarsPopover";
import { HARNESS_OPTIONS, LOCAL_HARNESS_OPTIONS } from "./task-composer/harness-options";
import { ModelOptions } from "./task-composer/ModelOptions";
import { modelTail, repoSlugOf } from "./task-composer/pill-labels";
import { Popover, type PopoverKind } from "./task-composer/Popover";
import { ProjectContextPicker } from "./task-composer/ProjectContextPicker";
import { SkillChips, SkillsSubmenu } from "./task-composer/Skills";
import { EmployeeOptions, HarnessOptions, RepositoryRunOptions } from "./task-composer/ThreadOptions";
import { useEnvVarEditor } from "./task-composer/useEnvVarEditor";
import { WorkTargetMenu, WorkTargetSelect } from "./task-composer/WorkTarget";

export interface TaskComposerProps {
  draft: ComposerDraft;
  onDraftChange: (patch: Partial<ComposerDraft>) => void;
  workTargetPicker?: "work" | "execution";
  showRuntimePicker?: boolean;
  showProjectPicker?: boolean;
  showEmployeePicker?: boolean;
  onRepeat?: () => void;
  blockedReason?: string | null;
  appToolsWorkIssue?: string | null;
  onOpenEmployeeTools?: () => void;
  task: string;
  computer?: boolean;
  onComputerChange?: (value: boolean) => void;
  computerDisplayOptions?: readonly ComputerDisplay[];
  attachmentsUploading?: boolean;
  onAttachFiles?: (files: File[]) => void;
  onRemoveAttachment?: (name: string) => void;
  /** Paired local computers are verified through the authenticated fleet API. */
  localRunAvailable?: boolean;
  localComputers?: ConnectedComputer[];
  targetMachineId?: string;
  onTargetMachineChange?: (machineId: string) => void;
  localComputersLoading?: boolean;
  localComputersError?: string | null;
  onRefreshLocalComputers?: () => void;
  modelSuggestions?: string[];
  connections?: { id: string; label: string; status: string; service?: string }[];
  busy: boolean;
  isSubmitting: boolean;
  clearing: boolean;
  onTaskChange: (value: string) => void;
  onSubmit: (event: SyntheticEvent) => void;
  onClear: () => void;
  /** Saved repos + run-history repos for the URL picker. */
  repoSuggestions?: string[];
  /** Your saved skills — toggle them onto the run. */
  skills?: SavedSkill[];
  onToggleSkill?: (id: string) => void;
  /** Org custom agents from /api/custom-agents */
  customAgents?: { id: string; name: string; slug: string; mascotPreset?: import("@shiba/shared").CustomAgentMascotPreset; look?: import("@shiba/shared").AgentMascotLook; emoji?: string; roleTemplateId?: CustomAgentRoleTemplateId; expectedDeliverables?: readonly string[] }[];
  projects?: { id: string; name: string; purpose: string; defaultCustomAgentId: string | null; defaultHarness: string | null }[];
  onApplyProjectDefaults?: (project: { defaultCustomAgentId: string | null; defaultHarness: string | null }) => void;
  customAgentsLoading?: boolean;
  /** "docked" = compact bar under the timeline; "hero" = centered empty-state card. */
  variant?: "docked" | "hero";
  agentName?: string;
  examplePrompts?: readonly string[];
}

const GENERAL_EXAMPLES = [
  "Draft a marketing campaign brief from the product notes",
  "Prepare a sales account brief from my supplied notes",
  "Research a market question and write a report with sources",
  "Turn customer feedback into a product and design brief",
  "Fix a small bug and add a regression test",
];

export function TaskComposer({
  draft,
  onDraftChange,
  workTargetPicker,
  showRuntimePicker,
  showProjectPicker,
  showEmployeePicker,
  onRepeat,
  blockedReason = null,
  appToolsWorkIssue = null,
  onOpenEmployeeTools,
  task,
  computer = false,
  onComputerChange,
  computerDisplayOptions = [],
  attachmentsUploading = false,
  onAttachFiles,
  onRemoveAttachment,
  localRunAvailable = false,
  localComputers = [],
  targetMachineId,
  onTargetMachineChange,
  localComputersLoading = false,
  localComputersError = null,
  onRefreshLocalComputers,
  modelSuggestions = [],
  connections = [],
  busy,
  isSubmitting,
  clearing,
  onTaskChange,
  onSubmit,
  onClear,
  repoSuggestions = [],
  skills = [],
  onToggleSkill,
  customAgents = [],
  customAgentsLoading = false,
  projects = [],
  onApplyProjectDefaults,
  variant = "docked",
  agentName,
  examplePrompts = [],
}: TaskComposerProps): JSX.Element {
  const {
    appToolsWork, repoUrl, baseBranch, publishPullRequest,
    computerDisplay, attachments, harness, runTarget, executionTargetKind, artifactWorkspaceName,
    artifactDeliverables, selectedSkillIds, customAgentId, projectContextId, envVars,
    codingModel, connectionId, reasoningEffort,
  } = draft;
  const routeDescription = describeTaskRoute({ runtime: runTarget, workType: executionTargetKind,
    harness, model: codingModel, connectionId, connections });
  const localTargetBlocked = runTarget === "local" && (
    !localRunAvailable || !targetMachineId || localComputersLoading || localComputersError !== null
  );
  const artifactPaths = parseArtifactDeliverables(artifactDeliverables);
  const artifactPathsValid = artifactPaths.success && (runTarget !== "local" || artifactPaths.data.length > 0);
  const computerTaskBlocked =
    Boolean(routeDescription.blockedReason) ||
    (executionTargetKind === "artifact-workspace" && !artifactPathsValid) ||
    localTargetBlocked || Boolean(
    customAgentId && (customAgentsLoading || !customAgents.some((agent) => agent.id === customAgentId)),
  );
  const sendDisabled = busy || isSubmitting || clearing || Boolean(blockedReason) || !hasComposerInput({ task, repoUrl, executionTargetKind, appToolsWork }) || (appToolsWork ? appToolsWorkIssue !== null : computerTaskBlocked);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const hero = variant === "hero";

  const [open, setOpen] = useState<PopoverKind>(null);
  const [mentionFilter, setMentionFilter] = useState("");
  const [mentionIndex, setMentionIndex] = useState(0);
  const [repoFilter, setRepoFilter] = useState("");
  const [repoUrlDraft, setRepoUrlDraft] = useState("");
  const [repoInputError, setRepoInputError] = useState<string | null>(null);
  const [modelFilter, setModelFilter] = useState("");
  const [modelDraft, setModelDraft] = useState("");
  const [branchDraft, setBranchDraft] = useState("");
  const envEditor = useEnvVarEditor(envVars, onDraftChange);
  const envReturnFocus = useRef("menu-button");
  const baseId = useId();
  const idFor = (name: string) => `${baseId}-${name}`;

  const { cloudVoice, listening, stopListening, toggleListening } = useDictation({ task, onTaskChange, isSubmitting });

  const toggle = useCallback(
    (kind: Exclude<PopoverKind, null>) => {
      setOpen((current) => {
        const next = current === kind ? null : kind;
        if (next !== null) {
          if (next === "mention") {
            setMentionFilter("");
            setMentionIndex(0);
          }
          if (next === "repo") {
            setRepoFilter("");
            setRepoUrlDraft(repoUrl.startsWith("https://") ? "" : repoUrl);
          }
          if (next === "model") {
            setModelFilter("");
            setModelDraft("");
          }
          if (next === "branch" || next === "config") {
            setBranchDraft(baseBranch);
          }
        }
        return next;
      });
    },
    [repoUrl, baseBranch],
  );
  const close = useCallback(() => {
    setOpen(null);
    setMentionFilter("");
  }, []);
  const menuOpenChange = (kind: "menu" | "target" | "effort") => (next: boolean) => {
    if (next) setOpen((current) => (current === kind ? current : kind));
    else setOpen((current) => (current === kind ? null : current));
  };

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 192)}px`;
  });

  const handleSubmit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (sendDisabled || attachmentsUploading) return;
    setOpen(null);
    stopListening();
    onSubmit(event);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (open === "mention") {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setMentionIndex((prev) => (filteredMentionItems.length ? (prev + 1) % filteredMentionItems.length : 0));
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setMentionIndex((prev) => (filteredMentionItems.length ? (prev - 1 + filteredMentionItems.length) % filteredMentionItems.length : 0));
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        if (filteredMentionItems[mentionIndex]) {
          acceptMention(filteredMentionItems[mentionIndex]);
        }
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(null);
        setMentionFilter("");
        return;
      }
    }

    if (event.key === "@") {
      setMentionIndex(0);
      setMentionFilter("");
      setOpen("mention");
      return;
    }

    if (event.key === "Enter") {
      if (event.shiftKey) {
        return;
      }
      event.preventDefault();
      handleSubmit(event);
    }
  };

  const harnessBase = runTarget === "local" ? LOCAL_HARNESS_OPTIONS : HARNESS_OPTIONS;
  const harnessOptions =
    harness !== "" && !harnessBase.some((h) => h.value === harness)
      ? [...harnessBase, { value: harness, label: harness, desc: harness === "claude-subscription" ? "Legacy setup-token; deployment opt-in required" : "Deployment-pinned harness; server validates availability" }]
      : harnessBase;
  const currentHarness = harnessOptions.find((h) => h.value === harness);
  const currentConnection = connections.find((c) => c.id === connectionId);
  const supportedEfforts = HARNESS_REASONING_EFFORTS[harness];
  const selectedEffort =
    reasoningEffort && supportedEfforts?.includes(reasoningEffort)
      ? reasoningEffort
      : "";

  const repoSlug = repoSlugOf(repoUrl);
  const repoFilterLower = repoFilter.trim().toLowerCase();
  const filteredRepos = repoSuggestions.filter((repo) =>
    repoFilterLower === "" ? true : repo.toLowerCase().includes(repoFilterLower),
  );
  const modelFilterLower = modelFilter.trim().toLowerCase();
  const filteredModels = modelSuggestions.filter((model) =>
    modelFilterLower === "" ? true : model.toLowerCase().includes(modelFilterLower),
  );
  const modelKnown = codingModel === "" || modelSuggestions.includes(codingModel);
  const selectedSkills = skills.filter((skill) => selectedSkillIds.includes(skill.id));
  const selectedCustomAgent = customAgents.find((agent) => agent.id === customAgentId);
  const namedEnvVars = envVars.filter((v) => v.name.trim() !== "");
  const namedEnvCount = namedEnvVars.length;

  const pickRepo = (url: string) => {
    const normalized = normalizeRepositoryInput(url);
    if (!normalized) { setRepoInputError(REPOSITORY_INPUT_ERROR); return; }
    setRepoInputError(null);
    onDraftChange({ repoUrl: normalized });
    setOpen(null);
  };
  const applyBranch = () => {
    onDraftChange({ baseBranch: branchDraft.trim() || "main" });
    setOpen(null);
  };
  const applyCustomModel = () => {
    const next = modelDraft.trim();
    if (next) onDraftChange({ codingModel: next });
    setOpen(null);
  };

  const mentionItems = useMemo(() => {
    const items: {
      id: string;
      group: "Skills" | "Agents" | "Repositories" | "Projects";
      label: string;
      sublabel: string;
      icon: JSX.Element;
      onSelect: () => void;
    }[] = [];

    if (skills && skills.length > 0) {
      for (const skill of skills) {
        items.push({
          id: `skill-${skill.id}`,
          group: "Skills",
          label: skill.name,
          sublabel: skill.description || "Saved skill",
          icon: <Sparkles className="size-3.5 text-(--text-link) shrink-0" aria-hidden="true" />,
          onSelect: () => {
            if (!selectedSkillIds.includes(skill.id)) {
              onToggleSkill?.(skill.id);
            }
          },
        });
      }
    }

    if (customAgents && customAgents.length > 0) {
      for (const agent of customAgents) {
        items.push({
          id: `agent-${agent.id}`,
          group: "Agents",
          label: agent.name,
          sublabel: agent.slug,
          icon: <Bot className="size-3.5 text-(--icon-muted) shrink-0" aria-hidden="true" />,
          onSelect: () => {
            onDraftChange({ customAgentId: agent.id });
          },
        });
      }
    }

    const repos = Array.from(new Set([...repoSuggestions, ...(repoUrl ? [repoUrl] : [])]));
    for (const repo of repos) {
      items.push({
        id: `repo-${repo}`,
        group: "Repositories",
        label: repoSlugOf(repo),
        sublabel: repo,
        icon: <FolderGit2 className="size-3.5 text-(--icon-muted) shrink-0" aria-hidden="true" />,
        onSelect: () => {
          pickRepo(repo);
        },
      });
    }

    if (projects && projects.length > 0) {
      for (const proj of projects) {
        items.push({
          id: `proj-${proj.id}`,
          group: "Projects",
          label: proj.name,
          sublabel: proj.purpose || "Project context",
          icon: <Home className="size-3.5 text-(--icon-muted) shrink-0" aria-hidden="true" />,
          onSelect: () => {
            onDraftChange({ projectContextId: proj.id });
          },
        });
      }
    }

    return items;
  }, [skills, selectedSkillIds, onToggleSkill, customAgents, repoSuggestions, repoUrl, projects, onDraftChange]);

  const filteredMentionItems = useMemo(() => {
    const q = mentionFilter.trim().toLowerCase();
    if (!q) return mentionItems;
    return mentionItems.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.sublabel.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q),
    );
  }, [mentionItems, mentionFilter]);

  const acceptMention = useCallback(
    (item: (typeof filteredMentionItems)[number]) => {
      item.onSelect();
      setOpen(null);
      setMentionFilter("");
      if (task.endsWith("@")) {
        onTaskChange(task.slice(0, -1));
      } else if (/@\w+$/.test(task)) {
        onTaskChange(task.replace(/@\w+$/, ""));
      }
      textareaRef.current?.focus();
    },
    [task, onTaskChange],
  );

  // Research and documents can use an artifact workspace; only code work needs a repository.
  const canChooseTarget = Boolean(workTargetPicker);

  const workTargetPickerControl = workTargetPicker === "work" ? (
    <WorkTargetSelect appToolsWork={appToolsWork} executionTargetKind={executionTargetKind}
      disabled={isSubmitting || busy} onDraftChange={onDraftChange} />
  ) : null;

  if (appToolsWork) return (
    <div className={hero ? "flex-1 flex items-center justify-center px-4 py-8" : "w-full"}>
      <form data-testid="task-composer" aria-label="Connected app task composer" onSubmit={handleSubmit}
        className={`w-full max-w-[640px] rounded-panel border border-(--border-1) bg-(--card) p-4 flex flex-col gap-3 ${messageBoxFocusClass}`}>
        {workTargetPickerControl}
        <p className="text-xs text-(--muted-foreground-2)">Use this employee’s granted app tools or a linked first-task brief; no repository required. Sends and coding runs still need separate approval.</p>
        <textarea ref={textareaRef} data-composer-input aria-label="Task description" value={task}
          onChange={(event) => onTaskChange(event.target.value)} onKeyDown={handleKeyDown}
          placeholder="Describe the outcome using the app resources granted to this employee"
          className="min-h-24 w-full resize-y bg-transparent text-base sm:text-sm text-(--fg)" />
        {blockedReason || appToolsWorkIssue ? <p role="status" className="text-xs text-(--warning-fg)">{blockedReason ?? appToolsWorkIssue}</p> : null}
        <div className="flex items-center justify-between gap-3">
          {onOpenEmployeeTools ? <button type="button" onClick={onOpenEmployeeTools} className="text-xs text-(--text-link)">Review app permissions</button> : <span />}
          <button type="submit" aria-label={isSubmitting ? "Sending…" : "Send task"} disabled={sendDisabled || isSubmitting || clearing}
            className="rounded-button bg-(--primary) px-3 py-2 text-xs font-semibold text-(--primary-text) disabled:opacity-40">
            {isSubmitting ? "Sending…" : "Send task"}
          </button>
        </div>
      </form>
    </div>
  );

  const connectionControls = (
    <fieldset aria-label="Execution workspace" className="flex min-w-0 flex-col gap-2 border-t border-(--border-1) pt-3">
      <div className="flex flex-wrap items-center gap-1.5">
        {workTargetPickerControl}
        {workTargetPicker === "execution" ? (
          <WorkTargetMenu id={idFor("target-button")} executionTargetKind={executionTargetKind}
            open={open === "target"} onOpenChange={menuOpenChange("target")} onDraftChange={onDraftChange} />
        ) : null}
      </div>
      <p className="text-xs text-(--muted-foreground-2)">
        {executionTargetKind === "artifact-workspace"
          ? "Outputs are saved in an artifact workspace. No repository required."
          : repoUrl.trim() ? "Repository selected for execution." : canChooseTarget
            ? "Choose a GitHub repository for code, or switch to Artifact workspace for documents and research. No repository needed there."
            : "Choose a GitHub repository for this code task."}
      </p>
      <div className="flex min-w-0 items-center gap-1.5 flex-wrap">

        {/* Project Selector (Home / Repo Picker) */}
        {executionTargetKind === "repository" ? <div className="relative">
          <Tooltip content="Target GitHub repository (Project)" side="top">
            <button
              type="button"
              id={idFor("repo-button")}
              aria-haspopup="menu"
              aria-expanded={open === "repo"}
              aria-label={`Project: ${repoSlug || "Select repository"}`}
              onClick={() => toggle("repo")}
              className={`${pillClass} bg-(--secondary) hover:bg-(--secondary-hover) font-sans text-(--fg)`}
            >
              <Home aria-hidden="true" className="size-3.5 shrink-0 text-(--icon-muted)" />
              <span className={pillLabelClass}>{repoSlug || "Connect repository"}{repoUrl ? <span className="sr-only"> ({repoUrl})</span> : null}</span>
              {chevron}
            </button>
          </Tooltip>
          <Popover
            kind="repo"
            open={open === "repo"}
            onClose={close}
            labelledBy={idFor("repo-button")}
            className="left-0 w-72"
          >
            <div className="flex items-center gap-2 px-3 py-2 border-b border-(--border-1)">
              <Search aria-hidden="true" className="size-3.5 text-(--icon-muted)" />
              <input
                type="text"
                value={repoFilter}
                onChange={(event) => setRepoFilter(event.target.value)}
                placeholder="Search repositories…"
                aria-label="Search repositories"
                className="flex-1 bg-transparent text-base sm:text-xs text-(--fg) placeholder-(--muted-foreground-1) focus:outline-hidden focus:ring-1 focus:ring-(--ring)"
              />
            </div>
            <div className="max-h-56 overflow-y-auto py-1">
              {filteredRepos.length === 0 ? (
                <p className="px-3 py-2.5 text-[12px] text-(--muted-foreground-2)">
                  {repoSuggestions.length === 0
                    ? "Select a repository or paste its GitHub URL below."
                    : "No matches."}
                </p>
              ) : (
                filteredRepos.map((repo) => {
                  const slug = repoSlugOf(repo);
                  const active = repo === repoUrl;
                  return (
                    <button
                      key={repo}
                      type="button"
                      role="menuitemradio"
                      aria-checked={active}
                      className={`${menuRowClass} font-mono`}
                      onClick={() => pickRepo(repo)}
                    >
                      <FolderGit2 aria-hidden="true" className={menuIconClass} />
                      <span className="flex-1 truncate">{slug}</span>
                      {active ? <Check aria-hidden="true" className={menuCheckClass} /> : null}
                    </button>
                  );
                })
              )}
            </div>
            <div className="border-t border-(--border-1) px-3 py-2.5 flex flex-col gap-2">
              <label htmlFor={idFor("repo-url-input")} className={sectionLabelClass}>
                Repository
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id={idFor("repo-url-input")}
                  type="text"
                  value={repoUrlDraft}
                  aria-invalid={Boolean(repoInputError)}
                  aria-describedby={repoInputError ? idFor("repo-error") : undefined}
                  onChange={(event) => { setRepoUrlDraft(event.target.value); setRepoInputError(null); }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && repoUrlDraft.trim()) {
                      event.preventDefault();
                      pickRepo(repoUrlDraft.trim());
                    }
                  }}
                  placeholder="owner/repo or https://github.com/owner/repo"
                  className={`${inputClass} flex-1 font-mono`}
                />
                <button
                  type="button"
                  disabled={!repoUrlDraft.trim()}
                  onClick={() => pickRepo(repoUrlDraft.trim())}
                  className="min-h-11 min-w-11 text-xs font-medium px-2 py-1.5 border border-(--border-1) text-(--muted-foreground-1) hover:text-(--fg) hover:bg-(--secondary) rounded-button transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Use
                </button>
              </div>
              {repoInputError ? <p id={idFor("repo-error")} role="alert" className="text-xs text-(--destructive)">{repoInputError}</p> : null}
            </div>
          </Popover>
        </div> : (
          <div className="flex items-center gap-2 rounded-button border border-(--border-1) bg-(--secondary) px-2.5 py-1.5 text-xs text-(--fg)">
            <span className="text-(--muted-foreground-2)">Workspace</span>
            <input aria-label="Artifact workspace name" maxLength={100} value={artifactWorkspaceName} onChange={(event) => onDraftChange({ artifactWorkspaceName: event.target.value })} className="w-28 bg-transparent text-base font-medium sm:text-xs focus:outline-hidden focus:ring-1 focus:ring-(--ring)" />
          </div>
        )}

        {/* Run Target Selector (Cloud / This computer) */}
        {showRuntimePicker ? (
          <div className="relative">
            <Tooltip content="Execution target (Cloud vs Local)" side="top">
              <button
                type="button"
                id={idFor("access-button")}
                aria-haspopup="menu"
                aria-expanded={open === "access"}
                aria-label={`Run on: ${runTarget === "local" ? "Local" : "Cloud"}`}
                onClick={() => toggle("access")}
                className={`${pillClass} bg-(--secondary) hover:bg-(--secondary-hover) font-sans text-(--fg)`}
              >
                {runTarget === "local" ? (
                  <Laptop aria-hidden="true" className="size-3.5 shrink-0 text-(--icon-muted)" />
                ) : (
                  <Cloud aria-hidden="true" className="size-3.5 shrink-0 text-(--icon-muted)" />
                )}
                <span className={pillLabelClass}>
                  {runTarget === "local" ? "Local" : "Cloud"}
                </span>
                {chevron}
              </button>
            </Tooltip>
            <Popover
              kind="access"
              open={open === "access"}
              onClose={close}
              labelledBy={idFor("access-button")}
              className="left-0 w-64"
            >
              <div className="py-1">
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={runTarget === "sandbox"}
                  className={menuRowClass}
                  onClick={() => {
                    onDraftChange({ runTarget: "sandbox" });
                    setOpen(null);
                  }}
                >
                  <Cloud aria-hidden="true" className={menuIconClass} />
                  <span className="flex-1 min-w-0">
                    <span className="block font-medium">Cloud (Sandbox)</span>
                    <span className="block text-[12px] text-(--muted-foreground-2)">
                      Isolated ephemeral Cloudflare Workers container
                    </span>
                  </span>
                  {runTarget === "sandbox" ? (
                    <Check aria-hidden="true" className={menuCheckClass} />
                  ) : null}
                </button>
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={runTarget === "local"}
                  disabled={!localRunAvailable || localComputersLoading}
                  className={menuRowClass}
                  onClick={() => {
                    onDraftChange({ runTarget: "local" });
                    if (localComputers.length <= 1) setOpen(null);
                  }}
                >
                  <Laptop aria-hidden="true" className={menuIconClass} />
                  <span className="flex-1 min-w-0">
                    <span className="block font-medium">Local (Paired computer)</span>
                    <span className="block text-[12px] text-(--muted-foreground-2)">
                      {localComputersLoading ? "Checking paired computers…" : localRunAvailable
                        ? "Run on a paired computer"
                        : "Pair a computer in Remote Access first"}
                    </span>
                  </span>
                  {runTarget === "local" ? (
                    <Check aria-hidden="true" className={menuCheckClass} />
                  ) : null}
                </button>
                {localComputers.length > 0 && onTargetMachineChange ? (
                  <label className="mx-3 mt-2 mb-1 flex flex-col gap-1 text-xs text-(--muted-foreground-1)">
                    Computer
                    <select aria-label="Local computer" value={targetMachineId ?? ""}
                      disabled={localComputersLoading}
                      onChange={(event) => {
                        onTargetMachineChange(event.target.value);
                        onDraftChange({ runTarget: "local" });
                      }}
                      className={inputClass}>
                      <option value="" disabled>Choose a paired computer</option>
                      {localComputers.map((computer) => <option key={computer.machineId} value={computer.machineId}>
                        {computer.hostname}{computer.status === "busy" ? " (busy — task will wait)" : ""}
                      </option>)}
                    </select>
                  </label>
                ) : null}
                {localComputersError ? <p role="status" className="px-3 py-1 text-xs text-(--warning-fg)">{localComputersError}</p> : null}
                {onRefreshLocalComputers ? <button type="button" disabled={localComputersLoading}
                  onClick={onRefreshLocalComputers} className={`${menuRowClass} text-(--text-link)`}>
                  Refresh paired computers
                </button> : null}
              </div>
            </Popover>
          </div>
        ) : null}
      </div>

      {runTarget === "sandbox" && onComputerChange ? (
        <CloudComputerOptions idFor={idFor} computer={computer} onComputerChange={onComputerChange}
          computerDisplayOptions={computerDisplayOptions} computerDisplay={computerDisplay} onDraftChange={onDraftChange} />
      ) : null}

      {executionTargetKind === "artifact-workspace" ? (
        <ArtifactOutputFiles id={idFor("artifact-deliverables")} runTarget={runTarget}
          artifactDeliverables={artifactDeliverables} onDraftChange={onDraftChange} />
      ) : null}

      {runTarget === "local" ? <p role="status" className={`text-[12px] font-mono ${localTargetBlocked ? "text-(--warning-fg)" : "text-(--muted-foreground-2)"}`}>
        {localComputersLoading ? "Checking paired computers before sending…" : localComputersError
          ?? (targetMachineId ? `Local: ${localComputers.find((computer) => computer.machineId === targetMachineId)?.hostname ?? "Selected computer"}`
            : localRunAvailable ? "Choose a paired computer before sending." : "No compatible paired computer is online. Refresh or choose Cloud explicitly.")}
      </p> : null}
      <details className="min-w-0 text-[12px] text-(--muted-foreground-2)" aria-label="Selected execution route">
        <summary className="cursor-pointer wrap-break-word">{routeDescription.runtime} · {routeDescription.harness} · {routeDescription.workType}</summary>
        <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 wrap-break-word">
          <dt>Model</dt><dd>{routeDescription.model}</dd>
          <dt>Account</dt><dd>{routeDescription.account}</dd>
          <dt>Billing</dt><dd>{routeDescription.billing}</dd>
        </dl>
        <p className="mt-1">{routeDescription.note}</p>
      </details>
      {routeDescription.blockedReason ? <p role="status" className="text-xs text-(--warning-fg)">{routeDescription.blockedReason}</p> : null}

    </fieldset>
  );

  const form = (
    <form
      data-testid="task-composer"
      aria-label="Task composer"
      onSubmit={handleSubmit}
      className={`w-full min-w-0 rounded-xl border border-(--border-1) bg-(--card) flex flex-col relative group ${messageBoxFocusClass} ${
        hero ? "p-4 sm:p-5 gap-3" : "p-3 gap-2.5"
      }`}
    >


      {blockedReason ? <p role="status" className="text-xs text-(--warning-fg)">{blockedReason}</p> : null}
      {onRepeat ? <button type="button" disabled={!task.trim() || busy || isSubmitting} className={`${pillClass} w-fit`} onClick={onRepeat}>Repeat this…</button> : null}
      {/* Main Textarea */}
      {showProjectPicker ? (
        <ProjectContextPicker id={idFor("project-context")} projects={projects} projectContextId={projectContextId}
          onApplyProjectDefaults={onApplyProjectDefaults} onDraftChange={onDraftChange} />
      ) : null}

      <input type="checkbox" checked={publishPullRequest} onChange={(e) => onDraftChange({ publishPullRequest: e.target.checked })} className="sr-only" aria-label="Create pull request" tabIndex={-1} /><span className="sr-only">Create PR OpenCode {harness}</span>
      <textarea
        ref={textareaRef}
        data-composer-input
        value={task}
        onChange={(event) => onTaskChange(event.target.value)}
        onKeyDown={handleKeyDown}
placeholder={executionTargetKind === "artifact-workspace" ? "Describe the document or files to draft" : selectedCustomAgent?.expectedDeliverables?.length ? "Describe the outcome and facts this employee should use" : "What do you want to get done? Share the goal, context, and output you need."}
        rows={1}
        className={`w-full resize-none bg-transparent text-base lg:text-sm text-(--fg) placeholder-(--muted-foreground-2) overflow-y-auto leading-relaxed ${
          hero ? "min-h-[96px] max-h-64" : "min-h-[72px] max-h-48"
        }`}
        aria-label="Task description"
      />

      {/* Attachment chips */}
      {attachments.length > 0 || attachmentsUploading ? (
        <AttachmentChips attachments={attachments} attachmentsUploading={attachmentsUploading} onRemoveAttachment={onRemoveAttachment} />
      ) : null}

      {/* Selected skills removable chips */}
      {customAgentId && !selectedCustomAgent ? (
        <p role="status" className="text-[12px] text-(--warning-fg) font-mono">
          {customAgentsLoading ? "Loading employee…" : "Employee unavailable. Choose an available employee before sending."}
        </p>
      ) : null}

      {selectedCustomAgent?.expectedDeliverables?.length ? (
        <div className="text-[12px] text-(--muted-foreground-2) flex flex-col gap-1">
          <span>Required files in the approved repository:</span>
          <ul aria-label="Required deliverables" className="flex flex-wrap gap-x-3 gap-y-1">
            {selectedCustomAgent.expectedDeliverables.map((path) => <li key={path} className="font-mono break-all">{path}</li>)}
          </ul>
        </div>
      ) : null}

      {selectedSkills.length > 0 || namedEnvCount > 0 ? (
        <div className="flex items-center gap-1.5 flex-wrap">
          {selectedSkills.length > 0 ? (
            <SkillChips selectedSkills={selectedSkills} onToggleSkill={onToggleSkill} />
          ) : null}
          {namedEnvCount > 0 ? (
            <button
              type="button"
              aria-label={`${namedEnvCount} ${
                namedEnvCount === 1 ? "environment variable" : "environment variables"
              } attached`}
              id={idFor("env-button")}
              onClick={() => { envReturnFocus.current = "env-button"; setOpen("env"); }}
              className="inline-flex items-center gap-1 text-[12px] font-mono font-medium px-2 py-0.5 rounded-button border border-(--border-1) bg-(--card) hover:bg-(--secondary) text-(--fg) cursor-pointer transition-colors"
            >
              <Lock aria-hidden="true" className="size-2.5 text-(--icon-muted)" />
              <span>ENV ×{namedEnvCount}</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Bottom control row: + add menu, sliders thread-config, model chip, spacer, teal CTA */}
      <div className="flex items-center gap-1.5 flex-wrap pt-1">
        {/* + button (add context / tools) */}
        <div className="relative">
          <Menu open={open === "menu"} onOpenChange={menuOpenChange("menu")}>
            <Tooltip content="Add to message: attach/repos/skills" side="top">
              <MenuTrigger
                id={idFor("menu-button")}
                aria-label="Add to message"
                className="inline-flex items-center justify-center size-11 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) text-(--muted-foreground-1) hover:text-(--fg) hover:bg-(--secondary) border border-(--border-1) rounded-button transition-colors cursor-pointer"
              >
                <Plus aria-hidden="true" className="size-4" />
              </MenuTrigger>
            </Tooltip>
            <MenuContent side="top" align="start" finalFocus={open === "repo" || open === "env" ? "none" : "trigger"} className="w-64">
              <MenuItem value="repositories" className={sdkRowClass} onSelect={() => toggle("repo")}>
                <FolderGit2 aria-hidden="true" className={menuIconClass} />
                <span className="flex-1">Repositories</span>
                <span className="font-mono text-[12px] text-(--muted-foreground-2) truncate max-w-[110px]">
                  {repoSlug || "none"}
                </span>
              </MenuItem>
              <SkillsSubmenu skills={skills} selectedSkillIds={selectedSkillIds} onToggleSkill={onToggleSkill} />
              <MenuItem value="environment" className={sdkRowClass} onSelect={() => { envReturnFocus.current = "menu-button"; setOpen("env"); }}>
                <Lock aria-hidden="true" className={menuIconClass} />
                <span className="flex-1">Environment variables</span>
                {namedEnvCount > 0 ? (
                  <span className="font-mono text-[12px] text-(--text-link) font-semibold">
                    {namedEnvCount}
                  </span>
                ) : null}
              </MenuItem>
              <MenuSeparator />
              <MenuItem value="clear" className={sdkRowClass} disabled={clearing || busy} onSelect={onClear}>
                <Eraser aria-hidden="true" className={menuIconClass} />
                <span className="flex-1">
                  {clearing ? "Clearing…" : "Clear conversation"}
                </span>
              </MenuItem>
            </MenuContent>
          </Menu>
          <EnvVarsPopover
            envVars={envVars}
            editor={envEditor}
            open={open === "env"}
            onClose={close}
            titleId={idFor("env-popover-title")}
            returnFocusId={idFor(envReturnFocus.current)}
          />
        </div>

        {/* Sliders icon: Thread configuration (base branch, PR toggle, agent harness) */}
        <div className="relative">
          <Tooltip content="Thread configuration (branch, PR, agent)" side="top">
            <button
              type="button"
              id={idFor("config-button")}
              aria-haspopup="menu"
              aria-expanded={open === "config"}
              aria-label="Thread configuration"
              onClick={() => toggle("config")}
              className="inline-flex items-center justify-center size-11 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) text-(--muted-foreground-1) hover:text-(--fg) hover:bg-(--secondary) border border-(--border-1) rounded-button transition-colors cursor-pointer"
            >
              <SlidersHorizontal aria-hidden="true" className="size-4" />
            </button>
          </Tooltip>
          <Popover
            kind="config"
            open={open === "config"}
            onClose={close}
            labelledBy={idFor("config-button")}
            className="left-0 w-72"
          >
            <div className="py-2 px-3 flex flex-col gap-3">
              <span className={sectionLabelClass}>Thread Options</span>
              {/* Branch setting */}
              {executionTargetKind === "repository" ? <div className="flex flex-col gap-1.5">
                <label htmlFor={idFor("config-branch-input")} className="text-xs text-(--muted-foreground-1)">
                  Base branch
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    id={idFor("config-branch-input")}
                    type="text"
                    value={branchDraft}
                    onChange={(event) => setBranchDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        applyBranch();
                      }
                    }}
                    placeholder="main"
                    className={`${inputClass} font-mono flex-1`}
                  />
                  <button
                    type="button"
                    className="text-xs font-medium px-2 py-1.5 bg-(--primary) text-(--primary-text) rounded-button hover:opacity-90 transition-opacity"
                    onClick={applyBranch}
                  >
                    Set
                  </button>
                </div>
              </div> : null}

              <RepositoryRunOptions draft={draft} onDraftChange={onDraftChange} />

              {showEmployeePicker ? (
                <EmployeeOptions customAgents={customAgents} customAgentId={customAgentId} onDraftChange={onDraftChange} />
              ) : null}

              <HarnessOptions harnessOptions={harnessOptions} harness={harness} onDraftChange={onDraftChange} />
            </div>
          </Popover>
        </div>

        {/* Model Chip (Provider icon + Model name + Chevron) */}
        <div className="relative">
          <Tooltip
            content={
              codingModel
                ? `Model: ${codingModel}${currentConnection ? ` via ${currentConnection.label}` : ""}`
                : "Coding model — deployment default"
            }
            side="top"
          >
            <button
              type="button"
              id={idFor("model-button")}
              aria-haspopup="dialog"
              aria-expanded={open === "model"}
              aria-label={`Model: ${codingModel || "Auto"}`}
              onClick={() => toggle("model")}
              className={`${pillClass} border border-(--border-1) bg-(--card) hover:bg-(--secondary) text-(--fg)`}
            >
              {codingModel.toLowerCase().includes("claude") ||
              codingModel.toLowerCase().includes("anthropic") ? (
                <AnthropicIcon className="size-3.5 text-(--icon-muted) shrink-0" />
              ) : (
                <Cpu aria-hidden="true" className="size-3.5 text-(--icon-muted) shrink-0" />
              )}
              <span className={`${pillLabelClass} font-mono`}>
                {codingModel ? modelTail(codingModel) : "Auto"}
              </span>
              {chevron}
            </button>
          </Tooltip>
          <Popover
            kind="model"
            open={open === "model"}
            onClose={close}
            labelledBy={idFor("model-button")}
            className="left-0 w-72"
          >
            <div className="flex items-center gap-2 px-3 py-2 border-b border-(--border-1)">
              <Search aria-hidden="true" className="size-3.5 text-(--icon-muted)" />
              <input
                type="text"
                value={modelFilter}
                onChange={(event) => setModelFilter(event.target.value)}
                placeholder="Search models…"
                aria-label="Search models"
                className="flex-1 bg-transparent text-base sm:text-xs text-(--fg) placeholder-(--muted-foreground-1) focus:outline-hidden focus:ring-1 focus:ring-(--ring)"
              />
            </div>
            <div className="max-h-64 overflow-y-auto py-1">
              <button
                type="button"
                aria-pressed={codingModel === ""}
                className={menuRowClass}
                onClick={() => {
                  onDraftChange({ codingModel: "" });
                  setOpen(null);
                }}
              >
                <Cpu aria-hidden="true" className={menuIconClass} />
                <span className="flex-1 font-medium">Auto — deployment default</span>
                {codingModel === "" ? (
                  <Check aria-hidden="true" className={menuCheckClass} />
                ) : null}
              </button>
              {modelSuggestions.length > 0 ? (
                <ModelOptions models={filteredModels} selected={codingModel} onPick={(model) => {
                  onDraftChange({ codingModel: model });
                  setOpen(null);
                  document.getElementById(idFor("model-button"))?.focus();
                }} />
              ) : null}
              {connections.length > 0 ? (
                <ConnectionOptions connections={connections} connectionId={connectionId} onDraftChange={onDraftChange} />
              ) : null}
            </div>
            <div className="border-t border-(--border-1) px-3 py-2.5 flex flex-col gap-2">
              <label htmlFor={idFor("model-input")} className={sectionLabelClass}>
                Custom model
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id={idFor("model-input")}
                  type="text"
                  value={modelDraft}
                  onChange={(event) => setModelDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && modelDraft.trim()) {
                      event.preventDefault();
                      applyCustomModel();
                    }
                  }}
                  placeholder="provider/model"
                  className={`${inputClass} flex-1 font-mono`}
                />
                <button
                  type="button"
                  disabled={!modelDraft.trim()}
                  onClick={applyCustomModel}
                  className="min-h-11 min-w-11 text-xs font-medium px-2 py-1.5 border border-(--border-1) text-(--muted-foreground-1) hover:text-(--fg) hover:bg-(--secondary) rounded-button transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Use
                </button>
              </div>
              {!modelKnown ? (
                <p className="text-[12px] text-(--muted-foreground-2)">
                  Current: <span className="font-mono">{codingModel}</span> (custom)
                </p>
              ) : null}
            </div>
          </Popover>
        </div>

        {/* Effort Chip (Gauge icon + Effort label + Chevron) */}
        {supportedEfforts && supportedEfforts.length > 0 ? (
          <EffortMenu id={idFor("effort-button")} supportedEfforts={supportedEfforts} selectedEffort={selectedEffort}
            open={open === "effort"} onOpenChange={menuOpenChange("effort")} onDraftChange={onDraftChange} />
        ) : null}

        <div className="flex-1 min-w-0 flex flex-col items-end justify-center gap-0.5">
          {isSubmitting ? (
            <span className="text-[12px] text-(--text-link) font-medium" data-testid="composer-status">
              Sending task…
            </span>
          ) : busy && !sendDisabled ? (
            <span className="text-[12px] text-(--muted-foreground-2)" data-testid="composer-status">
              Planner responding — wait to send again
            </span>
          ) : null}
        </div>

        <div className="ml-auto flex items-center gap-1.5">
        {/* Attach files */}
        {onAttachFiles ? (
          <AttachFilesButton attachmentsUploading={attachmentsUploading} onAttachFiles={onAttachFiles} />
        ) : null}

        {/* Voice dictation */}
        <DictationButton cloudVoice={cloudVoice} listening={listening} toggleListening={toggleListening} />

        {/* Send */}
        <Tooltip content="Send task" shortcut="⌘↵" side="top">
          <button
            type="submit"
            disabled={sendDisabled || isSubmitting || attachmentsUploading}
            aria-label={isSubmitting ? "Sending…" : "Send task"}
            className="inline-flex items-center justify-center size-11 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) bg-(--primary) hover:opacity-90 text-(--primary-text) rounded-button transition disabled:opacity-40 disabled:cursor-not-allowed shadow-plate active:scale-95"
          >
            <ArrowUp aria-hidden="true" className="size-4" strokeWidth={2.5} />
          </button>
        </Tooltip>
        </div>
      </div>
      {connectionControls}
    </form>
  );

  const examples = examplePrompts.length ? examplePrompts : GENERAL_EXAMPLES;
  const prefill = (prompt: string) => {
    if (task.trim()) return;
    onTaskChange(prompt);
    textareaRef.current?.focus();
  };

  if (agentName) return <div className="flex min-h-0 flex-1 flex-col">
    {hero ? <div className="flex min-h-0 flex-1 flex-col overflow-y-auto"><AgentConversationEmpty name={agentName} agentId={selectedCustomAgent?.id} mascotPreset={selectedCustomAgent?.mascotPreset} look={selectedCustomAgent?.look} slug={selectedCustomAgent?.slug} role={selectedCustomAgent?.roleTemplateId} examples={examples} prefillDisabled={task.trim() !== ""} onPrefill={prefill} /></div> : null}
    <div className="mx-auto mt-auto w-full max-w-[820px] shrink-0 px-4 pb-3 pt-3">{form}<p className="mt-1.5 text-center text-[12px] leading-4 text-(--muted-foreground-3)">Shiba can make mistakes. Check important info.</p></div>
  </div>;

  if (!hero) return form;

  return (
    <div className="flex-1 min-h-0 w-full overflow-y-auto flex flex-col items-center justify-center px-4 py-8 relative">
      <div className="w-full max-w-[640px] flex flex-col items-center gap-5 z-10">
        <div className="text-center px-2">
          <h2 className="text-2xl font-medium leading-tight text-(--fg)">What would you like to get done?</h2>
          <p className="mt-3 max-w-md mx-auto text-sm leading-relaxed text-(--muted-foreground-1)">
            Plan a campaign, prepare sales materials, research a question, or build something. {canChooseTarget ? "Choose where results go: a GitHub repository for code, or files for documents." : executionTargetKind === "artifact-workspace" ? "Results are saved as files; no repository needed." : "This task runs in a GitHub repository."} Planning can start before approval; standard sandbox execution requires approval.
          </p>
          <p className="mt-2 max-w-md mx-auto text-xs text-(--muted-foreground-2)">Two separate decisions: creating a task, and approving execution.</p>
        </div>
        <fieldset aria-label="Example tasks" className="flex w-full min-w-0 flex-wrap justify-center gap-2">
          {examples.map((prompt) => <button key={prompt} type="button" disabled={task.trim() !== ""}
            onClick={() => prefill(prompt)}
            className="min-h-11 max-w-full whitespace-normal wrap-break-word rounded-lg border border-(--border-1) px-3 py-2 text-left text-xs text-(--muted-foreground-1) hover:bg-(--secondary) focus-visible:outline-2 focus-visible:outline-(--ring) disabled:opacity-50 disabled:cursor-not-allowed">
            {prompt}
          </button>)}
        </fieldset>
        {form}
      </div>
    </div>
  );
}
