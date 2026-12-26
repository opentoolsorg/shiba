import {
  useCallback,
  useId,
  useState,
  type ComponentType,
  type JSX,
} from "react";
import {
  Archive,
  BarChart3,
  Bell,
  Blocks,
  Box,
  Building2,
  ChevronDown,
  Cpu,
  GitBranch,
  Key,
  Laptop,
  Mail,
  MessageSquare,
  Palette,
  Plug,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  User,
  Users,
  Webhook,
  Zap,
} from "lucide-react";
import { useAdvancedSwitch } from "../advanced-switch";
import type { AppNavView } from "../app-navigation";
import {
  ContextPanel,
  MainCard,
  PanelGroup,
  PanelNavItem,
} from "./ui/ContextPanel";
import { lazyView } from "../lazy-view";
import {
  advancedGroupsForScope,
  canonicalSection,
  isTeamScopeSection,
  SCOPED_PAGE_SECTIONS,
  SETTINGS_LINKS,
  settingsLinkFor,
  settingsLinkMatches,
  settingsLinksForScope,
  type SettingsLink,
  type SettingsSectionId,
} from "./settings-section-labels";
import type { TeamWorkspaceViewProps } from "./TeamWorkspaceView";
import { ViewHeader } from "./ui/ViewChrome";

const SettingsSectionBody = lazyView(() =>
  import("./settings-sections").then((m) => ({ default: m.SettingsSectionBody })),
);
const AiSettings = lazyView(() => import("./settings/AiSettings").then((m) => ({ default: m.AiSettings })));
const TeamWorkspaceView = lazyView(() =>
  import("./TeamWorkspaceView").then((m) => ({ default: m.TeamWorkspaceView })),
);
const RemoteAccessView = lazyView(() =>
  import("./RemoteAccessView").then((m) => ({ default: m.RemoteAccessView })),
);

const LINK_ICONS: Partial<Record<SettingsLink["id"], ComponentType<{ className?: string; strokeWidth?: number; "aria-hidden"?: boolean | "true" }>>> = {
  workspace: Building2,
  team: Users,
  ai: Sparkles,
  slack: MessageSquare,
  account: User,
  notifications: Bell,
  appearance: Palette,
  repositories: GitBranch,
  models: Cpu,
  sandbox: Box,
  remote: Laptop,
  automations: Zap,
  mailbox: Mail,
  analytics: BarChart3,
  connections: Plug,
  integrations: Blocks,
  "connected-apps": Plug,
  "api-keys": Key,
  webhooks: Webhook,
  groups: Users,
  sharing: ShieldCheck,
  archived: Archive,
  "workspace-facts": ShieldCheck,
  environments: Server,
  deployment: ShieldCheck,
  admin: ShieldCheck,
};
const GroupsSettings = lazyView(() => import("./settings/Groups").then((m) => ({ default: m.GroupsSettings })));
const SharingSettings = lazyView(() => import("./settings/Sharing").then((m) => ({ default: m.SharingSettings })));
const ArchivedSettings = lazyView(() => import("./settings/Archived").then((m) => ({ default: m.ArchivedSettings })));
const AdminSettings = lazyView(() => import("./settings/Admin").then((m) => ({ default: m.AdminSettings })));
const BillingSettings = lazyView(() => import("./settings/BillingSettings").then((m) => ({ default: m.BillingSettings })));
const ConnectionsSettings = lazyView(() => import("./settings/ConnectionsSettings").then((m) => ({ default: m.ConnectionsSettings })));
const IntegrationsSettings = lazyView(() => import("./settings/IntegrationsSettings").then((m) => ({ default: m.IntegrationsSettings })));
const MembersSettings = lazyView(() => import("./settings/MembersSettings").then((m) => ({ default: m.MembersSettings })));
const UsageSettings = lazyView(() => import("./settings/UsageSettings").then((m) => ({ default: m.UsageSettings })));
const WorkspaceSettings = lazyView(() => import("./settings/WorkspaceSettings").then((m) => ({ default: m.WorkspaceSettings })));

/** Loads the code of the sections that people open most, so a switch between them has no wait. */
export function preloadSettingsSections(): Promise<unknown> {
  return Promise.all([WorkspaceSettings, AiSettings, TeamWorkspaceView, SettingsSectionBody].map((section) => section.preload()));
}

