import type { AppNavView } from "./app-navigation";
import { RAIL_PARTS } from "./components/rail-parts";
import { lazyView } from "./lazy-view";

// Heavy views nobody opens first: kept out of the main chunk.
export const BotRuntimeChat = lazyView(() => import("./components/bot/BotRuntimeChat").then((m) => ({ default: m.BotRuntimeChat })));
export const AgentDetailsPanel = lazyView(() => import("./components/AgentDetailsPanel").then((m) => ({ default: m.AgentDetailsPanel })));
export const ConnectModelDialog = lazyView(() => import("./components/ConnectModelDialog").then((m) => ({ default: m.ConnectModelDialog })), { quiet: true });
export const PullRequestCard = lazyView(() => import("./components/PullRequestCard").then((m) => ({ default: m.PullRequestCard })), { quiet: true });
export const ReviewFindings = lazyView(() => import("./components/ReviewFindings").then((m) => ({ default: m.ReviewFindings })), { quiet: true });
export const RunProgressCard = lazyView(() => import("./components/RunProgressCard").then((m) => ({ default: m.RunProgressCard })));
export const StepTimeline = lazyView(() => import("./components/StepTimeline").then((m) => ({ default: m.StepTimeline })));
export const TaskComposer = lazyView(() => import("./components/TaskComposer").then((m) => ({ default: m.TaskComposer })));
export const TaskConversationCard = lazyView(() => import("./components/TaskConversationCard").then((m) => ({ default: m.TaskConversationCard })));
export const UiBlockQuestions = lazyView(() => import("./components/UiBlockQuestions").then((m) => ({ default: m.UiBlockQuestions })), { quiet: true });
export const WorkView = lazyView(() => import("./components/WorkView").then((m) => ({ default: m.WorkView })));
export const CustomAgentsView = lazyView(() => import("./components/CustomAgentsView").then((m) => ({ default: m.CustomAgentsView })));
export const AnalyticsView = lazyView(() => import("./components/AnalyticsView").then((m) => ({ default: m.AnalyticsView })));
export const EmployeeToolPolicyView = lazyView(() => import("./components/EmployeeToolPolicyView").then((m) => ({ default: m.EmployeeToolPolicyView })));
export const DiffView = lazyView(() => import("./components/DiffView").then((m) => ({ default: m.DiffView })));
export const IntegrationsView = lazyView(() => import("./components/IntegrationsView").then((m) => ({ default: m.IntegrationsView })));
export const FilesView = lazyView(() => import("./components/knowledge/FilesView").then((m) => ({ default: m.FilesView })));
export const JobsView = lazyView(() => import("./components/jobs/JobsView").then((m) => ({ default: m.JobsView })));
export const LibraryView = lazyView(() => import("./components/knowledge/LibraryView").then((m) => ({ default: m.LibraryView })));
export const NotesEditor = lazyView(() => import("./components/knowledge/NotesEditor").then((m) => ({ default: m.NotesEditor })));
export const OutputsView = lazyView(() => import("./components/knowledge/OutputsView").then((m) => ({ default: m.OutputsView })));
export const PagesView = lazyView(() => import("./components/knowledge/PagesView").then((m) => ({ default: m.PagesView })));
export const ProjectsView = lazyView(() => import("./components/knowledge/ProjectsView").then((m) => ({ default: m.ProjectsView })));
export const MemoryTab = lazyView(() => import("./components/MemoryTab").then((m) => ({ default: m.MemoryTab })));
export const SpacesView = lazyView(() => import("./components/SpacesView").then((m) => ({ default: m.SpacesView })));
export const SwarmDeskView = lazyView(() => import("./components/SwarmDeskView").then((m) => ({ default: m.SwarmDeskView })));
export const ActivityReportView = lazyView(() => import("./components/ActivityReportView").then((m) => ({ default: m.ActivityReportView })));
export const ActivityView = lazyView(() => import("./components/ActivityView").then((m) => ({ default: m.ActivityView })));
export const NeedsYouView = lazyView(() => import("./components/NeedsYouView").then((m) => ({ default: m.NeedsYouView })));
export const DashboardView = lazyView(() => import("./components/DashboardView").then((m) => ({ default: m.DashboardView })));
export const ChiefOfStaffView = lazyView(() => import("./components/ChiefOfStaffView").then((m) => ({ default: m.ChiefOfStaffView })));
export const AgentsView = lazyView(() => import("./components/AgentsView").then((m) => ({ default: m.AgentsView })));
export const RemoteAccessView = lazyView(() => import("./components/RemoteAccessView").then((m) => ({ default: m.RemoteAccessView })));
export const SkillsView = lazyView(() => import("./components/SkillsView").then((m) => ({ default: m.SkillsView })));
export const ProvidersView = lazyView(() => import("./components/ProvidersView").then((m) => ({ default: m.ProvidersView })));
export const TeamWorkspaceView = lazyView(() => import("./components/TeamWorkspaceView").then((m) => ({ default: m.TeamWorkspaceView })));
export const TasksHomeView = lazyView(() => import("./components/TasksHomeView").then((m) => ({ default: m.TasksHomeView })));
export const RoomApprovalReview = lazyView(() => import("./components/RoomApprovalReview").then((m) => ({ default: m.RoomApprovalReview })));
export const AutomationsPanel = lazyView(() => import("./components/AutomationsView").then((m) => ({ default: m.AutomationsPanel })));
export const AutomationsView = lazyView(() => import("./components/AutomationsView").then((m) => ({ default: m.AutomationsView })));
export const BrowserPanel = lazyView(() => import("./components/BrowserPanel").then((m) => ({ default: m.BrowserPanel })));
export const EmployeePage = lazyView(() => import("./components/employees/EmployeePage").then((m) => ({ default: m.EmployeePage })));
export const FirstRunWizard = lazyView(() => import("./components/FirstRunWizard").then((m) => ({ default: m.FirstRunWizard })));
export const OnboardingModal = lazyView(() => import("./components/OnboardingModal").then((m) => ({ default: m.OnboardingModal })));
export const CommandPalette = lazyView(() => import("./components/palette/CommandPalette").then((m) => ({ default: m.CommandPalette })));
export const RoomExecutionPanel = lazyView(() => import("./components/RoomExecutionPanel").then((m) => ({ default: m.RoomExecutionPanel })));
export const InboxTab = lazyView(() => import("./components/InboxTab").then((m) => ({ default: m.InboxTab })));
export const RepeatRoutineDialog = lazyView(() => import("./components/RoutinesView").then((m) => ({ default: m.RepeatRoutineDialog })));
export const TeamOnboardingDraft = lazyView(() => import("./components/TeamOnboardingDraft").then((m) => ({ default: m.TeamOnboardingDraft })));
export const CollaborationView = lazyView(() => import("./components/CollaborationView").then((m) => ({ default: m.CollaborationView })));
export const SettingsPage = lazyView(() => import("./components/SettingsPage").then((m) => ({ default: m.SettingsPage })));
export const SettingsPanel = lazyView(() => import("./components/SettingsPage").then((m) => ({ default: m.SettingsPanel })));
export const MailboxPanel = lazyView(() => import("./components/area-panels").then((m) => ({ default: m.MailboxPanel })));
export const MemoryPanel = lazyView(() => import("./components/area-panels").then((m) => ({ default: m.MemoryPanel })));
export const FirstRunSetup = lazyView(() => import("./components/FirstRunFlow").then((m) => ({ default: m.FirstRunSetup })));
export const FirstRunThreadGuide = lazyView(() => import("./components/FirstRunFlow").then((m) => ({ default: m.FirstRunThreadGuide })), { quiet: true });
export const InviteTeamCard = lazyView(() => import("./components/FirstRunFlow").then((m) => ({ default: m.InviteTeamCard })), { quiet: true });
export const TaskHistory = lazyView(() => import("./components/TaskHistory").then((m) => ({ default: m.TaskHistory })), { quiet: true });

