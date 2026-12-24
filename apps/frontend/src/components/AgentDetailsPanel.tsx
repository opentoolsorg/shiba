import { useEffect, useId, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { botLibraryFileIds, type BotConfigEdit } from "../bot-library";
import { defaultAgentToolRows, botToolRows, type BotToolPolicy } from "../bot-tools";
import type { CustomAgentWire } from "./CustomAgentsView";
import { EMPLOYEE_ROLES, employeeRole, employeeRoleLabel } from "../employee-roles";
import { employeeJob } from "../employee-departments";
import { AgentAvatar } from "./AgentExperience";
import { BotNotice, BotTabList, type BotNoticeTone, type BotPanelTab, type BotRunsScope } from "./bot/BotPanel";
import { QUIET_BUTTON } from "./ui/button-classes";
import type { BotModelEdit } from "./bot/BotDetailsTab";
import type { BotRunOutput } from "./bot/BotLibraryTab";
import type { BotRunRow } from "./bot/BotComputerTab";
import { lazyView } from "../lazy-view";

const BotDetailsTab = lazyView(() => import("./bot/BotDetailsTab").then((m) => ({ default: m.BotDetailsTab })));
const BotLibraryTab = lazyView(() => import("./bot/BotLibraryTab").then((m) => ({ default: m.BotLibraryTab })));
const BotComputerTab = lazyView(() => import("./bot/BotComputerTab").then((m) => ({ default: m.BotComputerTab })));

/** Every computer paired with the workspace, with the reason it can or cannot run now. */
export interface BotPairedComputer {
  machineId: string;
  hostname?: string;
  state: "ready" | "busy" | "offline" | "incompatible";
}

export interface BotRuntimeInfo {
  harness: string;
  /** Cloud sandbox provider configured for this bot, if any. */
  sandboxProvider?: string;
  /** Whether this workspace can run the bot on a paired computer right now. */
  localAvailable: boolean;
  /** Paired computers, including ones that are busy, offline or unable to run this harness. */
  paired: readonly BotPairedComputer[];
  loading: boolean;
  error: string | null;
}

export interface AgentDetailsPanelProps {
  agent?: CustomAgentWire;
  /** True while the directory is still resolving the selected bot: the panel must not fall back to another bot's data. */
  directoryLoading?: boolean;
  onClose: () => void;
  onEdit: () => void;
  ownerName?: string;
  workspaceName?: string;
  workspaceId?: string;
  conversationId?: string;
  runtime?: BotRuntimeInfo;
  initialTab?: BotPanelTab;
  /** False for a shared room or a profile this viewer may not change. */
  editing?: boolean;
  modelEdit?: BotModelEdit | null;
  /** Persists a versioned config edit; rejects with a message the panel shows. */
  onConfigSave?: (edit: BotConfigEdit) => Promise<void>;
  /** Saves the bot's required output paths. */
  onLibrarySave?: (deliverables: string[]) => Promise<void>;
  /** Runs this bot started, newest first. */
  runs?: readonly BotRunRow[];
  /** Queued tasks for this bot waiting on a person. */
  pendingApprovals?: number;
  /** Captured files from those runs. */
  runOutputs?: readonly BotRunOutput[];
  /** Which conversation the run lists cover, and whether that read has landed. */
  runsScope?: BotRunsScope;
  onOpenRun?: (runId: string) => void;
  onOpenApprovals?: () => void;
  onManageTools?: () => void;
  webSearchReady?: boolean | null;
}

interface ToolPolicyState {
  policy: BotToolPolicy | null;
  loading: boolean;
  error: string | null;
}

function useBotToolPolicy(agentId: string | undefined): ToolPolicyState {
  const [state, setState] = useState<ToolPolicyState>({ policy: null, loading: Boolean(agentId), error: null });
  useEffect(() => {
    if (!agentId) { setState({ policy: null, loading: false, error: null }); return; }
    let active = true;
    setState({ policy: null, loading: true, error: null });
    void fetch(`/api/employee-tools/${encodeURIComponent(agentId)}/policy`, { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => {
        const body = (await response.json().catch(() => ({}))) as Partial<BotToolPolicy> & { error?: string };
        if (!active) return;
        if (!response.ok || !Array.isArray(body.toolScopes) || !Array.isArray(body.grants)) {
          setState({ policy: null, loading: false, error: body.error ?? `Tool grants are unavailable (${response.status}).` });
          return;
        }
        setState({ policy: { employeeVersion: Number(body.employeeVersion ?? 0), toolScopes: body.toolScopes, grants: body.grants }, loading: false, error: null });
      })
      .catch((error: unknown) => {
        if (active) setState({ policy: null, loading: false, error: error instanceof Error ? error.message : "Tool grants are unavailable." });
      });
    return () => { active = false; };
  }, [agentId]);
  return state;
}

/**
 * The bot panel: one hero, three pill tabs. Every field it can change is a
 * versioned config edit for the bot it is showing, and every list it shows comes
 * from a request scoped to that bot — so switching bots can never leave the
 * previous bot's files, runs or controls on screen.
 */
export function AgentDetailsPanel({
  agent,
  directoryLoading = false,
  onClose,
  onEdit,
  ownerName,
  runtime,
  workspaceName,
  workspaceId,
  conversationId,
  initialTab = "details",
  editing = true,
  modelEdit = null,
  onConfigSave,
  onLibrarySave,
  runs = [],
  pendingApprovals = 0,
  runOutputs = [],
  runsScope,
  onOpenRun,
  onOpenApprovals,
  onManageTools,
  webSearchReady = null,
}: AgentDetailsPanelProps) {
  const panelRef = useRef<HTMLElement>(null);
  const [activeTab, setActiveTab] = useState<BotPanelTab>(initialTab);
  const [instructions, setInstructions] = useState(agent?.config.instructions ?? "");
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveNotice, setSaveNotice] = useState<{ tone: BotNoticeTone; text: string } | null>(null);
  const [libraryNotice, setLibraryNotice] = useState<{ tone: BotNoticeTone; text: string } | null>(null);
  const [deliverables, setDeliverables] = useState<string[]>(() => [...(agent?.config.expectedDeliverables ?? [])]);
  const [openInstructionsSignal, setOpenInstructionsSignal] = useState(0);
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);
  const descriptionId = useId();
  const savedInstructions = agent?.config.instructions ?? "";
  const linkedFileIds = useMemo(() => botLibraryFileIds(agent?.config), [agent?.config]);
  const toolPolicy = useBotToolPolicy(agent?.id);

  // A different bot is a different editor; nothing carries across the switch.
  const syncedBotId = useRef(agent?.id);
  const syncedInstructions = useRef(savedInstructions);
  useEffect(() => {
    const switchedBot = syncedBotId.current !== agent?.id;
    syncedBotId.current = agent?.id;
    if (switchedBot) {
      setSaveNotice(null);
      setLibraryNotice(null);
      setOpenInstructionsSignal(0);
      setDescriptionExpanded(false);
    }
    // A directory refresh must never discard what this person is typing, and it
    // must not overwrite a draft this panel has not saved yet. Only an unchanged
    // draft follows the stored value.
    if (switchedBot || instructions.trim() === syncedInstructions.current.trim()) {
      setInstructions(savedInstructions);
    }
    syncedInstructions.current = savedInstructions;
  }, [agent?.id, savedInstructions, instructions]);
  useEffect(() => {
    setDeliverables([...(agent?.config.expectedDeliverables ?? [])]);
  }, [agent?.config.expectedDeliverables]);
  useEffect(() => {
    if (window.innerWidth < 1280) panelRef.current?.scrollIntoView?.({ block: "nearest", behavior: "instant" });
  }, []);

  const canEdit = Boolean(agent && editing && onConfigSave);
  const name = agent?.config.name ?? "Shiba";
  const role = employeeRole(agent?.slug, agent?.config.roleTemplateId);
  const template = EMPLOYEE_ROLES.find((item) => item.id === role);
  const toolRows = useMemo(() => {
    if (!agent) return defaultAgentToolRows({ webSearchReady });
    const rows = botToolRows({ policy: toolPolicy.policy, policyError: toolPolicy.error, webSearchReady });
    return rows;
  }, [agent, toolPolicy.policy, toolPolicy.error, webSearchReady]);

  const saveEdit = async (edit: BotConfigEdit, ok: string) => {
    if (!onConfigSave) return;
    setSaveBusy(true);
    setSaveNotice(null);
    try {
      await onConfigSave(edit);
      setSaveNotice({ tone: "ok", text: ok });
    } catch (error) {
      setSaveNotice({ tone: "err", text: error instanceof Error ? error.message : "Could not save this employee." });
    } finally {
      setSaveBusy(false);
    }
  };

  const activeRuns = runs.filter((run) => run.status === "running" || run.status === "pending");
  const currentObjective = activeRuns[0]?.task ?? null;
  const description = agent ? (instructions || template?.description || "Add a description") : (template?.description || DEFAULT_AGENT_DESCRIPTION);

  const advanced = [
    { label: "Harness", value: agent?.config.harness ?? "Workspace default" },
    { label: "Sandbox", value: agent?.config.sandboxProvider ?? "Workspace default" },
    { label: "Approval policy", value: "Explicit human approval" },
    { label: "Version", value: agent ? `v${agent.version}` : "Shiba" },
  ];

  return (
    <aside
      ref={panelRef}
      id="agent-details"
      aria-label="Employee details"
      className="flex w-full min-w-0 shrink-0 flex-col border-t border-(--border-1) bg-(--chrome) p-5 text-(--fg) xl:w-[370px] xl:overflow-y-auto xl:border-t-0"
    >
      <div className="flex items-start gap-3 pb-4 pt-1">
        <div className="shrink-0 pt-0.5">
          <AgentAvatar agentId={agent?.id} name={name} mascotPreset={agent?.config.mascotPreset} avatar={agent?.config.avatar} look={agent?.config.look} slug={agent?.slug} role={role} size={44} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <h2 className="shiba-agent-display min-w-0 flex-1 truncate text-[24px] leading-tight">{name}</h2>
            {agent ? null : <span className="shrink-0 text-[12px] text-(--muted-foreground-3)">Pinned</span>}
          </div>
          <p className="mt-1 truncate text-[12px] text-(--muted-foreground-2)">
            {workspaceName ? `${workspaceName} · ` : ""}
            {ownerName ? `${ownerName} · ` : ""}
            {agent ? (employeeJob(agent) ?? employeeRoleLabel(role)) : "Shiba"} · Runs on {agent?.config.harness ?? "workspace default"}
          </p>
          {directoryLoading ? (
            <div role="status" aria-busy="true" className="mt-2 flex max-w-xs flex-col gap-2"><span className="sr-only">Loading this employee…</span><div className="skeleton h-3 w-full" aria-hidden="true" /><div className="skeleton h-3 w-1/2" aria-hidden="true" /></div>
          ) : (
            <>
              <div className="mt-2">
                <p
                  id={descriptionId}
                  data-agent-description
                  className={`${descriptionExpanded ? "whitespace-pre-wrap" : "truncate"} wrap-break-word text-xs leading-relaxed text-(--muted-foreground-2)`}
                >
                  {description}
                </p>
                <div className="flex flex-wrap items-center gap-x-2">
                  <button
                    type="button"
                    aria-expanded={descriptionExpanded}
                    aria-controls={descriptionId}
                    onClick={() => setDescriptionExpanded((expanded) => !expanded)}
                    className="inline-flex min-h-9 items-center rounded-md px-1 text-[12px] text-(--muted-foreground-1) underline-offset-2 hover:text-(--fg) hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
                  >
                    {descriptionExpanded ? "Show less" : "Show more"}
                  </button>
                  {canEdit ? (
                    <button
                      type="button"
                      onClick={() => { setActiveTab("details"); setOpenInstructionsSignal((value) => value + 1); }}
                      className="inline-flex min-h-9 items-center rounded-md px-1 text-[12px] text-(--text-link) underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
                    >
                      Edit description
                    </button>
                  ) : null}
                </div>
                <div className={`${descriptionExpanded ? "mt-1 flex flex-col gap-2" : "hidden"} text-[12px] leading-relaxed text-(--muted-foreground-2)`}>
                  {agent ? null : (
                    <p>
                      Shiba is the workspace's default agent. It follows the workspace instructions and model defaults, and its
                      threads stay in this workspace.
                    </p>
                  )}
                  <p>Delegation and runtime chat may be visible in the conversation. Sandbox execution still starts only after explicit human approval.</p>
                </div>
              </div>

              <section aria-label="Employee operating state" className="mt-3 text-[12px] leading-relaxed text-(--muted-foreground-2)">
                <p>
                  {activeRuns.length ? `${activeRuns.length} working` : "Ready"}
                  <span aria-hidden="true"> · </span>
                  {pendingApprovals ? `${pendingApprovals} waiting` : "None waiting"}
                  <span aria-hidden="true"> · </span>
                  {runs.length} recent
                </p>
                {currentObjective ? (
                  <p className="mt-1 truncate">
                    Working on <span className="text-(--fg)">{currentObjective}</span>
                  </p>
                ) : null}
              </section>
            </>
          )}
        </div>
        <button type="button" className={`${QUIET_BUTTON} -mr-2 shrink-0`} aria-label="Close employee details" onClick={onClose}>
          <X aria-hidden="true" className="size-4" />
        </button>
      </div>

      <BotTabList active={activeTab} onChange={setActiveTab}>
      <div className="flex-1 overflow-y-auto pt-2">
        {activeTab === "details" ? (
          <BotDetailsTab
            editing={canEdit}
            modelEdit={modelEdit}
            instructions={instructions}
            instructionsSaved={savedInstructions}
            onInstructionsChange={setInstructions}
            onInstructionsSave={() => void saveEdit({ instructions: instructions.trim() }, "Instructions saved for this employee.")}
            notice={saveNotice}
            saveBusy={saveBusy}
            toolsRows={toolRows}
            toolsLoading={agent ? toolPolicy.loading : false}
            toolsError={agent ? toolPolicy.error : null}
            onManageTools={onManageTools}
            advanced={advanced}
            agentId={agent?.id}
            workspaceId={workspaceId}
            conversationId={conversationId}
            openInstructionsSignal={openInstructionsSignal}
          />
        ) : activeTab === "library" ? (
          <BotLibraryTab
            canEdit={canEdit}
            linkedFileIds={linkedFileIds}
            onLinkFiles={onConfigSave ? async (ids) => { await onConfigSave({ libraryFileIds: [...ids] }); } : undefined}
            deliverables={deliverables}
            onDeliverablesSave={agent && onLibrarySave ? async (paths) => {
              await onLibrarySave([...paths]);
              setDeliverables([...paths]);
            } : undefined}
            runs={runOutputs}
            runsScope={runsScope}
            onOpenRun={onOpenRun}
            onLibraryNotice={setLibraryNotice}
          />
        ) : (
          <BotComputerTab
            employee={agent ? { id: agent.id, name } : undefined}
            workspaceId={workspaceId}
            runtime={runtime}
            configuredHarness={agent?.config.harness}
            configuredSandbox={agent?.config.sandboxProvider}
            connectionId={agent?.config.connectionId}
            runs={runs}
            runsScope={runsScope}
            pendingApprovals={pendingApprovals}
            onOpenRun={onOpenRun}
            onOpenApprovals={onOpenApprovals}
          />
        )}
        {activeTab !== "details" ? <div className="pt-2"><BotNotice notice={libraryNotice ?? saveNotice} /></div> : null}
      </div>
      </BotTabList>

      {agent ? (
        <button type="button" className={`${QUIET_BUTTON} mt-3 w-full justify-start px-2 text-xs`} onClick={onEdit}>All employees</button>
      ) : null}
    </aside>
  );
}

const DEFAULT_AGENT_DESCRIPTION = "The workspace's default agent. Plan work, queue an approval, and review the result.";
