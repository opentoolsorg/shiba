import { useAgentChat } from "@cloudflare/ai-chat/react";
import {
  type AcpProvidersSnapshot,
  type AgentJobKind,
  COMPUTER_DISPLAYS,
  deriveOnboardingStatus,
  MAX_RUN_ATTACHMENT_BYTES,
  MAX_RUN_ATTACHMENTS,
  MAX_RUN_ATTACHMENTS_TOTAL_BYTES,
  type OnboardingStepStatus,
  onboardingTaskText,
  type ReasoningEffort,
  type RunAttachment,
  type TeamOnboardingTask,
} from "@shiba/shared";
import { useRouter } from "@tanstack/react-router";
import { useAgent, useAgentToolEvents } from "agents/react";
import { ArrowLeft, BookOpen, FlaskConical, PanelLeft, Sparkles, Zap } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  applyThreadRename,
  createAgentThread,
  loadThreadMessages,
  threadAgentId,
  useAgentThreadDefaults,
  type WebThread,
} from "./agent-threads";
import {
  areaForView,
  areaShortcutTarget,
  areaSubpages,
  APP_NAV_DESTINATIONS,
  isAppNavView,
  isKnowledgeBrainPath,
  isKnowledgeWikiPath,
  isViewListedForScope,
  navigationLabel,
  pathForMemoryView,
  pathForView,
  readNavigationView,
  TEAM_WORKSPACE_VIEWS,
} from "./app-navigation";
import { appToolsWorkIssue, sendAppToolsWork } from "./app-tools-work";
import { authClient } from "./auth-client";
import { type BotConfigEdit, saveBotConfig, saveBotDeliverables } from "./bot-library";
import { type ChatLookupId, chatLookupOptions, selectedChatLookups } from "./chat-lookups";
import { ChromeBrowserBridge } from "./chrome-browser-bridge";
import { AppNavRail, type AppNavView } from "./components/AppNavRail";
import { PhoneTabBar } from "./components/PhoneTabBar";
import { ShellStrip } from "./components/ShellStrip";
import { appsPartPath, currentAppsPart, type AppsPart } from "./components/apps/apps-parts";
import { ChatListDrawer, RAIL_PARTS } from "./components/rail-parts";
import { OnboardingChecklist } from "./components/OnboardingChecklist";
import { AuthScreen, SessionPending, SessionProblem } from "./components/AuthScreen";
import type { AutomationRecord } from "./components/AutomationsView";
import type { BotRunsScope } from "./components/bot/BotPanel";
import type { ChatCreateChoice } from "./components/ChatMessageComposer";
import {
  ComposerModelGateProvider,
  isModelConnectionFailure,
  MODEL_SEND_FAILED_MESSAGE,
} from "./components/ComposerModelGate";
import type { IncomingTaskDraft } from "./components/CollaborationView";
import { teamWorkspaceChoice } from "./components/collaboration-workspace-choice";
import { ConversationWorkspaceHeading } from "./components/ConversationWorkspaceHeading";
import type { CustomAgentWire } from "./components/CustomAgentsView";
import { useCustomAgentOptions } from "./custom-agent-options";
import { EmployeeLinkStatus } from "./components/EmployeeLinkStatus";
import { EmptyPersonalWorkspaceNotice } from "./components/employees/EmptyPersonalWorkspaceNotice";
import type {
  FirstRunProgressSnapshot,
  FirstRunStepId,
} from "./components/FirstRunWizard";
import type { MailboxCounts, MailboxPanelItem } from "./components/MailboxPanel";
import type { MemoryCounts } from "./components/MemoryPanel";
import type { SessionItem } from "./components/SessionsSidebar";
import { ShibaFigure } from "./components/ShibaMark";
import { isTeamScopeSection, settingsLinksForScope, settingsSectionFromSearch } from "./components/settings-section-labels";
import type { TaskHistoryItem } from "./components/TaskHistory";
import { useTheme } from "./components/ThemeProvider";
import { Tooltip } from "./components/Tooltip";
import { ContextPanel, MainCard, PanelPages, type Scope } from "./components/ui/ContextPanel";
import { ViewHeader } from "./components/ui/ViewChrome";
import type { OrganizationEmployee } from "./components/WorkOrganizationView";
import type { WorkViewMode } from "./components/WorkView";
import { contextForEmployee, taskConversationContext, taskRequest, useTaskConversation } from "./task-conversation-context";
import {
  type ConversationMode,
  readConversationMode,
  readRememberedSessionId,
  resolveRememberedSessionId,
  writeConversationMode,
  writeRememberedSessionId,
} from "./conversation-mode";
import {
  type ConversationRoomMessage,
  useConversationRoomRealtime,
} from "./conversation-room-realtime";
import { isDesktopShell, useDesktopStatus } from "./desktop-status";
import { createEmployeeAgent, employeeExamples, ONBOARDING_DISMISSED_KEY } from "./employee-setup";
import type { EmployeeTemplate } from "./employee-templates";
import { employeeRole, starterTasks } from "./employee-roles";
import { employeeJob } from "./employee-departments";
import {
  type DashboardExecutionTargetFields,
  hasComposerInput,
} from "./execution-target-input";
import { useEnrolledInvitation } from "./enrolled-invitation";
import { confirmEarlyReads, dropEarlyReads, fetchEarly, rememberSignedInAccount } from "./early-reads";
import { useFirstRunSeed } from "./first-run-seed";
import { AppShell } from "./layouts/AppShell";
import { lazyView, whenIdle } from "./lazy-view";
import {
  clearSharedGets,
  codingModelOptions,
  fetchSharedGet,
  readyConnectionOptions,
  type SetupStatus,
  sharedGetGeneration,
  useAgentsDirectory,
  useModelConfig,
} from "./live-status";
import { useLocalRunTarget } from "./local-run-target";
import { startDashboardObservability } from "./observability";
import type { OnboardingDraftRef, SelectedOnboardingDraft } from "./onboarding-draft";
import { deriveFirstRunStep, employeeChosenPatch, firstTaskSentPatch, inviteCardSeen, isTakeoverStep, markInviteCardSeen, modelSkippedPatch } from "./first-run-flow";
import { opensFirstRunHere, shouldOpenJourney } from "./onboarding-journey";
import { enableChecklist, markChecklistDone, orderChecklistItems, type ChecklistItemId } from "./onboarding-checklist";
import {
  type FirstRunProgressUpdate,
  OnboardingProgressClient,
} from "./onboarding-progress-client";
import { createCompletionDrivenPoll, documentVisibilityPause } from "./polling";
import { reuseSame } from "./same-answer";
import { useProjectContexts } from "./project-contexts";
import { resolveEmployeeLink, useEmployeeLinkRoute } from "./employee-links";
import { useHostedPagesAvailable } from "./hosted-pages-menu";
import { latestEmployeeWork } from "./agent-status";
import { useEmployeeStatusReader } from "./employee-status";
import { useCompanyBrainAvailable } from "./company-brain-available";
import type { ThreadRunState } from "./components/AgentThreadList";
import { useProjectWorkspaceRoute } from "./project-links";
import { normalizeRepositoryInput, REPOSITORY_INPUT_ERROR } from "./repository-input";
/**
 * Complete End-to-End Shiba Dashboard.
 * Approval-gated coding tasks delegated to isolated Cloudflare Sandbox containers running OpenCode.
 */
import { readRoomLink, useRoomLinkRoute } from "./room-links";
import { type RoutineSource, routineSourceFromRun } from "./routines";
import {
  activeSkillPin,
  clearSubmittedDraft,
  composerDraftScope,
  readDraft,
  readDraftReference,
  readSubmittedDraft,
  saveRepo,
  setSavedLibraryActor,
  useSavedRepos,
  useSavedSkills,
  writeDraft,
  writeSubmittedDraft,
} from "./saved";
import { singleKeyShortcutsEnabled } from "./single-key-shortcuts";
import { useSocketLiveness } from "./socket-liveness";
import { focusComposerDraft, focusVisibleComposerSoon, visibleComposerInput } from "./composer-focus";
import { queueLibraryTarget } from "./components/knowledge/library-open-intent";
import { readLastEmployee, rememberLastEmployee } from "./last-employee";
import { leaveRuntimeDraft, queueRuntimeMessage } from "./runtime-drafts";
import { quoteForReply } from "./reply-quote";
import {
  CHAT_ATTACHMENT_NOTICE,
  type ComposerSubmissionInput,
  composerTargetFields,
  dashboardCommandOutcome,
  decideComposerSubmission,
  orchestratorTaskMessage,
  resolveComposerTarget,
  type SealedEnvironment,
} from "./composer-submission";
import { PERSONAL_APPROVAL_SCOPE, useApprovalsState } from "./state/approvals";
import { type ComposerDraft, useComposerDraft } from "./state/composer-draft";
import type { NeedsYouActions } from "./components/NeedsYouEntry";
import { buildNeedsYouItems, countOpen, useNeedsYouSources } from "./state/needs-you";
import { useWorkspaceEvents } from "./state/workspace-events";
import { connectedTaskDefault } from "./supported-task-routes";
import {
  rememberLastTeamWorkspace,
  teamWorkspaceHeaders,
  teamWorkspaceRequest,
  useTeamWorkspaceDirectory,
  useTeamWorkspaceMembers,
} from "./team-workspaces-client";
import {
  DEFAULT_THREAD_ID,
  readThreadLink,
  resolveLinkedThread,
  withThreadLink,
} from "./thread-links";
import type { RetainedRun, ToolRunRecord } from "./types";
import { normalizeRunStatus, type VMRun } from "./types";
import {
  extractCompletedDiff,
  extractPendingApprovals,
  parseRepoName,
  readPromptParam,
  runsListUrl,
  statusChipClass,
  statusLabel,
} from "./ui-helpers";
import { unsubscribeFromWebPush } from "./webpush";
import { useWorkTasks } from "./work-mutations";
import { invitationFromHash } from "./auth-next";
import { takeWhoamiBootstrap } from "./whoami-bootstrap";
import { parseWorkSearch, updateWorkSearch, type WorkSearchState } from "./work-search";

/** From this width, a page has room for its list beside it (`lg`). */
const LIST_BESIDE_PAGE = "(min-width: 64rem)";

// Heavy views nobody opens first: kept out of the main chunk.
const BotRuntimeChat = lazyView(() => import("./components/bot/BotRuntimeChat").then((m) => ({ default: m.BotRuntimeChat })));
const AgentDetailsPanel = lazyView(() => import("./components/AgentDetailsPanel").then((m) => ({ default: m.AgentDetailsPanel })));
const ConnectModelDialog = lazyView(() => import("./components/ConnectModelDialog").then((m) => ({ default: m.ConnectModelDialog })), { quiet: true });
const PullRequestCard = lazyView(() => import("./components/PullRequestCard").then((m) => ({ default: m.PullRequestCard })), { quiet: true });
const ReviewFindings = lazyView(() => import("./components/ReviewFindings").then((m) => ({ default: m.ReviewFindings })), { quiet: true });
const RunProgressCard = lazyView(() => import("./components/RunProgressCard").then((m) => ({ default: m.RunProgressCard })));
const StepTimeline = lazyView(() => import("./components/StepTimeline").then((m) => ({ default: m.StepTimeline })));
const TaskComposer = lazyView(() => import("./components/TaskComposer").then((m) => ({ default: m.TaskComposer })));
const TaskConversationCard = lazyView(() => import("./components/TaskConversationCard").then((m) => ({ default: m.TaskConversationCard })));
const UiBlockQuestions = lazyView(() => import("./components/UiBlockQuestions").then((m) => ({ default: m.UiBlockQuestions })), { quiet: true });
const WorkView = lazyView(() => import("./components/WorkView").then((m) => ({ default: m.WorkView })));
const CustomAgentsView = lazyView(() => import("./components/CustomAgentsView").then((m) => ({ default: m.CustomAgentsView })));
const AnalyticsView = lazyView(() => import("./components/AnalyticsView").then((m) => ({ default: m.AnalyticsView })));
const EmployeeToolPolicyView = lazyView(() => import("./components/EmployeeToolPolicyView").then((m) => ({ default: m.EmployeeToolPolicyView })));
const DiffView = lazyView(() => import("./components/DiffView").then((m) => ({ default: m.DiffView })));
const IntegrationsView = lazyView(() => import("./components/IntegrationsView").then((m) => ({ default: m.IntegrationsView })));
const FilesView = lazyView(() => import("./components/knowledge/FilesView").then((m) => ({ default: m.FilesView })));
const JobsView = lazyView(() => import("./components/jobs/JobsView").then((m) => ({ default: m.JobsView })));
const LibraryView = lazyView(() => import("./components/knowledge/LibraryView").then((m) => ({ default: m.LibraryView })));
const NotesEditor = lazyView(() => import("./components/knowledge/NotesEditor").then((m) => ({ default: m.NotesEditor })));
const OutputsView = lazyView(() => import("./components/knowledge/OutputsView").then((m) => ({ default: m.OutputsView })));
const PagesView = lazyView(() => import("./components/knowledge/PagesView").then((m) => ({ default: m.PagesView })));
const ProjectsView = lazyView(() => import("./components/knowledge/ProjectsView").then((m) => ({ default: m.ProjectsView })));
const MemoryTab = lazyView(() => import("./components/MemoryTab").then((m) => ({ default: m.MemoryTab })));
const SpacesView = lazyView(() => import("./components/SpacesView").then((m) => ({ default: m.SpacesView })));
const SwarmDeskView = lazyView(() => import("./components/SwarmDeskView").then((m) => ({ default: m.SwarmDeskView })));
const ActivityReportView = lazyView(() => import("./components/ActivityReportView").then((m) => ({ default: m.ActivityReportView })));
const ActivityView = lazyView(() => import("./components/ActivityView").then((m) => ({ default: m.ActivityView })));
const NeedsYouView = lazyView(() => import("./components/NeedsYouView").then((m) => ({ default: m.NeedsYouView })));
const DashboardView = lazyView(() => import("./components/DashboardView").then((m) => ({ default: m.DashboardView })));
const ChiefOfStaffView = lazyView(() => import("./components/ChiefOfStaffView").then((m) => ({ default: m.ChiefOfStaffView })));
const AgentsView = lazyView(() => import("./components/AgentsView").then((m) => ({ default: m.AgentsView })));
const RemoteAccessView = lazyView(() => import("./components/RemoteAccessView").then((m) => ({ default: m.RemoteAccessView })));
const SkillsView = lazyView(() => import("./components/SkillsView").then((m) => ({ default: m.SkillsView })));
const ProvidersView = lazyView(() => import("./components/ProvidersView").then((m) => ({ default: m.ProvidersView })));
const TeamWorkspaceView = lazyView(() => import("./components/TeamWorkspaceView").then((m) => ({ default: m.TeamWorkspaceView })));
const TasksHomeView = lazyView(() => import("./components/TasksHomeView").then((m) => ({ default: m.TasksHomeView })));
const RoomApprovalReview = lazyView(() => import("./components/RoomApprovalReview").then((m) => ({ default: m.RoomApprovalReview })));
const AutomationsPanel = lazyView(() => import("./components/AutomationsView").then((m) => ({ default: m.AutomationsPanel })));
const AutomationsView = lazyView(() => import("./components/AutomationsView").then((m) => ({ default: m.AutomationsView })));
const BrowserPanel = lazyView(() => import("./components/BrowserPanel").then((m) => ({ default: m.BrowserPanel })));
const EmployeePage = lazyView(() => import("./components/employees/EmployeePage").then((m) => ({ default: m.EmployeePage })));
const FirstRunWizard = lazyView(() => import("./components/FirstRunWizard").then((m) => ({ default: m.FirstRunWizard })));
const OnboardingModal = lazyView(() => import("./components/OnboardingModal").then((m) => ({ default: m.OnboardingModal })));
const CommandPalette = lazyView(() => import("./components/palette/CommandPalette").then((m) => ({ default: m.CommandPalette })));
const RoomExecutionPanel = lazyView(() => import("./components/RoomExecutionPanel").then((m) => ({ default: m.RoomExecutionPanel })));
const InboxTab = lazyView(() => import("./components/InboxTab").then((m) => ({ default: m.InboxTab })));
const RepeatRoutineDialog = lazyView(() => import("./components/RoutinesView").then((m) => ({ default: m.RepeatRoutineDialog })));
const TeamOnboardingDraft = lazyView(() => import("./components/TeamOnboardingDraft").then((m) => ({ default: m.TeamOnboardingDraft })));
const CollaborationView = lazyView(() => import("./components/CollaborationView").then((m) => ({ default: m.CollaborationView })));
const SettingsPage = lazyView(() => import("./components/SettingsPage").then((m) => ({ default: m.SettingsPage })));
const SettingsPanel = lazyView(() => import("./components/SettingsPage").then((m) => ({ default: m.SettingsPanel })));
const MailboxPanel = lazyView(() => import("./components/area-panels").then((m) => ({ default: m.MailboxPanel })));
const MemoryPanel = lazyView(() => import("./components/area-panels").then((m) => ({ default: m.MemoryPanel })));
const FirstRunSetup = lazyView(() => import("./components/FirstRunFlow").then((m) => ({ default: m.FirstRunSetup })));
const FirstRunThreadGuide = lazyView(() => import("./components/FirstRunFlow").then((m) => ({ default: m.FirstRunThreadGuide })), { quiet: true });
const InviteTeamCard = lazyView(() => import("./components/FirstRunFlow").then((m) => ({ default: m.InviteTeamCard })), { quiet: true });
const TaskHistory = lazyView(() => import("./components/TaskHistory").then((m) => ({ default: m.TaskHistory })), { quiet: true });

const TeamStartCard = lazyView(() => import("./components/TeamStartCard").then((m) => ({ default: m.TeamStartCard })), { quiet: true });
const AccessRequestsCard = lazyView(() => import("./components/AccessRequestsCard").then((m) => ({ default: m.AccessRequestsCard })), { quiet: true });
const EmployeeOnboarding = lazyView(() => import("./components/EmployeeOnboarding").then((m) => ({ default: m.EmployeeOnboarding })), { quiet: true });
const AgentsPanel = lazyView(() => import("./components/AgentsPanel").then((m) => ({ default: m.AgentsPanel })));
const ChatsPanel = lazyView(() => import("./components/ChatsPanel").then((m) => ({ default: m.ChatsPanel })));
const SessionsSidebar = lazyView(() => import("./components/SessionsSidebar").then((m) => ({ default: m.SessionsSidebar })));
const ShortcutsDialog = lazyView(() => import("./components/ShortcutsDialog").then((m) => ({ default: m.ShortcutsDialog })), { quiet: true });
// The parts of a conversation page are one file, so they show together.
const AgentChatHeader = lazyView(() => import("./components/thread-page").then((m) => ({ default: m.AgentChatHeader })), { quiet: true });
const AgentComposerShell = lazyView(() => import("./components/thread-page").then((m) => ({ default: m.AgentComposerShell })), { quiet: true });
const AgentChatEmptyState = lazyView(() => import("./components/thread-page").then((m) => ({ default: m.AgentChatEmptyState })), { quiet: true });
const BotThreadlessState = lazyView(() => import("./components/thread-page").then((m) => ({ default: m.BotThreadlessState })));
const ChatSuggestions = lazyView(() => import("./components/thread-page").then((m) => ({ default: m.ChatSuggestions })), { quiet: true });
const ConversationRoomPresence = lazyView(() => import("./components/thread-page").then((m) => ({ default: m.ConversationRoomPresence })), { quiet: true });
const RemoteAgentStream = lazyView(() => import("./components/thread-page").then((m) => ({ default: m.RemoteAgentStream })), { quiet: true });
const RunProgressSummary = lazyView(() => import("./components/thread-page").then((m) => ({ default: m.RunProgressSummary })), { quiet: true });
const RunUsageCard = lazyView(() => import("./components/thread-page").then((m) => ({ default: m.RunUsageCard })), { quiet: true });
const ThreadTitleEditor = lazyView(() => import("./components/thread-page").then((m) => ({ default: m.ThreadTitleEditor })), { quiet: true });

// The start screen shows it beside the dashboard, so both come in one file.
export { ThemedToaster } from "./components/ThemedToaster";

type Preloadable = { preload: () => Promise<unknown>; isLoaded: () => boolean };

/** Loads view code ahead of its first render. A failure is left to that render, which loads again. */
async function preloadViews(views: readonly Preloadable[]): Promise<void> {
  await Promise.all(views.map((view) => view.preload().catch(() => undefined)));
}

/** Runs a step that needs its views on screen, such as a move of the focus: now, or once their code has loaded. */
function withViews(views: readonly Preloadable[], step: () => void): void {
  if (views.every((view) => view.isLoaded())) step();
  else void preloadViews(views).then(step);
}

/** A conversation, with either composer that can be on screen. */
const THREAD_PAGE = [
  AgentChatEmptyState, AgentChatHeader, AgentComposerShell, BotThreadlessState, ChatSuggestions,
  ConversationRoomPresence, RemoteAgentStream, RunProgressSummary, RunUsageCard, ThreadTitleEditor,
];
const THREAD_CODE = [BotRuntimeChat, StepTimeline, TaskComposer, ...THREAD_PAGE];

/** The code behind each view a URL can open, so it loads beside the session check. */
const VIEW_CODE: Partial<Record<AppNavView, readonly Preloadable[]>> = {
  // A new account starts with the setup screen.
  threads: [...THREAD_CODE, AgentsPanel, EmployeeOnboarding, FirstRunSetup],
  "custom-agents": [CustomAgentsView, AgentsPanel],
  work: [WorkView],
  home: [DashboardView, TeamStartCard],
  dashboard: [DashboardView],
  tasks: [TasksHomeView, AgentsPanel],
  team: [TeamWorkspaceView],
  inbox: [InboxTab, MailboxPanel],
  operations: [NeedsYouView],
  collaboration: [CollaborationView, ChatsPanel],
  approvals: [NeedsYouView],
  analytics: [AnalyticsView],
  activity: [ActivityView],
  diff: [DiffView],
  automations: [AutomationsView],
  jobs: [JobsView, AgentsPanel],
  files: [FilesView],
  notes: [NotesEditor],
  pages: [PagesView],
  projects: [ProjectsView],
  outputs: [OutputsView],
  memory: [MemoryTab, MemoryPanel],
  integrations: [IntegrationsView],
  skills: [SkillsView],
  agents: [AgentsView],
  spaces: [SpacesView],
  settings: [SettingsPage, SettingsPanel],
  providers: [ProvidersView, SettingsPanel],
  remote: [RemoteAccessView, SettingsPanel],
  library: [LibraryView],
};

/** Loads the pieces that people reach from any first view. */
export function preloadAppViews(): Promise<void> {
  return preloadViews([
    AccessRequestsCard, AgentDetailsPanel, AgentsPanel, BotRuntimeChat, ChatsPanel, ConnectModelDialog,
    CustomAgentsView, DashboardView, EmployeeOnboarding, FilesView, FirstRunSetup, FirstRunThreadGuide,
    IntegrationsView, InviteTeamCard, LibraryView, MailboxPanel, MemoryPanel, NeedsYouView, PullRequestCard, ReviewFindings,
    RunProgressCard, SessionsSidebar, SettingsPage, SettingsPanel, ShortcutsDialog, SkillsView, StepTimeline,
    TaskComposer, TaskConversationCard, TaskHistory, TeamStartCard, UiBlockQuestions, WorkView, ...RAIL_PARTS, ...THREAD_PAGE,
  ]);
}

const ORCHESTRATOR_AGENT = "work-orchestrator";

const SESSION_REQUEST_TIMEOUT_MS = 20_000;

// Guard for single-key shortcuts: never fire while the user is typing.
function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(el?.closest?.("input, textarea, select, [contenteditable]"));
}

function canInspectThreadRun(run: RetainedRun | undefined): boolean {
  return run !== undefined && !run.fromSharedStore && run.archivedAt === undefined;
}

function useRetainedRuns(
  refreshToken: number,
  sessionId: string,
  sessionApiAvailable: boolean,
  fullDetail: boolean,
  enabled: boolean,
): {
  runs: RetainedRun[];
  error: string | null;
  detailReady: boolean;
  listSettled: boolean;
  runsSession: string | null;
} {
  const [runs, setRuns] = useState<RetainedRun[]>([]);
  // The session whose answer produced the rows on screen. Rows stay visible
  // while a new scope loads, so anything that builds a URL from a run must read
  // this rather than the newly selected session.
  const [runsSession, setRunsSession] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [listSettled, setListSettled] = useState(false);
  // True once a full-payload response has landed while fullDetail was on.
  // Detail surfaces (the diff inspector) gate on it so a summary list can
  // never render as "this run has no diff".
  const [detailReady, setDetailReady] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setRuns([]);
      setError(null);
      setDetailReady(false);
      setRunsSession(null);
      setListSettled(true);
      return;
    }
    let cancelled = false;
    if (!fullDetail) setDetailReady(false);
    let sessionScoped = sessionApiAvailable;
    let url = runsListUrl(sessionId, sessionScoped, fullDetail);
    const load = async () => {
      try {
        let response = await fetchSharedGet(url, undefined, { generation: sharedGetGeneration("refresh", refreshToken) });
        // Backends without session-scoped runs answer 404/405; fall back to the
        // unscoped list rather than leaving the registry empty. A 404 JSON
        // {error:"Session not found."} is different — the session itself is
        // gone, so an unscoped list would show another session's runs.
        if ((response.status === 404 || response.status === 405) && sessionScoped) {
          if (await isSessionNotFoundBody(response)) {
            if (!cancelled) {
              setRuns([]);
              setRunsSession(sessionId);
              setError(null);
              setDetailReady(fullDetail);
              setListSettled(true);
            }
            return;
          }
          // Only the scope still on screen may fall back to an unscoped read;
          // a stale 405 must not pull the default store into a newer selection.
          if (cancelled) return;
          sessionScoped = false;
          url = runsListUrl(sessionId, false, fullDetail);
          response = await fetchSharedGet(url, undefined, { generation: sharedGetGeneration("refresh", refreshToken) });
        }
        if (!response.ok) throw new Error(`Runs request failed: ${response.status}`);
        const body = (await response.json()) as { runs?: RetainedRun[] };
        if (!cancelled) {
          setRuns(Array.isArray(body.runs) ? body.runs : []);
          // An unscoped answer is the default session's own store.
          setRunsSession(sessionScoped ? sessionId : DEFAULT_THREAD_ID);
          setError(null);
          setDetailReady(fullDetail);
          setListSettled(true);
        }
      } catch (fetchError: unknown) {
        if (!cancelled) {
          setError(fetchError instanceof Error ? fetchError.message : String(fetchError));
          setListSettled(true);
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [refreshToken, sessionId, sessionApiAvailable, fullDetail, enabled]);

  return {
    runs: enabled ? runs : [],
    error: enabled ? error : null,
    detailReady: enabled && detailReady,
    listSettled,
    runsSession: enabled ? runsSession : null,
  };
}

// A 404 is ambiguous: an older backend answers an unknown route with a bare
// (often non-JSON) 404, while the current Worker answers a real not-found
// with JSON {error:"Session not found."}. Only the JSON signal may be treated
// as a dead session — anything else is a safe "route unsupported" signal.
async function isSessionNotFoundBody(response: Response): Promise<boolean> {
  const body = (await response
    .clone()
    .json()
    .catch(() => null)) as { error?: unknown } | null;
  return body?.error === "Session not found.";
}

type IdentityIssue = "signin" | "unconfigured" | "unreachable" | "error";

/** Static dashboard tests set this. The browser never does, so first paint waits for /api/whoami. */
function testAgentName(): string | null {
  const name = (globalThis as { __shibaTestAgent?: unknown }).__shibaTestAgent;
  return typeof name === "string" && name !== "" ? name : null;
}
type AuthMode = "better-auth" | "access" | "none";

type IdentityResult =
  | { agent: string; auth?: AuthMode; teamMember?: boolean }
  | { issue: IdentityIssue; message: string; auth?: AuthMode };

async function fetchIdentity(attempt = 0): Promise<IdentityResult> {
  const early = attempt === 0 ? takeWhoamiBootstrap() : null;
  if (!early) dropEarlyReads();
  let res: Response;
  try {
    // manual: Cloudflare Access answers an expired session with a cross-origin
    // login redirect, which would otherwise surface as an opaque CORS failure.
    res = await (early ??
      fetch("/api/whoami", {
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(12_000),
      }));
  } catch {
    if (attempt < 1) return fetchIdentity(attempt + 1);
    return { issue: "unreachable", message: "Network error reaching /api/whoami." };
  }
  if (res.type === "opaqueredirect") {
    return { issue: "signin", message: "Sign-in required.", auth: "access" };
  }
  if (res.status === 401) {
    const body = (await res
      .clone()
      .json()
      .catch(() => null)) as { code?: unknown } | null;
    if (body?.code === "access_not_configured") {
      return { issue: "unconfigured", message: "Cloudflare Access is not configured." };
    }
    return body?.code === "better_auth"
      ? { issue: "signin", message: "Sign-in required.", auth: "better-auth" }
      : { issue: "signin", message: "Sign-in required." };
  }
  // Non-JSON means something other than the Worker answered (static host, dev proxy).
  const body = (await res.json().catch(() => null)) as {
    agent?: unknown;
    auth?: unknown;
    teamMember?: unknown;
  } | null;
  if (
    body === null ||
    res.status === 404 ||
    res.status === 502 ||
    res.status === 503 ||
    res.status === 504
  ) {
    if (attempt < 1) return fetchIdentity(attempt + 1);
    return { issue: "unreachable", message: `GET /api/whoami returned ${res.status}.` };
  }
  if (!res.ok) return { issue: "error", message: `GET /api/whoami failed with ${res.status}.` };
  const auth: AuthMode | undefined =
    body.auth === "better-auth" || body.auth === "access" || body.auth === "none"
      ? body.auth
      : undefined;
  return typeof body.agent === "string" && body.agent !== ""
    ? { agent: body.agent, auth, teamMember: body.teamMember === true }
    : { issue: "error", message: "The server did not return an agent identity." };
}

// Live tool-run records carry the delegate call's input, not a typed payload.
function toolRunInput(run: ToolRunRecord): Record<string, unknown> {
  const preview = run.inputPreview;
  return typeof preview === "object" && preview !== null && !Array.isArray(preview)
    ? (preview as Record<string, unknown>)
    : {};
}

type MainView = AppNavView;
const DEFAULT_VIEW: MainView = "custom-agents";
/** Views that carry no header of their own; the app renders the shared view header above them. */
const AREA_HEADER_VIEWS: readonly MainView[] = [
  "files",
  "notes",
  "pages",
  "projects",
  "outputs",
  "team",
  "remote",
  "employee-tools",
  "jobs",
  "chief-of-staff",
];

/** A bare /, /app or /app/ lands on the default employee's conversation, not the roster. A link that names a view is not bare. */
function isBareLanding(): boolean {
  if (typeof window === "undefined" || !["/", "/app", "/app/"].includes(window.location.pathname)) return false;
  const params = new URLSearchParams(window.location.search);
  return !params.has("view") && !params.has("tab") && viewFromUrl() === "custom-agents";
}

// Room/run links retain precedence over a view selector, including legacy /app links.
function viewFromUrl(): AppNavView | null {
  if (typeof window === "undefined") return null;
  const search = window.location.search;
  const params = new URLSearchParams(search);
  const link = readRoomLink(search);
  // A link that names only a workspace keeps the view in its path.
  const toRoom = link === "invalid" || Boolean(link?.roomId);
  if (toRoom || params.has("run") || readPromptParam(search).prompt !== null)
    return "threads";
  const view = readNavigationView(window.location.pathname, search);
  // Marketplace is part of Apps now. Its links keep their query, which picks the part to open.
  return view === "marketplace" ? "integrations" : view;
}

// WorkView writes ?view=/?task= itself; app state only seeds from them and follows back/forward.
const WORK_VIEW_MODES: readonly WorkViewMode[] = ["list", "board", "timeline", "organization"];
function workViewFromUrl(): WorkViewMode {
  if (typeof window === "undefined") return "list";
  const view = new URLSearchParams(window.location.search).get("view");
  return WORK_VIEW_MODES.find((mode) => mode === view) ?? "list";
}

function memoryViewFromUrl(): "facts" | "sources" | "sessions" | "wiki" | "brain" {
  if (typeof window !== "undefined" && isKnowledgeBrainPath(window.location.pathname)) return "brain";
  if (typeof window !== "undefined" && isKnowledgeWikiPath(window.location.pathname)) return "wiki";
  return "facts";
}

function splitNavTarget(target: string): [string, string] {
  const [pathname = "/", query = ""] = target.split("?", 2);
  return [pathname, query];
}

function mergedNavTarget(target: string, preservedSearch = "", preservedHash = ""): string {
  const [pathname, targetQuery] = splitNavTarget(target);
  const params = new URLSearchParams(targetQuery);
  for (const [key, value] of new URLSearchParams(preservedSearch).entries()) {
    if (!params.has(key)) params.append(key, value);
  }
  const query = params.toString();
  return `${pathname}${query ? `?${query}` : ""}${preservedHash}`;
}

const ANALYTICS_RUN_PARAM = "inspectRun";

const STARTER_TEMPLATES = [
  {
    icon: FlaskConical,
    label: "Fix Failing Tests",
    task: "Investigate test failures in the repository, fix the root cause, and verify all test suites pass with zero regressions.",
  },
  {
    icon: Zap,
    label: "Add Unit Tests",
    task: "Identify uncovered functions in the core modules and add thorough unit test coverage with edge case tests.",
  },
  {
    icon: Sparkles,
    label: "Refactor & Clean",
    task: "Refactor duplicate utility logic, remove unused imports and dead code, and ensure clean types across the codebase.",
  },
  {
    icon: BookOpen,
    label: "Documentation",
    task: "Review and update README and code comments to match recent API changes and architecture decisions.",
  },
];

export function App({ invitationToken: suppliedInvitation = "", signedInHere = false }: { invitationToken?: string; signedInHere?: boolean } = {}): React.JSX.Element {
  // A visitor who signs in at the bare address gets the roster, whether this
  // component or DashboardStart showed the form.
  const [landing] = useState(() => (isBareLanding() ? (signedInHere ? "roster" : "conversation") : null));
  const [invitationToken, setInvitationToken] = useState(() => suppliedInvitation || invitationFromHash());
  useEffect(() => {
    if (new URLSearchParams(window.location.hash.slice(1)).has("invite")) {
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname + window.location.search,
      );
    }
  }, []);
  const [mainView, setMainView] = useState<MainView>(() => {
    if (landing === "conversation") return "threads";
    const view = viewFromUrl();
    return view ?? DEFAULT_VIEW;
  });
  const firstView = useRef(mainView);
  // The code of every other page waits for this one, or on a slow network it delays what the person opened.
  const [firstViewLoaded, setFirstViewLoaded] = useState(false);
  useEffect(() => void preloadViews(VIEW_CODE[firstView.current] ?? []).then(() => setFirstViewLoaded(true)), []);
  const currentNavigation = useRef({ view: mainView });
  if (currentNavigation.current.view !== mainView) currentNavigation.current = { view: mainView };
  const { draft: workDraft, update: updateWorkDraft, reset: resetWorkDraft } = useComposerDraft();
  const {
    repoUrl,
    selectedSkillIds,
    baseBranch,
    publishPullRequest,
    reviewAfterPublish,
    runSetup,
    computerDisplay,
    harness,
    customAgentId,
    projectContextId,
    codingModel,
    reasoningEffort,
    envVars,
    connectionId,
    attachments,
    runTarget,
    appToolsWork,
    executionTargetKind,
    artifactWorkspaceName,
    artifactDeliverables,
  } = workDraft;
  // Read the prompt without consuming it during render: StrictMode and route
  // retries must see the same entry intent until the component commits.
  const [task, setTask] = useState(() => {
    if (typeof window === "undefined") return "";
    return readPromptParam(window.location.search).prompt ?? "";
  });
  // Reply quotes the chosen employee message above the draft, then puts the
  // caret at the end so the person types their answer under the quote.
  const replyToMessage = useCallback((text: string) => {
    setTask((current) => quoteForReply(text, current));
    window.setTimeout(() => {
      const composer = visibleComposerInput();
      if (!composer) return;
      composer.focus();
      composer.setSelectionRange(composer.value.length, composer.value.length);
    }, 0);
  }, []);
  useEffect(() => {
    const { prompt, nextSearch } = readPromptParam(window.location.search);
    if (prompt !== null) {
      const nextUrl = window.location.pathname + nextSearch + window.location.hash;
      window.history.replaceState(window.history.state, "", nextUrl);
    }
  }, []);
  const latestComposerTask = useRef(task);
  latestComposerTask.current = task;
  const [selectedOnboardingDraftRef, setSelectedOnboardingDraftRef] =
    useState<OnboardingDraftRef | null>(null);
  const latestSelectedDraftRef = useRef(selectedOnboardingDraftRef);
  latestSelectedDraftRef.current = selectedOnboardingDraftRef;
  const selectedOnboardingTaskText = useRef<string | null>(null);
  const initialComposerPrompt = useRef(task);
  const initialVideoHandoff = useRef(
    typeof window !== "undefined" && readPromptParam(window.location.search).createVideo === true,
  );
  const [videoHandoffScope, setVideoHandoffScope] = useState<string | null>(null);
  const consumeVideoHandoff = useCallback(() => setVideoHandoffScope(null), []);
  const [pendingOnboardingDraft, setPendingOnboardingDraft] =
    useState<SelectedOnboardingDraft | null>(null);
  const [incomingSlackTask, setIncomingSlackTask] = useState<IncomingTaskDraft | null>(null);
  const [computerDraftScope, setComputerDraftScope] = useState<string | null>(null);
  const taskRouteChosen = useRef(false);
  const executionTargetChosen = useRef(false);
  const handleWorkDraftChange = useCallback((patch: Partial<ComposerDraft>) => {
    if (patch.runTarget || patch.harness !== undefined || patch.codingModel !== undefined || patch.connectionId !== undefined) {
      taskRouteChosen.current = true;
    }
    if (patch.executionTargetKind) executionTargetChosen.current = true;
    if (patch.appToolsWork || patch.runTarget === "local") setComputerDraftScope(null);
    updateWorkDraft({
      ...patch,
      ...(patch.publishPullRequest ? { reviewAfterPublish: true } : {}),
      ...(patch.executionTargetKind === "artifact-workspace" ? { publishPullRequest: false, runSetup: false } : {}),
    });
  }, [updateWorkDraft]);
  // Closed until the person opens it from the header toggle.
  const [agentDetailsOpen, setAgentDetailsOpen] = useState(false);
  // A bot page can be open without its conversation: the bot has no thread yet,
  // or its thread did not answer. Both are their own states — the surface shows
  // the bot and one Start action, and the previous bot's thread chrome, composer
  // and draft stay off screen.
  const [botPage, setBotPage] = useState<"chat" | "pending" | "empty" | "unavailable">(() =>
    landing === "conversation" ? "pending" : "chat",
  );
  /** Why this bot page has no conversation, when the reason is more specific than "no thread". */
  const [botPageMessage, setBotPageMessage] = useState<string | null>(null);
  // Every selection takes a ticket; an answer that arrives after a newer
  // selection threw its ticket away is dropped.
  const sessionSelectionSeq = useRef(0);
  const [employeeOnboardingDismissed, setEmployeeOnboardingDismissed] = useState(() => {
    try {
      return localStorage.getItem(ONBOARDING_DISMISSED_KEY) === "true";
    } catch {
      return false;
    }
  });
  const dismissEmployeeOnboarding = () => {
    try {
      localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    } catch {
      /* The current session can still dismiss it. */
    }
    setEmployeeOnboardingDismissed(true);
  };
  const [initialEmployeeId, setInitialEmployeeId] = useState<string | null>(null);
  const [newAgentRequest, setNewAgentRequest] = useState(0);
  /** Set when the rail asked to hire from inside the page editor; the form opens once the editor is gone. */
  const [hireRequested, setHireRequested] = useState(false);
  const [toolPolicyIntent, setToolPolicyIntent] = useState<{
    scope: string;
    employeeId: string;
  } | null>(null);
  /** The job the Home checklist opens. The Jobs page itself starts with the first one. */
  const [startJobKind, setStartJobKind] = useState<AgentJobKind>();
  const [initialEmployeeTemplateId, setInitialEmployeeTemplateId] = useState<
    EmployeeTemplate["id"] | null
  >(null);
  const [customEndpointModels, setCustomEndpointModels] = useState<string[]>([]);
  const [attachmentsUploading, setAttachmentsUploading] = useState(false);
  const attachmentsUploadingRef = useRef(false);
  const attachmentsRef = useRef<RunAttachment[]>([]);
  attachmentsRef.current = attachments;
  const [refreshToken, setRefreshToken] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  // A hire that waited on the page editor opening only makes sense on the roster;
  // leaving for another view drops it instead of surprising the reader later.
  useEffect(() => {
    if (hireRequested && mainView !== "custom-agents") setHireRequested(false);
  }, [hireRequested, mainView]);

  const [isSubmitting, setIsSubmitting] = useState(false);
  // Queued chat follow-ups, scoped to the conversation they were typed in.
  // They are plain chat turns: each one drains in order only after the current
  // response finishes, and any work inside them still needs human approval.
  const [chatQueueItems, setChatQueueItems] = useState<
    { id: string; text: string; scope: string }[]
  >([]);
  const [chatQueuePaused, setChatQueuePaused] = useState(false);
  const chatQueueStopVersion = useRef(0);
  const [cancellingRunId, setCancellingRunId] = useState<string | null>(null);
  // Phones only: run progress and the browser panel stay behind a one-line
  // summary until opened, so the conversation and composer fit the first screen.
  const [runDetailsOpen, setRunDetailsOpen] = useState(false);
  const cancellingRunRef = useRef<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [showClearModal, setShowClearModal] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [shortcutsMounted, setShortcutsMounted] = useState(false);
  if (showShortcutsModal && !shortcutsMounted) setShortcutsMounted(true);
  const [commandMenuOpen, setCommandMenuOpen] = useState(false);
  const [commandPaletteMounted, setCommandPaletteMounted] = useState(false);
  if (commandMenuOpen && !commandPaletteMounted) setCommandPaletteMounted(true);
  const { resolvedTheme, setTheme } = useTheme();
  const theme = (resolvedTheme === "light" ? "light" : "dark") as "dark" | "light";
  const toggleTheme = () => setTheme(theme === "dark" ? "light" : "dark");

  useEffect(() => {
    document.title = "Shiba · Hire AI employees you own";
  }, []);

  // Surface transient notices through the toast channel (aria-live inside sonner).
  useEffect(() => {
    if (notice) toast(notice);
  }, [notice]);
  const [showOnboardingModal, setShowOnboardingModal] = useState(false);
  const [memoryView, setMemoryView] = useState<"facts" | "sources" | "sessions" | "wiki" | "brain">(
    memoryViewFromUrl,
  );
  const memoryViewRef = useRef(memoryView);
  if (memoryViewRef.current !== memoryView) memoryViewRef.current = memoryView;
  const [memoryCounts, setMemoryCounts] = useState<Partial<MemoryCounts>>({});
  const [mailboxFolder, setMailboxFolder] = useState("inbox");
  const [mailboxAddress, setMailboxAddress] = useState("");
  const [mailboxCounts, setMailboxCounts] = useState<Partial<MailboxCounts>>({});
  const [mailboxes, setMailboxes] = useState<MailboxPanelItem[]>([]);
  // Stable callbacks: inline ones retrigger the child loaders on every render (refetch loop).
  const handleMailboxesChange = useCallback((items: { label?: string | null }[]) => {
    setMailboxes(
      (items as MailboxPanelItem[]).map((item) => ({ ...item, label: item.label ?? undefined })),
    );
  }, []);
  const handleMemoryCountsChange = useCallback((counts: Partial<MemoryCounts>) => {
    setMemoryCounts((current) =>
      Object.entries(counts).every(([k, v]) => current[k as keyof MemoryCounts] === v)
        ? current
        : { ...current, ...counts },
    );
  }, []);
  const [selectedAutomationId, setSelectedAutomationId] = useState<string | null>(null);
  const [repeatSource, setRepeatSource] = useState<RoutineSource | null>(null);
  const [automationDraft, setAutomationDraft] = useState<{
    prompt: string;
    repoUrl: string;
  } | null>(null);
  const [automationList, setAutomationList] = useState<AutomationRecord[]>([]);
  // Settings is a full page; the section lives in ?section= and "Back to app" returns to the previous view.
  const [settingsSection, setSettingsSection] = useState<string>(() =>
    settingsSectionFromSearch(typeof window === "undefined" ? "" : window.location.search),
  );
  // An address may name a page that this workspace cannot use. It stays, and the page offers the switch.
  const settingsLinked = useRef(true);
  const [teamWorkspaceCreateOpen, setTeamWorkspaceCreateOpen] = useState(false);
  const previousViewRef = useRef<MainView>(DEFAULT_VIEW);
  const clearRoomIntentRef = useRef<() => void>(() => {});
  const closeEmployeeLinkRef = useRef<() => void>(() => {});
  const nonThreadNavigationSeq = useRef(0);
  const [analyticsRunId, setAnalyticsRunId] = useState<string | null>(() =>
    mainView === "analytics" && typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get(ANALYTICS_RUN_PARAM)
      : null,
  );
  // On a phone, Agents opens its list first. A choice in the list opens the page.
  const [phoneListOpen, setPhoneListOpen] = useState(false);
  const teamWorkspaceSelectedRef = useRef(false);
  // Apps reads its part from the address when it mounts, so a visit that keeps the view needs a new mount.
  const [appsVisit, setAppsVisit] = useState(0);
  const openView = useCallback((target: AppNavView) => {
    const view = target === "marketplace" ? "integrations" : target;
    if (view === "integrations" && currentNavigation.current.view === view && currentAppsPart() !== null) {
      window.history.pushState(null, "", appsPartPath(null));
      setAppsVisit((visit) => visit + 1);
    }
    // A team shares only the Company brain; the other memory views are personal.
    if (view === "memory" && teamWorkspaceSelectedRef.current) setMemoryView("brain");
    if (view !== "threads") nonThreadNavigationSeq.current += 1;
    setPhoneListOpen(false);
    if (view !== "threads") clearRoomIntentRef.current();
    setShowFirstRun(false);
    setAnalyticsRunId(null);
    if (view === "custom-agents") {
      employeesLandingPending.current = false;
      closeEmployeeLinkRef.current();
    }
    if (view === "settings") {
      settingsLinked.current = false;
      previousViewRef.current =
        currentNavigation.current.view === "settings"
          ? previousViewRef.current
          : currentNavigation.current.view;
    }
    setMainView(view);
  }, []);
  const openTeamWorkspaceCreate = useCallback(() => {
    setTeamWorkspaceCreateOpen(true);
    openView("team");
  }, [openView]);
  useEffect(() => {
    if (mainView !== "team") setTeamWorkspaceCreateOpen(false);
  }, [mainView]);
  // The Employees area opens the default employee's conversation; the roster stays at its own view.
  const employeesLandingRef = useRef<() => void>(() => {});
  const employeesLandingPending = useRef<boolean | null>(null);
  if (employeesLandingPending.current === null) employeesLandingPending.current = landing === "conversation";
  // The newest thread is only adopted if the thread list arrives within this window; after it the
  // empty conversation stays, so the page never jumps late.
  const [employeesLandingWaitOver, setEmployeesLandingWaitOver] = useState(false);
  useEffect(() => {
    if (!employeesLandingPending.current) return;
    const timer = window.setTimeout(() => setEmployeesLandingWaitOver(true), 1000);
    return () => window.clearTimeout(timer);
  }, []);
  const openArea = useCallback(
    (view: AppNavView) => {
      if (view === "custom-agents") employeesLandingRef.current();
      else openView(view);
    },
    [openView],
  );
  const openPhoneArea = (view: AppNavView) => {
    openArea(view);
    setPhoneListOpen(view === "custom-agents");
  };
  const closeSettings = useCallback(() => {
    setMainView((view) => (view === "settings" ? previousViewRef.current : view));
  }, []);
  // Once visited, the mailbox stays mounted (hidden) — its local state
  // (search text, selected thread, drafts) survives nav switches.
  const [inboxMounted, setInboxMounted] = useState(mainView === "inbox");
  if (mainView === "inbox" && !inboxMounted) setInboxMounted(true);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const openRunInAnalytics = useCallback(
    (runId: string) => {
      openView("analytics");
      setSelectedRunId(runId);
      setAnalyticsRunId(runId);
    },
    [openView],
  );
  const [selectedSessionId, setSelectedSessionId] = useState<string>("default");
  // A thread link is applied only once the registry confirms this viewer may open
  // it. Until then the composer stays shut: a draft restored into a socket that
  // still belongs to the default conversation would be filed in the wrong thread.
  const [pendingThreadLink, setPendingThreadLink] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const linked = readThreadLink(window.location.search);
    return linked && linked !== "invalid" && linked.threadId !== "default" ? linked.threadId : null;
  });
  const [taskHistoryItems, setTaskHistoryItems] = useState<TaskHistoryItem[]>([]);
  const [taskHistoryError, setTaskHistoryError] = useState<string | null>(null);
  const [taskHistoryLoading, setTaskHistoryLoading] = useState(false);
  const [taskHistoryOpen, setTaskHistoryOpen] = useState(false);
  const [conversationMode, setConversationModeState] = useState<ConversationMode>(() =>
    readConversationMode("default"),
  );
  // Restored during the render, not in an effect: an effect first shows the new thread
  // with the composer of the thread before it.
  const [modeSessionId, setModeSessionId] = useState(selectedSessionId);
  if (modeSessionId !== selectedSessionId) {
    setModeSessionId(selectedSessionId);
    setConversationModeState(readConversationMode(selectedSessionId));
  }
  const setConversationMode = useCallback(
    (mode: ConversationMode) => {
      setConversationModeState(mode);
      writeConversationMode(selectedSessionId, mode);
    },
    [selectedSessionId],
  );

  const { status: desktopStatus } = useDesktopStatus();
  // Only these harnesses run locally; anything else would show as a
  // deployment pin the backend then refuses.
  useEffect(() => {
    if (
      runTarget === "local" &&
      executionTargetKind === "repository" &&
      !customAgentId &&
      !["opencode", "claude-code", "codex"].includes(harness)
    )
      updateWorkDraft({ harness: "opencode" });
  }, [runTarget, harness, customAgentId, executionTargetKind, updateWorkDraft]);
  const [sessionApiAvailable, setSessionApiAvailable] = useState(false);
  const [sessionsLoaded, setSessionsLoaded] = useState(false);
  // Whose session list last settled: a ?prompt= handoff waits for this identity's.
  const [sessionsSettledFor, setSessionsSettledFor] = useState<string | null>(null);
  // The link is unconfirmed until the registry answers, so nothing may be sent yet.
  const threadLinkPending = pendingThreadLink !== null;
  const [webSessions, setWebSessions] = useState<WebThread[]>([]);
  // History navigation restores a thread from its link without a resume round trip.
  const webSessionsRef = useRef<WebThread[]>([]);
  webSessionsRef.current = webSessions;
  const selectedSessionIdRef = useRef<string>(selectedSessionId);
  selectedSessionIdRef.current = selectedSessionId;
  const [sessionRegistryOwner, setSessionRegistryOwner] = useState<string | null>(null);
  const [sessionRegistryAnswer, setSessionRegistryAnswer] = useState<{
    actor: string | null;
    failed: boolean;
  } | null>(null);

  // Uploads belong to one session; drop results that arrive after switching threads.
  const attachmentsGeneration = useRef(0);
  useEffect(() => {
    attachmentsGeneration.current += 1;
    attachmentsRef.current = [];
    updateWorkDraft({ attachments: [] });
  }, [selectedSessionId, updateWorkDraft]);

  const attachFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0 || attachmentsUploadingRef.current) return;
      const generation = attachmentsGeneration.current;
      attachmentsUploadingRef.current = true;
      setAttachmentsUploading(true);
      try {
        for (const file of files) {
          if (generation !== attachmentsGeneration.current) return;
          const current = attachmentsRef.current;
          if (current.length >= MAX_RUN_ATTACHMENTS) {
            setNotice(`A run takes at most ${MAX_RUN_ATTACHMENTS} attachments.`);
            continue;
          }
          if (file.size > MAX_RUN_ATTACHMENT_BYTES) {
            setNotice(`Attachment ${file.name} must be at most ${MAX_RUN_ATTACHMENT_BYTES} bytes.`);
            continue;
          }
          if (
            current.reduce((sum, a) => sum + a.size, 0) + file.size >
            MAX_RUN_ATTACHMENTS_TOTAL_BYTES
          ) {
            setNotice(`Attachments must total at most ${MAX_RUN_ATTACHMENTS_TOTAL_BYTES} bytes.`);
            continue;
          }
          const uploadUrl = sessionApiAvailable
            ? `/api/runs/attachments?name=${encodeURIComponent(file.name)}&session=${encodeURIComponent(selectedSessionId)}`
            : `/api/runs/attachments?name=${encodeURIComponent(file.name)}`;
          try {
            const res = await fetch(uploadUrl, {
              method: "POST",
              headers: { "content-type": "application/octet-stream" },
              body: file,
            });
            const data = (await res.json().catch(() => ({}))) as Partial<RunAttachment> & {
              error?: string;
            };
            if (generation !== attachmentsGeneration.current) return;
            if (!res.ok || !data.name || !data.sha256 || typeof data.size !== "number") {
              setNotice(data.error ?? `Failed to upload ${file.name} (${res.status}).`);
              continue;
            }
            if (attachmentsRef.current.some((a) => a.name === data.name)) {
              setNotice(`Two attachments are named ${data.name}.`);
              continue;
            }
            const next = [
              ...attachmentsRef.current,
              { name: data.name, sha256: data.sha256, size: data.size },
            ];
            attachmentsRef.current = next;
            updateWorkDraft({ attachments: next });
          } catch (error) {
            if (generation !== attachmentsGeneration.current) return;
            setNotice(
              `Failed to upload ${file.name}: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        }
      } finally {
        attachmentsUploadingRef.current = false;
        setAttachmentsUploading(false);
      }
    },
    [selectedSessionId, sessionApiAvailable, updateWorkDraft],
  );

  const removeAttachment = useCallback((name: string) => {
    const next = attachmentsRef.current.filter((a) => a.name !== name);
    attachmentsRef.current = next;
    updateWorkDraft({ attachments: next });
    if (next.length === 0) {
      setNotice((current) => current === CHAT_ATTACHMENT_NOTICE ? null : current);
    }
  }, [updateWorkDraft]);
  // Persistent workspace panel removed from the thread view; functionality promoted to standalone views.
  const [mobileSessionsOpen, setMobileSessionsOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const mobileNavTriggerRef = useRef<HTMLButtonElement | null>(null);

  // Return focus to More after the sheet unmounts, so Esc/backdrop
  // closes don't strand keyboard users on a removed element. Skip the first
  // run — the sheet never opened — or More steals focus on load.
  const mobileNavWasOpen = useRef(false);
  useEffect(() => {
    if (mobileNavOpen) {
      mobileNavWasOpen.current = true;
    } else if (mobileNavWasOpen.current) {
      mobileNavTriggerRef.current?.focus();
    }
  }, [mobileNavOpen]);
  const [globalSessionsCollapsed, setGlobalSessionsCollapsed] = useState(() =>
    typeof window !== "undefined"
      ? localStorage.getItem("shiba:sidebar-collapsed") === "true"
      : false,
  );
  const [personalThreadsCollapsed, setPersonalThreadsCollapsed] = useState(() =>
    typeof window !== "undefined"
      ? localStorage.getItem("shiba:personal-threads-sidebar-collapsed") === "true"
      : false,
  );
  const [workViewMode, setWorkViewMode] = useState<WorkViewMode>(workViewFromUrl);
  const [workInspectionRequest, setWorkInspectionRequest] = useState<WorkSearchState>();
  const [focusNewTask, setFocusNewTask] = useState(false);
  const newTaskFocused = useCallback(() => setFocusNewTask(false), []);
  useEffect(() => {
    if (mainView === "work") return;
    setWorkInspectionRequest(undefined);
    setFocusNewTask(false);
  }, [mainView]);

  // The view itself is read in the useState initializers; only the run pick needs an effect.
  useEffect(() => {
    const runParam = new URLSearchParams(window.location.search).get("run");
    if (runParam) setSelectedRunId(runParam);
  }, []);

  // The first sync rewrites a legacy /app/ URL in place (query kept for any reader); later view changes are history steps.
  const router = useRouter();
  const workSearchReplace = useRef(false);
  // Back/Forward inside Work restores a selector without changing any loaded data.
  const [workLocationTick, setWorkLocationTick] = useState(0);
  const applyWorkSelection = useCallback(
    (state: WorkSearchState, mode: "push" | "replace") => {
      const search = new URLSearchParams(window.location.search);
      search.delete("run");
      search.delete("prompt");
      const query = updateWorkSearch(search, state).toString();
      // The receipt belongs in the URL before the route changes: a route remount
      // restores the same inspector instead of depending on transient React state.
      const target = `${pathForView("work")}?${query}${window.location.hash}`;
      // A replace (bridge or fallback) lands through Work's own URL writer, so the
      // address never names an inspector the screen has not switched to yet.
      if (mode === "replace") workSearchReplace.current = true;
      else if (
        `${window.location.pathname}${window.location.search}${window.location.hash}` !== target
      )
        router.history.push(target);
      setWorkViewMode(state.view);
      setWorkInspectionRequest(state);
    },
    [router],
  );
  const writeWorkSearch = useCallback(
    (state: WorkSearchState, restore: boolean) => {
      const query = updateWorkSearch(new URLSearchParams(window.location.search), state).toString();
      // TanStack may still be flushing a handoff from Threads;
      // Work search always belongs to the canonical Work path.
      const target = `${pathForView("work")}${query ? `?${query}` : ""}${window.location.hash}`;
      if (target === `${window.location.pathname}${window.location.search}${window.location.hash}`)
        return;
      const replace = restore || workSearchReplace.current;
      workSearchReplace.current = false;
      if (replace) router.history.replace(target);
      else router.history.push(target);
    },
    [router],
  );
  const inspectWork = useCallback(
    (task: string, taskKind: "approval" | "run", tab: "approval" | "steps") => {
      applyWorkSelection({ view: "board", task, taskKind, tab }, "push");
      setMainView("work");
    },
    [applyWorkSelection],
  );

  const submitFailed = useRef(false);
  const submitInFlight = useRef(false);
  // `!fast` / `!deep` change the effort picker for one work task, then restore it.
  const oneShotEffort = useRef<{ previous: ReasoningEffort | "" } | null>(null);
  // Same request body => same commandId, so a retried POST dedupes server-side.
  const runCommand = useRef<{
    key: string;
    id: string;
    executionTarget: DashboardExecutionTargetFields["executionTarget"];
  } | null>(null);
  const clearInFlight = useRef(false);
  const [decisions, setDecisions] = useState<Record<string, boolean>>({});
  const [approvalAnnouncement, setApprovalAnnouncement] = useState("");

  // /api/runs routes by Access identity; the chat socket must use the same
  // DO name or the dashboard would read one identity's runs and chat to another.
  const [orchestratorName, setOrchestratorName] = useState<string | null>(testAgentName);
  const [identityError, setIdentityError] = useState<string | null>(null);
  const [identityIssue, setIdentityIssue] = useState<IdentityIssue | null>(null);
  // Which auth lane proved (or refused) the identity — drives the login
  // surface (better-auth form vs Access reload) and the sign-out control.
  const [authMode, setAuthMode] = useState<AuthMode | null>(null);
  const [restrictedTeamMember, setRestrictedTeamMember] = useState(false);
  // Bumping this re-runs the whoami check (retry timer, "Retry now", wake-up).
  const [identityAttempt, setIdentityAttempt] = useState(0);
  const identityFailures = useRef(0);
  const verifiedAccount = useRef<string | null>(null);
  const retryIdentity = useCallback(() => setIdentityAttempt((n) => n + 1), []);
  const signedIn = orchestratorName !== null && identityIssue === null;
  useEffect(() => {
    if (signedIn) return startDashboardObservability();
  }, [signedIn]);
  const teamIdentityAvailable =
    signedIn && /^[^\s@:]+@[^\s@:]+\.[^\s@:]+$/.test(orchestratorName ?? "");
  const teamDirectory = useTeamWorkspaceDirectory({
    actorId: teamIdentityAvailable ? (orchestratorName?.trim().toLowerCase() ?? null) : null,
    enabled: teamIdentityAvailable,
    personalAllowed: !restrictedTeamMember,
  });
  const roomRoute = useRoomLinkRoute(
    teamIdentityAvailable ? (orchestratorName?.trim().toLowerCase() ?? null) : null,
    teamDirectory,
  );
  useProjectWorkspaceRoute(teamDirectory);
  const employeeRoute = useEmployeeLinkRoute(
    teamIdentityAvailable ? (orchestratorName?.trim().toLowerCase() ?? null) : null,
    teamDirectory,
    !restrictedTeamMember,
  );
  const firstRunSeed = useFirstRunSeed({
    actorId: orchestratorName,
    enabled: signedIn && teamIdentityAvailable && !restrictedTeamMember,
  });
  const hasTeamWorkspaces = teamDirectory.workspaces.length > 0;
  useEnrolledInvitation(
    restrictedTeamMember && signedIn && teamDirectory.verified && !hasTeamWorkspaces
      ? orchestratorName
      : null,
    (id) => {
      setInvitationToken("");
      employeeRoute.clearForWorkspaceSelection(id);
      void teamDirectory.refresh().then(() => teamDirectory.selectWorkspace(id));
      openView("home");
    },
  );
  useEffect(() => {
    if (hasTeamWorkspaces && firstViewLoaded) void CollaborationView.preload();
  }, [hasTeamWorkspaces, firstViewLoaded]);
  useEffect(() => {
    clearRoomIntentRef.current = roomRoute.clearIntent;
  }, [roomRoute.clearIntent]);
  useEffect(() => {
    closeEmployeeLinkRef.current = employeeRoute.close;
  }, [employeeRoute.close]);
  useEffect(() => {
    if (mainView !== "custom-agents") employeeRoute.clearIntent();
  }, [mainView, employeeRoute.clearIntent]);
  const seededWorkspacePending = Boolean(
    firstRunSeed.result?.createdWorkspace &&
      firstRunSeed.result.workspaceId &&
      !teamDirectory.workspaces.some((item) => item.workspaceId === firstRunSeed.result?.workspaceId) &&
      !teamDirectory.error,
  );
  // The seed creates a workspace only for an account that has none, so an account with one does not wait for it.
  const seedSettled = firstRunSeed.completed || hasTeamWorkspaces;
  const workspaceAuthorityReady =
    roomRoute.ready &&
    (!teamIdentityAvailable || teamDirectory.verified) &&
    seedSettled &&
    !seededWorkspacePending;
  // A link that cannot open is an answer, not a check that still runs, so the page says so.
  const roomLinkProblem =
    teamDirectory.verified && seedSettled && !seededWorkspacePending
      ? roomRoute.problem
      : null;
  const teamWorkspaceId = teamDirectory.selectedWorkspaceId;
  teamWorkspaceSelectedRef.current = Boolean(teamWorkspaceId);
  const toolPolicyScope = JSON.stringify([orchestratorName, teamWorkspaceId]);
  useEffect(() => {
    setToolPolicyIntent((intent) =>
      mainView === "employee-tools" && intent?.scope === toolPolicyScope ? intent : null,
    );
  }, [mainView, toolPolicyScope]);
  const openEmployeePage = (id: string) => {
    if (!customAgentRecordsRef.current.some((item) => item.id === id)) return;
    openView("custom-agents");
    employeeRoute.open(id);
  };
  const openEmployeeToolPolicy = (employeeId?: string) => {
    setToolPolicyIntent(employeeId ? { scope: toolPolicyScope, employeeId } : null);
    openView("employee-tools");
  };
  const personalThreads = mainView === "threads" && !teamWorkspaceId;
  const sessionsCollapsed = personalThreads ? personalThreadsCollapsed : globalSessionsCollapsed;
  // False on a page with no list beside it, so the shortcut cannot collapse a panel nobody can see.
  const pagePanelShown = useRef(true);
  const toggleSessionsCollapsed = useCallback(() => {
    if (!pagePanelShown.current) return;
    const setCollapsed = personalThreads ? setPersonalThreadsCollapsed : setGlobalSessionsCollapsed;
    setCollapsed((current) => {
      const next = !current;
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem(
            personalThreads
              ? "shiba:personal-threads-sidebar-collapsed"
              : "shiba:sidebar-collapsed",
            String(next),
          );
        } catch {
          // Ignore storage quota or access errors in private mode
        }
      }
      return next;
    });
  }, [personalThreads]);
  const urlSynced = useRef(landing === "roster");
  const syncedView = useRef<MainView | null>(null);
  const historyTraversal = useRef(false);
  // Only a navigation the person asked for adds a history step. Restoring a
  // remembered thread, falling back from a dead link and pruning a deleted one
  // replace the entry, so the first Back press goes somewhere real.
  const threadUrlMode = useRef<"push" | "replace">("replace");
  const pushThreadUrl = useCallback(() => {
    threadUrlMode.current = "push";
  }, []);

  useEffect(() => {
    const first = !urlSynced.current;
    const viewChanged = syncedView.current !== mainView;
    // A traversal restored this address itself; rewriting or pushing over it
    // would spend the Forward entry on a duplicate.
    const traversing = historyTraversal.current;
    historyTraversal.current = false;
    syncedView.current = mainView;
    const base = mainView === "memory" ? pathForMemoryView(memoryView) : pathForView(mainView);
    if (mainView === "settings") {
      const params = new URLSearchParams(first ? window.location.search : "");
      params.set("section", settingsSection);
      const target = `${base}?${params.toString()}${first ? window.location.hash : ""}`;
      if (window.location.pathname + window.location.search + window.location.hash === target) {
        urlSynced.current = true;
        return;
      }
      if (first || window.location.pathname === base) router.history.replace(target);
      else router.history.push(target);
      urlSynced.current = true;
      return;
    }
    if (mainView === "threads") {
      // A shared room — and a team workspace, where every thread is a room —
      // carries its own link; a private session id never goes in that address.
      const shared = Boolean(teamWorkspaceId) || readRoomLink(window.location.search) !== null;
      // An unconfirmed private link keeps the address it arrived with; rewriting
      // it now would drop the selector the reader just followed. A shared
      // destination has nothing to confirm and drops the stray selector at once.
      if (threadLinkPending && !shared) {
        urlSynced.current = true;
        return;
      }
      // A resume from Chat must keep the previous entry intact for Back.
      if (botPage === "pending" && !shared && !viewChanged) return;
      // Query state belongs to the view that set it, so a view change starts
      // clean — except when the browser itself restored the query.
      const kept = traversing || first || !viewChanged ? window.location.search : "";
      // A bot page with no thread has no conversation to point at, so it keeps no
      // session selector in the address.
      const query = withThreadLink(kept, shared || botPage !== "chat" ? null : selectedSessionId);
      const path = query ? `${base}?${query}` : base;
      const push = !traversing && ((viewChanged && !first) || threadUrlMode.current === "push");
      threadUrlMode.current = "replace";
      urlSynced.current = true;
      if (window.location.pathname + window.location.search === path) return;
      if (push) router.history.push(path);
      else router.history.replace(path + window.location.hash);
      return;
    }
    if (mainView === "analytics") {
      urlSynced.current = true;
      if (traversing) return;
      const keep = first || !viewChanged;
      const params = new URLSearchParams(keep ? window.location.search : "");
      if (analyticsRunId) params.set(ANALYTICS_RUN_PARAM, analyticsRunId);
      else params.delete(ANALYTICS_RUN_PARAM);
      const [analyticsPath, analyticsBaseQuery] = splitNavTarget(base);
      const hostedParams = new URLSearchParams(analyticsBaseQuery);
      for (const [key, value] of params.entries()) hostedParams.set(key, value);
      const query = hostedParams.toString();
      const target = `${analyticsPath}${query ? `?${query}` : ""}${keep ? window.location.hash : ""}`;
      if (window.location.pathname + window.location.search + window.location.hash === target)
        return;
      if (first) router.history.replace(target);
      else router.history.push(target);
      return;
    }
    urlSynced.current = true;
    const [basePath] = splitNavTarget(base);
    if (
      window.location.pathname === basePath &&
      readNavigationView(window.location.pathname, window.location.search) === mainView
    )
      return;
    const target = mergedNavTarget(
      base,
      first ? window.location.search : "",
      first ? window.location.hash : "",
    );
    if (window.location.pathname + window.location.search + window.location.hash === target) return;
    if (first) router.history.replace(target);
    else router.history.push(target);
  }, [
    mainView,
    memoryView,
    settingsSection,
    selectedSessionId,
    analyticsRunId,
    botPage,
    teamWorkspaceId,
    threadLinkPending,
    router,
  ]);

  useEffect(() => {
    const onPop = () => {
      const view = viewFromUrl();
      const nextView = view ?? DEFAULT_VIEW;
      // The URL-sync effect consumes this flag, but it only runs when the view
      // changes. A same-view traversal (project to project, task to task) would
      // leave the flag armed, and the next navigation — opening Analytics, say —
      // would mistake itself for a traversal and keep the stale Projects address.
      const nextMemoryView = memoryViewFromUrl();
      const memoryModeChanged = view === "memory" && nextMemoryView !== memoryViewRef.current;
      if (nextView !== syncedView.current || memoryModeChanged) historyTraversal.current = true;
      if (view === "memory") setMemoryView(nextMemoryView);
      setWorkLocationTick((tick) => tick + 1);
      setWorkViewMode(workViewFromUrl());
      setAnalyticsRunId(
        view === "analytics"
          ? new URLSearchParams(window.location.search).get(ANALYTICS_RUN_PARAM)
          : null,
      );
      setPhoneListOpen(false);
      if (isBareLanding()) employeesLandingRef.current();
      else setMainView(nextView);
      if (view === "analytics") return;
      if (view === "settings") {
        settingsLinked.current = true;
        setSettingsSection(settingsSectionFromSearch(window.location.search));
      }
      if (readRoomLink(window.location.search) !== null) return;
      const linked = readThreadLink(window.location.search);
      // A dead link — deleted, or never ours to open — restores the default
      // session and says why, instead of stranding Back/Forward on a thread
      // this viewer cannot see. Replacing the entry keeps Forward intact.
      const unavailable =
        linked === "invalid" ||
        (linked !== null &&
          linked.threadId !== DEFAULT_THREAD_ID &&
          !webSessionsRef.current.some((session) => session.id === linked.threadId));
      if (unavailable) {
        setSelectedSessionId(DEFAULT_THREAD_ID);
        writeRememberedSessionId(DEFAULT_THREAD_ID);
        setSelectedRunId(null);
        setNotice(
          "That thread isn't available to you. It may belong to another workspace or have been deleted.",
        );
        const query = withThreadLink(window.location.search, null);
        const path = `${pathForView("threads")}${query ? `?${query}` : ""}`;
        if (window.location.pathname + window.location.search !== path)
          router.history.replace(path + window.location.hash);
        return;
      }
      // A selector-less /threads/ is the default session, not "keep whatever is open".
      const target = linked?.threadId ?? (view === "threads" ? "default" : null);
      if (!target || target === selectedSessionIdRef.current) return;
      setSelectedSessionId(target);
      writeRememberedSessionId(target);
      setSelectedRunId(null);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [router]);
  useEffect(() => {
    // The personal task queue must never execute in a team workspace.
    if (teamWorkspaceId && mainView === "tasks") setMainView("work");
  }, [teamWorkspaceId, mainView]);
  // Settings opened from a menu, or kept open while the workspace changes, moves to General when the last page is not for a team.
  useEffect(() => {
    if (mainView === "settings" && teamWorkspaceId && !settingsLinked.current)
      setSettingsSection((section) => (isTeamScopeSection(section) ? section : "workspace"));
  }, [mainView, teamWorkspaceId]);
  // The directory forgets its selection when switching to Personal; keep the last team separately for the Workspace tab.
  useEffect(() => {
    if (teamWorkspaceId && orchestratorName)
      rememberLastTeamWorkspace(orchestratorName.trim().toLowerCase(), teamWorkspaceId);
  }, [teamWorkspaceId, orchestratorName]);
  const teamWorkspace = teamDirectory.workspaces.find(
    (item) => item.workspaceId === teamWorkspaceId,
  );
  useEffect(() => {
    setMailboxCounts({});
    setMailboxes([]);
    setMemoryCounts({});
  }, [orchestratorName]);
  const currentSlackTask =
    incomingSlackTask?.workspaceId === teamWorkspaceId &&
    incomingSlackTask.actorId === orchestratorName?.trim().toLowerCase()
      ? incomingSlackTask
      : null;
  useEffect(() => setIncomingSlackTask(null), [teamWorkspaceId, orchestratorName]);
  const privateDataEnabled =
    signedIn &&
    workspaceAuthorityReady &&
    !teamDirectory.error &&
    !teamWorkspaceId &&
    !restrictedTeamMember;
  // A team member opens most of the same pieces, so both scopes wait only for verified access.
  const accessVerified = signedIn && workspaceAuthorityReady;
  const preloadReady = accessVerified && firstViewLoaded;
  useEffect(() => {
    if (preloadReady) return whenIdle(() => void preloadAppViews());
  }, [preloadReady]);
  // Someone with neither a team nor private data has nothing to read yet.
  const readAheadFor = preloadReady && (teamWorkspaceId || privateDataEnabled) ? orchestratorName?.trim().toLowerCase() : undefined;
  useEffect(() => {
    if (!readAheadFor) return;
    const controller = new AbortController();
    const cancel = whenIdle(() => void preloadAppViews().then(async () => {
      // A tab that nobody looks at does not ask for pages that nobody opens.
      if (controller.signal.aborted || document.hidden) return;
      const { readPagesAhead } = await import("./read-ahead");
      await readPagesAhead({ actorId: readAheadFor, workspaceId: teamWorkspaceId || undefined, signal: controller.signal });
    }).catch(() => undefined));
    return () => { cancel(); controller.abort(); };
  }, [readAheadFor, teamWorkspaceId]);
  useEffect(() => {
    if (accessVerified && teamIdentityAvailable && orchestratorName) rememberSignedInAccount(orchestratorName.trim().toLowerCase());
  }, [accessVerified, teamIdentityAvailable, orchestratorName]);
  const scope: Scope = teamWorkspaceId ? "workspace" : "personal";
  setSavedLibraryActor(privateDataEnabled ? orchestratorName : null);
  const savedRepos = useSavedRepos(privateDataEnabled ? orchestratorName : null);
  const savedSkills = useSavedSkills(privateDataEnabled ? orchestratorName : null);
  const selectableSkills = privateDataEnabled
    ? savedSkills.skills.filter((skill) => skill.status === "active")
    : [];
  const visibleWebSessions =
    privateDataEnabled && sessionRegistryOwner === orchestratorName ? webSessions : [];
  const activeSurfaceKey = JSON.stringify([
    signedIn ? orchestratorName : null,
    teamWorkspaceId,
    privateDataEnabled,
  ]);
  const activeSurfaceScopeRef = useRef({ key: activeSurfaceKey });
  if (activeSurfaceScopeRef.current.key !== activeSurfaceKey)
    activeSurfaceScopeRef.current = { key: activeSurfaceKey };
  const slackTaskSurface = activeSurfaceScopeRef.current;
  const adoptSlackTask = (text: string) => {
    if (
      activeSurfaceScopeRef.current !== slackTaskSurface ||
      !signedIn ||
      !teamWorkspaceId ||
      !orchestratorName ||
      typeof text !== "string" ||
      !text.trim()
    )
      return;
    setIncomingSlackTask({
      id: crypto.randomUUID(),
      workspaceId: teamWorkspaceId,
      actorId: orchestratorName.trim().toLowerCase(),
      text,
    });
    setMainView("threads");
    setConversationMode("work");
  };
  const openSlackHandoff = (roomId: string, handoffId: string) => {
    if (
      activeSurfaceScopeRef.current !== slackTaskSurface ||
      !signedIn ||
      !teamWorkspaceId ||
      !orchestratorName ||
      !/^room_[a-f0-9]{24}$/.test(roomId) ||
      !/^scx_[a-f0-9]{32}$/.test(handoffId)
    )
      return;
    roomRoute.clear();
    setIncomingSlackTask(null);
    setSharedRoomId(roomId);
    setSharedHandoffId(handoffId);
    setSharedEmployeeId(undefined);
    setShowFirstRun(false);
    setMainView("threads");
    setConversationMode("work");
  };
  const stageTeamSetupTask = (draft: TeamOnboardingTask) => {
    if (
      activeSurfaceScopeRef.current !== slackTaskSurface ||
      !signedIn ||
      !teamWorkspaceId ||
      !orchestratorName ||
      draft.workspaceId !== teamWorkspaceId ||
      draft.actorId !== orchestratorName.trim().toLowerCase() ||
      draft.expiresAt <= Date.now()
    )
      return;
    setIncomingSlackTask({
      id: crypto.randomUUID(),
      workspaceId: draft.workspaceId,
      actorId: draft.actorId,
      text: draft.text,
      source: "team-onboarding",
      draftTaskId: draft.draftTaskId,
      draftTaskVersion: draft.draftTaskVersion,
      progressRevision: draft.progressRevision,
      expiresAt: draft.expiresAt,
    });
    setSharedHandoffId(undefined);
    setSharedEmployeeId(undefined);
    setShowFirstRun(false);
    setMainView("threads");
    setConversationMode("work");
  };
  const sharedRoomScope = JSON.stringify([orchestratorName, teamWorkspaceId]);
  const [sharedRoom, setSharedRoom] = useState<{ id: string; scope: string }>();
  const sharedRoomId = sharedRoom?.scope === sharedRoomScope ? sharedRoom.id : undefined;
  const [roomMention, setRoomMention] = useState<{
    id: string;
    roomId: string;
    agentId: string;
    scope: string;
  }>();
  const incomingRoomMention = roomMention?.scope === sharedRoomScope ? roomMention : undefined;
  const setSharedRoomId = useCallback(
    (id: string | undefined) => {
      setSharedRoom((current) => {
        if (!id) return undefined;
        return current?.id === id && current.scope === sharedRoomScope
          ? current
          : { id, scope: sharedRoomScope };
      });
    },
    [sharedRoomScope],
  );
  const [sharedHandoffId, setSharedHandoffId] = useState<string | undefined>();
  const [sharedEmployeeId, setSharedEmployeeId] = useState<string | undefined>();
  const sharedWork = useWorkTasks(
    signedIn ? orchestratorName : null,
    teamWorkspaceId,
    signedIn &&
      // A team's menu shows on every page which employees are working or need someone.
      (Boolean(teamWorkspaceId) ||
        mainView === "work" ||
        mainView === "dashboard" ||
        mainView === "home" ||
        mainView === "custom-agents"),
  );
  useEffect(() => {
    setSharedHandoffId(undefined);
    setSharedEmployeeId(undefined);
  }, [teamWorkspaceId, orchestratorName]);
  // The composer of a personal thread is the only reader. Once read, the list stays for the next visit.
  const projectsOpened = useRef(false);
  if (mainView === "threads") projectsOpened.current = true;
  const projectContexts = useProjectContexts(privateDataEnabled && projectsOpened.current ? orchestratorName : null);
  useEffect(() => updateWorkDraft({ projectContextId: "" }), [signedIn, orchestratorName, updateWorkDraft]);
  // Per-session composer draft: a scope change loads that scope's draft
  // instead of writing the old text into it; otherwise edits persist after 300 ms idle.
  const composerScope =
    privateDataEnabled && orchestratorName
      ? composerDraftScope(orchestratorName, selectedSessionId)
      : null;
  const useCloudComputer =
    runTarget === "sandbox" && computerDraftScope !== null && computerDraftScope === composerScope;
  useEffect(() => {
    setWorkInspectionRequest(undefined);
  }, [orchestratorName, teamWorkspaceId, selectedSessionId]);
  const quickDraft = useRef<{ scope: string; text: string } | null>(null);
  const draftScope = useRef<string | null>(null);
  const [restoredComposerScope, setRestoredComposerScope] = useState<string | null>(null);
  const composerVisible = composerScope !== null && restoredComposerScope === composerScope;
  const chatMessagesRef = useRef<readonly { id: string }[]>([]);
  const pendingDraft = useRef<{
    ownerId: string;
    scope: string;
    text: string;
    onboardingDraft: OnboardingDraftRef | null;
  } | null>(null);
  const submittedComposerDraft = useRef<{
    scope: string;
    text: string;
    reference: OnboardingDraftRef | null;
  } | null>(null);
  const flushDraft = useCallback(() => {
    const pending = pendingDraft.current;
    pendingDraft.current = null;
    if (pending) writeDraft(pending.scope, pending.text, pending.onboardingDraft, pending.ownerId);
  }, []);
  useEffect(() => {
    // A ?prompt= handoff waits for the session list: a remembered or linked
    // thread decides which composer it lands in.
    if (composerScope && initialComposerPrompt.current && sessionsSettledFor !== orchestratorName)
      return;
    if (draftScope.current !== composerScope) {
      flushDraft(); // the old scope's unwritten keystrokes land before switching
      const handoff = composerScope ? initialComposerPrompt.current : "";
      const keepCurrentTask =
        !handoff && draftScope.current === null && composerScope !== null && task !== "";
      draftScope.current = composerScope;
      setRestoredComposerScope(composerScope);
      if (composerScope && submittedComposerDraft.current?.scope !== composerScope) {
        const recovered = readSubmittedDraft(composerScope);
        // A reload ends the request without a response. Its outbox text becomes a
        // normal draft again, unless the browser already has a newer draft there.
        if (recovered) {
          const delivered = recovered.chatMessageId
            ? chatMessagesRef.current.some((message) => message.id === recovered.chatMessageId)
            : false;
          if (delivered) {
            clearSubmittedDraft(composerScope);
          } else {
            const existing = readDraft(composerScope);
            // Keep the outbox when its recovery write cannot reach storage; a later
            // reload can retry instead of losing the only persistent copy.
            if (existing || writeDraft(composerScope, recovered.text, recovered.onboardingDraft ?? null)) clearSubmittedDraft(composerScope);
          }
        }
      }
      const quick = quickDraft.current?.scope === composerScope ? quickDraft.current : null;
      const saved = composerScope ? readDraft(composerScope) : "";
      // The handoff joins an unsent draft below it instead of replacing it.
      const withHandoff = saved.trim() && saved !== handoff ? `${saved}\n\n${handoff}` : handoff;
      const restored = quick ? quick.text : handoff ? withHandoff : keepCurrentTask ? task : saved;
      quickDraft.current = null;
      if (composerScope) {
        if (handoff && !quick && initialVideoHandoff.current) {
          setVideoHandoffScope(composerScope);
          setConversationMode("chat");
        }
        initialComposerPrompt.current = "";
        initialVideoHandoff.current = false;
      }
      selectedOnboardingTaskText.current = restored;
      setTask(restored);
      if (composerScope && handoff)
        writeDraft(composerScope, restored, null, orchestratorName ?? "");
      setSelectedOnboardingDraftRef(
        composerScope && !keepCurrentTask && !handoff
          ? readDraftReference(composerScope)
          : null,
      );
      return;
    }
    if (!composerScope) return;
    if (quickDraft.current?.scope === composerScope && quickDraft.current.text === task)
      quickDraft.current = null;
    const linked = task === selectedOnboardingTaskText.current ? selectedOnboardingDraftRef : null;
    if (selectedOnboardingDraftRef && !linked) setSelectedOnboardingDraftRef(null);
    pendingDraft.current = {
      ownerId: orchestratorName ?? "",
      scope: composerScope,
      text: task,
      onboardingDraft: linked,
    };
    // An emptied composer (submit or clear) flushes now; typing waits for 300 ms idle.
    if (!task.trim()) return flushDraft();
    const timer = window.setTimeout(flushDraft, 300);
    return () => window.clearTimeout(timer);
  }, [
    composerScope,
    sessionsSettledFor,
    task,
    selectedOnboardingDraftRef,
    flushDraft,
    setConversationMode,
  ]);
  // A failed submit restores its text only into the session it came from.
  const restoreDraft = useCallback(
    (scope: string, text: string, reference?: OnboardingDraftRef | null): boolean => {
      const persistRecoveredDraft = () => {
        if (readDraft(scope)) return true;
        return writeDraft(scope, text, reference);
      };
      if (draftScope.current !== scope) return persistRecoveredDraft();
      // Newer composer state wins over the failed submission. In that case the
      // old outbox no longer needs to be kept as a recovery copy.
      if (latestComposerTask.current !== "" && latestComposerTask.current !== text) return true;
      const selected = latestSelectedDraftRef.current;
      if (
        selected &&
        (selected.draftTaskId !== reference?.draftTaskId ||
          selected.version !== reference?.version)
      )
        return true;
      const persisted = persistRecoveredDraft();
      selectedOnboardingTaskText.current = text;
      setSelectedOnboardingDraftRef(reference ?? null);
      setTask((current) => (current === "" ? text : current));
      return persisted;
    },
    [],
  );
  // A submit moves its text into a small outbox rather than saving it as a
  // normal draft. The composer clears visually at once; only success removes
  // the outbox, while failure or reload can return the text as a draft without
  // overwriting any follow-up draft the user writes meanwhile.
  const preserveComposerForSubmit = useCallback(
    (scope: string, text: string, reference: OnboardingDraftRef | null, chatMessageId?: string) => {
      const persisted = writeSubmittedDraft(scope, text, reference, orchestratorName ?? "", chatMessageId);
      if (persisted) {
        if (pendingDraft.current?.scope === scope) pendingDraft.current = null;
        writeDraft(scope, "", null, orchestratorName ?? "");
      }
      submittedComposerDraft.current = { scope, text, reference };
      setTask("");
    },
    [orchestratorName],
  );
  const finishComposerSubmit = useCallback((scope: string, text: string) => {
    const submitted = submittedComposerDraft.current;
    if (submitted?.scope !== scope || submitted.text !== text) return;
    clearSubmittedDraft(scope);
    submittedComposerDraft.current = null;
  }, []);
  const abandonComposerSubmit = useCallback(
    (scope: string, text: string, reference?: OnboardingDraftRef | null) => {
      const submitted = submittedComposerDraft.current;
      if (submitted?.scope !== scope || submitted.text !== text) return;
      // Persist before clearing the outbox: a failed fetch can reject while the
      // page is already unloading, so a React-state-only restore may never flush.
      if (restoreDraft(scope, text, reference ?? submitted.reference)) clearSubmittedDraft(scope);
      // Drop the in-memory marker even when persistence failed. Keeping the
      // outbox lets a later scope restore or reload retry recovery.
      submittedComposerDraft.current = null;
    },
    [restoreDraft],
  );
  const customAgentsEnabled =
    signedIn &&
    workspaceAuthorityReady &&
    !teamDirectory.error &&
    (!restrictedTeamMember || Boolean(teamWorkspaceId));
  const {
    agents: customAgentRecords,
    refresh: refreshCustomAgents,
    revalidate: revalidateCustomAgents,
    applyAgent: applyCustomAgentRecord,
    loading: customAgentsLoading,
    error: customAgentsError,
  } = useCustomAgentOptions(
    customAgentsEnabled,
    teamWorkspaceId || undefined,
    orchestratorName ?? undefined,
  );
  const linkedEmployeeId =
    employeeRoute.link && employeeRoute.link !== "invalid" ? employeeRoute.link.employeeId : null;
  const linkedWorkspaceId =
    employeeRoute.link && employeeRoute.link !== "invalid" ? (employeeRoute.link.workspaceId ?? "") : null;
  const archivedLookup =
    linkedEmployeeId !== null &&
    linkedWorkspaceId === teamWorkspaceId &&
    customAgentsEnabled &&
    !customAgentsLoading &&
    !customAgentsError &&
    !customAgentRecords.some((record) => record.id === linkedEmployeeId);
  const archivedAgents = useCustomAgentOptions(
    archivedLookup,
    teamWorkspaceId || undefined,
    orchestratorName ?? undefined,
    true,
  );
  const employeeSection =
    employeeRoute.link && employeeRoute.link !== "invalid"
      ? (employeeRoute.link.section ?? "chat")
      : "chat";
  const employeeLinkTarget = resolveEmployeeLink(employeeRoute.link, {
    actorId: teamIdentityAvailable ? (orchestratorName?.trim().toLowerCase() ?? null) : null,
    directory: teamDirectory,
    personalAllowed: !restrictedTeamMember,
    agents: {
      enabled: customAgentsEnabled,
      loading: customAgentsLoading || (archivedLookup && archivedAgents.loading),
      error: customAgentsError ?? (archivedLookup ? archivedAgents.error : null),
      records: archivedLookup ? [...customAgentRecords, ...archivedAgents.agents] : customAgentRecords,
    },
  });
  const pageEditorId = employeeRoute.editing && employeeLinkTarget.kind === "found" && employeeLinkTarget.employee.archivedAt === undefined
    ? employeeLinkTarget.employee.id : null;
  const personalWorkspaceEmpty =
    !teamWorkspaceId &&
    customAgentsEnabled &&
    !customAgentsLoading &&
    !customAgentsError &&
    customAgentRecords.length === 0;
  const taskConversation = useTaskConversation(mainView, employeeLinkTarget.kind);
  const taskConversationBrief = employeeLinkTarget.kind === "found"
    ? contextForEmployee(taskConversation.context, teamWorkspaceId, employeeLinkTarget.employee.id)
    : null;
  const employeeWorkspaceMembers = useTeamWorkspaceMembers(
    teamWorkspaceId,
    orchestratorName ?? null,
    mainView === "jobs" || (customAgentsEnabled && mainView === "custom-agents" &&
      (employeeLinkTarget.kind === "found" || employeeLinkTarget.kind === "none")),
  );
  // The seed may add a workspace and starter agents; reload both lists so they appear without a page refresh.
  const handledSeed = useRef<object | null>(null);
  useEffect(() => {
    const seeded = firstRunSeed.result;
    if (!seeded || handledSeed.current === seeded) return;
    handledSeed.current = seeded;
    // The early reads left before the seed added this.
    if (seeded.createdWorkspace || seeded.createdAgents.length > 0) dropEarlyReads();
    if (seeded.createdWorkspace) void teamDirectory.refresh();
    if (seeded.createdAgents.length > 0) refreshCustomAgents();
  }, [firstRunSeed.result, teamDirectory.refresh, refreshCustomAgents]);
  const customAgentPickerOptions = useMemo(
    () =>
      customAgentRecords.map((agent) => ({
        id: agent.id,
        name: agent.config.name,
        slug: agent.slug,
        emoji: agent.config.emoji,
        mascotPreset: agent.config.mascotPreset,
        avatar: agent.config.avatar,
        look: agent.config.look,
        roleTemplateId: agent.config.roleTemplateId,
        expectedDeliverables: agent.config.expectedDeliverables,
      })),
    [customAgentRecords],
  );
  const workEmployees: OrganizationEmployee[] = useMemo(
    () =>
      customAgentRecords.map((record) => ({
        id: record.id,
        name: record.config.name,
        role:
          employeeJob(record) ?? "AI employee",
        emoji: record.config.emoji,
        slug: record.slug,
        config: record.config,
      })),
    [customAgentRecords],
  );
  const {
    localRunAvailable,
    targetMachineId: selectedLocalMachineId,
    computers: localComputers,
    paired: pairedLocalComputers,
    loading: localComputersLoading,
    error: localComputersError,
    selectMachine: selectLocalMachine,
    refresh: refreshLocalComputers,
  } = useLocalRunTarget({
    harness: customAgentId
      ? (customAgentRecords.find((profile) => profile.id === customAgentId)?.config.harness ?? "")
      : harness,
    desktopStatus,
    enabled: privateDataEnabled,
    live: mainView === "threads",
    identityKey: orchestratorName ?? "",
  });
  const [launchBlocked, setLaunchBlocked] = useState(false);
  const [toolSetup, setToolSetup] = useState<SetupStatus["toolSetup"] | null>(null);
  const [chatLookupIds, setChatLookupIds] = useState<ChatLookupId[]>([]);
  useEffect(() => {
    setChatLookupIds((current) =>
      current.includes("browser") ? current.filter((id) => id !== "browser") : current,
    );
  }, [orchestratorName, selectedSessionId]);
  const chatLookups = useMemo(
    () => chatLookupOptions(toolSetup ?? null, chatLookupIds),
    [toolSetup, chatLookupIds],
  );
  // The lookup toggles must not change the submit callback's identity after mount:
  // StrictMode render retries restore the composer draft against it.
  const chatLookupsRef = useRef(chatLookups);
  chatLookupsRef.current = chatLookups;
  // Deployment-reported provider readiness for the guided journey. These are the
  // same reads the composer gates a launch on; no key or token value lands here.
  const [providerReadiness, setProviderReadiness] = useState<{
    ready: boolean;
    pending: boolean;
    /** The read failed; the guide offers a retry instead of claiming "not connected". */
    error: boolean;
    label: string | null;
    findings: { severity: string; message: string; fix?: string }[];
  }>({ ready: false, pending: true, error: false, label: null, findings: [] });
  // Bumped when something outside this render can change readiness: a provider
  // screen mutation, the guide reopening, or the window regaining focus.
  const [providerReadinessRevision, setProviderReadinessRevision] = useState(0);
  // The server's answer to "does this account have a usable model?"
  // (`modelRoute.ready` on /api/setup/status). Only a definite "no" blocks the
  // chat composers; a failed or missing answer leaves sending to report itself.
  const [modelRouteMissing, setModelRouteMissing] = useState(false);
  const refreshProviderReadiness = useCallback(
    () => setProviderReadinessRevision((value) => value + 1),
    [],
  );
  useEffect(() => {
    if (!privateDataEnabled) {
      setLaunchBlocked(false);
      setModelRouteMissing(false);
      return;
    }
    let cancelled = false;
    const read = (path: string) =>
      fetchSharedGet(path, undefined, { generation: sharedGetGeneration("provider", providerReadinessRevision) }).then((response) => {
        if (!response.ok) throw new Error(`${path} answered ${response.status}`);
        return response.json() as Promise<unknown>;
      });
    void Promise.all([read("/api/setup/status"), read("/api/providers")])
      .then(([setup, providers]) => {
        if (cancelled) return;
        setToolSetup((setup as SetupStatus | null)?.toolSetup ?? null);
        setModelRouteMissing((setup as SetupStatus | null)?.modelRoute?.ready === false);
        const gateway = Boolean(
          setup &&
            typeof setup === "object" &&
            (setup as { gateway?: { token?: boolean } }).gateway?.token,
        );
        const list =
          providers && typeof providers === "object"
            ? (providers as { providers?: { label?: string; connection?: { phase?: string } }[] })
                .providers
            : undefined;
        const connected =
          Array.isArray(list) &&
          list.some((provider) => provider.connection?.phase === "connected");
        setLaunchBlocked(!gateway && !connected);
        const connectedProvider = Array.isArray(list)
          ? list.find((provider) => provider.connection?.phase === "connected")
          : undefined;
        const findings =
          setup && typeof setup === "object"
            ? (
                (
                  setup as {
                    doctor?: { findings?: { severity: string; message: string; fix?: string }[] };
                  }
                ).doctor?.findings ?? []
              ).filter((finding) => finding.severity !== "ok")
            : [];
        setProviderReadiness({
          ready: gateway || Boolean(connectedProvider),
          pending: false,
          error: false,
          label: connectedProvider?.label ?? (gateway ? "this deployment's gateway" : null),
          findings,
        });
        const personalDefault = connectedTaskDefault(providers as AcpProvidersSnapshot | null);
        if (!taskRouteChosen.current) {
          updateWorkDraft({
            harness: personalDefault?.harness ?? "opencode",
            codingModel: personalDefault?.defaultModel ?? "",
          });
        }
      })
      .catch(() => {
        // A failed read says so; it never passes for "no provider configured" and
        // never silently keeps an older answer as if it were current.
        if (!cancelled) {
          setProviderReadiness((previous) => ({ ...previous, pending: false, error: true }));
          setModelRouteMissing(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [privateDataEnabled, providerReadinessRevision, updateWorkDraft]);
  // Readiness can change in another tab or in a provider flow this view does not
  // own, so a returning window re-asks instead of trusting the first answer.
  useEffect(() => {
    if (!privateDataEnabled) return;
    let lastReturn = 0;
    const recheck = () => {
      if (document.visibilityState !== "visible") return;
      // One return sends both events, a moment apart. The first one reads at once.
      const now = Date.now();
      if (now - lastReturn < 1_000) return;
      lastReturn = now;
      refreshProviderReadiness();
    };
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", recheck);
    return () => {
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", recheck);
    };
  }, [privateDataEnabled, refreshProviderReadiness]);
  // Personal chat composers wait for a usable model. A team's chat runs on the
  // company's own AI key and gates itself (EmployeeChatSection), so this
  // account's providers never gate it.
  // "Connect a model" opens the provider list in a dialog, so the person stays
  // in the thread they were writing in.
  const [connectModelOpen, setConnectModelOpen] = useState(false);
  // Mounted from the first opening, so a failed load of its code cannot break a page that never shows it.
  const [connectModelMounted, setConnectModelMounted] = useState(false);
  if (connectModelOpen && !connectModelMounted) setConnectModelMounted(true);
  const composerModelGate = useMemo(
    () => ({
      blocked: modelRouteMissing && !teamWorkspaceId,
      onConnect: () => setConnectModelOpen(true),
    }),
    [modelRouteMissing, teamWorkspaceId],
  );
  // Read inside the send callback without changing its identity.
  const modelReadyRef = useRef(false);
  modelReadyRef.current = providerReadiness.ready && !modelRouteMissing;
  // First-run progress belongs to the authenticated account; activation also
  // requires an explicitly approved artifact, not just setup dismissal/run completion.
  const [showFirstRun, setShowFirstRun] = useState(false);
  // Completed work this account already has outside onboarding means it is not a
  // first-run account. The runs read settles after the progress read, so the
  // answer is remembered and applied when it lands.
  const returningWorkRef = useRef(false);
  // Only a guide that opened itself is closed by a later runs read; a guide the
  // person opened from the rail or the account menu is theirs to keep open.
  const journeyAutoOpened = useRef(false);
  const [showLegacyFirstRun, setShowLegacyFirstRun] = useState(false);
  const [storedFirstRunProgress, setFirstRunProgress] = useState<FirstRunProgressSnapshot | null>(
    null,
  );
  const [firstRunProgressOwner, setFirstRunProgressOwner] = useState<string | null>(null);
  const firstRunProgress =
    firstRunProgressOwner === orchestratorName ? storedFirstRunProgress : null;
  const setupScope = useRef("");
  setupScope.current = JSON.stringify([orchestratorName, teamWorkspaceId, privateDataEnabled]);
  const nativePersonalSetup = authMode === "better-auth" && privateDataEnabled;
  const setupStatus = nativePersonalSetup && firstRunProgress ? deriveOnboardingStatus(firstRunProgress) : null;
  const requiredSetupSteps = setupStatus?.steps.filter((step) => !step.optional) ?? [];
  const setupTotal = requiredSetupSteps.length;
  const setupDone = setupStatus ? setupTotal - setupStatus.remaining.length : null;
  const firstRunProgressClient = useRef<OnboardingProgressClient | null>(null);
  if (!firstRunProgressClient.current) {
    firstRunProgressClient.current = new OnboardingProgressClient(
      (input, init) => fetch(input, init),
      setFirstRunProgress,
    );
  }
  const refreshFirstRunProgress = useCallback(async (): Promise<void> => {
    await firstRunProgressClient.current?.read();
  }, []);
  const refreshSetupAfterProviderChange = useCallback(() => {
    refreshProviderReadiness();
    if (nativePersonalSetup) void refreshFirstRunProgress().catch(() => {});
  }, [nativePersonalSetup, refreshFirstRunProgress, refreshProviderReadiness]);
  const updateFirstRunProgress = useCallback((body: FirstRunProgressUpdate): Promise<void> => {
    return (
      firstRunProgressClient.current?.update(body) ??
      Promise.reject(new Error("Onboarding progress client is unavailable."))
    );
  }, []);
  const resumeFirstRunProgress = useCallback(
    () => updateFirstRunProgress({ action: "resume" }),
    [updateFirstRunProgress],
  );
  const saveFirstRunStep = useCallback(
    (currentStep: FirstRunStepId) => updateFirstRunProgress({ action: "step", currentStep }),
    [updateFirstRunProgress],
  );
  const checklistScope = teamWorkspaceId || orchestratorName;
  const checklistScopes = useMemo(
    // Keep both the exact personal checklist key and the canonical actor id: Access can
    // return a mixed-case email, while workspace actors are lowercase.
    () => [...new Set([checklistScope ?? "", orchestratorName ?? "", orchestratorName?.trim().toLowerCase() ?? ""].filter(Boolean))],
    [checklistScope, orchestratorName],
  );
  // First-task completion means a prepared task: saving any answer already assigns a draft ID,
  // so the draft's ID alone must never count as a started task.
  const draftTaskPrepared = firstRunProgress?.draftTask?.preparedAt != null;
  const dismissFirstRunProgress = useCallback(
    (currentStep: FirstRunStepId) => {
      // Skipping the advanced setup guide earns the checklist just like skipping the setup conversation.
      if (checklistScope) enableChecklist(checklistScope, draftTaskPrepared);
      return updateFirstRunProgress({ action: "dismiss", currentStep });
    },
    [checklistScope, draftTaskPrepared, updateFirstRunProgress],
  );
  const dismissOutcomeSetup = useCallback(
    () => {
      if (checklistScope) enableChecklist(checklistScope, draftTaskPrepared);
      return updateFirstRunProgress({ action: "dismiss" });
    },
    [checklistScope, draftTaskPrepared, updateFirstRunProgress],
  );
  // Closing setup without finishing or skipping is still an abandon for now: the checklist
  // carries the remaining steps, so closing must unlock it too.
  const closeFirstRunSetup = useCallback(() => {
    if (checklistScope) enableChecklist(checklistScope, draftTaskPrepared);
    setShowFirstRun(false);
  }, [checklistScope, draftTaskPrepared]);
  // Finishing setup (a prepared first task) or skipping it both earn the checklist.
  const draftPreparedAt = firstRunProgress?.draftTask?.preparedAt ?? null;
  const setupDismissedAt = firstRunProgress?.dismissedAt ?? null;
  useEffect(() => {
    // Only credit progress owned by the current orchestrator; a stale snapshot from the previous
    // workspace must not enable or complete the new workspace's checklist. Personal progress never
    // credits a team workspace: team completion comes from staging a verified team task.
    if (!checklistScope || teamWorkspaceId || firstRunProgressOwner !== orchestratorName) return;
    if (draftPreparedAt !== null) enableChecklist(checklistScope, true);
    // A saved dismissal from before the checklist existed still counts as skipping setup.
    else if (setupDismissedAt !== null) enableChecklist(checklistScope, false);
  }, [checklistScope, teamWorkspaceId, draftPreparedAt, setupDismissedAt, firstRunProgressOwner, orchestratorName]);
  const openFirstRun = useCallback(() => {
    journeyAutoOpened.current = false;
    refreshProviderReadiness();
    if (authMode === "better-auth") {
      setMainView("threads");
      setShowFirstRun(true);
    } else if (teamWorkspaceId) {
      // Access users cannot use the native saved team setup draft; their finishable path is the real Work board.
      openView("work");
    } else {
      setMainView("threads");
      setShowLegacyFirstRun(true);
    }
  }, [authMode, openView, refreshProviderReadiness, teamWorkspaceId]);
  const canonicalOnboardingDraft = firstRunProgress?.draftTask;
  const preparedOnboardingSelection: SelectedOnboardingDraft | null =
    firstRunProgress?.draftTaskId && canonicalOnboardingDraft?.preparedAt
      ? {
          draftTaskId: firstRunProgress.draftTaskId,
          version: canonicalOnboardingDraft.version,
          draftTask: canonicalOnboardingDraft,
        }
      : null;
  const activeOnboardingRef =
    selectedOnboardingDraftRef &&
    task === selectedOnboardingTaskText.current &&
    firstRunProgress?.draftTaskId === selectedOnboardingDraftRef.draftTaskId &&
    canonicalOnboardingDraft?.version === selectedOnboardingDraftRef.version &&
    canonicalOnboardingDraft.preparedAt
      ? selectedOnboardingDraftRef
      : null;
  const onboardingExecutionIssue =
    selectedOnboardingDraftRef && !activeOnboardingRef
      ? "The linked first task draft is unavailable or changed. Review and select its saved version, or remove the link before sending."
      : activeOnboardingRef && canonicalOnboardingDraft
        ? !canonicalOnboardingDraft.employeeId
          ? "Configure an employee, then choose it in the saved setup draft before starting this goal."
          : canonicalOnboardingDraft.employeeId !== customAgentId
            ? "Launch the employee selected in this goal before starting work."
            : customAgentRecords.find((profile) => profile.id === customAgentId)?.version !==
                canonicalOnboardingDraft.employeeVersion
              ? "The employee changed. Review its saved version in setup before starting this goal."
              : null
        : null;
  const applyOnboardingDraft = useCallback(
    (selection: SelectedOnboardingDraft, replace = false) => {
      if (
        firstRunProgress?.draftTaskId !== selection.draftTaskId ||
        firstRunProgress.draftTask?.version !== selection.version ||
        !firstRunProgress.draftTask.preparedAt
      ) {
        setNotice("The first task draft changed. Review its saved version before using it.");
        openFirstRun();
        return;
      }
      if (!composerScope) {
        setNotice("Sign in before selecting a task draft.");
        return;
      }
      const text = onboardingTaskText(firstRunProgress.draftTask);
      if (!replace && task.trim() && task !== text) {
        setPendingOnboardingDraft(selection);
        setShowFirstRun(false);
        setMainView("threads");
        setConversationMode("work");
        return;
      }
      const reference = { draftTaskId: selection.draftTaskId, version: selection.version };
      selectedOnboardingTaskText.current = text;
      setSelectedOnboardingDraftRef(reference);
      setTask(text);
      writeDraft(composerScope, text, reference);
      setPendingOnboardingDraft(null);
      setShowFirstRun(false);
      setMainView("threads");
      setConversationMode("work");
    },
    [firstRunProgress, task, composerScope, openFirstRun, setConversationMode],
  );
  const resumeSetupStep = async (step: OnboardingStepStatus): Promise<void> => {
    const scope = setupScope.current;
    const navigation = currentNavigation.current;
    const stillCurrent = () =>
      scope === setupScope.current && navigation === currentNavigation.current;
    const target = step.target;
    try {
      if (target.kind === "setup") {
        // The first-run flow works out its own step from saved progress, so a
        // brief step opens the flow where it stands without writing anything.
        if (stillCurrent()) openFirstRunFlow();
      } else if (target.view === "custom-agents") {
        setInitialEmployeeTemplateId(firstRunProgress?.draftTask?.employeeTemplateId ?? null);
        openView("custom-agents");
      } else if (
        (target.view === "threads" || target.view === "work") &&
        preparedOnboardingSelection
      ) {
        applyOnboardingDraft(preparedOnboardingSelection);
      } else {
        openView(target.view);
      }
    } catch {
      if (stillCurrent()) setNotice("Setup could not be opened. Please try again.");
    }
  };
  useEffect(() => {
    if (authMode !== "better-auth" || !privateDataEnabled || orchestratorName === null) {
      firstRunProgressClient.current?.reset();
      setFirstRunProgressOwner(null);
      setShowFirstRun(false);
      return;
    }
    firstRunProgressClient.current?.reset();
    setFirstRunProgress(null);
    setFirstRunProgressOwner(orchestratorName);
    const navigation = currentNavigation.current;
    let cancelled = false;
    void firstRunProgressClient
      .current!.read()
      .then((progress) => {
        if (!cancelled && progress) {
          // A prepared draft does not end the flow: the journey resumes at approval
          // and result. Only a recorded deliverable review or an explicit dismissal
          // stops it opening, and so does a completed run this account already has
          // outside onboarding — that check needs the runs read, which may land later.
          const show =
            progress.activatedAt === null &&
            progress.dismissedAt === null &&
            !returningWorkRef.current;
          if (navigation === currentNavigation.current && opensFirstRunHere(navigation.view)) {
            journeyAutoOpened.current = show;
            setShowFirstRun(show);
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFirstRunProgress(null);
          if (navigation === currentNavigation.current && opensFirstRunHere(navigation.view)) {
            setShowFirstRun(true);
          }
        }
      });
    return () => {
      cancelled = true;
    };
  }, [authMode, orchestratorName, privateDataEnabled]);

  // Better-auth lane sign-out: clears the session cookie, then re-runs
  // whoami — the 401 that follows lands on AuthScreen again.
  const handleSignOut = useCallback(async () => {
    closeSettings();
    flushDraft();
    await unsubscribeFromWebPush().catch(() => {});
    await authClient.signOut().catch(() => {});
    firstRunProgressClient.current?.reset();
    setTask("");
    setSelectedOnboardingDraftRef(null);
    setPendingOnboardingDraft(null);
    setComputerDraftScope(null);
    setAutomationDraft(null);
    setWebSessions([]);
    setSessionRegistryOwner(null);
    clearSharedGets();
    setOrchestratorName(null);
    setAuthMode(null);
    setIdentityIssue("signin");
    retryIdentity();
  }, [retryIdentity, flushDraft]);
  // "Sign in again" on a 401 list load. Only modes that can sign someone in get
  // it: Better Auth signs out to the sign-in screen, Access reloads through its
  // login. A server without sign-in gets no button.
  const signInAgain =
    authMode === "better-auth"
      ? () => void handleSignOut()
      : authMode === "access"
        ? () => window.location.reload()
        : undefined;
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    void fetchIdentity().then((result) => {
      if (cancelled) return;
      if ("agent" in result) {
        const account = result.agent.trim().toLowerCase();
        if (verifiedAccount.current !== null && verifiedAccount.current !== account) {
          // SDK chat and private third-party widgets own independent caches.
          // A new document clears all of them before another account can render.
          flushDraft();
          clearSharedGets();
          setSavedLibraryActor(null);
          setOrchestratorName(null);
          setIdentityIssue(null);
          setAuthMode(null);
          window.location.reload();
          return;
        }
        verifiedAccount.current = account;
        confirmEarlyReads(account);
        identityFailures.current = 0;
        setOrchestratorName(result.agent);
        setAuthMode(result.auth ?? null);
        setRestrictedTeamMember(result.teamMember === true);
        if (result.teamMember && !viewFromUrl()) setMainView("team");
        setIdentityError(null);
        setIdentityIssue(null);
        return;
      }
      setIdentityError(result.message);
      setIdentityIssue(result.issue);
      if (result.auth) setAuthMode(result.auth);
      if (result.issue === "signin" || result.issue === "unconfigured") return;
      const delay = Math.min(30_000, 1_000 * 2 ** identityFailures.current);
      identityFailures.current += 1;
      timer = window.setTimeout(() => setIdentityAttempt((n) => n + 1), delay);
    });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [identityAttempt]);

  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );

  const refreshRuns = useCallback(() => setRefreshToken((token) => token + 1), []);
  // Counts returns to this tab for the lists without a poll. Tasks, approvals and agents
  // poll, and a poll reads by itself when the tab shows again.
  const [tabReturns, setTabReturns] = useState(0);
  // DO state broadcasts hint that runs/approvals changed: trailing 150 ms debounce,
  // at most one refetch per second, and a steady burst still fires within ~1 s.
  const invalidateTimer = useRef<number | undefined>(undefined);
  const invalidateSince = useRef<number | undefined>(undefined);
  const lastInvalidateRefresh = useRef(0);
  const invalidateSoon = useCallback(() => {
    const now = Date.now();
    invalidateSince.current ??= now;
    window.clearTimeout(invalidateTimer.current);
    const due = Math.max(
      lastInvalidateRefresh.current + 1000,
      Math.min(now + 150, invalidateSince.current + 1000),
    );
    invalidateTimer.current = window.setTimeout(() => {
      invalidateTimer.current = undefined;
      invalidateSince.current = undefined;
      lastInvalidateRefresh.current = Date.now();
      refreshRuns();
    }, due - now);
  }, [refreshRuns]);
  useEffect(() => () => window.clearTimeout(invalidateTimer.current), []);

  const activeWebSession = visibleWebSessions.find((session) => session.id === selectedSessionId);
  const sessionCustomAgentId = threadAgentId(activeWebSession);
  useEffect(() => {
    // A bot page owns its bot. Pruning a dead thread resets the session to the
    // default one, and restoring the selected conversation's bot there would put
    // Shiba's name and Start action on the recovery surface of the bot the reader
    // actually opened.
    if (botPage !== "chat") return;
    // Also restore when the registry arrives after mount, not only on sidebar clicks.
    updateWorkDraft({ customAgentId: sessionCustomAgentId });
  }, [selectedSessionId, sessionCustomAgentId, botPage, updateWorkDraft]);
  const builtinTaskDefaults = useRef<{
    harness: string;
    codingModel: string;
    connectionId: string;
    repoUrl: string;
    runTarget: "sandbox" | "local";
  } | null>(null);
  const applyThreadProfile = useCallback((profile: CustomAgentWire) => {
    taskRouteChosen.current = true;
    updateWorkDraft({
      harness: profile.config.harness ?? "",
      codingModel: profile.config.codingModel ?? "",
      connectionId: profile.config.connectionId ?? "",
      repoUrl: profile.config.defaultRepoUrl ?? "",
      publishPullRequest: false,
      runTarget: "sandbox",
    });
  }, [updateWorkDraft]);
  useAgentThreadDefaults(
    selectedSessionId,
    sessionCustomAgentId,
    customAgentRecords,
    applyThreadProfile,
  );
  const chatAgentName = activeWebSession?.agentName ?? orchestratorName;
  const chatAgentNameRef = useRef(chatAgentName);
  chatAgentNameRef.current = chatAgentName;
  const resetToolEventsRef = useRef<(() => void) | null>(null);
  const agent = useAgent({
    agent: ORCHESTRATOR_AGENT,
    // Until /api/whoami resolves, don't connect at all — the Worker 403s any
    // name that isn't the caller's identity, so a placeholder DO name just
    // produces a 403 burst on every load.
    name: chatAgentName ?? "identity-pending",
    enabled: privateDataEnabled,
    onStateUpdate: invalidateSoon,
    onIdentityChange: () => resetToolEventsRef.current?.(),
    minReconnectionDelay: 1000,
    maxReconnectionDelay: 30_000,
  });
  useSocketLiveness(agent, privateDataEnabled, invalidateSoon);
  const chat = useAgentChat({
    agent,
    // Skip the /get-messages prefetch while the DO name is the pending
    // placeholder — it 403s by design. The socket object lags one render
    // behind a thread switch (it swaps in an effect), so gate on the active
    // base or named-session agent and discard responses from a previous thread.
    getInitialMessages: ({ name, url }) =>
      !privateDataEnabled ? Promise.resolve([]) : loadThreadMessages(name, url, chatAgentNameRef),
    // The stream-resume probe goes out on mount. Sent on the closed placeholder
    // socket, it is buffered and then dropped when the socket swaps to the real
    // thread, so only probe once the socket is the active thread's.
    resume: privateDataEnabled && agent.name === chatAgentName,
    onError: () => {
      submitFailed.current = true;
    },
  });
  chatMessagesRef.current = chat.messages;
  // Three views of one response, kept distinct on purpose: `chatStreaming`
  // ignores a submitted turn that has not started streaming yet, and only
  // `chatResponseActive` also waits out a resumable-stream recovery.
  const chatStreaming = chat.isStreaming || chat.status === "streaming";
  const chatInFlight = chatStreaming || chat.status === "submitted";
  const chatResponseActive = chatInFlight || chat.isRecovering;
  const receiveRoomMessage = useCallback(
    (message: ConversationRoomMessage) => {
      chat.setMessages((current) =>
        current.some((item) => item.id === message.messageId)
          ? current
          : [
              ...current,
              {
                id: message.messageId,
                role: "user",
                metadata: { shibaRoomViewerId: message.viewerId, shibaPeerChat: true },
                parts: [{ type: "text", text: message.text }],
              },
            ],
      );
    },
    [chat.setMessages],
  );
  const conversationRealtime = useConversationRoomRealtime({
    sessionId: selectedSessionId,
    enabled: privateDataEnabled && mainView === "work",
    typingText: task,
    messages: chat.messages,
    onMessage: receiveRoomMessage,
  });
  const {
    viewerId: realtimeViewerId,
    status: realtimeStatus,
    viewers: realtimeViewers,
    remoteStream: realtimeRemoteStream,
    startStream: startRealtimeStream,
    finishStream: finishRealtimeStream,
  } = conversationRealtime;
  const { runsById, resetLocalState: resetToolEvents } = useAgentToolEvents({ agent });
  resetToolEventsRef.current = resetToolEvents;
  // agents/react keeps reported tool runs after the socket changes, and the socket swaps one
  // render after the thread does. Runs reported for one thread must not be shown, reviewed or
  // linked under the next, so they count only while both the thread and its socket are the ones
  // that reported them.
  const toolEventsScope = useMemo(() => ({ agent, chatAgentName }), [agent, chatAgentName]);
  const [toolEventsReportedFor, setToolEventsReportedFor] = useState(toolEventsScope);
  const toolEventsCurrent = toolEventsReportedFor === toolEventsScope;
  const toolSocketMatches = agent.identified && agent.name === chatAgentName;
  useEffect(() => {
    if (toolEventsCurrent) return;
    resetToolEvents();
    setToolEventsReportedFor(toolEventsScope);
  }, [toolEventsCurrent, toolEventsScope, resetToolEvents]);
  const appToolsContext = useMemo(
    () => ({
      sessionId: selectedSessionId,
      session: activeWebSession,
      sessionAvailable:
        sessionApiAvailable && sessionsLoaded && sessionRegistryOwner === orchestratorName,
      employeeId: customAgentId,
      profile: customAgentRecords.find((profile) => profile.id === customAgentId),
      profilesUnavailable: customAgentsLoading || Boolean(customAgentsError),
      socketName: agent.name,
      connected:
        orchestratorName !== null &&
        agent.identified &&
        !agent.connectionError &&
        agent.readyState === 1,
      hasPreparedContext: Boolean(activeOnboardingRef && !onboardingExecutionIssue),
    }),
    [
      selectedSessionId,
      activeWebSession,
      sessionApiAvailable,
      sessionsLoaded,
      sessionRegistryOwner,
      orchestratorName,
      customAgentId,
      customAgentRecords,
      customAgentsLoading,
      customAgentsError,
      agent.name,
      agent.identified,
      agent.connectionError,
      agent.readyState,
      activeOnboardingRef,
      onboardingExecutionIssue,
    ],
  );

  useEffect(() => {
    if (!privateDataEnabled) {
      setSessionsLoaded(true);
      setSessionRegistryAnswer(null);
      return;
    }
    setSessionsLoaded(false);
    let cancelled = false;
    let answer: { actor: string | null; failed: boolean } | null = null;
    fetchEarly("/api/sessions", { cache: "no-store", credentials: "same-origin", signal: AbortSignal.timeout(SESSION_REQUEST_TIMEOUT_MS) })
      .then(async (response) => {
        // Older backends have no sessions API: stay on the implicit default
        // session and use unscoped run routes instead of erroring.
        if (response.status === 404 || response.status === 405) {
          answer = { actor: orchestratorName, failed: false };
          if (!cancelled) setSessionApiAvailable(false);
          return;
        }
        // A signed-out page must not toast a 401. whoami owns the sign-in screen.
        if (response.status === 401) return;
        if (!response.ok) throw new Error(`Sessions request failed: ${response.status}`);
        const body = (await response.json()) as {
          sessions?: WebThread[];
        };
        answer = { actor: orchestratorName, failed: false };
        if (!cancelled) {
          setSessionRegistryOwner(orchestratorName);
          setSessionApiAvailable(true);
          const nextSessions = Array.isArray(body.sessions) ? body.sessions : [];
          setWebSessions(nextSessions);
          // A link outranks the remembered thread, and only a listed thread opens.
          const linked = readThreadLink(window.location.search);
          const linkedId = linked && linked !== "invalid" ? linked.threadId : null;
          const restoredSessionId = linkedId
            ? resolveLinkedThread(linkedId, nextSessions)
            : resolveRememberedSessionId(readRememberedSessionId(), nextSessions);
          setSelectedSessionId(restoredSessionId);
          setPendingThreadLink(null);
          writeRememberedSessionId(restoredSessionId);
          if (linkedId && restoredSessionId !== linkedId) {
            setNotice(
              "That thread isn't available to you. It may belong to another workspace or have been deleted.",
            );
          }
          // The mount-time fetch can run pre-auth (e.g. AuthScreen up); once a
          // later attempt succeeds, drop the failure it toasted.
          setNotice((n) => (n?.startsWith("Sessions request failed") ? null : n));
        }
      })
      .catch((error: unknown) => {
        answer = { actor: orchestratorName, failed: true };
        if (!cancelled) setNotice(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (!cancelled) {
          setSessionsLoaded(true);
          setSessionsSettledFor(orchestratorName);
          setSessionRegistryAnswer(answer);
          setPendingThreadLink(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [privateDataEnabled, orchestratorName]);
  // Inspectors need the retained details; other surfaces use the summary projection.
  const {
    runs: fetchedRuns,
    error: runsError,
    detailReady: runsDetailReady,
    listSettled,
    runsSession,
  } = useRetainedRuns(
    refreshToken + tabReturns,
    selectedSessionId,
    sessionApiAvailable,
    mainView === "diff" || mainView === "work",
    privateDataEnabled,
  );
  // Rows outlive the session they were read from, so every consumer reads this
  // one gated list: while another session's answer is pending, a run from the
  // previous session is not on screen to be linked, reviewed or measured.
  const runsStale = runsSession !== null && runsSession !== selectedSessionId;
  const retainedRuns = runsStale ? [] : fetchedRuns;
  const humanActorId = orchestratorName ? `human:${orchestratorName.trim().toLowerCase()}` : null;
  const createdSharedTask = Boolean(
    teamWorkspaceId &&
      humanActorId &&
      sharedWork.tasks.some((task) =>
        task.activity?.some((entry) => entry.kind === "created" && entry.actorId === humanActorId),
      ),
  );
  const firstTaskBacked = Boolean(
    createdSharedTask ||
      (!teamWorkspaceId &&
        (firstRunProgress?.draftTask?.preparedAt != null ||
          firstRunProgress?.firstSuccessfulRunAt ||
          retainedRuns.length > 0)),
  );
  useEffect(() => {
    // Completion is a one-way onboarding fact: scoped task/run lists can disappear during navigation.
    if (checklistScope && firstTaskBacked) markChecklistDone(checklistScope, "first-task");
  }, [checklistScope, firstTaskBacked]);
  const legacyWorkSettled =
    listSettled &&
    retainedRuns.some((candidate) => !candidate.draftTaskId && candidate.status === "completed");
  returningWorkRef.current = returningWorkRef.current || legacyWorkSettled;
  // A late runs read closes a guide that opened itself, never one the person
  // opened or navigated in.
  useEffect(() => {
    if (!listSettled) return;
    const opens = shouldOpenJourney({
      activated: firstRunProgress?.activatedAt != null,
      dismissed: firstRunProgress?.dismissedAt != null,
      hasSettledRun: legacyWorkSettled,
    });
    if (opens) return;
    if (!journeyAutoOpened.current) return;
    journeyAutoOpened.current = false;
    setShowFirstRun(false);
  }, [
    listSettled,
    legacyWorkSettled,
    firstRunProgress?.activatedAt,
    firstRunProgress?.dismissedAt,
  ]);
  const threadOpening = botPage === "pending";
  useEffect(() => {
    if (!privateDataEnabled) {
      setTaskHistoryItems([]);
      setTaskHistoryError(null);
      setTaskHistoryLoading(false);
      return;
    }
    // The history does not show while a thread opens, and the thread that opens has its own.
    if (mainView !== "threads" || threadOpening) return;
    let cancelled = false;
    setTaskHistoryLoading(true);
    const scopeQuery =
      sessionApiAvailable && selectedSessionId !== "default"
        ? `?session=${encodeURIComponent(selectedSessionId)}`
        : "";
    const load = async () => {
      try {
        const refreshQuery = scopeQuery
          ? `${scopeQuery}&refresh=${refreshToken}`
          : `?refresh=${refreshToken}`;
        const response = await fetchSharedGet(`/api/tasks${refreshQuery}`);
        const body = (await response.json().catch(() => ({}))) as {
          tasks?: TaskHistoryItem[];
          error?: string;
        };
        if (!response.ok)
          throw new Error(body.error ?? `Task history request failed: ${response.status}`);
        if (!cancelled) {
          const tasks = Array.isArray(body.tasks) ? body.tasks : [];
          setTaskHistoryItems((current) => reuseSame(current, tasks));
          setTaskHistoryError(null);
        }
      } catch (error: unknown) {
        if (!cancelled)
          setTaskHistoryError(error instanceof Error ? error.message : String(error));
      } finally {
        if (!cancelled) setTaskHistoryLoading(false);
      }
    };
    const poll = createCompletionDrivenPoll({
      intervalMs: 5_000,
      load,
      pause: documentVisibilityPause(),
    });
    return () => {
      cancelled = true;
      poll.stop();
    };
  }, [refreshToken, selectedSessionId, sessionApiAvailable, privateDataEnabled, mainView, threadOpening]);
  // The menu counts what needs the person on every page, so the approvals are read on every page.
  const approvalsEnabled = privateDataEnabled;
  const workspaceEventsEnabled =
    Boolean(teamWorkspaceId) &&
    (mainView === "tasks" || mainView === "work" || mainView === "threads");
  const workspaceLive = useWorkspaceEvents({
    workspaceId: teamWorkspaceId || null,
    enabled: workspaceEventsEnabled,
    onEvent: (event) => {
      if (
        event.kind.startsWith("run.") ||
        event.kind.startsWith("approval.") ||
        event.kind.startsWith("ask_user.")
      ) {
        refreshRuns();
      }
    },
    onReconnect: refreshRuns,
  });
  const {
    approvals: storedApprovals,
    decided: decidedStoredApprovals,
    error: storedApprovalsError,
    settled: storedApprovalsSettled,
    loaded: storedApprovalsLoaded,
    decisions: storedApprovalDecisions,
  } = useApprovalsState(refreshToken, approvalsEnabled, workspaceLive, {
    scope: PERSONAL_APPROVAL_SCOPE,
    // A receipt on screen outlives the list: its linked run may not exist yet,
    // and forgetting it would clear the inspector and re-open the decision.
    isRetained: (approvalId) =>
      approvalId === parseWorkSearch(new URLSearchParams(window.location.search)).task,
    onDecisionOutcome: (outcome, _approval, approved) => {
      if (outcome.status === "ignored") return;
      if (outcome.status === "conflict") {
        setNotice("Someone is already working on this branch. Queue, start a new branch, or cancel.");
        return;
      }
      if (outcome.status === "recorded") {
        setApprovalAnnouncement(
          approved
            ? outcome.result === "queued"
              ? "Approved — the request is queued behind another run on this branch."
              : "Approved — the request is executing."
            : "Rejected — nothing will execute.",
        );
        setNotice(null);
      } else {
        setNotice(`${approved ? "Approval" : "Rejection"} could not be recorded: ${outcome.message}`);
      }
      refreshRuns();
    },
  });
  const storedDecisionReceipts = storedApprovalDecisions.receipts;
  // An approval receipt resolves to its own linked run from the URL alone, so a
  // refresh, Back or a fresh tab lands where the original decision did. Exact
  // approvalId match only: no substitute run, and nothing to replay.
  useEffect(() => {
    if (mainView !== "work" || !privateDataEnabled) return;
    const state = parseWorkSearch(new URLSearchParams(window.location.search));
    if (!state.task || state.taskKind === "run" || state.taskKind === "session") return;
    // Only an approved run-kind receipt can be superseded by its run, and only
    // when exactly one retained run claims it; anything else stays on the receipt.
    // Run-only evidence waits for a successful approvals read: until then the
    // receipt's kind and outcome are unknown, not absent.
    const local = storedDecisionReceipts[state.task];
    if (!local && !storedApprovalsLoaded) return;
    const recorded =
      storedApprovals.find((item) => item.approvalId === state.task) ??
      decidedStoredApprovals.find((item) => item.approvalId === state.task);
    const kind = local ? local.kind : recorded?.kind;
    const approved = local
      ? local.result !== "rejected"
      : recorded
        ? recorded.status === "approved"
        : true;
    if (!approved || (kind !== undefined && kind !== "run")) return;
    const linked = retainedRuns.filter((item) => item.approval?.approvalId === state.task);
    if (linked.length !== 1) return;
    applyWorkSelection(
      { view: state.view, task: linked[0]!.runId, taskKind: "run", tab: "steps" },
      "replace",
    );
  }, [
    mainView,
    retainedRuns,
    storedApprovals,
    decidedStoredApprovals,
    storedDecisionReceipts,
    storedApprovalsLoaded,
    workLocationTick,
    privateDataEnabled,
    applyWorkSelection,
  ]);
  const reviewAfterPublishById = useMemo(() => {
    const map: Record<string, boolean> = {};
    for (const approval of storedApprovals) {
      if (approval.reviewAfterPublish) map[approval.approvalId] = true;
    }
    return map;
  }, [storedApprovals]);

  const toolRuns = useMemo(
    () => (toolEventsCurrent && toolSocketMatches ? (Object.values(runsById) as ToolRunRecord[]) : []),
    [runsById, toolEventsCurrent, toolSocketMatches],
  );

  const pendingApprovals = useMemo(
    () => extractPendingApprovals(chat.messages, storedApprovals),
    [chat.messages, storedApprovals],
  );

  // A chat-queued approval's DO pointer is the same record — the chat
  // card is the decision surface, so stored pointers already shown as
  // chat cards must not double-render or double-count in badges.
  const visibleStoredApprovals = useMemo(() => {
    const chatIds = new Set(pendingApprovals.map((approval) => approval.approvalId));
    return storedApprovals.filter((approval) => !chatIds.has(approval.approvalId));
  }, [storedApprovals, pendingApprovals]);

  // A queued run carries the conversation that owns it. The thread header speaks
  // for one thread, so another thread's approval must not mark it as needing you.
  const threadStoredApprovals = useMemo(
    () => visibleStoredApprovals.filter((approval) => approval.threadKey === chatAgentName),
    [visibleStoredApprovals, chatAgentName],
  );

  const decidedRef = useRef<Set<string>>(new Set());

  // Waking from background or regaining network: reconnect now instead of
  // waiting out the socket's backoff, and refetch runs/approvals/identity.
  useEffect(() => {
    setShowClearModal(false);
    setShowOnboardingModal(false);
    setRepeatSource(null);
  }, [orchestratorName, teamWorkspaceId]);
  const hiddenAt = useRef<number | null>(null);
  useEffect(() => {
    const revive = (force: boolean) => {
      if (privateDataEnabled && (force || agent.readyState !== WebSocket.OPEN)) agent.reconnect();
      retryIdentity();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt.current = Date.now();
        return;
      }
      const hiddenFor = hiddenAt.current === null ? 0 : Date.now() - hiddenAt.current;
      hiddenAt.current = null;
      // iOS freezes background sockets without closing them, so readyState can lie.
      revive(hiddenFor > 15_000);
      setTabReturns((count) => count + 1);
    };
    const onOnline = () => {
      setOnline(true);
      revive(true);
      refreshRuns();
    };
    const onOffline = () => setOnline(false);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [agent, refreshRuns, retryIdentity, privateDataEnabled]);

  // Drop decision bookkeeping for approvals that no longer wait on us.
  useEffect(() => {
    const waiting = new Set(pendingApprovals.map((approval) => approval.approvalId));
    for (const id of Array.from(decidedRef.current)) {
      if (!waiting.has(id)) decidedRef.current.delete(id);
    }
    setDecisions((current) => {
      const next: Record<string, boolean> = {};
      let changed = false;
      for (const [id, approved] of Object.entries(current)) {
        if (waiting.has(id)) {
          next[id] = approved;
        } else {
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [pendingApprovals]);
  const employeeThreadStates = useMemo<Record<string, ThreadRunState>>(
    () => ({
      [selectedSessionId]: chatInFlight ? "working" : pendingApprovals.length > 0 ? "waiting" : "idle",
    }),
    [selectedSessionId, chatInFlight, pendingApprovals.length],
  );
  const employeeStatusFor = useEmployeeStatusReader({
    teamScope: Boolean(teamWorkspaceId),
    threads: visibleWebSessions,
    threadsLoaded: sessionsLoaded,
    threadsAvailable: sessionApiAvailable,
    threadStates: employeeThreadStates,
    tasks: sharedWork.tasks,
    tasksLoading: sharedWork.loading,
    tasksFailed: Boolean(sharedWork.error),
  });

  const latestWorkFor = useCallback(
    (employeeId: string) => latestEmployeeWork(employeeId, teamWorkspaceId ? [] : visibleWebSessions, teamWorkspaceId ? sharedWork.tasks : []),
    [teamWorkspaceId, visibleWebSessions, sharedWork.tasks],
  );
  const companyBrainAvailable = useCompanyBrainAvailable(signedIn ? teamWorkspaceId : "");
  // Only the open Files menu and the command menu name Pages, so only they ask.
  const pagesAvailable = useHostedPagesAvailable(signedIn && (commandMenuOpen || areaForView(mainView).id === "files"), teamWorkspaceId || undefined);

  // One synchronous guard per approvalId: duplicate clicks are inert, and the
  // guard clears when the part leaves "waiting-approval".
  const decideApproval = useCallback(
    async (approvalId: string, approved: boolean) => {
      if (decidedRef.current.has(approvalId)) return;
      decidedRef.current.add(approvalId);
      setDecisions((current) => ({ ...current, [approvalId]: approved }));
      const tool = pendingApprovals.find((item) => item.approvalId === approvalId)?.tool;
      try {
        await chat.addToolApprovalResponse({ id: approvalId, approved });
        setApprovalAnnouncement(
          tool === "browser_sign_in"
            ? approved
              ? "Saved sign-in approved for this browser."
              : "Saved sign-in rejected. No saved credentials will be used."
            : tool === "generate_video"
              ? `Video generation ${approved ? "approved. Paid provider generation is now permitted." : "rejected. No video will be generated."}`
              : tool && ["screen_click", "screen_type", "screen_key"].includes(tool)
                ? `Screen input ${approved ? "approved" : "rejected"}.`
                : `Task ${approved ? "approved" : "rejected"}. ${
                    approved
                      ? "Sandbox execution is now permitted."
                      : "No sandbox will start for this tool call."
                  }`,
        );
        setNotice(null);
      } catch (decisionError) {
        // Decision failed: buttons re-enable for a retry.
        decidedRef.current.delete(approvalId);
        setDecisions((current) => {
          const next = { ...current };
          delete next[approvalId];
          return next;
        });
        setNotice(
          `${approved ? "Approval" : "Rejection"} could not be recorded: ${
            decisionError instanceof Error ? decisionError.message : String(decisionError)
          }`,
        );
      }
    },
    [chat, pendingApprovals],
  );

  // Sends one chat turn. Shared by the composer submit path and the queued
  // follow-up drain so both carry the same mode, lookup and viewer metadata.
  const sendChatText = useCallback(
    async (
      draft: string,
      options?: { create?: ChatCreateChoice; computerRunId?: string; preserveComposer?: boolean },
    ) => {
      if (!composerScope) return;
      if (!draft.trim()) {
        setNotice("Enter a message first.");
        return;
      }
      if (!orchestratorName || agent.connectionError || !agent.identified) {
        // The typed text stays in the composer. Only a confirmed working model
        // earns the "try again" wording; anything else points at Providers.
        setNotice(
          modelReadyRef.current && !agent.connectionError
            ? "Message not sent. Still connecting. Try again in a moment."
            : MODEL_SEND_FAILED_MESSAGE,
        );
        return;
      }
      const draftSession = composerScope;
      const stopVersionAtStart = chatQueueStopVersion.current;
      setNotice(null);
      // Manual sends move the exact draft into the submit outbox. Queued sends
      // never touch it: the composer may already hold the person's next unsent
      // message, even when its text happens to match the queued one.
      const chatMessageId = options?.preserveComposer ? undefined : crypto.randomUUID();
      if (!options?.preserveComposer) preserveComposerForSubmit(draftSession, draft, activeOnboardingRef, chatMessageId);
      submitInFlight.current = true;
      submitFailed.current = false;
      setIsSubmitting(true);
      try {
        const streamId = startRealtimeStream(draft.trim());
        try {
          const outgoingMessage = {
            ...(chatMessageId ? { id: chatMessageId } : {}),
            parts: [{ type: "text" as const, text: draft.trim() }],
            metadata: {
              shibaMode: "chat",
              ...(options?.computerRunId ? { shibaComputerRunId: options.computerRunId } : {}),
              shibaRoomViewerId: realtimeViewerId,
              ...(options?.create ? { shibaChatCreate: options.create } : {}),
              ...(selectedChatLookups(chatLookupsRef.current).length
                ? { shibaChatTools: selectedChatLookups(chatLookupsRef.current) }
                : {}),
            },
          };
          await chat.sendMessage(outgoingMessage);
          finishRealtimeStream(streamId, "complete");
        } catch (error) {
          finishRealtimeStream(streamId, "failed");
          throw error;
        }
        // The failed user turn remains in the transcript; retrying it must
        // regenerate that turn rather than append a duplicate user message.
        // A successfully sent message resumes a paused follow-up queue, except
        // when the person stopped this response while the send was resolving.
        if (!options?.preserveComposer) finishComposerSubmit(draftSession, draft);
        if (chatQueueStopVersion.current === stopVersionAtStart) setChatQueuePaused(false);
        return true;
      } catch (error) {
        if (!options?.preserveComposer) {
          abandonComposerSubmit(draftSession, draft, activeOnboardingRef);
        }
        const reason = error instanceof Error ? error.message : String(error);
        setNotice(
          isModelConnectionFailure(reason)
            ? MODEL_SEND_FAILED_MESSAGE
            : `Message could not be sent: ${reason}`,
        );
        return false;
      } finally {
        submitInFlight.current = false;
        setIsSubmitting(false);
      }
    },
    [
      orchestratorName,
      agent,
      composerScope,
      chat,
      realtimeViewerId,
      startRealtimeStream,
      finishRealtimeStream,
      restoreDraft,
      preserveComposerForSubmit,
      finishComposerSubmit,
      abandonComposerSubmit,
      activeOnboardingRef,
    ],
  );

  const submitTask = useCallback(
    async (
      event?: React.FormEvent,
      options?: {
        forceWork?: boolean;
        customAgentId?: string;
        create?: ChatCreateChoice;
        computerRunId?: string;
      },
    ) => {
      if (threadLinkPending) return;
      // A bot page that is opening, empty or failed has no committed conversation
      // to send into; the keyboard shortcut reaches here too.
      if (botPage !== "chat" && !options?.customAgentId) return;
      const selectedCustomAgentId = options?.customAgentId ?? customAgentId;
      if (event) event.preventDefault();
      if (submitInFlight.current || clearInFlight.current || attachmentsUploadingRef.current)
        return;
      if (!composerScope || !composerVisible) {
        setNotice("Wait for your conversation draft to reconnect before sending.");
        return;
      }
      const submissionInput: ComposerSubmissionInput = {
        task,
        conversationMode,
        forceWork: options?.forceWork === true,
        chatInFlight,
        appToolsWork,
        appToolsIssue: appToolsWorkIssue(appToolsContext),
        selectedOnboardingDraftRef,
        activeOnboardingRef,
        onboardingExecutionIssue,
        customAgentId: selectedCustomAgentId,
        customAgentsLoading,
        customAgentsError: Boolean(customAgentsError),
        customAgentAvailable: customAgentRecords.some(
          (profile) => profile.id === selectedCustomAgentId,
        ),
        executionTargetKind,
        repoUrl,
        baseBranch,
        artifactWorkspaceName,
        artifactDeliverables,
        attachments,
        envVars,
        runSetup,
        useCloudComputer,
        computerDisplay,
        teamWorkspaceId,
        runTarget,
        selectedLocalMachineId,
        localComputersLoading,
        localComputersError,
        sessionApiAvailable,
        selectedSessionId,
        orchestratorName,
        identityError,
        agentConnectionError: agent.connectionError,
        agentIdentified: agent.identified,
        harness,
        codingModel,
        connectionId,
        reasoningEffort,
        publishPullRequest,
        reviewAfterPublish,
        projectContextId,
        skillPins: selectableSkills
          .filter((skill) => selectedSkillIds.includes(skill.id))
          .map(activeSkillPin),
      };
      const submission = decideComposerSubmission(submissionInput);
      if (submission.kind === "blocked") {
        setNotice(submission.notice);
        return;
      }
      if (submission.kind === "command") {
        const outcome = dashboardCommandOutcome(submission.command, {
          harness,
          streaming: chatResponseActive,
        });
        if (outcome.stop) {
          chatQueueStopVersion.current += 1;
          setChatQueuePaused(true);
          void chat.stop();
        }
        if (outcome.effort) {
          oneShotEffort.current ??= { previous: reasoningEffort };
          updateWorkDraft({ reasoningEffort: outcome.effort });
        }
        setTask("");
        setNotice(outcome.notice);
        return;
      }
      if (submission.kind === "chat") {
        return sendChatText(task, options);
      }
      if (submission.kind === "app-tools") {
        const draft = task;
        const draftSession = composerScope;
        submitInFlight.current = true;
        submitFailed.current = false;
        setIsSubmitting(true);
        setNotice(null);
        preserveComposerForSubmit(draftSession, draft, activeOnboardingRef);
        try {
          await sendAppToolsWork(
            appToolsContext,
            draft,
            (message) => chat.sendMessage(message),
            activeOnboardingRef,
            submissionInput.skillPins,
          );
          if (submitFailed.current) {
            abandonComposerSubmit(draftSession, draft, activeOnboardingRef);
          } else {
            finishComposerSubmit(draftSession, draft);
          }
        } catch (error) {
          abandonComposerSubmit(draftSession, draft, activeOnboardingRef);
          setNotice(
            `App task could not be sent: ${error instanceof Error ? error.message : String(error)}`,
          );
        } finally {
          submitInFlight.current = false;
          setIsSubmitting(false);
        }
        return;
      }
      // The plan above already froze this task's effort; the picker goes back now.
      if (oneShotEffort.current) {
        updateWorkDraft({ reasoningEffort: oneShotEffort.current.previous });
        oneShotEffort.current = null;
      }
      if (submission.kind === "queue-run") {
        setNotice(null);
        // Capture and preserve before the asynchronous seal/dispatch chain. A
        // thread switch during either request must never empty the newly shown draft.
        const draft = task;
        const draftSession = composerScope;
        preserveComposerForSubmit(draftSession, draft, activeOnboardingRef);
        // A selected bot is already a configured execution route. Queue it
        // directly, just like a local task, without a separate planner call.
        // The Worker resolves its saved profile and requires human approval
        // of the frozen task before dispatching either runtime.
        let directSealedEnv: SealedEnvironment | null = null;
        if (submission.namedEnvVars.length > 0) {
          // Claim the submit before the seal round-trip so a double-click can't queue two runs.
          submitInFlight.current = true;
          setIsSubmitting(true);
          const sealUrl = sessionApiAvailable
            ? `/api/runs/env-seal?session=${encodeURIComponent(selectedSessionId)}`
            : "/api/runs/env-seal";
          try {
            const sealRes = await fetch(sealUrl, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                environmentVariables: submission.namedEnvVars.map((v) => ({
                  name: v.name.trim(),
                  value: v.value,
                })),
              }),
            });
            const sealData = (await sealRes.json().catch(() => ({}))) as {
              sealed?: string;
              names?: string[];
              digest?: string;
              error?: string;
            };
            if (!sealRes.ok) {
              throw new Error(sealData.error ?? `Failed to seal environment variables (${sealRes.status}).`);
            }
            if (!sealData.sealed || !sealData.digest || !Array.isArray(sealData.names)) {
              throw new Error("Failed to seal environment variables: invalid server response.");
            }
            directSealedEnv = { sealed: sealData.sealed, names: sealData.names, digest: sealData.digest };
          } catch (sealError) {
            abandonComposerSubmit(draftSession, draft, activeOnboardingRef);
            submitInFlight.current = false;
            setIsSubmitting(false);
            setNotice(sealError instanceof Error ? sealError.message : String(sealError));
            return;
          }
        }
        const fields = {
          ...submission.fields,
          ...(directSealedEnv
            ? { environment: { sealed: directSealedEnv.sealed, digest: directSealedEnv.digest } }
            : {}),
        };
        // A retry retains its command ID across daemon re-pairing, but a
        // different owner, conversation or runtime is a distinct command.
        // The automatic workspace ID is generated state, not changed intent.
        const keyTarget =
          fields.executionTarget.kind === "artifact-workspace" &&
          fields.executionTarget.expectedDeliverables.length === 0
            ? { ...fields.executionTarget, workspaceId: undefined }
            : fields.executionTarget;
        const key = JSON.stringify({
          ...fields,
          // The sealed blob is re-minted per attempt; the digest is the intent.
          ...(directSealedEnv ? { environment: directSealedEnv.digest } : {}),
          executionTarget: keyTarget,
          owner: orchestratorName,
          runtime: runTarget,
          session: selectedSessionId,
        });
        if (runCommand.current?.key !== key)
          runCommand.current = {
            key,
            id: crypto.randomUUID(),
            executionTarget: fields.executionTarget,
          };
        const commandId = runCommand.current.id;
        const body = {
          ...fields,
          executionTarget: runCommand.current.executionTarget,
          runtime: runTarget,
          ...(runTarget === "local" ? { targetMachineId: selectedLocalMachineId } : {}),
        };
        const dispatchSurface = activeSurfaceScopeRef.current;
        submitInFlight.current = true;
        setIsSubmitting(true);
        try {
          const res = await fetch(
            sessionApiAvailable
              ? `/api/runs?session=${encodeURIComponent(selectedSessionId)}`
              : "/api/runs",
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ ...body, commandId }),
            },
          );
          if (!res.ok) {
            const raw = await res.text().catch(() => "");
            let detail = raw.slice(0, 400);
            try {
              const parsed = JSON.parse(raw) as { error?: string };
              if (typeof parsed.error === "string" && parsed.error.trim())
                detail = parsed.error.trim();
            } catch {
              /* plain text */
            }
            throw new Error(detail || `Run request failed with ${res.status}`);
          }
          const receipt = (await res.json().catch(() => null)) as { approvalId?: unknown } | null;
          const approvalId =
            typeof receipt?.approvalId === "string" && receipt.approvalId.trim()
              ? receipt.approvalId
              : null;
          if (!approvalId)
            throw new Error(
              "The server did not return an approval receipt. Retry to recover the same request.",
            );
          runCommand.current = null;
          finishComposerSubmit(draftSession, draft);
          if (useCloudComputer)
            setComputerDraftScope((scope) => (scope === draftSession ? null : scope));
          if (executionTargetKind === "repository")
            saveRepo(submission.target.repoUrl, orchestratorName);
          if (directSealedEnv || attachments.length) {
            attachmentsGeneration.current += 1;
            attachmentsRef.current = [];
            resetWorkDraft();
          }
          setNotice(
            runTarget === "local"
              ? "Queued — approve the run card to execute on this computer."
              : executionTargetKind === "artifact-workspace"
                ? "Draft queued — review and approve the run card before the cloud sandbox starts."
                : "Employee task queued — review and approve the run card to launch it.",
          );
          refreshRuns();
          if (
            draftScope.current === draftSession &&
            activeSurfaceScopeRef.current === dispatchSurface &&
            currentNavigation.current.view === "threads"
          ) {
            inspectWork(approvalId, "approval", "approval");
          }
        } catch (error) {
          abandonComposerSubmit(draftSession, draft, activeOnboardingRef);
          setNotice(
            `Run could not be queued: ${error instanceof Error ? error.message : String(error)}`,
          );
        } finally {
          submitInFlight.current = false;
          setIsSubmitting(false);
        }
        return;
      }
      // Capture and preserve before the asynchronous seal/send chain for the same
      // thread-switch reason as the direct queue path above.
      const draft = task;
      const draftSession = composerScope;
      preserveComposerForSubmit(draftSession, draft, activeOnboardingRef);
      let sealedEnv: SealedEnvironment | null = null;
      const { namedEnvVars } = submission;
      if (namedEnvVars.length > 0) {
        // Claim the submit before the seal round-trip so a double-click can't queue two runs.
        submitInFlight.current = true;
        setIsSubmitting(true);
        const sealFailed = (message: string) => {
          abandonComposerSubmit(draftSession, draft, activeOnboardingRef);
          submitInFlight.current = false;
          setIsSubmitting(false);
          setNotice(message);
        };
        const sealUrl = sessionApiAvailable
          ? `/api/runs/env-seal?session=${encodeURIComponent(selectedSessionId)}`
          : "/api/runs/env-seal";
        try {
          const sealRes = await fetch(sealUrl, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              environmentVariables: namedEnvVars.map((v) => ({
                name: v.name.trim(),
                value: v.value,
              })),
            }),
          });
          const sealData = (await sealRes.json().catch(() => ({}))) as {
            sealed?: string;
            names?: string[];
            digest?: string;
            error?: string;
          };
          if (!sealRes.ok) {
            sealFailed(
              sealData.error ?? `Failed to seal environment variables (${sealRes.status}).`,
            );
            return;
          }
          if (!sealData.sealed || !sealData.digest || !Array.isArray(sealData.names)) {
            sealFailed("Failed to seal environment variables: invalid server response.");
            return;
          }
          sealedEnv = {
            sealed: sealData.sealed,
            names: sealData.names,
            digest: sealData.digest,
          };
        } catch (sealError) {
          sealFailed(
            `Failed to seal environment variables: ${
              sealError instanceof Error ? sealError.message : String(sealError)
            }`,
          );
          return;
        }
      }
      setNotice(null);
      const message = orchestratorTaskMessage(submissionInput, submission, sealedEnv);
      submitInFlight.current = true;
      submitFailed.current = false;
      setIsSubmitting(true);
      try {
        await chat.sendMessage(message);
        // onError already surfaces chat.error in the notice banner.
        if (submitFailed.current) {
          abandonComposerSubmit(draftSession, draft, activeOnboardingRef);
        } else {
          finishComposerSubmit(draftSession, draft);
          saveRepo(submission.target.repoUrl, orchestratorName);
          if (useCloudComputer)
            setComputerDraftScope((scope) => (scope === draftSession ? null : scope));
          attachmentsGeneration.current += 1;
          attachmentsRef.current = [];
          resetWorkDraft();
          refreshRuns();
        }
      } catch (error) {
        abandonComposerSubmit(draftSession, draft, activeOnboardingRef);
        setNotice(
          `Task could not be sent: ${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        submitInFlight.current = false;
        setIsSubmitting(false);
      }
    },
    [
      repoUrl,
      baseBranch,
      task,
      conversationMode,
      appToolsWork,
      appToolsContext,
      activeOnboardingRef,
      abandonComposerSubmit,
      finishComposerSubmit,
      preserveComposerForSubmit,
      composerScope,
      composerVisible,
      selectedOnboardingDraftRef,
      onboardingExecutionIssue,
      publishPullRequest,
      reviewAfterPublish,
      runSetup,
      useCloudComputer,
      computerDisplay,
      attachments,
      harness,
      customAgentId,
      projectContextId,
      customAgentRecords,
      customAgentsLoading,
      customAgentsError,
      codingModel,
      reasoningEffort,
      envVars,
      connectionId,
      chat,
      chatInFlight,
      realtimeViewerId,
      startRealtimeStream,
      finishRealtimeStream,
      agent,
      orchestratorName,
      identityError,
      refreshRuns,
      inspectWork,
      selectableSkills,
      selectedSkillIds,
      runTarget,
      teamWorkspaceId,
      executionTargetKind,
      artifactWorkspaceName,
      artifactDeliverables,
      sessionApiAvailable,
      selectedSessionId,
      threadLinkPending,
      selectedLocalMachineId,
      localComputersLoading,
      localComputersError,
      sendChatText,
      resetWorkDraft,
      chatResponseActive,
      updateWorkDraft,
    ],
  );

  const enqueueChatMessage = useCallback(
    (text: string) => {
      if (!composerScope) return;
      const scope = composerScope;
      setChatQueueItems((items) => [...items, { id: crypto.randomUUID(), text, scope }]);
    },
    [composerScope],
  );

  const editQueuedChatMessage = useCallback(
    (id: string) => {
      const item = chatQueueItems.find((entry) => entry.id === id);
      if (!item) return;
      setChatQueueItems((items) => items.filter((entry) => entry.id !== id));
      setTask(item.text);
    },
    [chatQueueItems],
  );

  const removeQueuedChatMessage = useCallback((id: string) => {
    setChatQueueItems((items) => items.filter((entry) => entry.id !== id));
  }, []);

  // Queued follow-ups drain one at a time, in order, only when this thread is
  // idle — never into a running stream and never across a thread switch. After
  // the person stops a response the queue stays paused until they send again.
  useEffect(() => {
    if (conversationMode !== "chat" || !composerVisible) return;
    if (chatResponseActive || chatQueuePaused) return;
    if (!orchestratorName || agent.connectionError || !agent.identified) return;
    if (submitInFlight.current) return;
    const next = chatQueueItems.find((item) => item.scope === composerScope);
    if (!next) return;
    setChatQueueItems((items) => items.filter((item) => item.id !== next.id));
    void sendChatText(next.text, { preserveComposer: true }).then((sent) => {
      if (sent === true) return;
      // A queued turn is not acknowledged until the ordinary send path accepts
      // it. Put it back at the front when the socket was not ready; pause after
      // an attempted send failed so a persistent failure cannot retry forever.
      setChatQueueItems((items) =>
        items.some((item) => item.id === next.id) ? items : [next, ...items],
      );
      if (sent === false) setChatQueuePaused(true);
    });
  }, [
    conversationMode,
    composerVisible,
    chatResponseActive,
    chatQueuePaused,
    chatQueueItems,
    composerScope,
    sendChatText,
    isSubmitting,
    orchestratorName,
    agent,
  ]);

  const confirmClearAll = useCallback(async () => {
    setShowClearModal(false);
    if (clearInFlight.current || submitInFlight.current) return;
    clearInFlight.current = true;
    setClearing(true);
    setNotice(null);
    let historyCleared = false;
    try {
      await chat.clearHistory();
      historyCleared = true;
      if (sessionCustomAgentId) {
        const runtimeResponse = await fetch(
          `/api/custom-agents/${encodeURIComponent(sessionCustomAgentId)}/runtime/clear`,
          {
            method: "POST",
            credentials: "same-origin",
            headers: {
              "content-type": "application/json",
              ...teamWorkspaceHeaders(teamWorkspaceId || undefined),
            },
            body: JSON.stringify({ conversationId: selectedSessionId }),
          },
        );
        if (!runtimeResponse.ok)
          throw new Error(`Runtime conversation clear failed: ${runtimeResponse.status}`);
      }
      // Session-scoped delete only when the sessions API exists; never fall
      // back to an unscoped delete for a named session — that would wipe runs
      // belonging to other sessions.
      if (!sessionApiAvailable && selectedSessionId !== "default") {
        setNotice(
          "Conversation history cleared. Run registry is unchanged because this backend does not support session-scoped runs.",
        );
        return;
      }
      const response = await fetch(
        sessionApiAvailable
          ? `/api/runs?session=${encodeURIComponent(selectedSessionId)}`
          : "/api/runs",
        { method: "DELETE" },
      );
      if (sessionApiAvailable && (response.status === 404 || response.status === 405)) {
        // A real "Session not found." means the scoped session is gone — the
        // API still works; prune the stale item and land on the default
        // session instead of disabling session scoping globally.
        if (response.status === 404 && (await isSessionNotFoundBody(response))) {
          setWebSessions((current) =>
            current.filter((session) => session.id !== selectedSessionId),
          );
          setSelectedSessionId("default");
          writeRememberedSessionId("default");
          setNotice(
            "That session no longer exists — it was removed from the list. Conversation history cleared; run registry is unchanged.",
          );
          refreshRuns();
          return;
        }
        setSessionApiAvailable(false);
        setNotice(
          "Conversation history cleared. Run registry is unchanged because this backend does not support session-scoped runs.",
        );
        return;
      }
      if (!response.ok) throw new Error(`Runs clear failed: ${response.status}`);
      setNotice("Conversation history and run registry cleared.");
      refreshRuns();
    } catch (error) {
      setNotice(
        historyCleared
          ? "History cleared locally; run registry could not be cleared"
          : `History could not be cleared: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      clearInFlight.current = false;
      setClearing(false);
    }
  }, [
    chat,
    refreshRuns,
    selectedSessionId,
    sessionApiAvailable,
    sessionCustomAgentId,
    teamWorkspaceId,
  ]);

  const cancelRun = useCallback(
    async (runId: string) => {
      if (cancellingRunRef.current !== null) return;
      cancellingRunRef.current = runId;
      setCancellingRunId(runId);
      try {
        let url = sessionApiAvailable
          ? `/api/runs/${encodeURIComponent(runId)}?session=${encodeURIComponent(selectedSessionId)}`
          : `/api/runs/${encodeURIComponent(runId)}`;
        let response = await fetch(url, { method: "DELETE" });
        // Scoped delete targets exactly one run; a backend that doesn't know
        // the session route can still cancel it unscoped. But a 404 JSON
        // {error:"Session not found."} means the session itself is gone —
        // prune it and land on the default session instead of disabling the
        // sessions API or firing an unscoped delete at another session's run.
        if ((response.status === 404 || response.status === 405) && sessionApiAvailable) {
          if (response.status === 404 && (await isSessionNotFoundBody(response))) {
            setWebSessions((current) =>
              current.filter((session) => session.id !== selectedSessionId),
            );
            setSelectedSessionId("default");
            writeRememberedSessionId("default");
            setNotice("That session no longer exists — it was removed from the list.");
            refreshRuns();
            return;
          }
          setSessionApiAvailable(false);
          url = `/api/runs/${encodeURIComponent(runId)}`;
          response = await fetch(url, { method: "DELETE" });
        }
        if (!response.ok) throw new Error(`Request failed: ${response.status}`);
        setNotice(`Cancellation requested for ${runId}.`);
        refreshRuns();
      } catch (error) {
        setNotice(
          `Cancellation could not be requested: ${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        cancellingRunRef.current = null;
        setCancellingRunId(null);
      }
    },
    [refreshRuns, selectedSessionId, sessionApiAvailable],
  );

  const retryTaskHistory = useCallback(
    async (taskId: string) => {
      const query =
        sessionApiAvailable && selectedSessionId !== "default"
          ? `?session=${encodeURIComponent(selectedSessionId)}`
          : "";
      try {
        const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/retry${query}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ commandId: crypto.randomUUID() }),
        });
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        if (!response.ok) throw new Error(body.error ?? `Retry request failed: ${response.status}`);
        setNotice("Retry queued for approval. Review the new approval card before it runs.");
        refreshRuns();
      } catch (error) {
        setNotice(
          `Task retry could not be queued: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    },
    [refreshRuns, selectedSessionId, sessionApiAvailable],
  );

  const cancelTaskHistory = useCallback(
    async (taskId: string, attempt: number) => {
      const query =
        sessionApiAvailable && selectedSessionId !== "default"
          ? `?session=${encodeURIComponent(selectedSessionId)}`
          : "";
      try {
        const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/cancel${query}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ attempt }),
        });
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        if (!response.ok) throw new Error(body.error ?? `Cancellation failed: ${response.status}`);
        setNotice("Task cancellation recorded.");
        refreshRuns();
      } catch (error) {
        setNotice(
          `Task cancellation could not be completed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    },
    [refreshRuns, selectedSessionId, sessionApiAvailable],
  );

  // Keyboard shortcut listener: Cmd/Ctrl+Enter submits, Escape closes modals
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (document.querySelector('[data-slot="dialog-content"], [data-slot="alert-dialog-content"]')) return;
        setShowClearModal(false);
        setShowShortcutsModal(false);
        setShowOnboardingModal(false);
        setMobileSessionsOpen(false);
        setMobileNavOpen(false);
        setCommandMenuOpen(false);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandMenuOpen((prev) => !prev);
        return;
      }
      if (
        commandMenuOpen ||
        showShortcutsModal ||
        showClearModal ||
        showOnboardingModal ||
        showFirstRun
      ) {
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        if (e.defaultPrevented) return;
        if (
          !isSubmitting &&
          !attachmentsUploading &&
          hasComposerInput({ task, repoUrl, executionTargetKind, conversationMode, appToolsWork })
        ) {
          e.preventDefault();
          const chatForm = document.forms.namedItem("chat-message-composer");
          if (chatForm) chatForm.requestSubmit();
          else submitTask();
        }
        return;
      }
      if (isEditableTarget(e.target)) return;
      if (e.altKey && !e.shiftKey && !e.metaKey && !e.ctrlKey && /^Digit[1-7]$/.test(e.code)) {
        const target = areaShortcutTarget(Number(e.code.slice(5)));
        if (target && isViewListedForScope(target, Boolean(teamWorkspaceId))) {
          e.preventDefault();
          openArea(target);
        }
        return;
      }
      // WCAG 2.1.4: single-character shortcuts can be turned off in the shortcuts dialog.
      if (!e.metaKey && !e.ctrlKey && !e.altKey && !singleKeyShortcutsEnabled()) return;
      if (
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        (e.key === "c" || e.key === "C") &&
        currentNavigation.current.view === "work"
      ) {
        const input = document.querySelector<HTMLInputElement>('input[placeholder*="Add a task"]');
        if (input) {
          e.preventDefault();
          input.focus();
        }
        return;
      }
      if (
        e.key === "/" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        currentNavigation.current.view === "threads"
      ) {
        const composer = visibleComposerInput();
        if (composer) {
          e.preventDefault();
          composer.focus();
        }
        return;
      }
      if ((e.key === "j" || e.key === "k") && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const list = sessionsNavRef.current;
        if (list.length === 0) return;
        e.preventDefault();
        const currentId = selectedNavIdRef.current;
        const index = list.findIndex((session) => session.id === currentId);
        const delta = e.key === "j" ? 1 : -1;
        const next = list[(index < 0 ? 0 : index + delta + list.length) % list.length];
        if (next) selectSessionRef.current(next.id);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === "o" || e.key === "O")) {
        e.preventDefault();
        handleNewTaskRef.current();
      } else if ((e.metaKey || e.ctrlKey) && (e.key === "b" || e.key === "B")) {
        e.preventDefault();
        toggleSessionsCollapsed();
      } else if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        if (currentNavigation.current.view === "settings") closeSettings();
        else openView("settings");
      } else if (e.key.toLowerCase() === "d" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        toggleTheme();
      } else if (e.key === "[") {
        e.preventDefault();
        toggleSessionsCollapsed();
      } else if (e.key === "?") {
        setShowShortcutsModal((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    isSubmitting,
    repoUrl,
    task,
    submitTask,
    executionTargetKind,
    conversationMode,
    appToolsWork,
    teamWorkspaceId,
    toggleSessionsCollapsed,
    toggleTheme,
    closeSettings,
    openView,
    openArea,
    commandMenuOpen,
    showShortcutsModal,
    showClearModal,
    showOnboardingModal,
    showFirstRun,
  ]);

  const handleNewTaskRef = useRef<() => void>(() => {});
  const sessionsNavRef = useRef<SessionItem[]>([]);
  const selectedNavIdRef = useRef<string | null>(null);
  const selectSessionRef = useRef<(id: string) => void>(() => {});
  // First-seen time per live run: a stable createdAt so ordering doesn't churn.
  const firstSeen = useRef(new Map<string, number>());
  const seenAt = useCallback((runId: string) => {
    let at = firstSeen.current.get(runId);
    if (at === undefined) {
      at = Date.now();
      firstSeen.current.set(runId, at);
    }
    return at;
  }, []);

  const allRuns: VMRun[] = useMemo(() => {
    const map = new Map<string, VMRun>();
    for (const r of retainedRuns) {
      map.set(r.runId, {
        runId: r.runId,
        sandboxId: r.sandboxId,
        repoUrl: r.repoUrl,
        task: r.task,
        baseBranch: r.baseBranch,
        publishPullRequest: r.publishPullRequest,
        ...(r.computer === true ? { computer: true } : {}),
        ...(r.computerDisplay !== undefined ? { computerDisplay: r.computerDisplay } : {}),
        ...(r.pullUrl !== undefined ? { pullUrl: r.pullUrl } : {}),
        ...(r.pullRequest !== undefined ? { pullRequest: r.pullRequest } : {}),
        ...(r.reviewAfterPublish !== undefined ? { reviewAfterPublish: r.reviewAfterPublish } : {}),
        ...(r.customAgentVersion !== undefined ? { customAgentVersion: r.customAgentVersion } : {}),
        ...(r.expectedDeliverables !== undefined
          ? { expectedDeliverables: r.expectedDeliverables }
          : {}),
        ...(r.deliverables !== undefined ? { deliverables: r.deliverables } : {}),
        ...(r.artifactBundle !== undefined ? { artifactBundle: r.artifactBundle } : {}),
        ...(r.executionTarget !== undefined ? { executionTarget: r.executionTarget } : {}),
        ...(r.approval !== undefined ? { approval: r.approval } : {}),
        status: r.status,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        summary: r.summary,
        error: r.error,
        ...(r.errorDetail !== undefined ? { errorDetail: r.errorDetail } : {}),
        diff: r.diff,
        hasDiff: r.hasDiff ?? Boolean(r.diff),
      });
    }
    for (const tr of toolRuns) {
      const existing = map.get(tr.runId);
      const completedDiff = extractCompletedDiff(tr);
      if (existing) {
        const hasFailureDetail = existing.errorDetail !== undefined;
        if (!existing.computer && !hasFailureDetail) existing.status = normalizeRunStatus(tr.status || existing.status);
        if (!existing.diff?.trim() && completedDiff) existing.diff = completedDiff;
        // Keep the retained failure and its projected user-facing text together.
        if (!hasFailureDetail) {
          if (tr.summary) existing.summary = tr.summary;
          if (tr.error) existing.error = tr.error;
        }
      } else {
        const input = toolRunInput(tr);
        const at = seenAt(tr.runId);
        map.set(tr.runId, {
          runId: tr.runId,
          sandboxId: tr.runId,
          repoUrl: typeof input.repoUrl === "string" ? input.repoUrl : "",
          task:
            typeof input.task === "string" ? input.task : `Delegated run ${tr.runId.slice(0, 8)}`,
          baseBranch: typeof input.baseBranch === "string" ? input.baseBranch : "main",
          publishPullRequest: input.publishPullRequest === true,
          status: normalizeRunStatus(tr.status || "running"),
          createdAt: at,
          updatedAt: at,
          summary: tr.summary,
          error: tr.error,
          diff: completedDiff || undefined,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.createdAt - a.createdAt);
  }, [retainedRuns, toolRuns, seenAt]);

  const reviewRun = useMemo(() => {
    const selected = allRuns.find((run) => run.runId === selectedRunId);
    if (selected) return selected;
    const retainedNewestFirst = [...retainedRuns].sort(
      (left, right) => right.updatedAt - left.updatedAt,
    );
    const retained = retainedNewestFirst.find(canInspectThreadRun) ?? retainedNewestFirst[0];
    if (retained) return allRuns.find((run) => run.runId === retained.runId);
    const newest = [...allRuns].sort((a, b) => b.updatedAt - a.updatedAt);
    return newest.find((run) => run.pullUrl) ?? newest[0];
  }, [allRuns, retainedRuns, selectedRunId]);
  const reviewThreadId = reviewRun?.runId ?? null;
  const retainedReviewRun = retainedRuns.find((run) => run.runId === reviewThreadId);
  const chatDetailsRunId = canInspectThreadRun(retainedReviewRun) ? reviewThreadId : null;

  const threadHasWork = chat.messages.length > 0 || reviewThreadId !== null;
  const pendingApprovalCount = pendingApprovals.length + visibleStoredApprovals.length;
  const needsYouShown = mainView === "operations" || mainView === "approvals";
  const homeShown = mainView === "dashboard" || mainView === "home";
  const needsYouSources = useNeedsYouSources(
    signedIn && workspaceAuthorityReady && !teamDirectory.error && (Boolean(teamWorkspaceId) || privateDataEnabled),
    teamWorkspaceId,
    orchestratorName,
    needsYouShown || homeShown,
    !restrictedTeamMember,
  );
  const { requests: needsYouRequests, questions: needsYouQuestions, problems: needsYouProblems } = needsYouSources;
  const needsYouItems = useMemo(
    () =>
      buildNeedsYouItems({
        actorId: orchestratorName ? `human:${orchestratorName.trim().toLowerCase()}` : undefined,
        toolApprovals: teamWorkspaceId ? [] : pendingApprovals,
        toolDecisions: decisions,
        storedApprovals: teamWorkspaceId ? [] : visibleStoredApprovals,
        storedDecisions: storedApprovalDecisions.decisions,
        tasks: teamWorkspaceId ? sharedWork.tasks : [],
        sources: { requests: needsYouRequests, questions: needsYouQuestions, problems: needsYouProblems },
      }),
    [orchestratorName, teamWorkspaceId, pendingApprovals, decisions, visibleStoredApprovals, storedApprovalDecisions.decisions, sharedWork.tasks, needsYouRequests, needsYouQuestions, needsYouProblems],
  );
  const needsYouCount = countOpen(needsYouItems);
  const hasSignInApproval = pendingApprovals.some(
    (approval) => approval.tool === "browser_sign_in",
  );
  const modelPickersOpened = useRef(false);
  // Model-by-purpose config: connections + the coding-purpose suggestion list.
  // Both feed the model pickers only, in a personal thread and on the Employees pages.
  if (accessVerified && ((mainView === "threads" && !teamWorkspaceId) || mainView === "custom-agents"))
    modelPickersOpened.current = true;
  const modelPickersEnabled = accessVerified && !restrictedTeamMember && modelPickersOpened.current;
  const modelConfig = useModelConfig(modelPickersEnabled);
  const agentsDirectory = useAgentsDirectory(modelPickersEnabled, teamWorkspaceId || undefined);
  const modelConnections = useMemo(
    () =>
      modelConfig.state.kind === "data"
        ? readyConnectionOptions(modelConfig.state.data.connections)
        : [],
    [modelConfig.state],
  );
  // Only offer models the backend would accept: the provider namespace must
  // have a ready connection — and match the selected one when one is picked.
  const codingModelSuggestions = useMemo(() => {
    const models =
      agentsDirectory.state.kind === "data"
        ? agentsDirectory.state.data.agents
            .map((agent) => agent.defaultModel)
            .filter((m) => typeof m === "string" && m.includes("/"))
        : [];
    const base = codingModelOptions(models, modelConnections, connectionId);
    // Custom endpoint models are user-owned connections outside the
    // deployment catalog: offer them when no catalog connection is picked.
    return connectionId === "" ? [...new Set([...base, ...customEndpointModels])] : base;
  }, [agentsDirectory.state, modelConnections, connectionId, customEndpointModels]);

  // Connections/agents can change in Settings — refetch each time the user
  // returns to the composer so the pickers never serve a stale snapshot.
  // Depend on the stable callbacks: the hook results are new objects every render, which looped.
  const revalidateModelConfig = modelConfig.revalidate;
  const revalidateAgentsDirectory = agentsDirectory.revalidate;
  useEffect(() => {
    if (mainView === "threads") revalidateModelConfig();
  }, [mainView, revalidateModelConfig]);
  useEffect(() => {
    if (mainView === "threads") revalidateAgentsDirectory();
  }, [mainView, revalidateAgentsDirectory]);
  // Custom endpoints carry their own default models into the composer
  // suggestions; the list is small and the response never holds keys. Its own
  // effect (not the one above, which also re-runs whenever refreshCustomAgents
  // changes identity) so the load fetches it once, after identity is known.
  useEffect(() => {
    if (mainView !== "threads" || !privateDataEnabled) return;
    let cancelled = false;
    void fetch("/api/custom-endpoints", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return;
        const body = (await response.json().catch(() => null)) as {
          endpoints?: { id?: unknown; defaultModel?: unknown }[];
        } | null;
        if (cancelled || !body || !Array.isArray(body.endpoints)) return;
        setCustomEndpointModels(
          body.endpoints
            .filter(
              (endpoint) =>
                typeof endpoint.id === "string" &&
                typeof endpoint.defaultModel === "string" &&
                endpoint.defaultModel !== "",
            )
            .map((endpoint) => `custom/${endpoint.id as string}/${endpoint.defaultModel as string}`),
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [mainView, privateDataEnabled]);
  useEffect(() => {
    if (
      mainView === "tasks" ||
      mainView === "threads" ||
      mainView === "work" ||
      mainView === "custom-agents" ||
      mainView === "chief-of-staff"
    )
      revalidateCustomAgents();
  }, [mainView, revalidateCustomAgents]);

  const repoSuggestions = useMemo(() => {
    const merged = [...savedRepos, ...allRuns.map((run) => run.repoUrl)];
    return [
      ...new Set(
        merged.filter((repo) => typeof repo === "string" && repo.startsWith("https://github.com/")),
      ),
    ];
  }, [savedRepos, allRuns]);
  // A repository task cannot be sent without a repository, so someone with none
  // set or remembered starts on the artifact workspace instead.
  const repositoryKnown = Boolean(repoUrl.trim()) || repoSuggestions.length > 0;
  useEffect(() => {
    if (executionTargetChosen.current) return;
    updateWorkDraft({ executionTargetKind: repositoryKnown ? "repository" : "artifact-workspace" });
  }, [repositoryKnown, updateWorkDraft]);

  // Named web sessions are selectable chat contexts; retained delegated runs remain inspectable.
  const sessions = useMemo<SessionItem[]>(() => {
    const botNames = new Map(customAgentRecords.map((record) => [record.id, record.config.name]));
    const botOf = (session: WebThread) => {
      const id = threadAgentId(session);
      return id ? { id, name: botNames.get(id) ?? "Unavailable employee" } : undefined;
    };
    const items: SessionItem[] = webSessions.map((session) => ({
      id: session.id,
      title:
        session.id === "default" && chat.messages.length > 0 ? "Current session" : session.name,
      repoName: "web chat",
      status:
        session.id === selectedSessionId && chatStreaming
          ? "running"
          : launchBlocked
            ? "needs-provider"
            : "ready",
      updatedAt: session.updatedAt,
      live: session.id === selectedSessionId && chatStreaming,
      webSession: true,
      agent: botOf(session),
    }));
    if (!items.some((session) => session.id === "default")) {
      items.unshift({
        id: "default",
        title: "Default Session",
        repoName: "web chat",
        status:
          selectedSessionId === "default" && chatStreaming
            ? "running"
            : launchBlocked
              ? "needs-provider"
              : "ready",
        updatedAt: 0,
        live: selectedSessionId === "default" && chatStreaming,
        webSession: true,
      });
    }
    const seen = new Set<string>();
    for (const run of retainedRuns) {
      seen.add(run.runId);
      items.push({
        id: run.runId,
        title: run.task,
        repoName: parseRepoName(run.repoUrl),
        status: run.status,
        updatedAt: run.updatedAt || run.createdAt,
      });
    }
    for (const run of toolRuns) {
      if (seen.has(run.runId)) continue;
      const input = toolRunInput(run);
      items.push({
        id: run.runId,
        title:
          typeof input.task === "string" ? input.task : `Delegated run ${run.runId.slice(0, 8)}`,
        repoName:
          typeof input.repoUrl === "string"
            ? parseRepoName(input.repoUrl)
            : (run.agentType ?? "sandbox"),
        status: run.status,
        updatedAt: seenAt(run.runId),
      });
    }
    return items;
    // Deps are only what the list actually reads — composer keystroke
    // state (task/repoUrl) must not invalidate the sidebar per keypress.
  }, [
    chat.messages.length,
    chatStreaming,
    retainedRuns,
    toolRuns,
    seenAt,
    webSessions,
    customAgentRecords,
    selectedSessionId,
    launchBlocked,
  ]);

  const threadsLoading =
    (!sessionsLoaded || !listSettled) && retainedRuns.length === 0 && toolRuns.length === 0;

  const liveSession = sessions.find((session) => session.id === selectedSessionId) ?? sessions[0];

  const handleSelectSession = useCallback(
    async (
      id: string,
      intent: "bot" | "thread" = "thread",
      signal?: AbortSignal,
      /** The thread list answered a moment ago, so the thread shows while the resume still runs. */
      justListed = false,
    ): Promise<"ok" | "failed" | "superseded"> => {
      if (!privateDataEnabled) return "failed";
      const selectionScope = activeSurfaceScopeRef.current;
      const selectionTicket = ++sessionSelectionSeq.current;
      const navigationAtSelection = nonThreadNavigationSeq.current;
      const session = visibleWebSessions.find((item) => item.id === id);
      if (!session && id !== "default") {
        // A run row is not a chat session: inspect it without disturbing the
        // selected chat session or its session-scoped run list.
        setMobileSessionsOpen(false);
        openRunInAnalytics(id);
        return "ok";
      }
      const show = () => {
        pushThreadUrl();
        setSelectedSessionId(id);
        writeRememberedSessionId(id);
        updateWorkDraft({ customAgentId: threadAgentId(session) });
        setMobileSessionsOpen(false);
        setSelectedRunId(null);
        setBotPage("chat");
        setBotPageMessage(null);
        if (navigationAtSelection === nonThreadNavigationSeq.current) setMainView("threads");
      };
      if (justListed) show();
      if (session && id !== "default") {
        try {
          const response = await fetch(`/api/sessions/${encodeURIComponent(id)}/resume`, {
            method: "POST",
            signal,
          });
          if (activeSurfaceScopeRef.current !== selectionScope) return "superseded";
          if (response.status === 404 || response.status === 405) {
            if (response.status === 404 && (await isSessionNotFoundBody(response))) {
              if (activeSurfaceScopeRef.current !== selectionScope) return "superseded";
              if (selectionTicket !== sessionSelectionSeq.current) return "superseded";
              // Real session-not-found: the API is healthy, this item is stale.
              // Prune it and land on the default session — don't mark the
              // sessions API unavailable or select the dead session.
              setWebSessions((current) => current.filter((item) => item.id !== id));
              setSelectedSessionId("default");
              writeRememberedSessionId("default");
              setMobileSessionsOpen(false);
              setSelectedRunId(null);
              if (navigationAtSelection === nonThreadNavigationSeq.current) setMainView("threads");
              if (intent === "bot") {
                // The page keeps the bot it was opened from; only the thread it
                // pointed at is gone, so the panel explains that and offers Start.
                setBotPageMessage(
                  "That thread was removed from this workspace. Start a new one with this employee.",
                );
              } else {
                setNotice("That session no longer exists — it was removed from the list.");
              }
              return "failed";
            }
            // Older backends lack the resume route: degrade to local selection
            // instead of blocking the switch — but only for the selection still on
            // screen. A stale 405 must not switch session scoping off, which would
            // send the next read for the current session to the default store.
            if (activeSurfaceScopeRef.current !== selectionScope) return "superseded";
            if (selectionTicket !== sessionSelectionSeq.current) return "superseded";
            setSessionApiAvailable(false);
          } else if (!response.ok) {
            throw new Error(`Could not resume session: ${response.status}`);
          }
        } catch (error) {
          if (activeSurfaceScopeRef.current !== selectionScope) return "superseded";
          // A stale failure must not narrate over a newer selection.
          if (selectionTicket !== sessionSelectionSeq.current) return "superseded";
          setNotice(error instanceof Error ? error.message : String(error));
          return "failed";
        }
      }
      if (activeSurfaceScopeRef.current !== selectionScope) return "superseded";
      // A newer click already owns the surface; this reply is stale.
      if (selectionTicket !== sessionSelectionSeq.current) return "superseded";
      if (!justListed) show();
      return "ok";
    },
    [visibleWebSessions, privateDataEnabled, pushThreadUrl, openRunInAnalytics, updateWorkDraft],
  );

  const openOperationalRun = useCallback(
    async (runId: string, sessionId?: string) => {
      if (!teamWorkspaceId && sessionId && sessionId !== selectedSessionId) {
        if (
          sessionId !== DEFAULT_THREAD_ID &&
          !visibleWebSessions.some((session) => session.id === sessionId)
        ) {
          setNotice("The session that owns this run is no longer available.");
          return;
        }
        const selected = await handleSelectSession(sessionId);
        if (selected !== "ok") return;
      }
      inspectWork(runId, "run", "steps");
    },
    [teamWorkspaceId, selectedSessionId, visibleWebSessions, handleSelectSession, inspectWork],
  );
  const openRoomTask = (roomId: string, handoffId: string) => {
    roomRoute.clear();
    setSharedRoomId(roomId);
    setSharedHandoffId(handoffId);
    setSharedEmployeeId(undefined);
    openView("threads");
  };
  const openTeamTask = (taskId: string) => {
    roomRoute.clear();
    applyWorkSelection({ view: "list", task: taskId, tab: "steps" }, "push");
    setMainView("work");
  };
  /** A team keeps a run in the room that asked for it, so the Work list opens only when no room is known. */
  const openNeedsYouRun = (runId: string, sessionId?: string) => {
    const shared = teamWorkspaceId ? sharedWork.tasks.find((item) => item.runId === runId && item.roomId) : undefined;
    if (shared) openRoomTask(shared.roomId, shared.id);
    else if (teamWorkspaceId) openView("work");
    else void openOperationalRun(runId, sessionId);
  };

  sessionsNavRef.current = sessions;
  selectedNavIdRef.current = selectedRunId ?? selectedSessionId;
  selectSessionRef.current = (id: string) => {
    void handleSelectSession(id);
  };

  const threadCreationPending = useRef(false);
  // A shared workspace opens its room without a session; a private thread needs
  // verified access and this actor's answered thread registry before one can be
  // created. Every creation entry point reads this one reason.
  const taskCreationBlocker = teamWorkspaceId
    ? null
    : !privateDataEnabled
      ? "Wait for your workspace access to be verified."
      : sessionRegistryAnswer?.actor !== orchestratorName
        ? "Loading your threads…"
        : sessionRegistryAnswer.failed
          ? "Your threads couldn't load. Reload to try again."
          : !sessionApiAvailable
            ? "Session creation is unavailable on this server."
            : null;
  const handleNewTask = useCallback(async () => {
    if (teamWorkspaceId) {
      // Organization has no task box, and an open task would cover it.
      applyWorkSelection({ view: workViewMode === "organization" ? "list" : workViewMode, task: null, tab: "steps" }, "push");
      openView("work");
      setFocusNewTask(true);
      return null;
    }
    if (threadCreationPending.current) return null;
    if (taskCreationBlocker) {
      setNotice(taskCreationBlocker);
      return null;
    }
    const creationScope = activeSurfaceScopeRef.current;
    threadCreationPending.current = true;
    try {
      // The composer takes the focus below, so its code loads beside the request.
      const [response] = await Promise.all([
        fetch("/api/sessions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        }),
        preloadViews([AgentComposerShell]),
      ]);
      if (activeSurfaceScopeRef.current !== creationScope) return null;
      if (response.status === 404 || response.status === 405) {
        setSessionApiAvailable(false);
        setNotice("Session creation is unavailable. Your existing draft has been kept.");
        return null;
      }
      if (!response.ok) throw new Error(`Could not create session: ${response.status}`);
      const body = (await response.json()) as {
        session: { id: string; name: string; agentName: string; updatedAt: number };
      };
      if (activeSurfaceScopeRef.current !== creationScope) return null;
      pushThreadUrl();
      setWebSessions((current) => [
        body.session,
        ...current.filter((session) => session.id !== body.session.id),
      ]);
      setSelectedSessionId(body.session.id);
      writeRememberedSessionId(body.session.id);
      setSelectedRunId(null);
      setBotPage("chat");
      setBotPageMessage(null);
      updateWorkDraft({ customAgentId: "" });
      setNotice(null);
      setMobileSessionsOpen(false);
      setMainView("threads");
      focusVisibleComposerSoon();
      return body.session.id;
    } catch (error) {
      if (activeSurfaceScopeRef.current !== creationScope) return null;
      setNotice(error instanceof Error ? error.message : String(error));
      return null;
    } finally {
      threadCreationPending.current = false;
    }
  }, [taskCreationBlocker, teamWorkspaceId, pushThreadUrl, updateWorkDraft, applyWorkSelection, openView, workViewMode]);
  handleNewTaskRef.current = () => {
    void handleNewTask();
  };

  function employeeConversationRoomTitle(name: string): string {
    const suffix = " conversation";
    const base =
      name
        .trim()
        .slice(0, 120 - suffix.length)
        .trimEnd() || "Employee";
    return `${base}${suffix}`;
  }

  /** Team only: a private room with this employee, where the creator can add other members. */
  const startEmployeeRoom = async (profile: CustomAgentWire) => {
    const created = await teamWorkspaceRequest<{ room: { roomId: string } }>(
      "/api/collaboration/rooms",
      {
        method: "POST",
        headers: teamWorkspaceHeaders(teamWorkspaceId),
        body: JSON.stringify({
          title: employeeConversationRoomTitle(profile.config.name),
          visibility: "private",
        }),
      },
    );
    await teamWorkspaceRequest(
      `/api/collaboration/rooms/${encodeURIComponent(created.room.roomId)}/agents`,
      {
        method: "POST",
        headers: teamWorkspaceHeaders(teamWorkspaceId),
        body: JSON.stringify({ profileId: profile.id, profileVersion: profile.version }),
      },
    );
    setSharedRoomId(created.room.roomId);
    setSharedHandoffId(undefined);
    setSharedEmployeeId(profile.id);
    setMainView("threads");
    roomRoute.onRoomChange(created.room.roomId, { push: true });
  };

  const handleStartAgentThread = useCallback(
    async (profile: CustomAgentWire, signal?: AbortSignal) => {
      // In a team, Chat is the member's own one-to-one chat on the employee's page.
      if (teamWorkspaceId) {
        if (linkedEmployeeId === profile.id) employeeRoute.selectSection("chat");
        else {
          // An employee created a moment ago is not in the loaded list yet.
          if (!customAgentRecordsRef.current.some((item) => item.id === profile.id)) refreshCustomAgents();
          openView("custom-agents");
          employeeRoute.open(profile.id, "chat");
        }
        return null;
      }
      if (taskCreationBlocker) throw new Error(taskCreationBlocker);
      const creationScope = activeSurfaceScopeRef.current;
      if (threadCreationPending.current)
        throw new Error("Another thread is being created. Wait, then try again.");
      threadCreationPending.current = true;
      try {
        // The employee's composer takes the focus below, so its code loads beside the request.
        const [session] = await Promise.all([createAgentThread(profile, signal), preloadViews([BotRuntimeChat])]);
        if (activeSurfaceScopeRef.current !== creationScope) return null;
        setSessionRegistryOwner(orchestratorName);
        setWebSessions((current) => [session, ...current.filter((item) => item.id !== session.id)]);
        setSessionApiAvailable(true);
        pushThreadUrl();
        setSelectedSessionId(session.id);
        writeRememberedSessionId(session.id);
        setSelectedRunId(null);
        setBotPage("chat");
        setBotPageMessage(null);
        updateWorkDraft({ customAgentId: profile.id });
        applyThreadProfile(profile);
        setNotice(null);
        // A new employee joins the list now. Without it, the page first shows Shiba's message box and then changes it.
        applyCustomAgentRecord(profile, true);
        refreshCustomAgents();
        setMainView("threads");
        setMobileSessionsOpen(false);
        focusVisibleComposerSoon();
        return session.id;
      } finally {
        threadCreationPending.current = false;
      }
    },
    [
      applyCustomAgentRecord,
      applyThreadProfile,
      orchestratorName,
      refreshCustomAgents,
      linkedEmployeeId,
      employeeRoute.open,
      employeeRoute.selectSection,
      openView,
      teamWorkspaceId,
      taskCreationBlocker,
      pushThreadUrl,
      updateWorkDraft,
    ],
  );

  const firstTeamEmployee = teamWorkspaceId ? customAgentRecords[0] : undefined;
  const chatWithFirstEmployee = firstTeamEmployee && (() => void handleStartAgentThread(firstTeamEmployee));
  /** Opens an employee's chat and sends `text` there. With `review`, and in a person's own workspace, the text waits in the message box. */
  const askEmployee = (employeeId: string, text: string, review = false) => {
    const employee = customAgentRecords.find((record) => record.id === employeeId);
    if (!employee) return Promise.resolve();
    if (teamWorkspaceId) (review ? leaveRuntimeDraft : queueRuntimeMessage)(teamWorkspaceId, employeeId, text);
    return handleStartAgentThread(employee).then((sessionId) => {
      if (!sessionId || !orchestratorName) return;
      // The new thread restores its own saved draft when it opens, which would replace a plain setTask.
      const scope = composerDraftScope(orchestratorName, sessionId);
      quickDraft.current = { scope, text };
      writeDraft(scope, text);
      setTask(text);
    }).catch((error: unknown) => setNotice(error instanceof Error ? error.message : "The chat did not open. Try again."));
  };
  const chatWithEmployee = (employeeId: string) => {
    const employee = customAgentRecords.find((record) => record.id === employeeId);
    if (employee) void startSidebarAgentThread(employee);
  };
  const openTeamTab = useCallback((tab: "invitations") => {
    router.history.push(`${pathForView("team")}&teamTab=${tab}`);
    openView("team");
  }, [openView, router]);
  const openAppsPart = useCallback((part: AppsPart) => {
    openView("integrations");
    router.history.push(appsPartPath(part));
    setAppsVisit((visit) => visit + 1);
  }, [openView, router]);
  /** The AI key of the team is under Settings, AI and spending. */
  const openTeamAiSettings = useCallback(() => {
    setSettingsSection("ai");
    openView("settings");
  }, [openView]);
  const startSidebarAgentThread = async (profile?: CustomAgentWire) => {
    const creationScope = activeSurfaceScopeRef.current;
    try {
      if (profile) await handleStartAgentThread(profile);
      else await handleNewTask();
    } catch (error) {
      if (activeSurfaceScopeRef.current !== creationScope) return;
      setNotice(
        error instanceof Error
          ? error.message
          : "Could not start a chat. Try again from the sidebar.",
      );
    }
  };
  // One bot, one page: select it, open its panel, and land on its newest thread
  // when it has one. A click never creates a thread, and a shared room keeps its
  // own surface instead of borrowing this private panel. Choosing one employee opens
  // its details; the Employees landing (bare `/`, the rail) passes showDetails: false
  // so the details panel stays closed by default.
  const openBotPanel = useCallback(
    (agentId?: string, { showDetails = true, justListed = false }: { showDetails?: boolean; justListed?: boolean } = {}) => {
      if (teamWorkspaceId) {
        openView("custom-agents");
        return;
      }
      const profile = agentId
        ? customAgentRecordsRef.current.find((item) => item.id === agentId)
        : undefined;
      const latest = visibleWebSessions
        .filter((session) =>
          profile ? threadAgentId(session) === profile.id : !threadAgentId(session),
        )
        .sort((a, b) => b.updatedAt - a.updatedAt)[0];
      // Fence any reply still in flight for the conversation on screen: it must not
      // land on the bot page that is opening now.
      sessionSelectionSeq.current += 1;
      updateWorkDraft({ customAgentId: profile?.id ?? "" });
      setPhoneListOpen(false);
      if (showDetails) setAgentDetailsOpen(true);
      setMainView("threads");
      if (latest) {
        // Nothing from the previous bot stays actionable while its session opens:
        // a failed or slow resume must not leave another bot's composer live here.
        setBotPage("pending");
        setBotPageMessage(null);
        const opening = handleSelectSession(latest.id, "bot", undefined, justListed);
        const ticket = sessionSelectionSeq.current;
        void opening.then((result) => {
          // A newer selection owns the surface; it decides what shows.
          if (ticket !== sessionSelectionSeq.current) return;
          if (result === "failed") setBotPage("unavailable");
        });
      } else {
        // No thread is this bot's own state, not a reason to keep the last bot's
        // thread selected with its title editor and composer pointed at it.
        setBotPage("empty");
        setSelectedRunId(null);
      }
    },
    [handleSelectSession, openView, teamWorkspaceId, visibleWebSessions, updateWorkDraft],
  );
  // Employees landing: the default employee's newest thread (or its empty conversation).
  // Shared workspaces and signed-out sessions keep the roster, which has no private threads.
  const employeesLandingEligible =
    signedIn && privateDataEnabled && sessionRegistryOwner === orchestratorName && !teamWorkspaceId;
  employeesLandingRef.current = () => {
    if (employeesLandingEligible) openBotPanel(undefined, { showDetails: false });
    else {
      // A team opens the employee used last, beside the list. A phone has no room for both, so it shows the list.
      const last = teamWorkspaceId && orchestratorName ? readLastEmployee(orchestratorName, teamWorkspaceId) : null;
      const employee = customAgentRecords.find((record) => record.id === last) ?? customAgentRecords[0];
      if (teamWorkspaceId && employee && window.matchMedia(LIST_BESIDE_PAGE).matches) openEmployeePage(employee.id);
      else openView("custom-agents");
    }
  };
  const openedEmployee = teamWorkspaceId && customAgentRecords.some((record) => record.id === linkedEmployeeId) ? linkedEmployeeId : null;
  useEffect(() => {
    if (openedEmployee && orchestratorName && teamWorkspaceId) rememberLastEmployee(orchestratorName, teamWorkspaceId, openedEmployee);
  }, [openedEmployee, orchestratorName, teamWorkspaceId]);
  useEffect(() => {
    if (!employeesLandingPending.current) return;
    if (mainView !== "threads" || botPage === "chat") {
      employeesLandingPending.current = false;
      return;
    }
    if (teamWorkspaceId || identityIssue !== null) {
      employeesLandingPending.current = false;
      openView(teamWorkspaceId ? "home" : "custom-agents");
      return;
    }
    if (!employeesLandingEligible) return;
    if (!threadsLoading) {
      employeesLandingPending.current = false;
      if (!employeesLandingWaitOver) openBotPanel(undefined, { showDetails: false, justListed: true });
      else setBotPage("empty");
    } else if (employeesLandingWaitOver) {
      employeesLandingPending.current = false;
      setBotPage("empty");
    }
  }, [
    botPage,
    employeesLandingEligible,
    employeesLandingWaitOver,
    identityIssue,
    mainView,
    openBotPanel,
    openView,
    teamWorkspaceId,
    threadsLoading,
  ]);
  const setupEmployee = async (template: EmployeeTemplate) => {
    const setupScope = activeSurfaceScopeRef.current;
    const profile = await createEmployeeAgent(template, teamWorkspaceId || undefined);
    if (activeSurfaceScopeRef.current !== setupScope) return;
    try {
      await handleStartAgentThread(profile);
      if (activeSurfaceScopeRef.current !== setupScope) return;
      setTask("");
      dismissEmployeeOnboarding();
    } catch (error) {
      if (activeSurfaceScopeRef.current !== setupScope) return;
      dismissEmployeeOnboarding();
      setMainView("threads");
      setNotice(
        `Agent created. Start a new chat from its row. ${error instanceof Error ? error.message : "Thread creation failed."}`,
      );
      refreshCustomAgents();
    }
  };
  // Read the record at call time, not at render time: two edits in quick
  // succession must send the version the first save returned.
  const customAgentRecordsRef = useRef(customAgentRecords);
  customAgentRecordsRef.current = customAgentRecords;
  const saveBotLibrary = useCallback(
    async (employeeId: string, deliverables: string[]) => {
      const employee = customAgentRecordsRef.current.find((profile) => profile.id === employeeId);
      if (!employee)
        throw new Error(
          "This employee is no longer in this workspace. Reload to see the current directory.",
        );
      applyCustomAgentRecord(
        await saveBotDeliverables(employee, deliverables, teamWorkspaceId || undefined),
      );
    },
    [applyCustomAgentRecord, teamWorkspaceId],
  );
  // One bot-panel edit path: the record is read at call time so a second save
  // sends the version the first one returned, and a panel that has moved on to
  // another bot cannot write through stale props.
  const saveBotConfigEdit = useCallback(
    async (employeeId: string, edit: BotConfigEdit) => {
      const employee = customAgentRecordsRef.current.find((profile) => profile.id === employeeId);
      if (!employee)
        throw new Error(
          "This employee is no longer in this workspace. Reload to see the current directory.",
        );
      applyCustomAgentRecord(await saveBotConfig(employee, edit, teamWorkspaceId || undefined));
    },
    [applyCustomAgentRecord, teamWorkspaceId],
  );
  const activeEmployee = customAgentRecords.find((profile) => profile.id === customAgentId);
  // Runs this bot started and the files they captured. Shiba's list is the runs
  // queued without a profile; no bot ever sees another bot's runs.
  const botRuns = useMemo(() => {
    const mine = retainedRuns.filter((run) =>
      customAgentId ? run.customAgentId === customAgentId : !run.customAgentId,
    );
    return [...mine].sort((a, b) => b.createdAt - a.createdAt);
  }, [retainedRuns, customAgentId]);
  // Rows stay on screen while the next scope loads, so a run's link must carry
  // the session its own answer came from — not the one just selected.
  const runsSourceSession = runsSession ?? selectedSessionId;
  const botRunRows = useMemo(
    () =>
      botRuns.slice(0, 8).map((run) => ({
        runId: run.runId,
        status: run.status,
        task: run.task,
        createdAt: run.createdAt,
        updatedAt: run.updatedAt,
        computer: run.computer,
        computerDisplay: run.computerDisplay,
        sessionId: runsSourceSession,
      })),
    [botRuns, runsSourceSession],
  );
  // Runs are stored per session and the deliverable route reads only the session
  // it is given, so every captured file carries the conversation that owns it.
  const botRunOutputs = useMemo(
    () =>
      botRuns.flatMap((run) =>
        (run.deliverables ?? []).map((file, index) => ({
          runId: run.runId,
          runStatus: run.status,
          runCreatedAt: run.createdAt,
          path: file.path,
          index,
          sessionId: runsSourceSession,
          ...(file.bytes !== undefined ? { bytes: file.bytes } : {}),
          ...(file.mediaType !== undefined ? { mediaType: file.mediaType } : {}),
        })),
      ),
    [botRuns, runsSourceSession],
  );
  // This bot's other threads, which the run list cannot see: the dashboard reads
  // runs per session, so the panel names that narrower coverage instead of
  // calling one thread's runs the bot's whole history.
  const botRunsScope = useMemo<BotRunsScope>(() => {
    const threads = visibleWebSessions.filter((session) =>
      customAgentId ? threadAgentId(session) === customAgentId : !threadAgentId(session),
    );
    return {
      // A retained list from the previous session is not this session's answer.
      state: runsStale ? "loading" : runsError ? "error" : listSettled ? "ready" : "loading",
      ...(selectedSessionId !== "default" && activeWebSession && botPage === "chat"
        ? { threadName: activeWebSession.name || "this thread" }
        : {}),
      otherThreadCount: Math.max(0, threads.length - 1),
    };
  }, [
    visibleWebSessions,
    customAgentId,
    runsStale,
    runsError,
    listSettled,
    selectedSessionId,
    activeWebSession,
    botPage,
  ]);
  const botPendingApprovals = useMemo(
    () =>
      visibleStoredApprovals.filter((approval) =>
        customAgentId ? approval.customAgentId === customAgentId : !approval.customAgentId,
      ).length,
    [visibleStoredApprovals, customAgentId],
  );
  const botModelEdit = useMemo(
    () =>
      activeEmployee
        ? {
            value: activeEmployee.config.codingModel ?? "",
            options: codingModelSuggestions.map((model) => ({ id: model, label: model })),
            busy: false,
            onChange: (value: string) => {
              void saveBotConfigEdit(activeEmployee.id, { codingModel: value || null }).catch(
                (error: unknown) =>
                  setNotice(error instanceof Error ? error.message : "Could not save the model."),
              );
            },
          }
        : null,
    [activeEmployee, codingModelSuggestions, saveBotConfigEdit],
  );
  const employeeName = activeEmployee?.config.name ?? "Shiba";
  const chatAgent = {
    id: activeEmployee?.id ?? "shiba",
    name: employeeName,
    mascotPreset: activeEmployee?.config.mascotPreset,
    look: activeEmployee?.config.look,
    avatar: activeEmployee?.config.avatar,
    role: activeEmployee
      ? employeeRole(activeEmployee.slug, activeEmployee.config.roleTemplateId)
      : undefined,
  };
  const hasLegacyChatHistory = chat.messages.some(
    (message) => (message.metadata as { shibaMode?: unknown } | undefined)?.shibaMode !== "work",
  );
  const runtimeMainEmployee =
    !teamWorkspaceId &&
    botPage === "chat" &&
    conversationMode === "chat" &&
    activeEmployee &&
    sessionCustomAgentId === activeEmployee.id &&
    selectedSessionId !== DEFAULT_THREAD_ID &&
    !hasLegacyChatHistory &&
    videoHandoffScope !== composerScope
      ? activeEmployee
      : null;
  const showChatBrowserPanel =
    privateDataEnabled && !runtimeMainEmployee && !threadLinkPending && conversationMode === "chat";
  const mentionableAgents = customAgentRecords.map((record) => ({
    id: record.id,
    name: record.config.name,
    mascotPreset: record.config.mascotPreset,
    look: record.config.look,
    avatar: record.config.avatar,
    role: employeeRole(record.slug, record.config.roleTemplateId),
  }));
  const employeeNameById = useMemo(
    () => Object.fromEntries(customAgentRecords.map((record) => [record.id, record.config.name])),
    [customAgentRecords],
  );
  const showEmployeeOnboarding =
    !teamWorkspaceId &&
    !restrictedTeamMember &&
    !employeeOnboardingDismissed &&
    !threadsLoading &&
    !customAgentsLoading &&
    !customAgentsError &&
    sessionApiAvailable &&
    customAgentRecords.length === 0 &&
    webSessions.every((session) => session.id === "default") &&
    sessions.every((session) => session.id === "default") &&
    !threadHasWork;

  const activeSandboxCount = useMemo(() => {
    return (
      toolRuns.filter((r) => r.status === "running" || r.status === "pending").length +
      retainedRuns.filter((r) => r.status === "running" || r.status === "pending").length
    );
  }, [toolRuns, retainedRuns]);

  const connectionState = identityError
    ? `Identity error: ${identityError}`
    : agent.connectionError
      ? `Connection error: ${agent.connectionError.message ?? "unknown"}`
      : launchBlocked
        ? "Can't launch yet"
        : agent.identified
          ? "Connected"
          : "Connecting";

  const busy = isSubmitting || clearing || chatResponseActive;

  const pickSuggestion = (prompt: string) => focusComposerDraft(setTask, prompt);

  /** `withViews` for a step that leaves this view: dropped when the person went elsewhere while the code loaded. */
  const withViewsFromHere = (views: readonly Preloadable[], step: () => void) =>
    withViews(views, () => {
      if (currentNavigation.current.view === mainView) step();
    });

  // First-run flow (personal workspace, native sign-in). Each step comes from
  // the saved draft plus live readiness, so a reload resumes in place.
  const firstRunDraft = firstRunProgress?.draftTask ?? null;
  const [createdFirstRunEmployee, setCreatedFirstRunEmployee] = useState<CustomAgentWire | null>(
    null,
  );
  const firstRunEmployee: CustomAgentWire | null = firstRunDraft?.employeeId
    ? (customAgentRecords.find((record) => record.id === firstRunDraft.employeeId) ??
      (createdFirstRunEmployee?.id === firstRunDraft.employeeId ? createdFirstRunEmployee : null))
    : null;
  const firstRunResultReady =
    firstRunProgress?.activatedAt != null ||
    firstRunProgress?.firstSuccessfulRunAt != null ||
    retainedRuns.some((run) => run.status === "completed");
  const firstRunStep = deriveFirstRunStep({
    draft: firstRunDraft,
    employeeAvailable: firstRunEmployee !== null || (customAgentsLoading && !customAgentsError),
    modelReady: providerReadiness.ready,
    resultReady: firstRunResultReady,
  });
  // The flow lives only in the personal workspace of a natively signed-in
  // account that has not skipped it and has no earlier completed work.
  const firstRunActive =
    nativePersonalSetup &&
    !teamWorkspaceId &&
    firstRunProgress !== null &&
    firstRunProgress.dismissedAt === null &&
    firstRunProgress.activatedAt === null &&
    !returningWorkRef.current;
  const firstRunTakeover =
    showFirstRun && privateDataEnabled && !teamWorkspaceId && isTakeoverStep(firstRunStep);
  // Steps 3 and 4 show only in a chat thread with the employee chosen in step 1.
  const firstRunInEmployeeThread =
    firstRunEmployee !== null && sessionCustomAgentId === firstRunEmployee.id;
  const firstRunThreadStep =
    firstRunActive &&
    firstRunInEmployeeThread &&
    (firstRunStep === "task" || firstRunStep === "result")
      ? firstRunStep
      : null;
  const [inviteCardDismissed, setInviteCardDismissed] = useState(false);
  const showInviteCard =
    nativePersonalSetup &&
    !teamWorkspaceId &&
    firstRunStep === "done" &&
    firstRunProgress?.dismissedAt === null &&
    firstRunInEmployeeThread &&
    !inviteCardDismissed &&
    Boolean(checklistScope) &&
    !inviteCardSeen(checklistScope ?? "");
  const dismissInviteCard = () => {
    if (checklistScope) markInviteCardSeen(checklistScope);
    setInviteCardDismissed(true);
  };
  // Skipping always lets the person in, even when the skip cannot be saved.
  const skipFirstRun = () => {
    dismissEmployeeOnboarding();
    setShowFirstRun(false);
    void dismissOutcomeSetup().catch(() =>
      setNotice("Setup closed, but skipping could not be saved. It may open again next time."),
    );
  };
  const chooseFirstRunEmployee = async (employee: CustomAgentWire): Promise<void> => {
    const role = employeeRole(employee.slug, employee.config.roleTemplateId);
    await updateFirstRunProgress({
      action: "save-draft",
      draftTask: employeeChosenPatch(firstRunDraft, {
        id: employee.id,
        version: employee.version,
        name: employee.config.name,
        templateId: role === "custom" ? null : role,
      }),
    });
  };
  const createFirstRunEmployee = async (templateId: string): Promise<void> => {
    const { EMPLOYEE_TEMPLATES } = await import("./employee-templates");
    const template = EMPLOYEE_TEMPLATES.find((item) => item.id === templateId);
    if (!template) return;
    const profile = await createEmployeeAgent(template);
    setCreatedFirstRunEmployee(profile);
    refreshCustomAgents();
    await chooseFirstRunEmployee(profile);
  };
  const skipFirstRunModel = (): Promise<void> =>
    updateFirstRunProgress({
      action: "save-draft",
      draftTask: modelSkippedPatch(firstRunDraft ?? { skippedSteps: [] }),
    });
  const firstRunHandoff = useRef(false);
  useEffect(() => {
    if (!showFirstRun || !privateDataEnabled || teamWorkspaceId || !firstRunEmployee) return;
    if (isTakeoverStep(firstRunStep) || firstRunHandoff.current) return;
    if (firstRunStep === "done" || firstRunInEmployeeThread) {
      setShowFirstRun(false);
      return;
    }
    if (!sessionsLoaded || sessionsSettledFor !== orchestratorName) return;
    if (taskCreationBlocker || sessionRegistryOwner !== orchestratorName) {
      setShowFirstRun(false);
      return;
    }
    firstRunHandoff.current = true;
    const scope = activeSurfaceScopeRef.current;
    const latest = visibleWebSessions
      .filter((session) => threadAgentId(session) === firstRunEmployee.id)
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];
    const signal = AbortSignal.timeout(SESSION_REQUEST_TIMEOUT_MS);
    const opening = latest
      ? handleSelectSession(latest.id, "bot", signal)
      : handleStartAgentThread(firstRunEmployee, signal);
    void opening
      .catch((error: unknown) => {
        if (activeSurfaceScopeRef.current !== scope) return;
        setNotice(
          `Couldn't open ${firstRunEmployee.config.name}'s chat. Try again from the sidebar. ${error instanceof Error ? error.message : ""}`.trim(),
        );
      })
      .finally(() => {
        if (activeSurfaceScopeRef.current === scope) setShowFirstRun(false);
        firstRunHandoff.current = false;
      });
  }, [
    showFirstRun,
    privateDataEnabled,
    teamWorkspaceId,
    firstRunEmployee,
    firstRunStep,
    firstRunInEmployeeThread,
    sessionsLoaded,
    sessionsSettledFor,
    orchestratorName,
    sessionRegistryOwner,
    taskCreationBlocker,
    visibleWebSessions,
    handleSelectSession,
    handleStartAgentThread,
  ]);
  // The first message sent to the employee is the first task's goal. Employee
  // threads report it from their runtime chat; the plain chat reports it here.
  const savedFirstTask = useRef<string | null>(null);
  const recordFirstTask = useCallback(
    (text: string) => {
      if (!text || !firstRunDraft || savedFirstTask.current === text) return;
      const patch = firstTaskSentPatch(firstRunDraft, text);
      if (!patch) return;
      savedFirstTask.current = text;
      void updateFirstRunProgress({ action: "save-draft", draftTask: patch }).catch(() => {
        savedFirstTask.current = null;
      });
    },
    [firstRunDraft, updateFirstRunProgress],
  );
  const firstUserMessage =
    firstRunThreadStep === "task"
      ? chat.messages.find((message) => message.role === "user")
      : undefined;
  const firstUserText = firstUserMessage
    ? firstUserMessage.parts.map((part) => (part.type === "text" ? part.text : "")).join("")
    : "";
  useEffect(() => {
    recordFirstTask(firstUserText);
  }, [firstUserText, recordFirstTask]);
  // Finishing the flow unlocks the rail checklist, the same as skipping it.
  useEffect(() => {
    if (firstRunStep === "done" && firstRunActive && checklistScope)
      enableChecklist(checklistScope, true);
  }, [firstRunStep, firstRunActive, checklistScope]);
  // Steps 3 and 4 above the composer, or the one-time invite once the first
  // result is in. Read at render time, so it can be placed in either chat view.
  const renderFirstRunGuide = () => {
    if (firstRunThreadStep && firstRunEmployee) {
      return (
        <FirstRunThreadGuide
          step={firstRunThreadStep}
          employeeName={firstRunEmployee.config.name}
          starterTasks={starterTasks(
            employeeRole(firstRunEmployee.slug, firstRunEmployee.config.roleTemplateId),
          )}
          starterTasksHidden={task.trim() !== ""}
          onPickStarter={pickSuggestion}
          onSkip={skipFirstRun}
        />
      );
    }
    if (showInviteCard) {
      return (
        <InviteTeamCard
          onInvite={() => {
            dismissInviteCard();
            if (checklistScope) markChecklistDone(checklistScope, "invite");
            openView("team");
          }}
          onDismiss={dismissInviteCard}
        />
      );
    }
    return null;
  };
  // The checklist, command menu and rail reopen setup where it stands: the
  // setup screen for steps 1 and 2, the employee's thread for steps 3 and 4.
  const openFirstRunFlow = () => {
    if (!teamWorkspaceId && firstRunEmployee && !isTakeoverStep(firstRunStep)) {
      openBotPanel(firstRunEmployee.id, { showDetails: false });
      return;
    }
    openFirstRun();
  };
  // "Turn into task": an empty chat draft takes the seed (the latest reply) so the
  // task composer never opens blank after a normal exchange. Nothing runs here.
  const prepareWork = (seed?: string) => {
    if (seed && !task.trim()) setTask(seed);
    withViews([TaskComposer], () => {
      // Another thread was opened while the code loaded.
      if (selectedSessionIdRef.current !== selectedSessionId) return;
      setConversationMode("work");
      window.setTimeout(() => {
        document
          .querySelector<HTMLTextAreaElement>('[data-testid="task-composer"] textarea')
          ?.focus();
      }, 0);
    });
  };

  if (orchestratorName === null && identityIssue === null) {
    return <SessionPending onRetry={retryIdentity} />;
  }

  // Built-in login lane: the Worker 401s with code "better-auth".
  if (identityIssue === "signin" && authMode === "better-auth") {
    return <AuthScreen onSignedIn={retryIdentity} invitationToken={invitationToken} />;
  }

  if (identityIssue === "signin" || identityIssue === "unconfigured") {
    const accessUnconfigured = identityIssue === "unconfigured";
    return (
      <div className="h-dvh bg-(--bg) text-(--fg) font-sans flex items-center justify-center p-6 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div className="bg-(--card) border border-(--border-1) rounded-(--radius-button) max-w-sm w-full p-6 shadow-overlay flex flex-col items-center text-center gap-3">
          <ShibaFigure className="size-28" />
          <h1 className="text-xl text-(--fg)">
            {accessUnconfigured ? "Dashboard access isn't configured" : "Sign in to continue"}
          </h1>
          <p className="text-sm text-(--muted-foreground-2) leading-relaxed">
            {accessUnconfigured
              ? "This deployment has no Cloudflare Access application, so the dashboard is locked. Set ACCESS_EMAILS and WORKERS_SUBDOMAIN and redeploy, or set ACCESS_AUD to an existing Access app's AUD tag."
              : "Your Cloudflare Access session has expired or you are not signed in yet."}
          </p>
          {accessUnconfigured ? (
            <a
              href="/docs/deployment/"
              className="mt-1 w-full min-h-11 flex items-center justify-center rounded-(--radius-button) bg-(--primary) hover:bg-(--button-primary-hover) text-(--primary-text) text-sm font-semibold transition-colors shadow-card"
            >
              Deployment documentation
            </a>
          ) : (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-1 w-full min-h-11 rounded-(--radius-button) bg-(--primary) hover:bg-(--button-primary-hover) text-(--primary-text) text-sm font-semibold transition-colors shadow-card active:scale-[0.98]"
            >
              Sign in
            </button>
          )}
        </div>
      </div>
    );
  }

  if (identityIssue === "unreachable" || identityIssue === "error") {
    return (
      <SessionProblem
        message={
          identityIssue === "unreachable"
            ? "Backend not connected — open your Worker URL."
            : `Identity lookup failed: ${identityError ?? "unknown error"}`
        }
        onRetry={retryIdentity}
      />
    );
  }

  // Workspace-sensitive panels and breadcrumbs must never render a personal
  // scope while first-run seeding and membership verification are still deciding it.
  if (teamIdentityAvailable && !teamDirectory.error && !workspaceAuthorityReady && !roomLinkProblem) {
    return (
      <SessionPending
        message="Checking workspace access…"
        slowMessage="Workspace access is taking longer than usual…"
      />
    );
  }

  const bannerMessage = !online
    ? "You're offline. Changes will sync when the network returns."
    : identityIssue === "unreachable"
      ? "Backend not connected — open your Worker URL."
      : identityIssue === "error"
        ? `Identity lookup failed: ${identityError ?? "unknown error"}`
        : orchestratorName && !teamWorkspaceId && !restrictedTeamMember && agent.connectionError
          ? `Live connection lost: ${agent.connectionError.message ?? "unknown"}. Reconnecting…`
          : null;

  const isNavId = (id: string): id is AppNavView => isAppNavView(id);
  const privateData = privateDataEnabled && sessionRegistryOwner === orchestratorName;
  // The company brain is team data, so its memory subview works in a team workspace too.
  const personalOnlyNotice =
    Boolean(teamWorkspaceId) &&
    !TEAM_WORKSPACE_VIEWS.has(mainView) &&
    !(mainView === "memory" && memoryView === "brain") ||
    // MCP clients and tokens belong to the deployment; the server keeps them from an invited account.
    (Boolean(teamWorkspaceId) && restrictedTeamMember && mainView === "agents");
  const noMailboxCounts: Partial<MailboxCounts> = {};
  const noMemoryCounts: Partial<MemoryCounts> = {};
  const openStartJob = (kind: AgentJobKind) => {
    setStartJobKind(kind);
    openView("jobs");
  };
  // In a team workspace only owners and admins hire employees.
  const canHire =
    !teamWorkspaceId ||
    teamWorkspace?.membership.role === "owner" ||
    teamWorkspace?.membership.role === "admin";
  const hireEmployee = () => {
    setPhoneListOpen(false);
    // The page editor owns the address while it is open: it has to settle any
    // unsaved draft before the roster can show the hire form.
    if (pageEditorId) {
      setNewAgentRequest((request) => request + 1);
      return;
    }
    openView("custom-agents");
    setHireRequested(true);
  };
  /** Needs you and Home show the same entries with the same actions. */
  const needsYouFailed = [
    ...(!teamWorkspaceId && storedApprovalsError !== null ? ["approvals"] : []),
    ...(teamWorkspaceId && (sharedWork.error || sharedWork.stale) ? ["approvals", "tasks"] : []),
    ...needsYouSources.failed,
  ];
  const needsYouActions: NeedsYouActions = {
    onRefresh: () => {
      needsYouSources.reload();
      if (teamWorkspaceId) sharedWork.reload();
      else refreshRuns();
    },
    workspaceId: teamWorkspaceId || undefined,
    workspaceName: teamWorkspace?.name,
    actorEmail: orchestratorName,
    employeeName: (id) => customAgentRecords.find((record) => record.id === id)?.config.name,
    onOpenProblem: (problem) => {
      const { surface, automationId, runId, sessionId, roomId, handoffId } = problem.target;
      if (surface === "automations") {
        setSelectedAutomationId(automationId ?? null);
        openView("automations");
      } else if (surface === "work" && runId) openNeedsYouRun(runId, sessionId);
      else if (surface === "threads" && roomId && handoffId) openRoomTask(roomId, handoffId);
      else openView("activity");
    },
    onOpenTask: (item) => {
      if (item.roomId) {
        openRoomTask(item.roomId, item.id);
        return;
      }
      applyWorkSelection({ view: "list", task: item.id, tab: "steps" }, "push");
      setMainView("work");
    },
    onOpenRun: (runId) => openNeedsYouRun(runId),
    onOpenToolPolicy: () => openView("employee-tools"),
    approvals: teamWorkspaceId ? null : {
      decisions,
      onDecide: decideApproval,
      stored: storedApprovalDecisions,
      decided: decidedStoredApprovals,
      orchestratorName,
      reviewAfterPublishById,
      onOpenInWork: (approval) => inspectWork(approval.approvalId, "approval", "approval"),
      onInspectRunDiff: (runId) => {
        applyWorkSelection({ view: "board", task: runId, taskKind: "run", tab: "diff" }, "push");
        setMainView("work");
      },
      onOpenRunEvidence: (runId) => inspectWork(runId, "run", "steps"),
      liveHarness: true,
    },
  };
  const currentArea = areaForView(mainView);
  const areaPages = areaSubpages(currentArea, { team: Boolean(teamWorkspaceId), pagesAvailable })
    .map(({ view, label }) => ({ label, active: mainView === view, onOpen: () => openView(view) }));
  // The page's own list, beside the menu. Pages that have none use the full width.
  let destinationPanel: React.ReactNode = null;
  if (personalOnlyNotice) {
    destinationPanel = null;
  } else if (
    // A team's group chats have their own list in the page.
    currentArea.id === "agents" &&
    mainView !== "collaboration" &&
    (mainView !== "threads" || (!teamWorkspaceId && privateData))
  ) {
    destinationPanel = (
      <AgentsPanel
        active={
          mainView === "custom-agents"
            ? customAgentId
            : mainView === "threads"
              ? (selectedRunId ?? selectedSessionId)
              : mainView
        }
        activeAgentId={mainView === "custom-agents" ? linkedEmployeeId : mainView === "threads" ? customAgentId || null : null}
        statusFor={employeeStatusFor}
        latestWorkFor={latestWorkFor}
        agents={
          signedIn && workspaceAuthorityReady && !teamDirectory.error ? customAgentRecords : []
        }
        threads={visibleWebSessions}
        threadsLoading={mainView === "threads" && threadsLoading}
        runs={mainView === "threads" ? sessions.filter((session) => !session.webSession) : []}
        onLoadMoreRuns={
          mainView === "threads"
            ? () => {
                setWorkViewMode("list");
                openView("work");
              }
            : undefined
        }
        // Only the open thread has a live stream; the rest fall back to stored session metadata.
        threadStates={employeeThreadStates}
        ownerName={orchestratorName ?? undefined}
        workspaceName={teamWorkspace?.name}
        loading={customAgentsLoading}
        error={customAgentsError}
        onSelectAgent={teamWorkspaceId || mainView === "custom-agents" ? openEmployeePage : openBotPanel}
        onOpenAgent={openBotPanel}
        onSelectThread={(id) => {
          void handleSelectSession(id);
          openView("threads");
        }}
        onSelectRun={openRunInAnalytics}
        onNewThread={(agentId) => {
          // On a phone, the list covers the new chat.
          setPhoneListOpen(false);
          void startSidebarAgentThread(
            customAgentRecords.find((profile) => profile.id === agentId),
          );
        }}
        onNewChat={
          mainView === "threads"
            ? () => {
                setPhoneListOpen(false);
                void handleNewTask();
              }
            : undefined
        }
        waiting={{ count: needsYouCount, active: needsYouShown, onOpen: () => openView("operations") }}
        pages={[
          { label: "All agents", active: mainView === "custom-agents" && !linkedEmployeeId, onOpen: () => openView("custom-agents") },
          ...areaPages,
        ]}
        newThreadDisabledReason={taskCreationBlocker ?? undefined}
        showDefault={!teamWorkspaceId}
        onNewAgent={canHire ? hireEmployee : undefined}
      />
    );
  } else if (currentArea.id === "files" && mainView !== "library") {
    // The Library page has its own list, with these pages at the end.
    destinationPanel = (
      <ContextPanel title="Library">
        <PanelPages label="Library pages" pages={[{ label: "Everything", active: false, onOpen: () => openView("library") }, ...areaPages]} />
      </ContextPanel>
    );
  } else if (!teamWorkspaceId && (mainView === "collaboration" || mainView === "threads")) {
    // A team's chats and rooms are listed in the page itself.
    destinationPanel = (
      <ChatsPanel
        scope={scope}
        active={selectedRunId ?? selectedSessionId}
        onSelect={(id) => {
          openView("threads");
          void handleSelectSession(id);
        }}
        showWorkspaceGroups={false}
        loading={privateData && threadsLoading}
        sessions={privateData ? sessions : []}
        onNewChat={() => {
          void handleNewTask();
        }}
        onSearchClick={() => setCommandMenuOpen(true)}
      />
    );
  } else if (mainView === "providers" || mainView === "remote" || mainView === "team" || mainView === "analytics") {
    // These are Settings views: keep the Settings panel; picking a section opens Settings there.
    destinationPanel = (
      <SettingsPanel
        active={mainView}
        team={Boolean(teamWorkspaceId)}
        onOpenView={openView}
        onSelect={(section) => {
          if (section === mainView) return;
          setSettingsSection(section);
          openView("settings");
        }}
      />
    );
  } else if (mainView === "inbox") {
    destinationPanel = (
      <MailboxPanel
        active={mailboxFolder}
        onSelect={setMailboxFolder}
        counts={privateData ? mailboxCounts : noMailboxCounts}
        mailboxes={privateData ? mailboxes : []}
        selectedMailbox={mailboxAddress}
        onSelectMailbox={setMailboxAddress}
      />
    );
  } else if (mainView === "memory" && !teamWorkspaceId) {
    // A team has one memory page, the Company brain, so it needs no list.
    destinationPanel = (
      <MemoryPanel
        active={memoryView}
        onSelect={(id) => setMemoryView(id as "facts" | "sources" | "sessions" | "wiki" | "brain")}
        counts={privateData ? memoryCounts : noMemoryCounts}
      />
    );
  } else if (mainView === "automations") {
    destinationPanel = (
      <AutomationsPanel
        automations={privateDataEnabled && scope === "personal" ? automationList : []}
        active={selectedAutomationId ?? ""}
        onSelect={setSelectedAutomationId}
      />
    );
  } else if (mainView === "settings") {
    destinationPanel = (
      <SettingsPanel
        active={settingsSection}
        team={Boolean(teamWorkspaceId)}
        onSelect={setSettingsSection}
        onOpenView={openView}
      />
    );
  }
  pagePanelShown.current = destinationPanel !== null;
  const phoneListShown = phoneListOpen && currentArea.id === "agents" && destinationPanel !== null;

  // The landing effect moves this same commit to Home, so the shared rooms must not start their reads.
  const teamLanding =
    mainView === "threads" && Boolean(teamWorkspaceId) && botPage !== "chat" && employeesLandingPending.current === true;
  const checklistDerived: ChecklistItemId[] = [];
  if (firstTaskBacked) checklistDerived.push("first-task");
  if (firstRunProgress?.evidence?.connectedProvider === true || firstRunProgress?.connectionVerifiedAt != null) checklistDerived.push("provider");
  if (customAgentRecords.length > 0 || (firstRunProgress?.draftTask?.employeeId && firstRunProgress?.draftTask?.employeeVersion != null)) checklistDerived.push("employee");
  // A paired machine is the installed desktop/companion app; pairing is real state, a click is not.
  // Inside the desktop shell the step is already satisfied by definition.
  if (pairedLocalComputers.length > 0 || isDesktopShell()) checklistDerived.push("desktop");
  const openChecklistItem = (id: ChecklistItemId) => {
    if (id === "first-task") openFirstRunFlow();
    else if (id === "invite") openView("team");
    else if (id === "provider") openView("providers");
    else if (id === "employee") openView("custom-agents");
    else if (id === "slack") openAppsPart("channels");
    else if (id === "automations") openView("automations");
    else openView("remote");
  };
  const selectWorkspaceFromMenu = (id: string) => {
    flushDraft();
    setMobileNavOpen(false);
    setTeamWorkspaceCreateOpen(false);
    roomRoute.clearForWorkspaceSelection(id);
    employeeRoute.clearForWorkspaceSelection(id);
    teamDirectory.selectWorkspace(id);
  };
  // Slack needs a team, and an invited account cannot use the personal provider setup.
  const checklistItems = orderChecklistItems(firstRunProgress?.draftTask?.team === "With a team").filter((item) =>
    item.id !== "slack" && !(item.id === "provider" && restrictedTeamMember));
  // Only the personal workspace has this ring: a team has its setup card on Home (TeamStartCard).
  // One checklist rendering for both rails; the mobile sheet skips the floating tip, which would cover its footer controls.
  const renderOnboardingChecklist = (tipEnabled: boolean, closeSheetOnOpen = false) => teamWorkspaceId || (nativePersonalSetup && setupDone === null) ? null : (
    <OnboardingChecklist
      scope={checklistScope}
      derivedDone={checklistDerived}
      firstRun={setupDone === null ? undefined : {
        done: setupDone,
        steps: requiredSetupSteps,
        onOpenStep: (step) => {
          if (closeSheetOnOpen) setMobileNavOpen(false);
          void resumeSetupStep(step);
        },
      }}
      onOpenItem={(id) => {
        if (closeSheetOnOpen) setMobileNavOpen(false);
        openChecklistItem(id);
      }}
      items={checklistItems}
      tipEnabled={tipEnabled}
    />
  );
  const shell = (
    <AppShell
      workspaceMenu={{
        workspaces: teamDirectory.workspaces,
        selectedWorkspaceId: teamWorkspaceId,
        authorityReady: workspaceAuthorityReady,
        onSelect: selectWorkspaceFromMenu,
        onCreate: () => {
          setMobileNavOpen(false);
          openTeamWorkspaceCreate();
        },
        personalAllowed: !restrictedTeamMember || !hasTeamWorkspaces,
      }}
    >
      {/* The server refuses the Chrome helper to an invited account, so it does not ask each second. */}
      {signedIn && !restrictedTeamMember ? <ChromeBrowserBridge sessionId={selectedSessionId} /> : null}
      {/* LEFT: app navigation rail (lg+; phones use the sheet below) */}
      <AppNavRail
        workspaces={teamDirectory.workspaces}
        selectedWorkspaceId={teamWorkspaceId}
        onSelectWorkspace={selectWorkspaceFromMenu}
        onCreateWorkspace={openTeamWorkspaceCreate}
        activeView={mainView}
        onNavigate={openArea}
        companyBrainAvailable={companyBrainAvailable}
        checklist={renderOnboardingChecklist(true)}
        pendingApprovalCount={needsYouCount}
        theme={theme}
        onToggleTheme={toggleTheme}
        activeSandboxCount={activeSandboxCount}
        onOpenSetup={openFirstRunFlow}
        onOpenShortcuts={() => setShowShortcutsModal(true)}
        accountEmail={orchestratorName}
        onSignOut={authMode === "better-auth" ? handleSignOut : undefined}
        connectionLabel={teamWorkspaceId ? "Shared workspace" : connectionState}
        connectionTone={
          identityError || agent.connectionError
            ? "error"
            : launchBlocked || !agent.identified
              ? "pending"
              : "ok"
        }
      />

      {mobileNavOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label="Close navigation"
            className="absolute inset-0 bg-(--overlay)"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="absolute inset-y-0 left-0 shadow-overlay animate-enter-x">
            <AppNavRail
              variant="sheet"
              selectedWorkspaceId={teamWorkspaceId}
              rosterActive={mainView === "custom-agents" && !linkedEmployeeId}
              companyBrainAvailable={companyBrainAvailable}
              pagesAvailable={pagesAvailable}
              checklist={renderOnboardingChecklist(false, true)}
              onOpenRoster={() => {
                openView("custom-agents");
                setMobileNavOpen(false);
              }}
              activeView={mainView}
              onNavigate={(view) => {
                if (view === "settings") mobileNavWasOpen.current = false;
                openPhoneArea(view);
                setMobileNavOpen(false);
              }}
              pendingApprovalCount={needsYouCount}
              theme={theme}
              onToggleTheme={toggleTheme}
              activeSandboxCount={activeSandboxCount}
              onOpenSetup={() => {
                setMobileNavOpen(false);
                openFirstRunFlow();
              }}
              onOpenShortcuts={() => {
                setMobileNavOpen(false);
                setShowShortcutsModal(true);
              }}
              accountEmail={orchestratorName}
              onSignOut={authMode === "better-auth" ? handleSignOut : undefined}
              onClose={() => setMobileNavOpen(false)}
              customAgentRecords={customAgentRecords}
              employeeStatusFor={employeeStatusFor}
              latestWorkFor={latestWorkFor}
              onOpenEmployee={openEmployeePage}
              onHireEmployee={canHire ? hireEmployee : undefined}
              onOpenSearch={() => {
                mobileNavWasOpen.current = false;
                mobileNavTriggerRef.current?.focus();
                setMobileNavOpen(false);
                setCommandMenuOpen(true);
              }}
              connectionLabel={connectionState}
              connectionTone={
                identityError || agent.connectionError
                  ? "error"
                  : launchBlocked || !agent.identified
                    ? "pending"
                    : "ok"
              }
            />
          </div>
        </div>
      ) : null}

      <ShellStrip
        panel={destinationPanel ? { id: "app-context-panel", collapsed: sessionsCollapsed, onToggle: toggleSessionsCollapsed } : undefined}
        scope={teamWorkspaceId ? "workspace" : "personal"}
        onOpenSearch={() => setCommandMenuOpen(true)}
      />

      {destinationPanel && !sessionsCollapsed ? (
        <div id="app-context-panel" className="hidden min-h-0 lg:flex">
          {destinationPanel}
        </div>
      ) : null}

      <div className="shiba-shell-main flex-1 flex flex-col min-w-0 min-h-0" data-frame={mainView === "work" ? "none" : "panel"}>
        {/* TOP BAR — mobile chrome; desktop surfaces own their screen header. */}
        <header className="shiba-app-topbar pt-[env(safe-area-inset-top)] shrink-0 text-(--fg) flex items-center gap-2.5 px-3 lg:hidden z-20">
          {mainView === "threads" && !teamWorkspaceId && privateData ? (
            <button
              type="button"
              onClick={() => setMobileSessionsOpen(true)}
              aria-label="All chats"
              aria-expanded={mobileSessionsOpen}
              className="size-11 -my-1 shrink-0 rounded-(--radius-button) flex items-center justify-center text-(--muted-foreground-1) hover:text-(--fg) hover:bg-(--secondary) transition-colors"
            >
              <PanelLeft className="size-5" aria-hidden="true" />
            </button>
          ) : null}
          <div className="flex min-w-0 items-center gap-2 text-[13px]">
            <span className="shiba-workspace-indicator" aria-hidden="true">
              {(teamWorkspaceId ? (teamWorkspace?.name ?? "Team") : "Personal").slice(0, 1).toUpperCase()}
            </span>
            <span
              className="truncate font-medium"
              title={
                teamWorkspaceId ? (teamWorkspace?.name ?? "Team workspace") : "Personal workspace"
              }
            >
              {teamWorkspaceId ? (teamWorkspace?.name ?? "Team workspace") : "Personal workspace"}
            </span>
            <span className="hidden text-(--muted-foreground-3) sm:inline" aria-hidden="true">
              /
            </span>
            <span className="hidden truncate text-(--muted-foreground-2) sm:inline">
              {navigationLabel(mainView)}
            </span>
          </div>
          <div className="ml-auto flex items-center gap-1.5">
            <Tooltip content="Command menu" shortcut="⌘K" side="bottom">
              <button
                type="button"
                onClick={() => setCommandMenuOpen(true)}
                aria-label="Open command menu"
                className="shiba-command-trigger min-h-11 sm:min-h-9 touch:min-h-11 justify-center rounded-(--radius-button) border border-(--border-1) bg-(--card) text-(--muted-foreground-1) hover:text-(--fg) hover:bg-(--secondary) flex items-center gap-2 px-3 text-xs transition-colors"
              >
                <svg
                  aria-hidden="true"
                  className="size-3.5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M21 21l-4.35-4.35M17 10.5a6.5 6.5 0 11-13 0 6.5 6.5 0 0113 0z"
                  />
                </svg>
                <span className="hidden sm:inline">Search and commands</span>
                <kbd className="hidden rounded border border-(--border-1) px-1 py-0.5 font-mono text-[12px] text-(--muted-foreground-2) sm:inline">
                  ⌘K
                </kbd>
              </button>
            </Tooltip>
          </div>
        </header>

        {bannerMessage ? (
          <div
            role="alert"
            className="shrink-0 flex items-center gap-3 px-4 py-2 bg-(--destructive-soft) border-b border-[color-mix(in_oklch,var(--destructive)_30%,transparent)] text-xs text-(--destructive-fg)"
          >
            <span
              className="size-2 shrink-0 rounded-full bg-(--destructive) animate-pulse"
              aria-hidden="true"
            />
            <span className="flex-1 min-w-0 wrap-break-word">
              {bannerMessage}
              {online && identityIssue ? (
                <span className="text-(--muted-foreground-2)"> Retrying automatically.</span>
              ) : null}
            </span>
            <button
              type="button"
              onClick={() => {
                if (identityIssue) retryIdentity();
                else if (privateDataEnabled) agent.reconnect();
              }}
              className="shrink-0 touch:min-h-11 px-3 py-1 rounded-(--radius-button) border border-[color-mix(in_oklch,var(--destructive)_40%,transparent)] bg-(--card) text-(--destructive-fg) font-medium hover:bg-(--destructive-soft) transition-colors"
            >
              Retry now
            </button>
          </div>
        ) : null}

        <main className="shiba-app-content flex-1 flex min-w-0 min-h-0">
          {phoneListShown ? <div className="shiba-phone-list flex min-h-0 min-w-0 flex-1 lg:hidden">{destinationPanel}</div> : null}
          <MainCard className={`rounded-none! border-0! bg-transparent! shadow-none! ${phoneListShown ? "max-lg:hidden" : ""}`}>
            {AREA_HEADER_VIEWS.includes(mainView) ? (
              <ViewHeader
                workspace={teamWorkspace?.name ?? "Personal"}
                section={areaForView(mainView).label}
                view={navigationLabel(mainView)}
              />
            ) : null}
            {inboxMounted && privateDataEnabled ? (
              <div
                className="flex flex-1 flex-col h-full min-h-0 overflow-hidden"
                style={mainView === "inbox" ? undefined : { display: "none" }}
              >
                <InboxTab
                  key={orchestratorName ?? "signed-out"}
                  scope={scope}
                  activeFolder={mailboxFolder}
                  onSelectFolder={setMailboxFolder}
                  mailboxFilter={mailboxAddress}
                  onSelectMailbox={setMailboxAddress}
                  showFolderSwitcher={sessionsCollapsed}
                  onCountsChange={setMailboxCounts}
                  onMailboxesChange={handleMailboxesChange}
                  onOpenApprovals={() => setMainView("approvals")}
                />
              </div>
            ) : null}
            {repeatSource && privateDataEnabled && !teamWorkspaceId ? (
              <RepeatRoutineDialog
                key={`${orchestratorName}:${selectedSessionId}`}
                source={repeatSource}
                employees={customAgentRecords.map((record) => ({
                  id: record.id,
                  name: record.config.name,
                }))}
                onClose={() => setRepeatSource(null)}
                onCreated={() => {
                  // A created routine is the same real completion signal as a saved automation.
                  if (checklistScope) markChecklistDone(checklistScope, "automations");
                  if (orchestratorName) markChecklistDone(orchestratorName.trim().toLowerCase(), "automations");
                  setNotice("Routine created. Find it in Tasks → Routines.");
                  refreshRuns();
                }}
              />
            ) : null}
            {showFirstRun && teamWorkspaceId && workspaceAuthorityReady ? (
              <TeamOnboardingDraft
                key={`${orchestratorName}:${teamWorkspaceId}`}
                workspaceId={teamWorkspaceId}
                workspaceName={teamWorkspace?.name}
                actorId={orchestratorName?.trim().toLowerCase()}
                onStageTask={stageTeamSetupTask}
                onConfigureEmployee={
                  teamWorkspace && ["owner", "admin"].includes(teamWorkspace.membership.role)
                    ? (templateId) => {
                        setInitialEmployeeTemplateId(templateId);
                        setShowFirstRun(false);
                        openView("custom-agents");
                      }
                    : undefined
                }
                onClose={closeFirstRunSetup}
                onOpenRooms={() => {
                  closeFirstRunSetup();
                  openView("threads");
                }}
              />
            ) : firstRunTakeover && (firstRunStep === "employee" || firstRunStep === "model") ? (
              <FirstRunSetup
                key={orchestratorName ?? "pending"}
                step={firstRunStep}
                employees={customAgentRecords
                  .filter((record) => record.archivedAt === undefined)
                  .map((record) => ({
                    id: record.id,
                    name: record.config.name,
                    role: employeeRole(record.slug, record.config.roleTemplateId),
                  }))}
                onCreateEmployee={createFirstRunEmployee}
                onUseEmployee={async (id) => {
                  const employee = customAgentRecords.find((record) => record.id === id);
                  if (employee) await chooseFirstRunEmployee(employee);
                }}
                employeeName={firstRunEmployee?.config.name ?? "Your employee"}
                model={{
                  pending: providerReadiness.pending,
                  error: providerReadiness.error,
                  ready: providerReadiness.ready,
                  label: providerReadiness.label,
                }}
                connectPanel={
                  <ProvidersView embedded onProviderStateChanged={refreshSetupAfterProviderChange} />
                }
                onRecheckModel={refreshProviderReadiness}
                onConnectLater={skipFirstRunModel}
                onSkip={skipFirstRun}
              />
            ) : (!roomRoute.ready ||
                (teamIdentityAvailable && (!teamDirectory.verified || teamDirectory.error))) &&
              mainView !== "team" ? (
              <section
                className="m-4 min-w-0 p-6 text-sm text-(--fg)"
                aria-label="Workspace verification"
              >
                <h1 className="text-xl font-medium">
                  {teamDirectory.loading || roomRoute.pending
                    ? "Checking workspace access…"
                    : roomLinkProblem
                      ? "This link does not open"
                      : "Workspace access could not be verified"}
                </h1>
                {teamDirectory.error || (!roomRoute.ready && !teamDirectory.loading) ? (
                  <>
                    <p className="mt-3 text-(--muted-foreground-2)">
                      {teamDirectory.error ??
                        (roomLinkProblem === "invalid"
                          ? "The address is not complete, or a part of it is wrong. Ask for the link again."
                          : roomLinkProblem === "no-access"
                            ? "You are not a member of the workspace in this link. A link does not give access. Ask the person who sent it to invite you."
                            : "This room link is invalid or its workspace is unavailable to your account. Links do not grant access.")}
                    </p>
                    <button
                      type="button"
                      className="mt-4 min-h-11 border border-(--border-1) px-4"
                      onClick={() => {
                        void teamDirectory.refresh();
                      }}
                    >
                      Retry workspace access
                    </button>
                    {roomLinkProblem && (teamWorkspaceId || restrictedTeamMember) ? (
                      <button
                        type="button"
                        className="ml-3 min-h-11 border border-(--border-1) px-4"
                        onClick={roomRoute.clear}
                      >
                        {teamWorkspace ? `Open ${teamWorkspace.name}` : "Open my workspaces"}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="ml-3 min-h-11 border border-(--border-1) px-4"
                        onClick={() => {
                          roomRoute.clear();
                          employeeRoute.clearForWorkspaceSelection("");
                          teamDirectory.selectWorkspace("");
                        }}
                      >
                        {restrictedTeamMember ? "Open my workspaces" : "Open personal workspace"}
                      </button>
                    )}
                  </>
                ) : (
                  <p role="status" className="mt-3">
                    Your selected workspace is being checked before conversations load.
                  </p>
                )}
              </section>
            ) : restrictedTeamMember &&
              !teamWorkspaceId &&
              !["team", "providers", "memory"].includes(mainView) &&
              !(mainView === "custom-agents" && employeeLinkTarget.kind !== "none") ? (
              <TeamWorkspaceView
                actorId={orchestratorName ?? null}
                checklistScopes={checklistScopes}
                invitationToken={invitationToken}
                onOpenAgents={() => openView("custom-agents")}
                onOpenToolPolicy={teamWorkspaceId ? undefined : () => openView("employee-tools")}
                onInvitationAccepted={(id) => {
                  setInvitationToken("");
                  openView("home");
                  employeeRoute.clearForWorkspaceSelection(id);
                  void teamDirectory.refresh().then(() => teamDirectory.selectWorkspace(id));
                }}
                onSelectWorkspace={(id) => {
                  roomRoute.clearForWorkspaceSelection(id);
                  employeeRoute.clearForWorkspaceSelection(id);
                  void teamDirectory.refresh().then(() => teamDirectory.selectWorkspace(id));
                }}
                onChanged={() => {
                  void teamDirectory.refresh();
                }}
              />
            ) : personalOnlyNotice ? (
              <section
                className="m-4 min-w-0 p-6 text-sm text-(--fg)"
                aria-label="Personal workspace feature"
              >
                <h1 className="text-xl font-medium">
                  {restrictedTeamMember ? "This page is not part of a team" : "Open this feature in your personal workspace"}
                </h1>
                <p className="mt-3 max-w-xl text-(--muted-foreground-2)">
                  {restrictedTeamMember
                    ? "Only the person who runs this Shiba can use this page. Your team’s messages, tasks and results are in Chats and Work."
                    : "This view uses personal or deployment settings. Team messages, context and results stay in the selected team’s shared chat and Work views."}
                </p>
                {restrictedTeamMember ? null : (
                  <button
                    type="button"
                    className="mr-3 mt-4 min-h-11 border border-(--border-1) px-4"
                    onClick={() => {
                      roomRoute.clear();
                      employeeRoute.clearForWorkspaceSelection("");
                      teamDirectory.selectWorkspace("");
                    }}
                  >
                    Switch to personal workspace
                  </button>
                )}
                <button
                  type="button"
                  className="mt-4 min-h-11 border border-(--border-1) px-4"
                  onClick={() => openView("threads")}
                >
                  Open team chat
                </button>
                {mainView === "memory" ? (
                  // The company brain is team data, so it stays one click away in a team.
                  <button
                    type="button"
                    className="ml-3 min-h-11 border border-(--border-1) px-4"
                    onClick={() => setMemoryView("brain")}
                  >
                    Open Company brain
                  </button>
                ) : null}
              </section>
            ) : needsYouShown ? (
              <NeedsYouView
                key={teamWorkspaceId || "personal"}
                items={needsYouItems}
                // A team-only member has no personal data to wait for.
                loading={(Boolean(teamWorkspaceId) || !restrictedTeamMember) && (needsYouSources.loading || (teamWorkspaceId ? sharedWork.loading : !storedApprovalsSettled))}
                failed={needsYouFailed}
                truncated={needsYouSources.truncated || Boolean(teamWorkspaceId && sharedWork.truncated)}
                {...needsYouActions}
              />
            ) : mainView === "inbox" ? null : mainView === "work" ? (
              <div className="flex min-h-0 flex-1 gap-3 overflow-hidden p-3 lg:gap-2 lg:p-0">
                <div id="work-panel" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                  {showEmployeeOnboarding ? (
                    <EmployeeOnboarding
                      onSelect={setupEmployee}
                      onSkip={dismissEmployeeOnboarding}
                    />
                  ) : null}
                  <WorkView
                    key={`${orchestratorName}:${teamWorkspaceId || "personal"}`}
                    routinesEnabled={privateDataEnabled && !teamWorkspaceId}
                    questionsEnabled={privateDataEnabled && !teamWorkspaceId}
                    routinesRefreshToken={refreshToken + tabReturns}
                    onRepeatTask={
                      !teamWorkspaceId
                        ? (run) => setRepeatSource(routineSourceFromRun(run))
                        : undefined
                    }
                    view={workViewMode}
                    onViewChange={setWorkViewMode}
                    focusNewTask={focusNewTask}
                    onNewTaskFocused={newTaskFocused}
                    // The guided setup keeps its draft with an email sign-in.
                    onSetUpTeamTask={teamWorkspaceId && authMode === "better-auth" ? () => setShowFirstRun(true) : undefined}
                    employees={workEmployees}
                    // Browsing the org chart must not rewrite the composer's bot or model settings.
                    onOpenEmployee={openEmployeePage}
                    // The approvals queue is personal-only; team workspaces would land on a notice.
                    onOpenApprovals={teamWorkspaceId ? undefined : () => setMainView("approvals")}
                    problems={{ count: needsYouProblems.length, onOpen: () => openView("operations") }}
                    onOpenChief={
                      teamWorkspaceId
                        ? undefined
                        : () => {
                            void handleSelectSession("default");
                            openView("threads");
                          }
                    }
                    onOpenChiefPage={teamWorkspaceId ? undefined : () => openView("chief-of-staff")}
                    onHireEmployee={canHire ? hireEmployee : undefined}
                    onOpenOutputs={teamWorkspaceId ? undefined : () => openView("outputs")}
                    workspaceId={teamWorkspaceId || undefined}
                    workspaceName={teamWorkspace?.name}
                    currentActorId={
                      orchestratorName
                        ? `human:${orchestratorName.trim().toLowerCase()}`
                        : undefined
                    }
                    sharedTasks={sharedWork.tasks}
                    sharedTasksLoading={sharedWork.loading}
                    sharedTasksError={sharedWork.error ?? undefined}
                    sharedTasksStale={sharedWork.stale}
                    sharedTaskMutationError={sharedWork.mutationError ?? undefined}
                    onDismissTaskMutationError={sharedWork.dismissError}
                    onRetrySharedTasks={sharedWork.reload}
                    workspaceHumanReviewers={sharedWork.reviewerCandidates}
                    onCreateTask={(title, patch) => sharedWork.create(title, patch)}
                    onUpdateTask={(id, patch, expectedVersion) => {
                      void sharedWork.update(id, patch, expectedVersion);
                    }}
                    onArchiveTask={(id) => sharedWork.archive(id)}
                    onCommentTask={(id, text) => sharedWork.comment(id, text)}
                    agents={
                      teamWorkspaceId
                        ? mentionableAgents.map((agent) => ({ ...agent, id: `agent:${agent.id}` }))
                        : mentionableAgents
                    }
                    onOpenTeam={() => openView("team")}
                    onAskOwner={(item, employeeId) => askEmployee(employeeId, taskRequest(item), true)}
                    onOpenOwnerConversation={(item, employeeId) => {
                      taskConversation.open(taskConversationContext(item, employeeId));
                      openView("custom-agents");
                      employeeRoute.open(employeeId);
                    }}
                    onOpenSharedTask={(item) => {
                      if (!item.roomId) {
                        setMainView("work");
                        return;
                      }
                      roomRoute.clear();
                      setSharedRoomId(item.roomId);
                      setSharedHandoffId(item.id);
                      setMainView("threads");
                    }}
                    runs={retainedRuns}
                    sessions={sessions}
                    storedApprovals={visibleStoredApprovals}
                    decidedApprovals={decidedStoredApprovals}
                    runsDetailReady={runsDetailReady}
                    selectionResolved={storedApprovalsSettled && listSettled}
                    onMissingSelection={() =>
                      applyWorkSelection(
                        { view: workViewMode, task: null, tab: "steps" },
                        "replace",
                      )
                    }
                    pendingApprovals={pendingApprovals}
                    requestedState={workInspectionRequest}
                    onDecideApproval={decideApproval}
                    toolApprovalDecisions={decisions}
                    storedApprovalDecisions={storedApprovalDecisions}
                    runsError={runsError}
                    peekSessionId={selectedSessionId}
                    peekNotice={notice}
                    renderPeekContent={(task, tab) => {
                      if (
                        tab !== "steps" ||
                        task.kind !== "session" ||
                        task.id !== selectedSessionId ||
                        sessionRegistryOwner !== orchestratorName ||
                        agent.name !== chatAgentName ||
                        !agent.identified ||
                        agent.connectionError ||
                        !chat.messages.length
                      )
                        return undefined;
                      return (
                        <>
                          <StepTimeline
                            messages={chat.messages}
                            isStreaming={chatStreaming}
                            pendingApprovals={pendingApprovals}
                            decisions={decisions}
                            onDecideApproval={decideApproval}
                            reviewAfterPublishById={reviewAfterPublishById}
                          />
                          {chatAgentName ? (
                            <UiBlockQuestions
                              key={chatAgentName}
                              runId={chatAgentName}
                              sessionId={selectedSessionId}
                            />
                          ) : null}
                        </>
                      );
                    }}
                    onSearchChange={(state) => writeWorkSearch(state, false)}
                    onSearchRestore={(state) => writeWorkSearch(state, true)}
                    onSelectTask={(id, kind) => {
                      if (kind === "approval") {
                        setMainView("approvals");
                        return;
                      }
                      void handleSelectSession(id);
                      setMainView("threads");
                    }}
                    newTaskBlockedReason={taskCreationBlocker ?? undefined}
                    onNewTask={taskCreationBlocker ? undefined : handleNewTask}
                    onQuickAddTask={
                      taskCreationBlocker
                        ? undefined
                        : async (taskText) => {
                            const id = await handleNewTask();
                            if (!id) return false;
                            if (!orchestratorName) return false;
                            const scope = composerDraftScope(orchestratorName, id);
                            quickDraft.current = { scope, text: taskText };
                            writeDraft(scope, taskText);
                            setTask(taskText);
                            return true;
                          }
                    }
                    onOpenRunTab={(runId, tab) => {
                      // Stay in Work: select the run itself so its steps and diff are loaded.
                      applyWorkSelection(
                        { view: workViewMode, task: runId, taskKind: "run", tab },
                        "push",
                      );
                    }}
                    onReviewApproval={(approvalId) => {
                      // Stay in Work: the review is a tab on the same receipt.
                      applyWorkSelection(
                        {
                          view: workViewMode,
                          task: approvalId,
                          taskKind: "approval",
                          tab: "approval",
                        },
                        "push",
                      );
                    }}
                  />
                </div>
              </div>
            ) : mainView === "tasks" ? (
              <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                {showEmployeeOnboarding ? (
                  <EmployeeOnboarding onSelect={setupEmployee} onSkip={dismissEmployeeOnboarding} />
                ) : null}
                <TasksHomeView
                  workspaceId={teamWorkspaceId || undefined}
                  task={composerVisible ? task : ""}
                  onTaskChange={setTask}
                  onAutomationDraft={(prompt) => {
                    setAutomationDraft({ prompt, repoUrl });
                    openView("automations");
                  }}
                  onOpenSuggestion={(item) => {
                    if (item.kind === "setup") {
                      const step = setupStatus?.steps.find(
                        (candidate) => item.id === `setup:${candidate.id}`,
                      );
                      if (step) void resumeSetupStep(step);
                      else openFirstRunFlow();
                      return;
                    }
                    const view = item.action.payload.view;
                    if (view && isNavId(view)) openView(view);
                  }}
                  agents={customAgentRecords.map((profile) => ({
                    id: profile.id,
                    name: profile.config.name,
                    slug: profile.slug,
                    emoji: profile.config.emoji,
                    defaultRepoUrl: profile.config.defaultRepoUrl,
                    mascotPreset: profile.config.mascotPreset,
                    avatar: profile.config.avatar,
                    look: profile.config.look,
                    role: employeeRole(profile.slug, profile.config.roleTemplateId),
                  }))}
                  agentsLoading={customAgentsLoading}
                  selectedAgentId={customAgentId}
                  onAgentChange={(id) => {
                    const profile = customAgentRecords.find((candidate) => candidate.id === id);
                    if (profile) {
                      if (!customAgentId)
                        builtinTaskDefaults.current = {
                          harness,
                          codingModel,
                          connectionId,
                          repoUrl,
                          runTarget,
                        };
                      updateWorkDraft({ customAgentId: profile.id });
                      applyThreadProfile(profile);
                      if (!profile.config.defaultRepoUrl && !repoUrl)
                        updateWorkDraft({ repoUrl: repoSuggestions[0] ?? "" });
                    } else {
                      const defaults = builtinTaskDefaults.current;
                      updateWorkDraft({
                        customAgentId: "",
                        harness: defaults?.harness ?? "opencode",
                        codingModel: defaults?.codingModel ?? "",
                        connectionId: defaults?.connectionId ?? "",
                        repoUrl: defaults?.repoUrl ?? "",
                        runTarget: defaults?.runTarget ?? "sandbox",
                        publishPullRequest: false,
                      });
                    }
                    setNotice(null);
                  }}
                  repoUrl={repoUrl}
                  repoSuggestions={repoSuggestions}
                  onRepoUrlChange={(repoUrl) => updateWorkDraft({ repoUrl })}
                  runs={retainedRuns}
                  approvals={visibleStoredApprovals}
                  pendingApprovals={pendingApprovals}
                  busy={busy}
                  submitNotice={notice}
                  route={{ harness, codingModel, connectionId, runTarget }}
                  onOpenModels={() => {
                    setSettingsSection("models");
                    setMainView("settings");
                  }}
                  onOpenProviders={() => {
                    setSettingsSection("providers");
                    setMainView("settings");
                  }}
                  onSubmit={async (event, agentId) => {
                    await submitTask(event, { forceWork: true, customAgentId: agentId });
                  }}
                  onOpenRun={(runId) => {
                    void handleSelectSession(runId);
                  }}
                  onOpenApproval={() => setMainView("approvals")}
                />
              </div>
            ) : homeShown ? (
              <DashboardView
                key={teamWorkspaceId || "personal"}
                workspaceId={teamWorkspaceId || undefined}
                needsYou={{ items: needsYouItems, failed: needsYouFailed.length > 0, actions: needsYouActions }}
                teamStart={teamWorkspace && orchestratorName ? {
                  workspaceId: teamWorkspace.workspaceId,
                  workspaceName: teamWorkspace.name,
                  actorId: orchestratorName.trim().toLowerCase(),
                  viewerRole: teamWorkspace.membership.role,
                  onOpenAiSettings: openTeamAiSettings,
                  onOpenJob: openStartJob,
                  onOpenApps: () => openView("marketplace"),
                  onHireEmployee: hireEmployee,
                  onOpenInvitations: () => openTeamTab("invitations"),
                  onOpenGroupChats: () => openView("collaboration"),
                  onChatWithEmployee: chatWithFirstEmployee,
                  onEmployeesAdded: refreshCustomAgents,
                } : undefined}
                start={!teamWorkspaceId && nativePersonalSetup ? <AccessRequestsCard /> : undefined}
                // A team has no personal agent connection and no personal provider.
                connectionError={!teamWorkspaceId && (identityError || agent.connectionError) ? connectionState : null}
                launchBlocked={!teamWorkspaceId && launchBlocked}
                onNavigate={openView}
                employees={workEmployees}
                employeesLoading={customAgentsLoading}
                employeesError={customAgentRecords.length ? null : customAgentsError}
                onRetryEmployees={refreshCustomAgents}
                employeeStatusFor={employeeStatusFor}
                latestWorkFor={latestWorkFor}
                onHireEmployee={teamWorkspace?.membership.role === "member" ? undefined : hireEmployee}
                onOpenEmployee={openEmployeePage}
                onChatWithEmployee={chatWithEmployee}
                onOpenEmployeeSlack={(id) => {
                  openView("custom-agents");
                  employeeRoute.open(id, "slack");
                }}
                onOpenEmployeeTasks={(id) => {
                  openView("custom-agents");
                  employeeRoute.open(id, "work");
                }}
                onAskEmployee={askEmployee}
                onStartJob={openStartJob}
              />
            ) : teamLanding ? null : mainView === "threads" && teamWorkspaceId ? (
              <CollaborationView
                key={`${orchestratorName}:${teamWorkspaceId}`}
                workspaceId={teamWorkspaceId}
                canStartRuns={!restrictedTeamMember}
                viewerUserId={orchestratorName?.trim().toLowerCase()}
                onChatWithEmployee={chatWithEmployee}
                onOpenTask={openTeamTask}
                initialRoomId={roomRoute.roomId ?? sharedRoomId}
                initialHandoffId={sharedHandoffId}
                initialEmployeeId={sharedEmployeeId}
                incomingMention={incomingRoomMention}
                onMentionConsumed={(id) =>
                  setRoomMention((current) => (current?.id === id ? undefined : current))
                }
                incomingTaskDraft={currentSlackTask ?? undefined}
                onTaskDraftConsumed={(id) =>
                  setIncomingSlackTask((current) => (current?.id === id ? null : current))
                }
                onRoomChange={(id) => {
                  setSharedRoomId(id);
                  roomRoute.onRoomChange(id);
                }}
                onOpenNotificationPreferences={
                  teamWorkspaceId
                    ? undefined
                    : () => {
                        setSettingsSection("notifications");
                        openView("settings");
                      }
                }
                renderApproval={(handoff, refreshRoom) =>
                  teamWorkspaceId &&
                  handoff.senderActorId === `human:${orchestratorName?.trim().toLowerCase()}` ? (
                    <RoomApprovalReview
                      workspaceId={teamWorkspaceId}
                      workspaceName={teamWorkspace?.name}
                      roomId={handoff.roomId}
                      handoffId={handoff.handoffId}
                      actorId={orchestratorName?.trim().toLowerCase() ?? null}
                      onSettled={refreshRoom}
                    />
                  ) : null
                }
                renderExecution={(handoff) => (
                  <RoomExecutionPanel
                    key={`${handoff.handoffId}:${handoff.runId}:${handoff.execution?.approvalStatus}`}
                    workspaceId={teamWorkspaceId}
                    roomId={handoff.roomId}
                    handoffId={handoff.handoffId}
                    runId={handoff.runId}
                  />
                )}
              />
            ) : mainView === "threads" ? (
              <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto xl:flex-row xl:overflow-hidden">
                {/* Phone list of a person's chats, opened from the top bar (below lg) */}
                {mobileSessionsOpen ? (
                  <div className="fixed inset-0 z-50 lg:hidden">
                    <button
                      type="button"
                      aria-label="Close chat list"
                      className="absolute inset-0 bg-(--overlay)"
                      onClick={() => setMobileSessionsOpen(false)}
                    />
                    <ChatListDrawer onClose={() => setMobileSessionsOpen(false)}>
                        <SessionsSidebar
                          variant="sessions"
                          sessions={sessions}
                          agents={[]}
                          selectedId={selectedRunId ?? selectedSessionId}
                          onSelect={handleSelectSession}
                          onNewTask={handleNewTask}
                          connectionLabel={connectionState}
                          connectionTone={
                            identityError || agent.connectionError
                              ? "error"
                              : launchBlocked || !agent.identified
                                ? "pending"
                                : "ok"
                          }
                          isMobileDrawer={true}
                          onToggleCollapse={() => setMobileSessionsOpen(false)}
                          className="rounded-none border-0"
                        />
                    </ChatListDrawer>
                  </div>
                ) : null}

                {/* CENTER: conversation timeline + composer */}
                <div
                  className={`group/thread flex min-h-full min-w-0 shrink-0 flex-col bg-(--bg) xl:min-h-0 ${conversationMode === "chat" ? "flex-[1_0_auto] xl:flex-1 xl:overflow-y-auto" : "flex-1 overflow-hidden"}`}
                  aria-busy={busy}
                >
                  {botPage !== "chat" ? (
                    <>
                    <ViewHeader
                      workspace={teamWorkspace?.name ?? "Personal"}
                      section="Agents"
                      view={chatAgent.name}
                    />
                    <BotThreadlessState
                      name={chatAgent.name}
                      slug={activeEmployee?.slug}
                      role={chatAgent.role}
                      agentId={chatAgent.id}
                      mascotPreset={chatAgent.mascotPreset}
                      look={chatAgent.look}
                      avatar={chatAgent.avatar}
                      busy={threadLinkPending}
                      state={botPage}
                      message={botPageMessage ?? undefined}
                      onStart={() => void startSidebarAgentThread(activeEmployee)}
                    />
                    </>
                  ) : (
                    <>
                      <AgentChatHeader
                        sideQuestion={
                          sessionCustomAgentId &&
                          selectedSessionId !== "default" &&
                          !teamWorkspaceId
                            ? { employeeId: sessionCustomAgentId, threadId: selectedSessionId }
                            : undefined
                        }
                        agent={chatAgent}
                        thread={
                          selectedSessionId !== "default" && activeWebSession
                            ? {
                                name: activeWebSession.name,
                                state:
                                  chatInFlight
                                    ? "working"
                                    : pendingApprovals.length + threadStoredApprovals.length > 0
                                      ? "waiting"
                                      : "idle",
                              }
                            : undefined
                        }
                        participants={[
                          { id: "you", name: "You" },
                          { id: chatAgent.id, name: chatAgent.name },
                        ]}
                        panelOpen={agentDetailsOpen}
                        onTogglePanel={() => setAgentDetailsOpen((open) => !open)}
                        // Only offer task details when this thread is backed by a real run.
                        onOpenTaskDetails={
                          chatDetailsRunId
                            ? () => {
                                applyWorkSelection(
                                  {
                                    view: "board",
                                    task: chatDetailsRunId,
                                    taskKind: "run",
                                    tab: "steps",
                                  },
                                  "push",
                                );
                                setMainView("work");
                              }
                            : undefined
                        }
                        workspaceLabel={teamWorkspace?.name ?? "Personal"}
                        threadAccessory={
                          <>
                            {sessionApiAvailable &&
                            activeWebSession &&
                            selectedSessionId !== "default" ? (
                              <ThreadTitleEditor
                                key={selectedSessionId}
                                sessionId={selectedSessionId}
                                name={activeWebSession.name}
                                onRenamed={(renamed) =>
                                  setWebSessions((current) => applyThreadRename(current, renamed))
                                }
                              />
                            ) : null}
                            {conversationMode === "work" ? (
                              <button
                                type="button"
                                onClick={() => setConversationMode("chat")}
                                className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-(--muted-foreground-1) transition-colors hover:bg-[color-mix(in_oklch,var(--fg)_6%,transparent)] hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) touch:min-h-11"
                              >
                                <ArrowLeft className="size-4" aria-hidden="true" />
                                Back to chat
                              </button>
                            ) : null}
                          </>
                        }
                        actions={[
                          {
                            label: "Start shared conversation",
                            onSelect: () => {
                              setNotice(
                                "Choose a team workspace, then start a shared conversation. Your private messages are not copied.",
                              );
                              openView("team");
                            },
                          },
                          { label: "Edit employee", onSelect: () => openView("custom-agents") },
                        ]}
                      />
                      {showEmployeeOnboarding ? (
                        <div className="max-h-[65vh] shrink-0 overflow-y-auto">
                          <EmployeeOnboarding
                            onSelect={setupEmployee}
                            onSkip={dismissEmployeeOnboarding}
                          />
                        </div>
                      ) : null}
                      {/* PENDING APPROVALS STRIP */}
                      {pendingApprovalCount > 0 || approvalAnnouncement ? (
                        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-(--border-1) px-3 py-2 sm:px-5 xl:px-6">
                          <p
                            className="text-sm font-medium text-(--fg)"
                            role="status"
                            aria-live="polite"
                          >
                            {pendingApprovalCount > 0 ? (
                              <span className="flex items-center gap-2 text-(--warning-fg)">
                                <span className="w-2.5 h-2.5 rounded-full bg-(--warning-fg) animate-pulse" />
                                {hasSignInApproval && pendingApprovalCount === 1
                                  ? "Saved sign-in waiting for your approval."
                                  : `${pendingApprovalCount} ${hasSignInApproval ? "request" : "task"}${pendingApprovalCount === 1 ? "" : "s"} waiting for your approval.`}
                              </span>
                            ) : (
                              <span className="text-(--success-fg) flex items-center gap-2">
                                <svg
                                  aria-hidden="true"
                                  className="w-4 h-4"
                                  fill="none"
                                  viewBox="0 0 24 24"
                                  stroke="currentColor"
                                >
                                  <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    strokeWidth={2}
                                    d="M5 13l4 4L19 7"
                                  />
                                </svg>
                                {approvalAnnouncement}
                              </span>
                            )}
                          </p>
                          {visibleStoredApprovals.length > 0 ? (
                            <button
                              type="button"
                              onClick={() => setMainView("approvals")}
                              className="min-h-9 shrink-0 rounded-(--radius-button) px-3 text-xs font-medium text-(--warning-fg) transition-colors hover:bg-(--secondary) touch:min-h-11"
                            >
                              Review
                            </button>
                          ) : null}
                        </div>
                      ) : null}

                      {/* NOTICES / ERRORS */}
                      {notice || chat.error || runsError ? (
                        <div className="px-3 sm:px-5 xl:px-6 pt-3 flex flex-col gap-2 shrink-0">
                          {notice ? (
                            <div
                              role="status"
                              aria-live="polite"
                              className="text-xs text-(--muted-foreground-2) bg-(--card) p-3 rounded-(--radius-button) border border-(--border-1) flex items-start gap-2"
                            >
                              <svg
                                aria-hidden="true"
                                className="w-4 h-4 text-(--text-link) shrink-0 mt-0.5"
                                fill="none"
                                viewBox="0 0 24 24"
                                stroke="currentColor"
                              >
                                <path
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  strokeWidth={2}
                                  d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                                />
                              </svg>
                              <div className="wrap-break-word whitespace-pre-line">{notice}</div>
                            </div>
                          ) : null}
                          {chat.error ? (
                            <div
                              role="alert"
                              className="text-xs text-(--destructive-fg) bg-(--destructive-soft) p-3 rounded-(--radius-button) border border-[color-mix(in_oklch,var(--destructive)_30%,transparent)] flex items-start gap-2"
                            >
                              <svg
                                aria-hidden="true"
                                className="w-4 h-4 text-(--destructive) shrink-0 mt-0.5"
                                fill="none"
                                viewBox="0 0 24 24"
                                stroke="currentColor"
                              >
                                <path
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  strokeWidth={2}
                                  d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                                />
                              </svg>
                              <div className="wrap-break-word">
                                {isModelConnectionFailure(chat.error.message)
                                  ? MODEL_SEND_FAILED_MESSAGE
                                  : `Chat error: ${chat.error.message}`}
                              </div>
                            </div>
                          ) : null}
                          {runsError ? (
                            <div className="text-xs text-(--destructive-fg) bg-(--destructive-soft) p-3 rounded-(--radius-button) border border-[color-mix(in_oklch,var(--destructive)_30%,transparent)] flex items-start gap-2">
                              <svg
                                aria-hidden="true"
                                className="w-4 h-4 text-(--destructive) shrink-0 mt-0.5"
                                fill="none"
                                viewBox="0 0 24 24"
                                stroke="currentColor"
                              >
                                <path
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  strokeWidth={2}
                                  d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                                />
                              </svg>
                              <div className="wrap-break-word">Runs registry: {runsError}</div>
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      <details
                        className={`${runtimeMainEmployee || (taskHistoryItems.length === 0 && !taskHistoryLoading && !taskHistoryError) ? "hidden " : ""}shrink-0 px-3 pt-2 sm:px-5 xl:px-8`}
                        onToggle={(event) => setTaskHistoryOpen(event.currentTarget.open)}
                      >
                        <summary className="cursor-pointer select-none text-[12px] font-medium text-(--muted-foreground-2) transition-colors hover:text-(--fg)">
                          Task history · {taskHistoryItems.length}
                        </summary>
                        <div className="mt-3 max-h-[35vh] overflow-y-auto">
                          {/* A closed list draws no rows: it can hold hundreds. */}
                          {taskHistoryOpen ? (
                            <TaskHistory
                              tasks={taskHistoryItems}
                              loading={taskHistoryLoading}
                              error={taskHistoryError}
                              onRetry={retryTaskHistory}
                              onCancel={cancelTaskHistory}
                              onSelectRun={openRunInAnalytics}
                            />
                          ) : null}
                        </div>
                      </details>

                      {runtimeMainEmployee ? (
                        <div className="flex min-h-0 flex-1 flex-col gap-3 px-3 py-4 sm:px-5 xl:px-8">
                          <BotRuntimeChat
                            key={`${runtimeMainEmployee.id}:${selectedSessionId}`}
                            agentId={runtimeMainEmployee.id}
                            workspaceId={teamWorkspaceId || undefined}
                            conversationId={selectedSessionId}
                            variant="main"
                            draft={task}
                            onDraftChange={setTask}
                            onPrepareWork={prepareWork}
                            employeeNames={employeeNameById}
                            employee={{
                              ...chatAgent,
                              slug: runtimeMainEmployee.slug,
                              roleTemplateId: runtimeMainEmployee.config.roleTemplateId,
                              starterMessages: runtimeMainEmployee.config.starterMessages,
                            }}
                            starters={firstRunThreadStep === "task" ? [] : undefined}
                            beforeComposer={renderFirstRunGuide()}
                            onSent={firstRunThreadStep === "task" ? recordFirstTask : undefined}
                          />
                        </div>
                      ) : null}

                      {!runtimeMainEmployee && (reviewThreadId || showChatBrowserPanel) ? (
                        <RunProgressSummary
                          run={reviewThreadId ? reviewRun : undefined}
                          expanded={runDetailsOpen}
                          onToggle={() => setRunDetailsOpen((open) => !open)}
                          controls={[
                            reviewThreadId ? "chat-run-progress" : null,
                            showChatBrowserPanel ? "chat-browser-panel" : null,
                          ].filter(Boolean).join(" ")}
                        />
                      ) : null}

                      {/* TIMELINE (scrollable) — hidden on the empty-state hero */}
                      <div
                        className={`min-h-0 px-3 sm:px-5 xl:px-8 py-5 ${conversationMode === "chat" ? "flex-auto xl:flex-1 xl:overflow-y-auto xl:overscroll-contain" : "flex-1 overflow-y-auto overscroll-contain"} ${threadHasWork ? "" : "hidden"}`}
                        style={runtimeMainEmployee ? { display: "none" } : undefined}
                      >
                        {conversationMode === "chat" ? (
                          <RemoteAgentStream stream={realtimeRemoteStream} />
                        ) : null}
                        {privateDataEnabled && chatAgentName ? (
                          <UiBlockQuestions
                            key={chatAgentName}
                            runId={chatAgentName}
                            sessionId={selectedSessionId}
                            shown={threadHasWork && !runtimeMainEmployee}
                          />
                        ) : null}
                        {chat.messages.length > 0 && !runtimeMainEmployee ? (
                          <StepTimeline
                            messages={chat.messages}
                            isStreaming={chatStreaming}
                            pendingApprovals={pendingApprovals}
                            decisions={decisions}
                            onDecideApproval={decideApproval}
                            reviewAfterPublishById={reviewAfterPublishById}
                            starters={STARTER_TEMPLATES}
                            onStarter={(starterTask) => {
                              setTask(starterTask);
                            }}
                            onReply={conversationMode === "chat" ? replyToMessage : undefined}
                          />
                        ) : null}
                        {reviewThreadId ? (
                          <div className="mt-4 flex flex-col gap-3">
                            <div
                              id="chat-run-progress"
                              className={runDetailsOpen ? "contents" : "hidden md:contents"}
                            >
                            <RunProgressCard
                              run={reviewRun}
                              sessionId={selectedSessionId}
                              onCancel={retainedReviewRun ? cancelRun : undefined}
                              cancelling={cancellingRunId === reviewRun?.runId}
                              publicationApprovals={storedApprovals}
                              onReviewPublication={(approvalId) => {
                                applyWorkSelection(
                                  {
                                    view: "board",
                                    task: approvalId,
                                    taskKind: "approval",
                                    tab: "approval",
                                  },
                                  "push",
                                );
                                setMainView("work");
                              }}
                            />
                            </div>
                            <RunUsageCard runs={retainedRuns} />
                            <PullRequestCard
                              threadId={reviewThreadId}
                              sessionId={selectedSessionId}
                              fallbackPullUrl={reviewRun?.pullUrl}
                              publishRequested={reviewRun?.publishPullRequest === true}
                            />
                            <ReviewFindings
                              threadId={reviewThreadId}
                              sessionId={selectedSessionId}
                              reviewAfterPublish={reviewRun?.reviewAfterPublish === true}
                            />
                          </div>
                        ) : null}
                      </div>

                      {showChatBrowserPanel ? (
                        <div
                          id="chat-browser-panel"
                          className={runDetailsOpen ? "contents" : "hidden md:contents"}
                        >
                          <BrowserPanel key={orchestratorName} sessionId={selectedSessionId} quiet={!chatResponseActive} />
                        </div>
                      ) : null}

                      {/* COMPOSER — hero when the session is empty, docked once the run is going */}
                      <div
                        className={
                          chat.messages.length === 0 && !reviewThreadId
                            ? `flex flex-col min-h-0 ${conversationMode === "chat" ? "flex-auto xl:flex-1" : "flex-1"}`
                            : "shrink-0 pb-[max(0.75rem,var(--shiba-page-bottom))] sm:pb-[max(1rem,var(--shiba-page-bottom))]"
                        }
                        style={runtimeMainEmployee ? { display: "none" } : undefined}
                      >
                        {conversationMode === "chat" ? (
                          <ConversationRoomPresence
                            status={realtimeStatus}
                            viewers={realtimeViewers}
                            viewerId={realtimeViewerId}
                          />
                        ) : null}
                        {firstRunProgress?.draftTask?.preparedAt ? (
                          <section
                            aria-label="Saved first task draft"
                            className="mx-3 mt-3 rounded-(--radius-panel) border border-(--border-1) bg-(--card) p-3 text-xs text-(--fg)"
                          >
                            <strong>
                              {firstRunProgress.draftTask.preparedAt
                                ? "First task draft saved"
                                : "First task setup saved"}
                            </strong>
                            <p className="mt-1 wrap-break-word">
                              {firstRunProgress.draftTask.goal ||
                                "Continue shaping your first outcome."}
                            </p>
                            <div className="mt-2 flex flex-wrap gap-3">
                              <button
                                type="button"
                                onClick={openFirstRun}
                                className="text-(--text-link)"
                              >
                                Review setup draft
                              </button>
                              {preparedOnboardingSelection ? (
                                <button
                                  type="button"
                                  onClick={() => applyOnboardingDraft(preparedOnboardingSelection)}
                                  className="text-(--text-link)"
                                >
                                  Use first task draft
                                </button>
                              ) : null}
                            </div>
                            <p className="mt-2 text-(--muted-foreground-2)">
                              Saved brief only. Employee configuration and access are checked before
                              work starts.
                            </p>
                            {firstRunProgress.draftTask.employeeTemplateId &&
                            !firstRunProgress.draftTask.employeeId ? (
                              <button
                                type="button"
                                className="mt-2 text-(--text-link)"
                                onClick={() => {
                                  setInitialEmployeeTemplateId(
                                    firstRunProgress.draftTask?.employeeTemplateId ?? null,
                                  );
                                  openView("custom-agents");
                                }}
                              >
                                Configure suggested employee
                              </button>
                            ) : null}
                          </section>
                        ) : null}
                        {composerVisible && selectedOnboardingDraftRef ? (
                          <div
                            role="group"
                            aria-label="Selected first-task goal"
                            className="mx-3 mt-2 flex flex-wrap items-center gap-2 text-xs text-(--fg)"
                          >
                            <span>
                              First-task goal · v{selectedOnboardingDraftRef.version}
                              {!activeOnboardingRef ? " · saved version needs review" : ""}
                            </span>
                            <button
                              type="button"
                              onClick={() => setSelectedOnboardingDraftRef(null)}
                              className="text-(--text-link)"
                            >
                              Remove first-task goal link
                            </button>
                          </div>
                        ) : null}
                        {pendingOnboardingDraft ? (
                          <section
                            role="alertdialog"
                            aria-modal="false"
                            aria-label="Replace unsent task"
                            className="mx-3 mt-3 border border-(--border-1) bg-(--card) p-3 text-xs text-(--fg)"
                          >
                            <p>Replace the unsent task with your saved first task draft?</p>
                            <div className="mt-2 flex gap-3">
                              <button type="button" onClick={() => setPendingOnboardingDraft(null)}>
                                Keep current task
                              </button>
                              <button
                                type="button"
                                onClick={() => applyOnboardingDraft(pendingOnboardingDraft, true)}
                              >
                                Replace with saved draft
                              </button>
                            </div>
                          </section>
                        ) : null}
                        {conversationMode === "chat" && chat.messages.length > 0 ? (
                          <div className="flex justify-end px-3 sm:px-5 xl:px-8 pt-2">
                            <button
                              type="button"
                              onClick={() => setShowClearModal(true)}
                              disabled={clearing || isSubmitting}
                              className="text-[12px] text-(--muted-foreground-2) hover:text-(--fg) disabled:opacity-50"
                            >
                              Clear conversation
                            </button>
                          </div>
                        ) : null}
                        {conversationMode === "chat" ? (
                          <div
                            className={
                              chat.messages.length === 0 && !reviewThreadId
                                ? "flex min-h-0 flex-auto flex-col items-center justify-center-safe gap-5 px-3 sm:px-5 xl:flex-1 xl:overflow-y-auto xl:px-8 py-5"
                                : "shrink-0 px-3 sm:px-5 xl:px-8 pt-3 pb-[max(0.75rem,var(--shiba-page-bottom))]"
                            }
                          >
                            {chat.messages.length === 0 ? (
                              <div className="contents group-has-data-browser-expanded/thread:hidden">
                                <AgentChatEmptyState
                                  agent={chatAgent}
                                  onOpenToolPolicy={
                                    teamWorkspaceId ? undefined : () => openView("employee-tools")
                                  }
                                />
                              </div>
                            ) : null}
                            {renderFirstRunGuide()}
                            {privateDataEnabled &&
                            !runtimeMainEmployee &&
                            !firstRunThreadStep &&
                            chatAgentName &&
                            !busy &&
                            !chat.error &&
                            (chat.messages.length === 0 ||
                              chat.messages.at(-1)?.role === "assistant") ? (
                              <ChatSuggestions
                                agentName={chatAgentName}
                                refreshKey={chat.messages.at(-1)?.id ?? "empty"}
                                busy={busy}
                                hidden={!composerVisible || task.trim() !== ""}
                                onPick={pickSuggestion}
                              />
                            ) : null}
                            <AgentComposerShell
                              key={composerScope}
                              agentName={employeeName}
                              agents={mentionableAgents}
                                value={composerVisible ? task : ""}
                              onChange={setTask}
                              onPrepareWork={() => prepareWork()}
                              onSubmit={submitTask}
                              onVideoHandoff={
                                composerVisible && videoHandoffScope === composerScope
                                  ? consumeVideoHandoff
                                  : undefined
                              }
                              onStop={() => {
                                chatQueueStopVersion.current += 1;
                                setChatQueuePaused(true);
                                void chat.stop();
                              }}
                              onRetry={() => {
                                void chat.regenerate();
                              }}
                              busy={
                                !composerVisible || isSubmitting || clearing || threadLinkPending
                              }
                              streaming={chatResponseActive}
                              failed={Boolean(chat.error)}
                              queue={{
                                items: chatQueueItems.filter(
                                  (item) => item.scope === composerScope,
                                ),
                                paused: chatQueuePaused,
                                onEnqueue: enqueueChatMessage,
                                onEditItem: editQueuedChatMessage,
                                onRemoveItem: removeQueuedChatMessage,
                              }}
                              lookups={chatLookups}
                              computerRunId={
                                privateDataEnabled &&
                                !teamWorkspaceId &&
                                chatAgentName &&
                                chatAgentName !== "default" &&
                                composerVisible &&
                                reviewRun?.computer &&
                                reviewRun.status === "running"
                                  ? reviewRun.runId
                                  : undefined
                              }
                              onToggleLookup={(id) =>
                                setChatLookupIds((current) =>
                                  current.includes(id)
                                    ? current.filter((entry) => entry !== id)
                                    : [...current, id],
                                )
                              }
                              attachments={attachments}
                              attachmentsUploading={attachmentsUploading}
                              onAttachFiles={attachFiles}
                              onRemoveAttachment={removeAttachment}
                            />
                          </div>
                        ) : (
                          <TaskComposer
                            onRepeat={
                              privateDataEnabled &&
                              !teamWorkspaceId &&
                              !appToolsWork &&
                              runTarget === "sandbox" &&
                              !useCloudComputer
                                ? () => {
                                    const resolved = resolveComposerTarget({
                                      executionTargetKind,
                                      repoUrl,
                                      baseBranch,
                                      artifactWorkspaceName,
                                      artifactDeliverables,
                                    });
                                    if (!resolved.ok) {
                                      setNotice(
                                        resolved.reason === "repository"
                                          ? REPOSITORY_INPUT_ERROR
                                          : "Choose valid deliverable paths before creating a routine.",
                                      );
                                      return;
                                    }
                                    setRepeatSource({
                                      prompt: task.trim(),
                                      executionTarget: composerTargetFields(resolved.target)
                                        .executionTarget,
                                      customAgentId: customAgentId || undefined,
                                    });
                                  }
                                : undefined
                            }
                            blockedReason={
                              onboardingExecutionIssue ??
                              (useCloudComputer && envVars.some((entry) => entry.name.trim() !== "")
                                ? "Remove the environment variables or turn off the cloud computer before sending."
                                : null)
                            }
                            draft={workDraft}
                            onDraftChange={handleWorkDraftChange}
                            workTargetPicker="work"
                            showRuntimePicker
                            showProjectPicker
                            showEmployeePicker
                            appToolsWorkIssue={appToolsWorkIssue(appToolsContext)}
                            onOpenEmployeeTools={() => openView("employee-tools")}
                            task={composerVisible ? task : ""}
                            busy={busy}
                            repoSuggestions={repoSuggestions}
                            skills={selectableSkills}
                            onToggleSkill={(id) =>
                              updateWorkDraft(({ selectedSkillIds }) => ({
                                selectedSkillIds: selectedSkillIds.includes(id)
                                  ? selectedSkillIds.filter((entry) => entry !== id)
                                  : [...selectedSkillIds, id],
                              }))
                            }
                            isSubmitting={isSubmitting}
                            clearing={clearing}
                            computer={useCloudComputer}
                            onComputerChange={
                              teamWorkspaceId
                                ? undefined
                                : (enabled) => setComputerDraftScope(enabled ? composerScope : null)
                            }
                            computerDisplayOptions={COMPUTER_DISPLAYS}
                            localRunAvailable={localRunAvailable}
                            localComputers={localComputers}
                            targetMachineId={selectedLocalMachineId}
                            onTargetMachineChange={selectLocalMachine}
                            localComputersLoading={localComputersLoading}
                            localComputersError={localComputersError}
                            onRefreshLocalComputers={refreshLocalComputers}
                            onTaskChange={setTask}
                            attachmentsUploading={attachmentsUploading}
                            onAttachFiles={attachFiles}
                            onRemoveAttachment={removeAttachment}
                            customAgents={customAgentPickerOptions}
                            projects={projectContexts}
                            onApplyProjectDefaults={(project) => {
                              if (project.defaultCustomAgentId)
                                updateWorkDraft({ customAgentId: project.defaultCustomAgentId });
                              if (project.defaultHarness) {
                                taskRouteChosen.current = true;
                                updateWorkDraft({ harness: project.defaultHarness });
                              }
                            }}
                            customAgentsLoading={customAgentsLoading}
                            modelSuggestions={codingModelSuggestions}
                            connections={modelConnections}
                            variant={threadHasWork ? "docked" : "hero"}
                            agentName={employeeName}
                            examplePrompts={employeeExamples(activeEmployee)}
                            onSubmit={submitTask}
                            onClear={() => setShowClearModal(true)}
                          />
                        )}
                      </div>
                    </>
                  )}
                </div>
                {agentDetailsOpen ? (
                  <AgentDetailsPanel
                    key={customAgentId || "shiba"}
                    agent={activeEmployee}
                    directoryLoading={customAgentsLoading && Boolean(customAgentId)}
                    workspaceName={teamWorkspace?.name}
                    workspaceId={teamWorkspaceId || undefined}
                    conversationId={botPage === "chat" ? selectedSessionId : undefined}
                    ownerName={orchestratorName ?? undefined}
                    editing={!teamWorkspaceId && !restrictedTeamMember}
                    modelEdit={botModelEdit}
                    runtime={{
                      harness: activeEmployee?.config.harness ?? harness,
                      sandboxProvider: activeEmployee?.config.sandboxProvider,
                      localAvailable: localRunAvailable,
                      paired: pairedLocalComputers,
                      loading: localComputersLoading,
                      error: localComputersError,
                    }}
                    runs={botRunRows}
                    pendingApprovals={botPendingApprovals}
                    runOutputs={botRunOutputs}
                    runsScope={botRunsScope}
                    onOpenRun={openRunInAnalytics}
                    onOpenApprovals={() => setMainView("approvals")}
                    onManageTools={
                      activeEmployee ? () => openEmployeeToolPolicy(activeEmployee.id) : undefined
                    }
                    onConfigSave={
                      activeEmployee
                        ? (edit) => saveBotConfigEdit(activeEmployee.id, edit)
                        : undefined
                    }
                    onLibrarySave={
                      activeEmployee
                        ? (deliverables) => saveBotLibrary(activeEmployee.id, deliverables)
                        : undefined
                    }
                    onClose={() => setAgentDetailsOpen(false)}
                    onEdit={() => {
                      if (customAgentId) setInitialEmployeeId(customAgentId);
                      openView("custom-agents");
                    }}
                  />
                ) : null}
              </div>
            ) : mainView === "activity" ? (
              // Remount on session switch so the previous session's spine never
              // renders as the new one's while its first fetch is in flight.
              <div className="flex-1 overflow-y-auto">
                <ActivityReportView
                  key={selectedSessionId}
                  sessionId={selectedSessionId}
                  sessionApiAvailable={sessionApiAvailable}
                  onNavigate={openView}
                />
                <div className="flex h-[max(520px,70vh)] flex-col">
                  <ActivityView
                    key={selectedSessionId}
                    sessionId={selectedSessionId}
                    sessionApiAvailable={sessionApiAvailable}
                  />
                </div>
              </div>
            ) : mainView === "analytics" ? (
              <AnalyticsView
                runs={retainedRuns}
                selectedRun={
                  retainedRuns.find((run) => run.runId === analyticsRunId) ??
                  allRuns.find((run) => run.runId === analyticsRunId)
                }
                error={runsError}
                sessionId={selectedSessionId}
                sessionApiAvailable={sessionApiAvailable}
                onNavigate={openView}
                onOpenSettings={(section) => {
                  setSettingsSection(section);
                  openView("settings");
                }}
              />
            ) : mainView === "diff" ? (
              <DiffView
                runs={allRuns}
                sessionId={selectedSessionId}
                selectedRunId={
                  selectedRunId ??
                  (allRuns.some((run) => run.runId === selectedSessionId)
                    ? selectedSessionId
                    : null)
                }
                onSelectRun={(id) => setSelectedRunId(id)}
                onOpenInWork={(runId) => {
                  applyWorkSelection(
                    { view: "board", task: runId, taskKind: "run", tab: "diff" },
                    "push",
                  );
                  setMainView("work");
                }}
                onOpenEvidence={(runId) => {
                  applyWorkSelection(
                    { view: "board", task: runId, taskKind: "run", tab: "steps" },
                    "push",
                  );
                  setMainView("work");
                }}
                publicationApprovals={storedApprovals}
                onOpenApproval={(approvalId) => {
                  applyWorkSelection(
                    { view: "board", task: approvalId, taskKind: "approval", tab: "approval" },
                    "push",
                  );
                  setMainView("work");
                }}
                loading={!runsDetailReady}
                error={runsError}
                liveHarness
              />
            ) : mainView === "memory" ? (
              <MemoryTab
                activeView={memoryView}
                onSelectView={setMemoryView}
                sidebarCollapsed={sessionsCollapsed}
                scope={scope}
                onCountsChange={handleMemoryCountsChange}
                onNavigate={openView}
                workspaceId={teamWorkspaceId || undefined}
              />
            ) : mainView === "library" ? (
              <LibraryView
                key={teamWorkspaceId || "personal"}
                workspaceId={teamWorkspaceId || null}
                agents={signedIn && workspaceAuthorityReady && !teamDirectory.error ? customAgentRecords : []}
                newThreadDisabledReason={taskCreationBlocker ?? undefined}
                onNewThread={(agentId) => {
                  void startSidebarAgentThread(
                    customAgentRecords.find((profile) => profile.id === agentId),
                  );
                }}
                pages={<PanelPages label="Library pages" pages={areaPages} />}
                onAddFiles={() => openView("files")}
                onOpen={(target) => {
                  queueLibraryTarget(target);
                  openView(target.view);
                }}
              />
            ) : mainView === "files" ? (
              <FilesView
                key={teamWorkspaceId || "personal"}
                workspaceId={teamWorkspaceId || null}
                authMode={authMode}
                onSignIn={signInAgain}
                appPreviewOwner={
                  privateDataEnabled && authMode === "access"
                    ? orchestratorName?.trim().toLowerCase()
                    : undefined
                }
                memoryAvailable={!teamWorkspaceId || companyBrainAvailable}
                onNavigate={(view) => {
                  if (view === "memory") setMemoryView("sources");
                  openView(view);
                }}
              />
            ) : mainView === "notes" ? (
              <NotesEditor
                workspaceId={teamWorkspaceId || null}
                workspaceRole={teamWorkspace?.membership.role}
                actorId={orchestratorName?.trim().toLowerCase()}
                memoryAvailable={!teamWorkspaceId || companyBrainAvailable}
                onNavigate={(view) => {
                  if (view === "memory") setMemoryView("sources");
                  openView(view);
                }}
              />
            ) : mainView === "pages" ? (
              <PagesView key={teamWorkspaceId || "personal"} workspaceId={teamWorkspaceId || null} />
            ) : mainView === "projects" ? (
              <ProjectsView
                key={teamWorkspaceId || "personal"}
                workspaceId={teamWorkspaceId || null}
                workspaceRole={teamWorkspace?.membership.role}
                actorId={orchestratorName?.trim().toLowerCase()}
                onNavigate={openView}
              />
            ) : mainView === "outputs" ? (
              <OutputsView
                onNavigate={openView}
                onOpenEvidence={(runId) => {
                  applyWorkSelection(
                    { view: "board", task: runId, taskKind: "run", tab: "steps" },
                    "push",
                  );
                  setMainView("work");
                }}
              />
            ) : mainView === "automations" ? (
              <AutomationsView
                initialDraft={automationDraft}
                onDraftSaved={() => setAutomationDraft(null)}
                scope={scope}
                selectedAutomationId={selectedAutomationId}
                onSelectAutomation={setSelectedAutomationId}
                onAutomationsChange={setAutomationList}
                checklistScopes={checklistScopes}
              />
            ) : mainView === "swarm" ? (
              <SwarmDeskView
                runs={retainedRuns}
                onOpenRun={(runId) => {
                  applyWorkSelection(
                    { view: "board", task: runId, taskKind: "run", tab: "steps" },
                    "push",
                  );
                  setMainView("work");
                }}
                onResolve={async (runId) => {
                  const params = new URLSearchParams();
                  if (selectedSessionId) params.set("session", selectedSessionId);
                  const response = await fetch(
                    `/api/runs/${encodeURIComponent(runId)}/archive?${params}`,
                    { method: "POST" },
                  );
                  if (!response.ok) {
                    const body = (await response.json().catch(() => ({}))) as { error?: string };
                    throw new Error(body.error ?? `Resolve failed (${response.status}).`);
                  }
                  refreshRuns();
                }}
                onApplyIntake={(prompt) => {
                  setTask(prompt);
                  withViewsFromHere(THREAD_CODE, () => {
                    setMainView("threads");
                    focusVisibleComposerSoon();
                  });
                }}
                shareUrlFor={async (runId) => {
                  const response = await fetch("/api/swarm/share", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ runId }),
                  });
                  const body = (await response.json().catch(() => ({}))) as {
                    url?: string;
                    error?: string;
                  };
                  if (!response.ok || typeof body.url !== "string") {
                    throw new Error(body.error ?? `Share failed (${response.status}).`);
                  }
                  return body.url;
                }}
              />
            ) : mainView === "collaboration" ? (
              <CollaborationView
                key={`legacy:${orchestratorName}:${teamWorkspaceId || "personal"}`}
                workspaceId={teamWorkspaceId || undefined}
                canStartRuns={!restrictedTeamMember}
                viewerUserId={orchestratorName?.trim().toLowerCase()}
                onChatWithEmployee={chatWithEmployee}
                onOpenTask={openTeamTask}
                teamWorkspaceAction={teamWorkspaceChoice(teamDirectory.workspaces, selectWorkspaceFromMenu, () => openView("team"), openTeamWorkspaceCreate)}
                initialRoomId={sharedRoomId}
                initialHandoffId={sharedHandoffId}
                initialEmployeeId={sharedEmployeeId}
                incomingMention={incomingRoomMention}
                onMentionConsumed={(id) =>
                  setRoomMention((current) => (current?.id === id ? undefined : current))
                }
                incomingTaskDraft={currentSlackTask ?? undefined}
                onTaskDraftConsumed={(id) =>
                  setIncomingSlackTask((current) => (current?.id === id ? null : current))
                }
                onRoomChange={(id) => {
                  setSharedRoomId(id);
                }}
                onOpenNotificationPreferences={
                  teamWorkspaceId
                    ? undefined
                    : () => {
                        setSettingsSection("notifications");
                        openView("settings");
                      }
                }
                renderApproval={(handoff, refreshRoom) =>
                  teamWorkspaceId &&
                  handoff.senderActorId === `human:${orchestratorName?.trim().toLowerCase()}` ? (
                    <RoomApprovalReview
                      workspaceId={teamWorkspaceId}
                      workspaceName={teamWorkspace?.name}
                      roomId={handoff.roomId}
                      handoffId={handoff.handoffId}
                      actorId={orchestratorName?.trim().toLowerCase() ?? null}
                      onSettled={refreshRoom}
                    />
                  ) : null
                }
                renderExecution={(handoff) => (
                  <RoomExecutionPanel
                    key={`${handoff.handoffId}:${handoff.runId}:${handoff.execution?.approvalStatus}`}
                    workspaceId={teamWorkspaceId || undefined}
                    roomId={handoff.roomId}
                    handoffId={handoff.handoffId}
                    runId={handoff.runId}
                  />
                )}
              />
            ) : mainView === "team" ? (
              <TeamWorkspaceView
                actorId={signedIn ? orchestratorName : null}
                checklistScopes={checklistScopes}
                workspaceId={teamWorkspaceCreateOpen ? undefined : teamWorkspaceId || undefined}
                invitationToken={invitationToken}
                onChatWithEmployee={chatWithFirstEmployee}
                onOpenAgents={() => openView("custom-agents")}
                onOpenToolPolicy={teamWorkspaceId ? undefined : () => openView("employee-tools")}
                onInvitationAccepted={(id) => {
                  setInvitationToken("");
                  openView("home");
                  setTeamWorkspaceCreateOpen(false);
                  employeeRoute.clearForWorkspaceSelection(id);
                  void teamDirectory.refresh().then(() => teamDirectory.selectWorkspace(id));
                }}
                onSelectWorkspace={(id) => {
                  setTeamWorkspaceCreateOpen(false);
                  roomRoute.clearForWorkspaceSelection(id);
                  employeeRoute.clearForWorkspaceSelection(id);
                  void teamDirectory.refresh().then(() => teamDirectory.selectWorkspace(id));
                }}
                onChanged={() => {
                  void teamDirectory.refresh();
                }}
                onOpenChat={() => openView("threads")}
                onOpenWork={() => openView("work")}
                onOpenApps={() => openAppsPart("channels")}
              />
            ) : mainView === "providers" ? (
              restrictedTeamMember ? (
                <section
                  className="m-4 border border-(--border-1) bg-(--card) p-6 text-sm text-(--fg)"
                  aria-label="Personal provider setup unavailable"
                >
                  <h1 className="text-xl font-medium">
                    You cannot connect an AI account here
                  </h1>
                  <p className="mt-3 max-w-xl text-(--muted-foreground-2)">
                    Your account joined by invitation. Your team’s AI key pays for its chats and jobs.
                    A team owner or admin can add the key in Settings, AI and spending.
                  </p>
                </section>
              ) : (
                <ProvidersView
                  onProviderStateChanged={refreshSetupAfterProviderChange}
                  onSignIn={signInAgain}
                  onOpenSettings={(section) => {
                    setSettingsSection(section);
                    openView("settings");
                  }}
                />
              )
            ) : mainView === "skills" ? (
              <SkillsView
                key={`${orchestratorName}:${teamWorkspaceId || "personal"}`}
                workspaceId={teamWorkspaceId || undefined}
                actorId={orchestratorName ?? undefined}
                workspaceRole={teamWorkspace?.membership.role}
                onNavigate={openView}
              />
            ) : mainView === "spaces" ? (
              <SpacesView />
            ) : mainView === "custom-agents" ? (
              <div className="flex min-h-0 flex-1 flex-col">
                {firstRunActive && firstRunProgress?.draftTask ? (
                  <section
                    aria-label="Return to first task setup"
                    className="flex flex-wrap items-center justify-between gap-x-3 border-b border-(--border-1) bg-(--card) px-4 py-1 text-xs text-(--fg)"
                  >
                    <p>Save an employee here, then pick it for your first task.</p>
                    <button
                      type="button"
                      className="min-h-9 text-(--text-link) hover:underline touch:min-h-11"
                      onClick={() => {
                        void updateFirstRunProgress({
                          action: "save-draft",
                          draftTask: { currentStep: "employee" },
                        })
                          .then(() => {
                            openFirstRun();
                          })
                          .catch(() =>
                            setNotice(
                              "Setup could not be opened. Retry from your saved first task draft.",
                            ),
                          );
                      }}
                    >
                      Choose saved employee in setup
                    </button>
                  </section>
                ) : null}
                {employeeLinkTarget.kind === "found" && !pageEditorId ? (
                  <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                    {taskConversationBrief ? (
                      <TaskConversationCard
                        context={taskConversationBrief}
                        onDismiss={taskConversation.dismiss}
                        onStartConversation={
                          teamWorkspaceId
                            ? () => handleStartAgentThread(employeeLinkTarget.employee).then(() => undefined)
                            : undefined
                        }
                      />
                    ) : null}
                    <EmployeePage
                      key={employeeLinkTarget.employee.id}
                      employee={employeeLinkTarget.employee}
                      employees={customAgentRecords}
                      section={employeeSection}
                      status={employeeStatusFor(employeeLinkTarget.employee)}
                      actorId={orchestratorName?.trim().toLowerCase() || undefined}
                      workspaceId={teamWorkspaceId || undefined}
                      canStartRuns={!restrictedTeamMember}
                      workspaceName={teamWorkspace?.name}
                      workspaceMembers={employeeWorkspaceMembers}
                      onOpenEmployee={employeeRoute.open}
                      onBack={() => employeeRoute.close()}
                      onSelectSection={employeeRoute.selectSection}
                      onChat={(employee) =>
                        teamWorkspaceId ? handleStartAgentThread(employee) : openBotPanel(employee.id)
                      }
                      onStartRoom={teamWorkspaceId ? startEmployeeRoom : undefined}
                      onOpenAiSettings={openTeamAiSettings}
                      onEdit={employeeRoute.startEdit}
                      onChanged={(saved) => {
                        applyCustomAgentRecord(saved);
                        refreshCustomAgents();
                      }}
                      onRestored={() => {
                        refreshCustomAgents();
                        archivedAgents.refresh();
                      }}
                      onRemoved={() => {
                        employeeRoute.close("replace");
                        refreshCustomAgents();
                      }}
                      onOpenToolPolicy={teamWorkspaceId ? undefined : openEmployeeToolPolicy}
                      onOpenOutputs={teamWorkspaceId ? undefined : () => openView("outputs")}
                      onOpenMemory={teamWorkspaceId && !companyBrainAvailable ? undefined : () => openView("memory")}
                      // The run page belongs to the personal workspace.
                      onInspectRun={teamWorkspaceId ? undefined : openRunInAnalytics}
                      threads={visibleWebSessions}
                      threadsLoading={!sessionsLoaded}
                      threadsUnavailable={sessionsLoaded && !sessionApiAvailable}
                      onOpenThread={(id) => {
                        void handleSelectSession(id);
                      }}
                      sharedTasks={teamWorkspaceId ? sharedWork.tasks : []}
                      sharedTasksLoading={Boolean(teamWorkspaceId && sharedWork.loading)}
                      onCreateSharedTask={
                        teamWorkspaceId ? (title, patch) => sharedWork.create(title, patch) : undefined
                      }
                      onUpdateSharedTask={
                        teamWorkspaceId
                          ? (id, patch) => {
                              void sharedWork.update(id, patch);
                            }
                          : undefined
                      }
                      onOpenSharedTask={
                        teamWorkspaceId
                          ? (task) => {
                              applyWorkSelection(
                                { view: workViewMode, task: task.id, tab: "steps" },
                                "push",
                              );
                              setMainView("work");
                            }
                          : undefined
                      }
                      onOpenHandoff={
                        teamWorkspaceId
                          ? (roomId, handoffId) => {
                              roomRoute.clear();
                              setSharedRoomId(roomId);
                              setSharedHandoffId(handoffId);
                              setSharedEmployeeId(undefined);
                              openView("threads");
                            }
                          : undefined
                      }
                      runs={retainedRuns}
                    />
                  </div>
                ) : employeeLinkTarget.kind !== "none" && employeeLinkTarget.kind !== "found" ? (
                  <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                    <button
                      type="button"
                      className="m-4 mb-0 min-h-11 self-start border border-(--border-1) px-3 text-xs"
                      onClick={() => employeeRoute.close()}
                    >
                      Back to employees
                    </button>
                    <EmployeeLinkStatus
                      state={employeeLinkTarget.kind}
                      onRetry={archivedLookup && archivedAgents.error ? archivedAgents.refresh : refreshCustomAgents}
                      notice={personalWorkspaceEmpty ? <EmptyPersonalWorkspaceNotice /> : undefined}
                    />
                  </div>
                ) : (
                  <CustomAgentsView
                    key={`${orchestratorName}:${teamWorkspaceId || "personal"}:${pageEditorId ?? "roster"}`}
                    onOpenEmployee={(employee) => employeeRoute.open(employee.id)}
                    statusFor={employeeStatusFor}
                    latestWorkFor={latestWorkFor}
                    onRosterChanged={refreshCustomAgents}
                    listBeside={!sessionsCollapsed}
                    workspaceId={teamWorkspaceId || undefined}
                    workspaceMembers={employeeWorkspaceMembers}
                    workspaceRole={teamWorkspace?.membership.role}
                    actorId={orchestratorName ?? undefined}
                    draftScope={
                      orchestratorName
                        ? `${orchestratorName}:${teamWorkspaceId || "personal"}`
                        : undefined
                    }
                    onStartThread={async (profile) => {
                      await handleStartAgentThread(profile);
                    }}
                    initialTemplateId={initialEmployeeTemplateId}
                    onInitialTemplateApplied={() => setInitialEmployeeTemplateId(null)}
                    initialAgentId={initialEmployeeId}
                    onInitialAgentApplied={() => setInitialEmployeeId(null)}
                    pageEditor={pageEditorId ? {
                      employeeId: pageEditorId,
                      onCancel: employeeRoute.finishEdit,
                      onSave: (saved) => {
                        if (employeeRoute.finishEdit()) applyCustomAgentRecord(saved);
                      },
                      onHire: () => {
                        // Leave the page and its editor entry so the roster can show the
                        // hire form; Back still returns to the employee page underneath.
                        employeeRoute.close("replace");
                        setHireRequested(true);
                      },
                    } : undefined}
                    initialHire={hireRequested}
                    onInitialHireApplied={() => setHireRequested(false)}
                    newAgentRequest={newAgentRequest}
                    connections={modelConnections}
                    modelSuggestions={
                      agentsDirectory.state.kind === "data"
                        ? agentsDirectory.state.data.agents
                            .map((agent) => agent.defaultModel)
                            .filter(
                              (model): model is string =>
                                typeof model === "string" && model.includes("/"),
                            )
                        : []
                    }
                    onOpenToolPolicy={openEmployeeToolPolicy}
                  />
                )}
              </div>
            ) : mainView === "chief-of-staff" ? (
              <ChiefOfStaffView
                employees={workEmployees}
                loading={customAgentsLoading}
                error={customAgentRecords.length ? null : customAgentsError}
                onRetry={refreshCustomAgents}
                onOpenChief={
                  teamWorkspaceId
                    ? undefined
                    : () => {
                        void handleSelectSession("default");
                        openView("threads");
                      }
                }
                onOpenApprovals={teamWorkspaceId ? undefined : () => setMainView("approvals")}
                onOpenOutputs={teamWorkspaceId ? undefined : () => openView("outputs")}
                onOpenEmployee={teamWorkspaceId ? undefined : openEmployeePage}
              />
            ) : mainView === "jobs" ? (
              <JobsView key={teamWorkspaceId || "personal"} workspaceId={teamWorkspaceId || null} initialKind={startJobKind} workspaceMembers={employeeWorkspaceMembers} onOpenAiSettings={openTeamAiSettings} />
            ) : mainView === "employee-tools" ? (
              <EmployeeToolPolicyView
                initialEmployeeId={
                  toolPolicyIntent?.scope === toolPolicyScope ? toolPolicyIntent.employeeId : null
                }
              />
            ) : mainView === "agents" ? (
              <AgentsView
                key={teamWorkspaceId || "personal"}
                workspace={teamWorkspace?.name ?? "Personal"}
                workspaceId={teamWorkspaceId || undefined}
              />
            ) : mainView === "integrations" ? (
              <IntegrationsView
                key={appsVisit}
                onNavigate={openView}
                onAdoptSlackTask={adoptSlackTask}
                onOpenSlackHandoff={openSlackHandoff}
                actorId={orchestratorName ?? undefined}
                nativeSession={authMode === "better-auth"}
                workspaceId={teamWorkspaceId || undefined}
                workspaceName={teamWorkspace?.name}
                workspaceRole={teamWorkspace?.membership.role}
                allowPersonalScope={!restrictedTeamMember}
                onPersonalScope={() => {
                  employeeRoute.clearForWorkspaceSelection("");
                  teamDirectory.selectWorkspace("");
                }}
                onChooseWorkspace={() => openView("team")}
              />
            ) : mainView === "remote" ? (
              <RemoteAccessView
                workspaceId={teamWorkspaceId || undefined}
                actorId={teamIdentityAvailable ? orchestratorName?.trim().toLowerCase() : undefined}
              />
            ) : mainView === "settings" ? (
              <SettingsPage
                key={orchestratorName ?? "signed-out"}
                withPanel={false}
                showSectionSwitcher={sessionsCollapsed}
                onOpenPersonalWorkspace={
                  teamWorkspaceId && !restrictedTeamMember
                    ? () => {
                        employeeRoute.clearForWorkspaceSelection("");
                        teamDirectory.selectWorkspace("");
                      }
                    : undefined
                }
                personalDataBlocked={!privateDataEnabled}
                providersBlocked={restrictedTeamMember}
                section={settingsSection}
                onSectionChange={setSettingsSection}
                onBack={closeSettings}
                onNavigate={openView}
                onSignOut={authMode === "better-auth" ? handleSignOut : undefined}
                nativeSession={authMode === "better-auth"}
                actorId={orchestratorName ?? null}
                checklistScopes={checklistScopes}
                workspaceId={teamWorkspaceId || undefined}
                slackWorkspaceId={
                  teamWorkspace?.membership.role === "owner"
                    ? teamWorkspaceId || undefined
                    : undefined
                }
                slackActorId={orchestratorName ?? undefined}
                slackSyncWorkspaceId={teamWorkspaceId || undefined}
                invitationToken={invitationToken}
                onInvitationAccepted={(id) => {
                  setInvitationToken("");
                  openView("home");
                  employeeRoute.clearForWorkspaceSelection(id);
                  void teamDirectory.refresh().then(() => teamDirectory.selectWorkspace(id));
                }}
                onSelectWorkspace={(id) => {
                  roomRoute.clearForWorkspaceSelection(id);
                  employeeRoute.clearForWorkspaceSelection(id);
                  void teamDirectory.refresh().then(() => teamDirectory.selectWorkspace(id));
                }}
                onChanged={() => {
                  void teamDirectory.refresh();
                }}
                onOpenApps={() => openAppsPart("channels")}
                onChatWithEmployee={chatWithFirstEmployee}
              />
            ) : null}
          </MainCard>

          {/* CLEAR HISTORY CONFIRMATION MODAL */}
          {showClearModal && privateDataEnabled ? (
            <div className="fixed inset-0 bg-(--overlay) z-50 flex items-center justify-center p-4">
              <div className="bg-(--card) border border-(--border-1) rounded-(--radius-button) max-w-md w-full p-6 shadow-overlay">
                <h3 className="text-lg font-bold text-(--fg) mb-2">
                  Clear Conversation & Runs?
                </h3>
                <p className="text-sm text-(--muted-foreground-2) mb-5 leading-relaxed">
                  This will erase all active conversation history, including lightweight employee
                  runtime messages, and delete retained run registry records on the orchestrator.
                  Active sandboxes will not be destroyed automatically.
                </p>
                <div className="flex items-center justify-end gap-3">
                  <button
                    type="button"
                    className="px-4 py-2 rounded-(--radius-button) text-sm font-medium text-(--muted-foreground-2) hover:text-(--fg) bg-(--card) border border-(--border-1) transition-colors"
                    onClick={() => setShowClearModal(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="px-4 py-2 rounded-(--radius-button) text-sm font-semibold text-(--destructive-text) bg-(--destructive) hover:bg-[color-mix(in_oklch,var(--destructive)_90%,transparent)] transition-colors shadow-card"
                    onClick={confirmClearAll}
                  >
                    Yes, Clear History
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {connectModelMounted && privateDataEnabled && !teamWorkspaceId ? (
            <ConnectModelDialog
              open={connectModelOpen}
              ready={!composerModelGate.blocked}
              onOpenChange={setConnectModelOpen}
              onProviderStateChanged={refreshSetupAfterProviderChange}
            />
          ) : null}
          {/* ONBOARDING SETUP MODAL */}
          {privateDataEnabled && showLegacyFirstRun ? (
            <FirstRunWizard
              open
              onClose={() => setShowLegacyFirstRun(false)}
              progress={authMode === "better-auth" ? firstRunProgress : null}
              onRefresh={authMode === "better-auth" ? refreshFirstRunProgress : undefined}
              onResume={authMode === "better-auth" ? resumeFirstRunProgress : undefined}
              onStepChange={authMode === "better-auth" ? saveFirstRunStep : undefined}
              onDismiss={authMode === "better-auth" ? dismissFirstRunProgress : undefined}
              onNavigate={openView}
              onStartEmployeeSetup={(template) => {
                setInitialEmployeeTemplateId(template.id);
                setShowLegacyFirstRun(false);
                openView("custom-agents");
              }}
              onOpenModels={() => {
                setSettingsSection("models");
                openView("settings");
              }}
              onOpenChecklist={() => setShowOnboardingModal(true)}
              onOpenEnvironments={() => {
                setSettingsSection("environments");
                openView("settings");
              }}
            />
          ) : null}

          {privateDataEnabled && showOnboardingModal ? (
            <OnboardingModal
              isOpen
              onClose={() => setShowOnboardingModal(false)}
              onOpenInbox={() => setMainView("inbox")}
              onSelectStarterTask={(repo, t, h) => {
                setTask(t);
                taskRouteChosen.current = true;
                updateWorkDraft({ repoUrl: repo, harness: h });
              }}
            />
          ) : null}

          {shortcutsMounted ? <ShortcutsDialog open={showShortcutsModal} onClose={() => setShowShortcutsModal(false)} /> : null}
          {commandPaletteMounted ? (
            <CommandPalette
              open={commandMenuOpen}
              onClose={() => setCommandMenuOpen(false)}
              workspaceId={teamWorkspaceId || null}
              roomThreadOpen={Boolean(
                sharedRoomId &&
                  (mainView === "collaboration" || (mainView === "threads" && teamWorkspaceId)),
              )}
              settings={settingsLinksForScope(Boolean(teamWorkspaceId)).map(({ id, label }) => ({ id, label }))}
              employees={mentionableAgents}
              extraActions={[
                ...(teamWorkspaceId
                  ? [
                      {
                        id: "connect-app",
                        label: "Connect app",
                        run: () => openView("integrations"),
                      },
                    ]
                  : []),
                ...APP_NAV_DESTINATIONS.filter((item) => isViewListedForScope(item.id, Boolean(teamWorkspaceId)) && (item.id !== "pages" || pagesAvailable)).map((item) => ({
                  id: `nav-${item.id}`,
                  label: `Go to ${item.label}`,
                  run: () => openView(item.id),
                })),
                { id: "toggle-sessions", label: "Toggle sessions sidebar", run: toggleSessionsCollapsed },
                { id: "setup-guide", label: "Open setup guide", run: openFirstRunFlow },
              ]}
              onNewTask={() => {
                void handleNewTask();
              }}
              newTaskBlockedReason={taskCreationBlocker ?? undefined}
              onOpenBot={(bot, focusComposer) => {
                withViewsFromHere(focusComposer ? THREAD_CODE : [], () => {
                  if (bot.roomId) setSharedRoomId(bot.roomId);
                  openView("threads");
                  if (focusComposer) focusVisibleComposerSoon();
                });
              }}
              onOpenChat={(hit) => {
                setSharedRoomId(hit.roomId);
                openView("threads");
              }}
              onOpenTask={(hit) => {
                const next = updateWorkSearch(new URLSearchParams(window.location.search), {
                  view: "list",
                  task: hit.taskId,
                  taskKind: "run",
                  tab: "steps",
                });
                router.history.push(`${pathForView("work")}?${next.toString()}`);
                openView("work");
              }}
              onOpenKnowledge={() => openView("files")}
              onOpenSettings={(section) => {
                if (section === "remote" || section === "analytics") {
                  openView(section);
                  return;
                }
                setSettingsSection(section);
                openView("settings");
              }}
              needsYouCount={needsYouCount}
              onOpenNeedsYou={() => openView("operations")}
              onToggleTheme={toggleTheme}
              onOpenShortcuts={() => setShowShortcutsModal(true)}
              onInsertAgentMention={(agentId) => {
                if (sharedRoomId)
                  setRoomMention({
                    id: crypto.randomUUID(),
                    roomId: sharedRoomId,
                    agentId,
                    scope: sharedRoomScope,
                  });
              }}
              onSearchAll={(q) => {
                const next = new URLSearchParams(window.location.search);
                next.set("q", q);
                router.history.push(`${pathForView("work")}?${next.toString()}`);
                openView("work");
              }}
              onMessageAbout={(bot, q) => {
                setTask(q);
                if (bot.roomId) setSharedRoomId(bot.roomId);
                openView("threads");
              }}
            />
          ) : null}
        </main>
        <PhoneTabBar
          activeView={mainView}
          teamSelected={Boolean(teamWorkspaceId)}
          needsYouCount={needsYouCount}
          moreOpen={mobileNavOpen}
          moreRef={mobileNavTriggerRef}
          onNavigate={openPhoneArea}
          onOpenMore={() => setMobileNavOpen(true)}
        />
      </div>
    </AppShell>
  );
  return <ComposerModelGateProvider value={composerModelGate}>{shell}</ComposerModelGateProvider>;
}