/** Whether the advanced links show: the person's own choice, or an advanced page that is open now. */
function useAdvancedLinks(active: string): [boolean, () => void] {
  const [shown, setShown] = useAdvancedSwitch();
  const link = settingsLinkFor(active);
  const onAdvancedPage = link !== undefined && !SETTINGS_LINKS.includes(link);
  // Closing the list while one of its pages is open holds until another page opens.
  const [foldedOn, setFoldedOn] = useState<string | null>(null);
  const open = foldedOn !== active && (shown || onAdvancedPage);
  return [open, () => {
    setFoldedOn(open ? active : null);
    setShown(!open);
  }];
}

export interface SettingsPanelProps {
  active?: string;
  activeSection?: string;
  onSelect?: (section: string) => void;
  onSelectSection?: (section: string) => void;
  /** Opens the settings that are app views of their own: Remote access and Analytics. */
  onOpenView?: (view: AppNavView) => void;
  /** A team is selected: list only what works for a team. */
  team?: boolean;
  className?: string;
}

/** The settings list: search, seven links, and the rest behind Advanced. */
export function SettingsPanel({
  active,
  activeSection,
  onSelect,
  onSelectSection,
  onOpenView,
  team = false,
  className = "",
}: SettingsPanelProps): JSX.Element {
  const currentActive = active ?? activeSection ?? "workspace";
  const activeLink = settingsLinkFor(currentActive);
  const [advancedOpen, toggleAdvanced] = useAdvancedLinks(currentActive);
  const advancedId = useId();
  const [searchQuery, setSearchQuery] = useState("");
  const searching = searchQuery.trim() !== "";
  const found = searching ? settingsLinksForScope(team).filter((link) => settingsLinkMatches(link, searchQuery)) : [];

  const open = (link: SettingsLink) => {
    if (link.view && onOpenView) {
      onOpenView(link.view);
      return;
    }
    onSelect?.(link.id);
    onSelectSection?.(link.id);
  };
  const item = (link: SettingsLink) => (
    <PanelNavItem key={link.id} icon={LINK_ICONS[link.id]} label={link.label} active={link === activeLink} onClick={() => open(link)} />
  );

  return (
    <ContextPanel
      title="Settings"
      className={className}
    >
      <div className="relative shrink-0 mb-3 px-1">
        <Search
          className="absolute left-3 top-1/2 -translate-y-1/2 size-3.5 text-(--muted-foreground-2) pointer-events-none"
          aria-hidden="true"
        />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search settings…"
          aria-label="Search settings"
          className="w-full h-8 touch:min-h-11 pl-8 pr-2.5 text-xs rounded-lg border border-(--input-border) bg-(--input-background) text-(--fg) placeholder:text-(--muted-foreground-2) focus:outline-hidden focus:ring-1 focus:ring-(--ring)"
        />
      </div>

      <div className="flex-1 flex flex-col gap-0.5 overflow-y-auto">
        {searching ? (
          found.length > 0 ? found.map(item) : (
            <p className="text-xs text-(--muted-foreground-2) py-4 text-center">
              No settings match &ldquo;{searchQuery}&rdquo;
            </p>
          )
        ) : (
          <>
            {SETTINGS_LINKS.map(item)}
            <button
              type="button"
              aria-expanded={advancedOpen}
              aria-controls={advancedId}
              onClick={toggleAdvanced}
              className="mt-3 flex min-h-[34px] touch:min-h-11 w-full items-center gap-1.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-(--muted-foreground-2) transition-colors hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
            >
              Advanced
              <ChevronDown className={`size-3 transition-transform duration-150 ${advancedOpen ? "" : "-rotate-90"}`} strokeWidth={2} aria-hidden="true" />
            </button>
            <div id={advancedId} hidden={!advancedOpen}>
              {advancedGroupsForScope(team).map((group) => (
                <PanelGroup key={group.heading} label={group.heading}>{group.links.map(item)}</PanelGroup>
              ))}
            </div>
          </>
        )}
      </div>
    </ContextPanel>
  );
}