const TeamStartCard = lazyView(() => import("./components/TeamStartCard").then((m) => ({ default: m.TeamStartCard })), { quiet: true });
export const AccessRequestsCard = lazyView(() => import("./components/AccessRequestsCard").then((m) => ({ default: m.AccessRequestsCard })), { quiet: true });
export const EmployeeOnboarding = lazyView(() => import("./components/EmployeeOnboarding").then((m) => ({ default: m.EmployeeOnboarding })), { quiet: true });
export const AgentsPanel = lazyView(() => import("./components/AgentsPanel").then((m) => ({ default: m.AgentsPanel })));
export const ChatsPanel = lazyView(() => import("./components/ChatsPanel").then((m) => ({ default: m.ChatsPanel })));
export const SessionsSidebar = lazyView(() => import("./components/SessionsSidebar").then((m) => ({ default: m.SessionsSidebar })));
export const ShortcutsDialog = lazyView(() => import("./components/ShortcutsDialog").then((m) => ({ default: m.ShortcutsDialog })), { quiet: true });
// The parts of a conversation page are one file, so they show together.
export const AgentChatHeader = lazyView(() => import("./components/thread-page").then((m) => ({ default: m.AgentChatHeader })), { quiet: true });
export const AgentComposerShell = lazyView(() => import("./components/thread-page").then((m) => ({ default: m.AgentComposerShell })), { quiet: true });
export const AgentChatEmptyState = lazyView(() => import("./components/thread-page").then((m) => ({ default: m.AgentChatEmptyState })), { quiet: true });
export const BotThreadlessState = lazyView(() => import("./components/thread-page").then((m) => ({ default: m.BotThreadlessState })));
export const ChatSuggestions = lazyView(() => import("./components/thread-page").then((m) => ({ default: m.ChatSuggestions })), { quiet: true });
export const ConversationRoomPresence = lazyView(() => import("./components/thread-page").then((m) => ({ default: m.ConversationRoomPresence })), { quiet: true });
export const RemoteAgentStream = lazyView(() => import("./components/thread-page").then((m) => ({ default: m.RemoteAgentStream })), { quiet: true });
export const RunProgressSummary = lazyView(() => import("./components/thread-page").then((m) => ({ default: m.RunProgressSummary })), { quiet: true });
export const RunUsageCard = lazyView(() => import("./components/thread-page").then((m) => ({ default: m.RunUsageCard })), { quiet: true });
export const ThreadTitleEditor = lazyView(() => import("./components/thread-page").then((m) => ({ default: m.ThreadTitleEditor })), { quiet: true });

export type Preloadable = { preload: () => Promise<unknown>; isLoaded: () => boolean };

/** Loads view code ahead of its first render. A failure is left to that render, which loads again. */
export async function preloadViews(views: readonly Preloadable[]): Promise<void> {
  await Promise.all(views.map((view) => view.preload().catch(() => undefined)));
}

/** Runs a step that needs its views on screen, such as a move of the focus: now, or once their code has loaded. */
export function withViews(views: readonly Preloadable[], step: () => void): void {
  if (views.every((view) => view.isLoaded())) step();
  else void preloadViews(views).then(step);
}

/** A conversation, with either composer that can be on screen. */
const THREAD_PAGE = [
  AgentChatEmptyState, AgentChatHeader, AgentComposerShell, BotThreadlessState, ChatSuggestions,
  ConversationRoomPresence, RemoteAgentStream, RunProgressSummary, RunUsageCard, ThreadTitleEditor,
];
export const THREAD_CODE = [BotRuntimeChat, StepTimeline, TaskComposer, ...THREAD_PAGE];

/** The code behind each view a URL can open, so it loads beside the session check. */
export const VIEW_CODE: Partial<Record<AppNavView, readonly Preloadable[]>> = {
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