/** The same links on a phone, or while the panel is closed. */
function SettingsSectionSwitcher({ active, team, hiddenOnDesktop, onSelect, onOpenView }: {
  active: string;
  team: boolean;
  hiddenOnDesktop: boolean;
  onSelect: (section: string) => void;
  onOpenView?: (view: AppNavView) => void;
}): JSX.Element {
  const [advancedOpen, toggleAdvanced] = useAdvancedLinks(active);
  const activeLink = settingsLinkFor(active);
  const listed = advancedOpen ? settingsLinksForScope(team) : SETTINGS_LINKS;
  const option = (link: SettingsLink) => <option key={link.id} value={link.id}>{link.label}</option>;
  return (
    <div className={`flex shrink-0 items-center gap-2 border-b border-(--border-1) px-4 py-2 ${hiddenOnDesktop ? "lg:hidden" : ""}`}>
      <select
        aria-label="Settings section"
        value={activeLink?.id ?? active}
        onChange={(event) => {
          const link = settingsLinksForScope(team).find((entry) => entry.id === event.target.value);
          if (link?.view && onOpenView) onOpenView(link.view);
          else onSelect(event.target.value);
        }}
        className="min-h-11 min-w-0 flex-1 rounded-lg border border-(--input-border) bg-(--input-background) px-2 text-sm text-(--fg) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
      >
        {SETTINGS_LINKS.map(option)}
        {advancedOpen ? advancedGroupsForScope(team).map((group) => (
          <optgroup key={group.heading} label={group.heading}>{group.links.map(option)}</optgroup>
        )) : null}
        {/* A page that this list leaves out still names itself. */}
        {activeLink && listed.includes(activeLink) ? null : <option value={activeLink?.id ?? active}>{getSectionLabel(active)}</option>}
      </select>
      <button
        type="button"
        aria-pressed={advancedOpen}
        onClick={toggleAdvanced}
        className="min-h-11 shrink-0 rounded-full border border-(--border-1) px-3 text-[13px] font-medium text-(--muted-foreground-1) hover:text-(--fg) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) aria-pressed:bg-(--secondary-hover) aria-pressed:text-(--fg)"
      >
        Advanced
      </button>
    </div>
  );
}

export interface SettingsPageProps extends Partial<TeamWorkspaceViewProps> {
  slackWorkspaceId?: string;
  slackActorId?: string;
  slackSyncWorkspaceId?: string;
  section?: string;
  initialSection?: string;
  onSectionChange?: (section: string) => void;
  onBack?: () => void;
  onNavigate?: (view: AppNavView) => void;
  onOpenSessions?: () => void;
  onFocusRestore?: () => void;
  onSignOut?: () => Promise<void>;
  /** When true, renders SettingsPanel + MainCard side by side. Defaults to false. */
  withPanel?: boolean;
  /** Show the section switcher at every width (the context panel is collapsed). Below lg it always shows. */
  showSectionSwitcher?: boolean;
  /** The person signed in with a Shiba account, which the Microsoft Teams bot needs. */
  nativeSession?: boolean;
  /** A team is selected: a page that belongs to the person or the deployment shows a notice with this action. */
  onOpenPersonalWorkspace?: () => void;
  /** When private data is not available, only Team settings render. */
  personalDataBlocked?: boolean;
  providersBlocked?: boolean;
  /** A plan was connected, removed or made the default, so the task form must read it again. */
  onProviderStateChanged?: () => void;
  className?: string;
}

function getSectionLabel(id: string): string {
  // A page inside a link keeps its own name, except where the link and the page are the same thing.
  if (id === "providers" || id === "billing" || id === "usage") return id.charAt(0).toUpperCase() + id.slice(1);
  return settingsLinkFor(id)?.label ?? id;
}

function ScopedSettingsPage({
  section,
  workspaceId,
  actorId,
  subscriptionsBlocked,
  onProviderStateChanged,
  onOpenTeam,
  onOpenIntegrations,
  onSelectWorkspace,
  onSelectSection,
  onChanged,
  onChatWithEmployee,
  onOpenHome,
}: {
  section: string;
  workspaceId?: string;
  actorId?: string | null;
  subscriptionsBlocked: boolean;
  onProviderStateChanged?: () => void;
  onOpenTeam: () => void;
  onOpenIntegrations?: () => void;
  onSelectWorkspace?: (workspaceId: string) => void;
  onSelectSection: (section: string) => void;
  onChanged?: () => void;
  onChatWithEmployee?: () => void;
  onOpenHome?: () => void;
}): JSX.Element {
  switch (section) {
    case "workspace":
      return <WorkspaceSettings workspaceId={workspaceId} onOpenTeam={onOpenTeam} onSelectWorkspace={onSelectWorkspace} onChanged={onChanged} />;
    case "ai":
      return <AiSettings workspaceId={workspaceId} subscriptionsBlocked={subscriptionsBlocked} onProviderStateChanged={onProviderStateChanged} onSelectSection={onSelectSection} onChatWithEmployee={onChatWithEmployee} onOpenHome={onOpenHome} />;
    case "members":
      return <MembersSettings workspaceId={workspaceId} actorId={actorId} onOpenTeam={onOpenTeam} />;
    case "connections":
      return <ConnectionsSettings workspaceId={workspaceId} onOpenIntegrations={onOpenIntegrations} />;
    case "billing":
      return <BillingSettings workspaceId={workspaceId} />;
    case "usage":
      return <UsageSettings workspaceId={workspaceId} />;
    default:
      return <IntegrationsSettings workspaceId={workspaceId} onOpenIntegrations={onOpenIntegrations} />;
  }
}

/** Shown in place of personal or deployment settings while a team workspace (or blocked private data) is active. */
function PersonalWorkspaceNotice({
  label,
  invited,
  onOpenPersonalWorkspace,
  className,
}: {
  label: string;
  /** An invited person in a team: the page belongs to the deployment, and there is no personal workspace to go to. */
  invited: boolean;
  onOpenPersonalWorkspace?: () => void;
  className: string;
}): JSX.Element {
  return (
    <section aria-label="Personal workspace setting" className={className}>
      <h1 className="text-base font-medium">{invited ? "This setting is not part of a team" : "Open this setting in your personal workspace"}</h1>
      <p className="mt-2 text-(--muted-foreground-2)">{invited
        ? `Only the person who runs this Shiba can open ${label}.`
        : `${label} applies to your account or this deployment, not to the selected team.`}</p>
      {onOpenPersonalWorkspace ? <button
        type="button"
        onClick={onOpenPersonalWorkspace}
        className="mt-4 min-h-11 rounded-full border border-(--border-1) px-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
      >
        Switch to personal workspace
      </button> : null}
    </section>
  );
}

/**
 * SettingsPage — Full page Settings main view:
 * Renders the selected section inside MainCard with breadcrumb "Settings > <Section>",
 * each section as a structured card of rows.
 */
export function SettingsPage({
  section,
  initialSection = "workspace",
  onSectionChange,
  onBack,
  onNavigate,
  onSignOut,
  actorId,
  checklistScopes,
  workspaceId,
  slackWorkspaceId,
  slackSyncWorkspaceId,
  slackActorId,
  invitationToken,
  onInvitationAccepted,
  onSelectWorkspace,
  onChanged,
  onChatWithEmployee,
  onOpenApps,
  nativeSession = false,
  withPanel = false,
  showSectionSwitcher = false,
  onOpenPersonalWorkspace,
  personalDataBlocked = false,
  providersBlocked = false,
  onProviderStateChanged,
  className = "",
}: SettingsPageProps): JSX.Element {
  const [internalSection, setInternalSection] = useState(initialSection);
  const activeSection = canonicalSection(section ?? internalSection);

  const handleSectionChange = useCallback(
    (nextSection: string) => {
      setInternalSection(nextSection);
      onSectionChange?.(nextSection);
    },
    [onSectionChange],
  );

  const team = Boolean(workspaceId);
  const guarded = Boolean(onOpenPersonalWorkspace) || personalDataBlocked;
  const opensHere = !guarded || activeSection === "team" || (team && isTeamScopeSection(activeSection));
  const currentLabel = getSectionLabel(activeSection);
  // For the pages that show no title of their own.
  const hiddenTitle = <h1 className="sr-only">{currentLabel}</h1>;
  const mainCardContent = (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <ViewHeader workspace={workspaceId ? "Workspace" : "Personal"} section="Settings" view={currentLabel}>
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            // The computer has the menu beside this page.
            className="lg:hidden h-11 sm:h-7 touch:h-11 px-2.5 rounded-full border border-(--border-1) text-xs font-medium text-(--muted-foreground-2) hover:text-(--fg) hover:bg-(--secondary-hover) transition-colors"
          >
            Back to app
          </button>
        ) : null}
      </ViewHeader>

      {/* Phones and a collapsed context panel */}
      <SettingsSectionSwitcher active={activeSection} team={team} hiddenOnDesktop={!showSectionSwitcher} onSelect={handleSectionChange} onOpenView={onNavigate} />

      {/* Body content based on section */}
      <div className="flex-1 overflow-y-auto">
        {!opensHere ? (
          <PersonalWorkspaceNotice
            label={currentLabel}
            invited={team && providersBlocked}
            onOpenPersonalWorkspace={onOpenPersonalWorkspace}
            className="m-6 max-w-xl text-sm text-(--fg)"
          />
        ) : (activeSection === "providers" || (activeSection === "ai" && !team)) && providersBlocked ? (
          <section aria-label="Personal provider setup unavailable" className="m-6 text-sm text-(--fg)">
            <h1 className="text-base font-medium">You cannot connect an AI account here</h1>
            <p className="mt-2">Your account joined by invitation. Your team’s AI key pays for its chats and jobs.</p>
          </section>
        ) : SCOPED_PAGE_SECTIONS.includes(activeSection) ? (
          <ScopedSettingsPage
            // Another workspace starts a new page. Its last answer can show at once, so a form must not keep the text of the first one.
            key={workspaceId ?? "personal"}
            section={activeSection}
            workspaceId={workspaceId}
            actorId={actorId}
            subscriptionsBlocked={providersBlocked}
            onProviderStateChanged={onProviderStateChanged}
            onOpenTeam={() => handleSectionChange("team")}
            onOpenIntegrations={onNavigate ? () => onNavigate("integrations") : undefined}
            onSelectWorkspace={onSelectWorkspace}
            onSelectSection={handleSectionChange}
            onChanged={onChanged}
            onChatWithEmployee={onChatWithEmployee}
            onOpenHome={onNavigate ? () => onNavigate("home") : undefined}
          />
        ) : activeSection === "team" ? (
          <TeamWorkspaceView
            actorId={actorId ?? null}
            checklistScopes={checklistScopes}
            workspaceId={workspaceId}
            invitationToken={invitationToken}
            onInvitationAccepted={onInvitationAccepted}
            onSelectWorkspace={onSelectWorkspace}
            onChanged={onChanged}
            nativeSession={nativeSession}
            membersOnly
          />
        ) : activeSection === "remote" ? (
          <RemoteAccessView workspaceId={workspaceId} actorId={workspaceId ? actorId?.trim().toLowerCase() : undefined} />
        ) : activeSection === "groups" ? (
          <div className="max-w-4xl mx-auto p-6 lg:p-8">{hiddenTitle}<GroupsSettings workspaceId={workspaceId} /></div>
        ) : activeSection === "sharing" ? (
          <div className="max-w-4xl mx-auto p-6 lg:p-8">{hiddenTitle}<SharingSettings workspaceId={workspaceId} /></div>
        ) : activeSection === "archived" ? (
          <div className="max-w-4xl mx-auto p-6 lg:p-8">{hiddenTitle}<ArchivedSettings workspaceId={workspaceId} /></div>
        ) : activeSection === "admin" ? (
          <div className="max-w-4xl mx-auto p-6 lg:p-8">{hiddenTitle}<AdminSettings onOpenTeam={() => handleSectionChange("team")} /></div>
        ) : (
          <div className="max-w-4xl mx-auto p-6 lg:p-8 flex flex-col gap-6">
            <SettingsSectionBody
              section={activeSection as SettingsSectionId}
              onNavigate={onNavigate}
              onSignOut={onSignOut}
              onSelectSection={handleSectionChange}
              slackWorkspaceId={slackWorkspaceId}
              slackSyncWorkspaceId={slackSyncWorkspaceId}
              slackActorId={slackActorId}
              nativeSession={nativeSession}
              invited={providersBlocked}
              onOpenChannels={onOpenApps}
            />
          </div>
        )}
      </div>
    </div>
  );

  if (withPanel) {
    return (
      <div className={`flex h-full w-full gap-2 p-2 overflow-hidden ${className}`.trim()}>
        <SettingsPanel
          active={activeSection}
          onSelect={handleSectionChange}
          onOpenView={onNavigate}
          team={team}
        />
        <MainCard className="h-full">{mainCardContent}</MainCard>
      </div>
    );
  }

  return mainCardContent;
}
