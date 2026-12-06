/**
 * IntegrationsView — third-party apps and channels wired into this
 * deployment. Apps (GitHub, and soon Notion/Linear/Jira/Asana), chat &
 * approval channels (Slack, Telegram, Discord), and email. AI-agent
 * providers live on the Agents & MCP page; worker plumbing lives in
 * Settings. Every row is backed by a real API read
 * (`/api/setup/status`, `/api/mailboxes`) or says honestly that it isn't
 * supported yet — no fake toggles.
 */
import { useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from "react";
import { Search } from "lucide-react";
import { AGENT_TEMPLATES, type AcpProvidersSnapshot, type AgentPackageTranslationNotice, type EmployeeBundle, type McpCapabilityDirectoryEntry, type McpCapabilityInvocationReceipt, type TeamWorkspaceRole } from "@shiba/shared";
import { type SetupStatus, useMailboxes, useSetupStatus } from "../live-status";
import { useSavedSkills } from "../saved";
import type { AppNavView } from "./AppNavRail";
import { CapabilityCatalog, type CapabilityCatalogItem } from "./CapabilityCatalog";
import { CapabilityMarketplaceCatalog } from "./CapabilityMarketplaceCatalog";
import { Tabs, TabsList, TabsPanel, TabsTab } from "./ui/Tabs";
import { GmailConnection } from "./GmailConnection";
import { ConnectionTestButton } from "./ConnectionTestButton";
import { IntegrationsSetupCard } from "./IntegrationsSetupCard";
import { LoadErrorState } from "./LoadErrorState";
import { McpCoworkerPanel } from "./McpCoworkerPanel";
import { providerLifecycleStatus, providerTestDescription } from "./provider-lifecycle";
import { ToneChip } from "./ToneChip";
import { ReasonNetworkSetup } from "./ReasonNetworkSetup";
import type { IntegrationBindingInputs } from "../integration-connection-bindings";
import { SkillsView } from "./SkillsView";
import { ExtensionMcpServersView } from "./ExtensionMcpServersView";
import { WorkspaceConnectorsPanel } from "./WorkspaceConnectorsPanel";
import { MainCard, type Scope } from "./ui/ContextPanel";
import { ViewHeader } from "./ui/ViewChrome";
import { SlackInstallationsPanel } from "./SlackInstallationsPanel";
import { DiscordConnectionPanel, DiscordStatusChip, discordBindingInput, useDiscordConnection } from "./DiscordConnectionPanel";
import { SlackCoworkerPanel } from "./SlackCoworkerPanel";
import { TeamsConnectionPanel } from "./TeamsConnectionPanel";
import { ChannelMatrix, type ChannelConnectionState, type ChannelSurfaceId } from "./ChannelMatrix";
import { FounderStripeReads } from "./FounderStripeReads";
import { FounderMetaReads } from "./FounderMetaReads";
import { FounderHubSpotReads } from "./FounderHubSpotReads";
import { FounderReconciliation } from "./FounderReconciliation";
import { FounderReconciliationSchedules } from "./FounderReconciliationSchedules";
import { FounderReconciliationAutomaticSlack } from "./FounderReconciliationAutomaticSlack";
import { FounderStripeAutomaticSlack } from "./FounderStripeAutomaticSlack";
import { BrowserLoginVault } from "./BrowserLoginVault";
import { AgentPackageManifestImport } from "./AgentPackageManifestImport";
import { EmployeeBundleReview } from "./EmployeeBundleReview";

function IntegrationRow({
  name,
  status,
  children,
  action,
  muted = false,
  "data-testid": dataTestId,
}: {
  name: string;
  status: ReactNode;
  children: ReactNode;
  action?: { label: string; onClick?: () => void; href?: string };
  muted?: boolean;
  "data-testid"?: string;
}): JSX.Element {
  return (
    <div
      data-testid={dataTestId}
      className={`flex flex-col gap-2 border-b border-[var(--border-1)] px-4 py-3.5 last:border-b-0 sm:flex-row sm:items-start sm:justify-between sm:gap-4 ${muted ? "opacity-60" : ""}`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] font-semibold text-[var(--fg)]">{name}</span>
          {status}
        </div>
        <div className="mt-1 text-xs leading-relaxed text-[var(--muted-foreground-2)]">{children}</div>
      </div>
      {action?.href ? (
        <a
          href={action.href}
          target="_blank"
          rel="noreferrer"
          className="shrink-0 self-start rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-2.5 py-1 text-[12px] font-mono font-medium text-[var(--text-link)] transition-colors hover:border-[color-mix(in_oklch,var(--accent-border)_40%,transparent)] hover:bg-[color-mix(in_oklch,var(--accent)_5%,transparent)] sm:self-center"
        >
          {action.label}
        </a>
      ) : action ? (
        <button
          type="button"
          onClick={action.onClick}
          className="shrink-0 self-start rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-2.5 py-1 text-[12px] font-mono font-medium text-[var(--text-link)] transition-colors hover:border-[color-mix(in_oklch,var(--accent-border)_40%,transparent)] hover:bg-[color-mix(in_oklch,var(--accent)_5%,transparent)] sm:self-center"
        >
          {action.label}
        </button>
      ) : null}
    </div>
  );
}

function IntegrationGroup({
  title,
  hint,
  children,
}: {
  title: string;
  hint: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <section>
      <p className="mb-1 text-[12px] font-mono font-semibold text-[var(--muted-foreground-2)]">
        {title}
      </p>
      <p className="mb-2 text-xs text-[var(--muted-foreground-2)]">{hint}</p>
      <div className="rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] shadow-[var(--sh-card)]">
        {children}
      </div>
    </section>
  );
}

function slackChip(slack: SetupStatus["slack"] | undefined, loading: boolean): JSX.Element {
  if (loading) return <ToneChip tone="neutral" label="Checking…" />;
  if (!slack) return <ToneChip tone="neutral" label="Not set up" />;
  const configured = slack.signingSecret && slack.botToken && slack.approvers > 0;
  const partial =
    slack.signingSecret || slack.botToken || slack.approvers > 0 || slack.channelRepos;
  if (configured) return <ToneChip tone="pending" label="Configured" />;
  if (partial) return <ToneChip tone="pending" label="Partially configured" />;
  return <ToneChip tone="neutral" label="Not set up" />;
}

function teamsChip(teams: SetupStatus["teams"] | undefined, loading: boolean): JSX.Element {
  if (loading) return <ToneChip tone="neutral" label="Checking…" />;
  if (!teams) return <ToneChip tone="neutral" label="Not set up" />;
  const configured = teams.appId && teams.appPassword && teams.tenantId && teams.workspaceId && teams.approvers > 0;
  const partial = teams.appId || teams.appPassword || teams.tenantId || teams.workspaceId || teams.approvers > 0 || teams.channelRepos;
  if (configured) return <ToneChip tone="pending" label="Configured" />;
  if (partial) return <ToneChip tone="pending" label="Partially configured" />;
  return <ToneChip tone="neutral" label="Not set up" />;
}

function githubChip(github: SetupStatus["github"] | undefined, loading: boolean): JSX.Element {
  if (loading) return <ToneChip tone="neutral" label="Checking…" />;
  if (!github) return <ToneChip tone="neutral" label="Not set up" />;
  if (github.publish && github.webhookSecret) return <ToneChip tone="pending" label="Configured" />;
  if (github.publish || github.webhookSecret || github.app)
    return <ToneChip tone="pending" label="Partially configured" />;
  return <ToneChip tone="neutral" label="Not set up" />;
}

function linearChip(linear: SetupStatus["linear"] | undefined, loading: boolean): JSX.Element {
  if (loading) return <ToneChip tone="neutral" label="Checking…" />;
  if (!linear) return <ToneChip tone="neutral" label="Not set up" />;
  if (linear.webhookSecret && linear.apiToken && linear.defaultRepo) {
    return <ToneChip tone="pending" label="Configured" />;
  }
  if (linear.webhookSecret || linear.apiToken || linear.defaultRepo) {
    return <ToneChip tone="pending" label="Partially configured" />;
  }
  return <ToneChip tone="neutral" label="Not set up" />;
}

type IntegrationTab = "marketplace" | "skills" | "mcp" | "connectors" | "logins" | "templates" | "plugins" | "memory";

interface IntegrationsViewProps {
  onNavigate?: (view: AppNavView) => void;
  onOpenSettings?: (section: "connected-apps") => void;
  initialTab?: IntegrationTab;
  actorId?: string | null;
  nativeSession?: boolean;
  scope?: Scope;
  workspaceId?: string;
  workspaceName?: string;
  workspaceRole?: TeamWorkspaceRole;
  allowPersonalScope?: boolean;
  onPersonalScope?: () => void;
  onChooseWorkspace?: () => void;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  onAdoptSlackTask?: (task: string) => void;
  onOpenSlackHandoff?: (roomId: string, handoffId: string) => void;
}
const UNREAD_PRIVATE_BINDINGS: IntegrationBindingInputs = { setupLoading: true, mailboxCount: undefined, mailboxLoading: true,
  gmailConnected: null, gmailLoading: true, externalMcpServerCount: undefined, externalMcpCatalogConnections: undefined, externalMcpLoading: true };

function localChannelConnectionState(
  local: "configured" | "partial" | "missing" | "unknown",
): ChannelConnectionState {
  if (local === "configured") return "configured";
  if (local === "partial") return "partiallyConfigured";
  if (local === "missing") return "notConfigured";
  return "unknown";
}

export function IntegrationsView(props: IntegrationsViewProps): JSX.Element {
  if (!props.workspaceId && props.allowPersonalScope === false) return <section aria-label="Workspace app setup unavailable" className="p-4 text-[var(--ink)]"><h2 className="text-xl">Select a workspace for app setup</h2><p className="mt-2 text-sm">Personal integration setup is unavailable for this session. Choose an active team workspace to view explicitly shared accounts.</p>{props.onChooseWorkspace && <button type="button" className="mt-4 min-h-11 border border-[var(--line)] px-3 text-xs" onClick={props.onChooseWorkspace}>Choose a workspace</button>}</section>;
  if (props.workspaceId) return <WorkspaceIntegrationSettings key={`${props.actorId}:${props.workspaceId}:${props.workspaceRole}`} {...props} workspaceId={props.workspaceId} />;
  return <PersonalIntegrationsView {...props} />;
}

function WorkspaceCapabilityMarketplace({ workspaceId, onNavigate }: { workspaceId: string; onNavigate?: (view: AppNavView) => void }): JSX.Element {
  const [showPluginImport, setShowPluginImport] = useState(false);
  const [bundleRecipe, setBundleRecipe] = useState<EmployeeBundle | null>(null);
  const [manifestNotice, setManifestNotice] = useState<AgentPackageTranslationNotice | null>(null);
  const [message, setMessage] = useState("");
  const open = (view: AppNavView) => () => onNavigate?.(view);
  const scrollToConnectors = () => document.getElementById("workspace-connectors")?.scrollIntoView({ behavior: "smooth", block: "start" });
  return <section aria-labelledby="workspace-marketplace-title" className="min-w-0">
    <h2 id="workspace-marketplace-title" className="sr-only">Capability marketplace</h2>
    <CapabilityMarketplaceCatalog
      workspaceId={workspaceId}
      scopeLabel="Workspace"
      onOpenAgents={open("custom-agents")}
      onOpenSkills={open("skills")}
      onOpenMcp={open("agents")}
      onOpenConnectors={scrollToConnectors}
      onOpenMemory={open("memory")}
      onImportPlugin={() => { setShowPluginImport(true); window.requestAnimationFrame(() => document.getElementById("workspace-plugin-import")?.scrollIntoView({ behavior: "smooth", block: "start" })); }}
    />
    {showPluginImport ? <div id="workspace-plugin-import" className="mx-auto max-w-[920px] px-3.5 pb-8 md:px-6 lg:px-10">
      <div className="rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)] p-4 shadow-[var(--sh-card)]">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold">Import a static agent package</h3>
            <p className="mt-1 text-xs leading-relaxed text-[var(--muted-foreground-2)]">Paste declarative manifest metadata only. Package code, hooks, scripts, installers, secrets, and stdio servers never run.</p>
          </div>
          <button type="button" onClick={() => setShowPluginImport(false)} className="min-h-9 border border-[var(--border-1)] px-2.5 text-xs">Close</button>
        </div>
        {message ? <p role="status" className="mt-3 border border-[var(--border-1)] bg-[var(--panel)] p-2 text-xs">{message}</p> : null}
        {bundleRecipe ? <EmployeeBundleReview workspaceId={workspaceId} recipe={bundleRecipe} translationNotice={manifestNotice} onClose={() => { setBundleRecipe(null); setManifestNotice(null); }} onImported={(result) => { setMessage(`Imported archived employee with ${result.skillIds.length} draft skills. Review it in Agents before use; nothing was connected or executed.`); setBundleRecipe(null); setManifestNotice(null); }} /> : null}
        <div className="mt-3"><AgentPackageManifestImport workspaceId={workspaceId} onTranslated={(recipe, notice) => { setMessage("Review the translated bundle before importing. Nothing has been created, connected, or executed yet."); setBundleRecipe(recipe); setManifestNotice(notice); }} /></div>
      </div>
    </div> : null}
  </section>;
}

function WorkspaceIntegrationSettings(props: IntegrationsViewProps & { workspaceId: string }): JSX.Element {
  const [slackReturn] = useState(() => {
    if (typeof window === "undefined") return null;
    const result = new URLSearchParams(window.location.search).get("slackInstall");
    return result === "pending-review" || result === "cancelled" ? result : null;
  });
  const [showSlack, setShowSlack] = useState(slackReturn !== null);
  const slackSetup = useRef<HTMLElement>(null);
  useEffect(() => {
    if (slackReturn && window.location.hash === "#slack-installations") slackSetup.current?.scrollIntoView();
  }, [slackReturn]);
  const [showTeams, setShowTeams] = useState(false);
  const [showCoworker, setShowCoworker] = useState(false);
  const [showStripe, setShowStripe] = useState(false);
  const [showMeta, setShowMeta] = useState(false);
  const [showHubSpot, setShowHubSpot] = useState(false);
  const [showReconciliation, setShowReconciliation] = useState(false);
  const [showFutureComparisons, setShowFutureComparisons] = useState(false);
  const [showCombinedSlack, setShowCombinedSlack] = useState(false);
  const [showStripeSlack, setShowStripeSlack] = useState(false);
  const [showBrowserLogins, setShowBrowserLogins] = useState(false);
  return <div className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto overscroll-contain pb-4">
    <WorkspaceCapabilityMarketplace workspaceId={props.workspaceId} onNavigate={props.onNavigate} />
    <section className="space-y-3 px-4 pt-4">
      <button type="button" aria-expanded={showBrowserLogins} className="min-h-11 border border-[var(--line)] bg-[var(--card)] px-3 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]" onClick={() => setShowBrowserLogins((shown) => !shown)}>
        {showBrowserLogins ? "Close browser logins" : "Browser logins"}
      </button>
      {showBrowserLogins ? <BrowserLoginVault workspaceId={props.workspaceId} workspaceName={props.workspaceName} workspaceRole={props.workspaceRole} /> : null}
    </section>
    <IntegrationsSetupCard workspaceId={props.workspaceId} />
    <section className="px-4">
      <ChannelMatrix />
    </section>
    <section id="workspace-connectors" aria-label="Workspace connectors">
      <WorkspaceConnectorsPanel bindingInputs={UNREAD_PRIVATE_BINDINGS}
      actorId={props.actorId} workspaceId={props.workspaceId} workspaceName={props.workspaceName} workspaceRole={props.workspaceRole}
      allowPersonalScope={props.allowPersonalScope} onPersonalScope={props.onPersonalScope} />
    </section>
    {props.workspaceRole === "owner" && props.actorId && <section ref={slackSetup} id="slack-installations" className="p-4">
      <button type="button" aria-expanded={showSlack} className="min-h-11 border border-[var(--line)] bg-[var(--card)] px-3 text-xs" onClick={() => setShowSlack((shown) => !shown)}>
        {showSlack ? "Close Slack installation setup" : "Manage Slack installations"}
      </button>
      {showSlack && <>
        {slackReturn && <p role="status" className="py-2 text-xs">{slackReturn === "cancelled"
          ? "Slack authorization was cancelled. Review the bot permissions to start a new request."
          : "Check for a pending installation below. If you don't see it, select the workspace where you started setup."}</p>}
        <SlackInstallationsPanel workspaceId={props.workspaceId} actorId={props.actorId} />
      </>}
    </section>}
    {props.nativeSession && props.workspaceRole === "owner" && props.actorId && <section className="space-y-3 p-4">
      <button type="button" aria-expanded={showTeams} className="min-h-11 border border-[var(--line)] bg-[var(--card)] px-3 text-xs" onClick={() => setShowTeams((shown) => !shown)}>
        Manage Microsoft Teams connection
      </button>
      {showTeams && <TeamsConnectionPanel workspaceId={props.workspaceId} />}
    </section>}
    {props.actorId && props.onAdoptSlackTask && <section className="p-4">
      <button type="button" aria-expanded={showCoworker} className="min-h-11 border border-[var(--line)] bg-[var(--card)] px-3 text-xs" onClick={() => setShowCoworker((shown) => !shown)}>{showCoworker ? "Close Slack coworker" : "Review my Slack task drafts"}</button>
      {showCoworker && <SlackCoworkerPanel workspaceId={props.workspaceId} actorId={props.actorId} onAdoptTask={props.onAdoptSlackTask} onOpenHandoff={props.onOpenSlackHandoff} />}
    </section>}
    {props.actorId && <section className="p-4">
      <button type="button" aria-expanded={showStripe} className="min-h-11 border border-[var(--line)] bg-[var(--card)] px-3 text-xs" onClick={() => setShowStripe((shown) => !shown)}>{showStripe ? "Close Stripe read setup" : "Review private Stripe reads"}</button>
      {showStripe && <FounderStripeReads workspaceId={props.workspaceId} actorId={props.actorId} onClose={() => setShowStripe(false)} />}
    </section>}
    {props.actorId && <section className="p-4">
      <button type="button" aria-expanded={showMeta} className="min-h-11 border border-[var(--line)] bg-[var(--card)] px-3 text-xs" onClick={() => setShowMeta((shown) => !shown)}>{showMeta ? "Close Meta read setup" : "Review private Meta Ads reads"}</button>
      {showMeta && <FounderMetaReads workspaceId={props.workspaceId} actorId={props.actorId} onClose={() => setShowMeta(false)} />}
    </section>}
    {props.actorId && <section className="p-4">
      <button type="button" aria-expanded={showHubSpot} className="min-h-11 border border-[var(--line)] bg-[var(--card)] px-3 text-xs" onClick={() => setShowHubSpot((shown) => !shown)}>{showHubSpot ? "Close HubSpot read setup" : "Review private HubSpot reads"}</button>
      {showHubSpot && <FounderHubSpotReads workspaceId={props.workspaceId} actorId={props.actorId} onClose={() => setShowHubSpot(false)} />}
    </section>}
    {props.actorId && <section className="p-4">
      <button type="button" aria-expanded={showReconciliation} className="min-h-11 border border-[var(--line)] bg-[var(--card)] px-3 text-xs" onClick={() => setShowReconciliation((shown) => !shown)}>{showReconciliation ? "Close invoice comparison" : "Compare private HubSpot and Stripe captures"}</button>
      {showReconciliation && <FounderReconciliation workspaceId={props.workspaceId} actorId={props.actorId} onClose={() => setShowReconciliation(false)} />}
    </section>}
    {props.actorId && <section className="p-4">
      <button type="button" aria-expanded={showFutureComparisons} className="min-h-11 border border-[var(--line)] bg-[var(--card)] px-3 text-xs" onClick={() => setShowFutureComparisons((shown) => !shown)}>{showFutureComparisons ? "Close future private comparisons" : "Review automatic private comparisons"}</button>
      {showFutureComparisons && <FounderReconciliationSchedules workspaceId={props.workspaceId} actorId={props.actorId} onClose={() => setShowFutureComparisons(false)} />}
    </section>}
    {props.actorId && <section className="p-4">
      <button type="button" aria-expanded={showCombinedSlack} className="min-h-11 border border-[var(--line)] bg-[var(--card)] px-3 text-xs" onClick={() => setShowCombinedSlack((shown) => !shown)}>{showCombinedSlack ? "Close combined-report sharing" : "Review combined-report Slack sharing"}</button>
      {showCombinedSlack && <FounderReconciliationAutomaticSlack workspaceId={props.workspaceId} actorId={props.actorId} onClose={() => setShowCombinedSlack(false)} />}
    </section>}
    {props.actorId && <section className="p-4">
      <button type="button" aria-expanded={showStripeSlack} className="min-h-11 border border-[var(--line)] bg-[var(--card)] px-3 text-xs" onClick={() => setShowStripeSlack((shown) => !shown)}>{showStripeSlack ? "Close Stripe digest sharing" : "Review Stripe Slack digests"}</button>
      {showStripeSlack && <FounderStripeAutomaticSlack workspaceId={props.workspaceId} actorId={props.actorId} onClose={() => setShowStripeSlack(false)} />}
    </section>}</div>;
}

function PersonalIntegrationsView({
  onNavigate,
  onOpenSettings,
  initialTab,
  actorId,
  scope = "personal",
  onChooseWorkspace,
  sidebarCollapsed,
  onToggleSidebar,
}: IntegrationsViewProps): JSX.Element {
  const setup = useSetupStatus();
  const mailboxes = useMailboxes();
  const discord = useDiscordConnection();
  const discordBinding = useMemo(
    () => discordBindingInput({ status: discord.status, loadError: discord.loadError }),
    [discord.status, discord.loadError],
  );
  const savedSkills = useSavedSkills();
  const [showCapabilityCatalog, setShowCapabilityCatalog] = useState(false);
  const [showSetupDetails, setShowSetupDetails] = useState(false);
  const [gmailConnected, setGmailConnected] = useState<boolean | null>(null);
  const [gmailLoading, setGmailLoading] = useState(true);
  const [externalMcpServerCount, setExternalMcpServerCount] = useState<number | undefined>(undefined);
  const [externalMcpReadyServerCount, setExternalMcpReadyServerCount] = useState(0);
  const [externalMcpCatalogConnections, setExternalMcpCatalogConnections] = useState<
    IntegrationBindingInputs["externalMcpCatalogConnections"]
  >(undefined);
  const [externalMcpLoading, setExternalMcpLoading] = useState(true);
  const [providers, setProviders] = useState<AcpProvidersSnapshot | null>(null);
  const [providersError, setProvidersError] = useState<string | null>(null);
  const [toolDirectory, setToolDirectory] = useState<McpCapabilityDirectoryEntry[]>([]);
  const [toolDirectoryError, setToolDirectoryError] = useState<string | null>(null);
  const [invocations, setInvocations] = useState<McpCapabilityInvocationReceipt[]>([]);
  const [invocationHistoryError, setInvocationHistoryError] = useState<string | null>(null);
  const [catalogRefresh, setCatalogRefresh] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [setupSearch, setSetupSearch] = useState("");
  const [libraryCatalog, setLibraryCatalog] = useState<Array<{ slug: string; name: string; summary: string; installed: boolean }>>([]);
  const [spacesCatalog, setSpacesCatalog] = useState<Array<{ id: string; name: string; template: string }>>([]);
  const [activeTab, setActiveTab] = useState<IntegrationTab>(() => {
    if (initialTab) return initialTab;
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const val = params.get("integration") || params.get("view") || params.get("tab");
      if (val === "skills") return "skills";
      if (val === "mcp" || val === "mcps") return "mcp";
      if (val === "connectors" || val === "integrations") return "connectors";
      if (val === "logins") return "logins";
      if (val === "templates") return "templates";
      if (val === "plugins") return "plugins";
      if (val === "memory") return "memory";
      if (val === "marketplace") return "marketplace";
    }
    return "connectors";
  });
  const [bundleRecipe, setBundleRecipe] = useState<EmployeeBundle | null>(null);
  const [manifestNotice, setManifestNotice] = useState<AgentPackageTranslationNotice | null>(null);
  const [marketplaceMessage, setMarketplaceMessage] = useState("");
  const selectTab = (tab: IntegrationTab) => {
    setActiveTab(tab);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("integration", tab);
      if (url.pathname === "/settings/") url.searchParams.set("tab", "integrations");
      window.history.replaceState(null, "", url.toString());
    }
  };

  const setupQuery = setupSearch.trim().toLowerCase();
  const rowVisible = (name: string) => !setupQuery || name.toLowerCase().includes(setupQuery);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setGmailLoading(true);
    void fetch("/api/connections/gmail", {
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) {
          if (!cancelled) setGmailConnected(false);
          return;
        }
        const body = (await response.json()) as { configured?: boolean; connection?: unknown };
        if (!cancelled) setGmailConnected(Boolean(body.configured && body.connection));
      })
      .catch(() => {
        if (!cancelled) setGmailConnected(false);
      })
      .finally(() => {
        if (!cancelled) setGmailLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setExternalMcpLoading(true);
    void Promise.all([
      fetch("/api/v1/mcp/servers", {
        credentials: "same-origin",
        cache: "no-store",
        signal: controller.signal,
      }),
      fetch("/api/v1/mcp/catalog-connections", {
        credentials: "same-origin",
        cache: "no-store",
        signal: controller.signal,
      }),
    ])
      .then(async ([serversResponse, catalogResponse]) => {
        if (!serversResponse.ok) {
          if (!cancelled) { setExternalMcpServerCount(0); setExternalMcpReadyServerCount(0); }
        } else {
          const body = (await serversResponse.json()) as { servers?: Array<{ status?: string; health?: string }> };
          if (!cancelled) {
            setExternalMcpServerCount(Array.isArray(body.servers) ? body.servers.length : 0);
            setExternalMcpReadyServerCount((body.servers ?? []).filter((server) => server.status === "enabled" && server.health === "healthy").length);
          }
        }
        if (!catalogResponse.ok) {
          if (!cancelled) setExternalMcpCatalogConnections([]);
          return;
        }
        const catalogBody = (await catalogResponse.json()) as {
          connections?: IntegrationBindingInputs["externalMcpCatalogConnections"];
        };
        if (!cancelled) {
          setExternalMcpCatalogConnections(Array.isArray(catalogBody.connections) ? catalogBody.connections : []);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setExternalMcpServerCount(0);
          setExternalMcpReadyServerCount(0);
          setExternalMcpCatalogConnections([]);
        }
      })
      .finally(() => {
        if (!cancelled) setExternalMcpLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [catalogRefresh]);

  useEffect(() => {
    if (!showCapabilityCatalog) return;
    let cancelled = false;
    const controller = new AbortController();
    const refreshSuffix = catalogRefresh === 0 ? "" : `?refresh=${catalogRefresh}`;
    const requestOptions = { credentials: "same-origin", cache: "no-store", signal: controller.signal } as const;
    void fetch(`/api/providers${refreshSuffix}`, requestOptions)
      .then(async (response) => {
        if (!response.ok) throw new Error(`Provider catalog unavailable (${response.status}).`);
        const value = (await response.json()) as AcpProvidersSnapshot;
        if (!value || !Array.isArray(value.providers)) throw new Error("Provider catalog returned an invalid response.");
        if (!cancelled) {
          setProviders(value);
          setProvidersError(null);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) setProvidersError(error instanceof Error ? error.message : String(error));
      });
    void fetch(`/api/capabilities?limit=50${catalogRefresh === 0 ? "" : `&refresh=${catalogRefresh}`}`, requestOptions)
      .then(async (response) => {
        if (!response.ok) throw new Error(`MCP tool directory unavailable (${response.status}).`);
        const value = (await response.json()) as { entries?: McpCapabilityDirectoryEntry[] };
        if (!value || !Array.isArray(value.entries)) throw new Error("MCP tool directory returned an invalid response.");
        if (!cancelled) {
          setToolDirectory(value.entries);
          setToolDirectoryError(null);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) setToolDirectoryError(error instanceof Error ? error.message : String(error));
      });
    void fetch(`/api/capabilities/invocations?limit=25${catalogRefresh === 0 ? "" : `&refresh=${catalogRefresh}`}`, requestOptions)
      .then(async (response) => {
        if (!response.ok) throw new Error(`Tool call history unavailable (${response.status}).`);
        const value = (await response.json()) as { entries?: McpCapabilityInvocationReceipt[] };
        if (!value || !Array.isArray(value.entries)) throw new Error("Tool call history returned an invalid response.");
        if (!cancelled) { setInvocations(value.entries); setInvocationHistoryError(null); }
      })
      .catch((error: unknown) => {
        if (!cancelled) setInvocationHistoryError(error instanceof Error ? error.message : String(error));
      });
    void fetch("/api/skills/library", requestOptions)
      .then(async (response) => {
        if (!response.ok) return;
        const value = (await response.json()) as { skills?: Array<{ slug: string; name: string; summary: string; installed: boolean }> };
        if (!cancelled && Array.isArray(value.skills)) setLibraryCatalog(value.skills);
      })
      .catch(() => { /* optional catalog enrichment */ });
    void fetch("/api/spaces", requestOptions)
      .then(async (response) => {
        if (!response.ok) return;
        const value = (await response.json()) as { spaces?: Array<{ id: string; name: string; template: string }> };
        if (!cancelled && Array.isArray(value.spaces)) setSpacesCatalog(value.spaces);
      })
      .catch(() => { /* optional catalog enrichment */ });
    return () => { cancelled = true; controller.abort(); };
  }, [showCapabilityCatalog, catalogRefresh]);

  const status = setup.state.kind === "data" ? setup.state.data : undefined;
  const loading = setup.state.kind === "loading";
  const mailboxList = mailboxes.state.kind === "data" ? mailboxes.state.data.mailboxes : undefined;

  const failed = setup.state.kind === "error" ? setup.state : null;
  const reloadAll = () => {
    setup.reload();
    mailboxes.reload();
  };

  const bindingInputs = useMemo<IntegrationBindingInputs>(
    () => ({
      setupLoading: loading,
      setup: status,
      mailboxCount: mailboxList?.length,
      mailboxLoading: mailboxes.state.kind === "loading",
      gmailConnected,
      gmailLoading,
      externalMcpServerCount,
      externalMcpReadyServerCount,
      externalMcpCatalogConnections,
      externalMcpLoading,
      discord: discordBinding,
    }),
    [
      loading,
      status,
      mailboxList,
      mailboxes.state.kind,
      gmailConnected,
      gmailLoading,
      externalMcpServerCount,
      externalMcpReadyServerCount,
      externalMcpCatalogConnections,
      externalMcpLoading,
      discordBinding,
    ],
  );

  const catalogItems = useMemo<CapabilityCatalogItem[]>(() => {
    const items: CapabilityCatalogItem[] = [];
    if (status) {
      const githubConfigured = status.github.publish && status.github.webhookSecret;
      const githubPartial = status.github.publish || status.github.webhookSecret || status.github.app;
      items.push({
        id: "connector:github", name: "GitHub", kind: "connector",
        status: githubConfigured ? "configured" : githubPartial ? "partiallyConfigured" : "available",
        category: "Code hosting",
        summary: githubConfigured ? "Deployment credentials are present; live repository access is not verified here." : "GitHub publishing and webhook credentials are not fully configured.",
        description: "Open pull requests and react to repository events. Credential presence comes from the setup status endpoint.",
        capabilities: ["Open pull requests", "React to repository events"],
        authNote: githubConfigured ? "Configured credentials are present. This view does not verify provider access." : "Connect through deployment settings; the dashboard does not start OAuth here.",
        source: status,
      });
      const linearConfigured = status.linear.webhookSecret && status.linear.apiToken && status.linear.defaultRepo;
      items.push({
        id: "connector:linear", name: "Linear", kind: "connector",
        status: linearConfigured ? "configured" : status.linear.webhookSecret || status.linear.apiToken || status.linear.defaultRepo ? "partiallyConfigured" : "available",
        category: "Project management",
        summary: "Issue delegation requires a webhook secret, API token, and default repository URL.",
        capabilities: ["Delegate issue sessions"],
        authNote: linearConfigured ? "Configuration is present; live workspace access has not been verified." : "Not fully configured in deployment settings.",
        source: status,
      });
      const slackConfigured = status.slack.signingSecret && status.slack.botToken;
      items.push({
        id: "connector:slack", name: "Slack", kind: "connector",
        status: slackConfigured && status.slack.approvers > 0 ? "configured" : status.slack.signingSecret || status.slack.botToken || status.slack.approvers > 0 ? "partiallyConfigured" : "available",
        category: "Chat and approvals",
        summary: "Chat and run approvals through a deployment-configured Slack app.",
        capabilities: ["Queue tasks", "Approve runs"],
        authNote: slackConfigured ? "Credentials are present; live Slack access is not verified here." : "Configure a Slack app in deployment settings.",
        source: status,
      });
    }
    for (const mailbox of mailboxes.state.kind === "data" ? mailboxes.state.data.mailboxes : []) {
      items.push({
        id: `mailbox:${mailbox.address}`, name: mailbox.address, kind: "connector", status: "configured",
        category: "Email", summary: "Mailbox is listed by the authenticated mailbox API.",
        capabilities: ["Inbound triage", "Draft email"],
        authNote: "Outbound email remains approval-gated.",
      });
    }
    if (providers) {
      for (const provider of providers.providers) {
        items.push({
          id: `provider:${provider.id}`, name: provider.label, kind: "mcp",
          status: providerLifecycleStatus(provider.connection),
          category: "AI agent provider", summary: provider.blurb,
          description: `${provider.protocol.toUpperCase()} provider managed on the Providers page.`,
          capabilities: Object.entries(provider.capabilities).filter(([, enabled]) => enabled).map(([name]) => name),
          authNote: providerTestDescription(provider.connection),
          source: provider,
        });
      }
    }
    for (const skill of savedSkills.skills) {
      items.push({
        id: `skill:${skill.id}`, name: skill.name, kind: "skill", status: skill.status === "active" ? "configured" : "available",
        category: "Saved procedure", summary: skill.instructions || `Version ${skill.version} is a draft without instruction text.`,
        description: `${skill.status} skill version ${skill.version}. ${skill.sourceUrl ? `Source provenance: ${skill.sourceUrl}. ` : ""}Reviewed text is guidance, not an executable connector.`,
        capabilities: ["Provide task instructions"], source: skill,
      });
    }
    for (const legacy of savedSkills.legacySkills) {
      items.push({
        id: `legacy-skill:${legacy.id}`, name: legacy.name, kind: "skill", status: "available",
        category: "Legacy local skill", summary: legacy.notes || "Browser-local notes are waiting to be imported.",
        description: "This legacy entry is not active. Import it from Skills to create an unreviewed server draft.",
        capabilities: [], source: legacy.name,
      });
    }
    for (const tool of toolDirectory) {
      items.push({
        id: tool.id,
        name: tool.name,
        kind: "mcp",
        status: "available",
        category: "Shiba MCP tool",
        summary: tool.description,
        description: `${tool.description} Discovery is based on the same handler registry published by Shiba MCP.`,
        capabilities: [tool.requiredScope, tool.writeEffect.replaceAll("_", " ")],
        catalogOnly: true,
        version: tool.version,
        requiredScope: tool.requiredScope,
        writeEffect: tool.writeEffect,
        approval: tool.approval,
        verification: tool.verification,
        source: tool.source,
      });
    }
    for (const entry of libraryCatalog) {
      items.push({
        id: `library-skill:${entry.slug}`,
        name: entry.name,
        kind: "skill",
        status: entry.installed ? "configured" : "available",
        category: "Curated skill library",
        summary: entry.summary,
        description: "Install from Skills → Library creates a draft skill until you activate it in review.",
        capabilities: ["Install to draft", "Activate after review"],
        authNote: entry.installed ? "Installed as a draft skill in this org." : "Not installed in this org yet.",
      });
    }
    for (const space of spacesCatalog) {
      items.push({
        id: `space:${space.id}`,
        name: space.name,
        kind: "connector",
        status: "configured",
        category: "Space",
        summary: `Template: ${space.template}. Spaces group skills, repos, and automations for a workflow desk.`,
        capabilities: ["Group skills and runs"],
        authNote: "Managed on the Spaces page; MCP agents queue runs separately via queue_run.",
      });
    }
    items.unshift({
      id: "mcp:coworker",
      name: "MCP coworker",
      kind: "mcp",
      status: status?.doctor?.ok ? "configured" : "partiallyConfigured",
      category: "MCP coworker",
      summary: "External agent connector at /mcp with sandbox:exec + runs:read.",
      description: "Mint shb_ tokens for dedicated principals; queue_run returns pending_approval until a human approves.",
      capabilities: ["queue_run", "run_status", "list_runs", "list_approvals"],
      authNote: "Live KV mint and client wiring require deployment secrets — see Agents & MCP.",
    });
    return items;
  }, [status, mailboxes.state, providers, savedSkills, toolDirectory, libraryCatalog, spacesCatalog]);

  // Slack and email expose deployment-local setup facts only. Discord has a
  // real installation read; everything else stays "Not verified here" rather
  // than claiming live delivery.
  const channelConnections = useMemo<Partial<Record<ChannelSurfaceId, ChannelConnectionState>>>(() => ({
    slack: loading
      ? "checking"
      : status?.channels?.slack
        ? localChannelConnectionState(status.channels.slack.localConfiguration)
        : "unknown",
    discord: discord.loading
      ? "checking"
      : !discord.status
        ? "unknown"
        : discord.status.installations.some((installation) => installation.state === "active")
          ? "connected"
          : "disconnected",
    email: loading
      ? "checking"
      : status?.channels?.email
        ? localChannelConnectionState(status.channels.email.localConfiguration)
        : "unknown",
  }), [loading, status?.channels, discord.loading, discord.status]);

  const scopeCrumb = scope === "workspace" ? "Workspace" : "Personal";
  const tabMeta: Record<IntegrationTab, { crumb: string; title: string; copy: string }> = {
    marketplace: { crumb: "Marketplace", title: "Capability marketplace", copy: "Browse employee templates, static plugin imports, skills, MCP servers, connectors, and memory without granting authority." },
    templates: { crumb: "Templates", title: "Employee templates", copy: "Review role briefs here, then open the agent directory to hire and configure the employee. Templates never start work by themselves." },
    plugins: { crumb: "Plugins", title: "Static plugin packages", copy: "Paste Hermes, OpenClaw, Grok, or ChatGPT-style declarative manifests. Shiba translates metadata into a reviewed employee bundle; package code never runs." },
    skills: { crumb: "Skills", title: "Skills", copy: "Review the instructions and saved procedures available to your agents." },
    mcp: { crumb: "MCP Servers", title: "MCP servers", copy: "Review configured MCP servers and their available tools." },
    connectors: { crumb: "Connectors", title: "Connect your workspace", copy: "Connect apps, review their tools, then decide which agents may use them." },
    logins: { crumb: "Saved logins", title: "Saved logins", copy: "Review browser login vault entries available to approved employee work." },
    memory: { crumb: "Memory", title: "Memory sources", copy: "Memory is built into Shiba, inspectable, editable, and forgettable. Add facts and private sources in Memory; they are not third-party plugin packages." },
  };
  const sectionCrumb = tabMeta[activeTab].crumb;

  return (
    <MainCard className="bg-[var(--card)]">
      <ViewHeader workspace={scopeCrumb} section="Extensions" view={sectionCrumb} sidebarCollapsed={sidebarCollapsed} onToggleSidebar={onToggleSidebar}>
          {activeTab === "connectors" ? (
            <button
              type="button"
              onClick={() => {
                const input = bodyRef.current?.querySelector<HTMLInputElement>('input[aria-label="Search integrations"]') ?? bodyRef.current?.querySelector<HTMLInputElement>('input[aria-label^="Search"]');
                if (input) {
                  input.focus();
                  input.scrollIntoView({ behavior: "smooth", block: "center" });
                }
              }}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-[var(--radius-button)] bg-[var(--fg)] px-3 text-xs font-medium text-[var(--bg)] shadow-sm hover:opacity-90"
            >
              <Search className="size-3.5" aria-hidden="true" /> Search connectors
            </button>
          ) : null}
      </ViewHeader>

      <div ref={bodyRef} className="min-h-0 min-w-0 w-full flex-1 flex flex-col h-full overflow-hidden bg-[var(--bg)] text-[var(--fg)]">
        {activeTab !== "marketplace" ? <div className="min-w-0 border-b border-[var(--border-1)] bg-[var(--panel)] px-4 pb-5 pt-7 shrink-0 flex flex-col items-start justify-between gap-4 lg:px-8 lg:flex-row lg:items-end lg:gap-6">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-[var(--muted-foreground-1)]">{scopeCrumb} · Extensions</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-[-0.02em] text-[var(--fg)] text-balance">
              {tabMeta[activeTab].title}
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--muted-foreground-2)] text-pretty">
              {tabMeta[activeTab].copy}
            </p>
          </div>
          {activeTab === "connectors" ? <div className="flex min-w-0 w-full flex-wrap gap-2 lg:w-auto lg:max-w-[60%] lg:justify-end">
            {showCapabilityCatalog ? (
              <button
                type="button"
                onClick={() => {
                  setup.reload();
                  mailboxes.reload();
                  setCatalogRefresh((value) => value + 1);
                }}
                className="min-h-11 max-w-full whitespace-normal rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-3 py-2 text-xs font-medium hover:bg-[var(--card-hover)]"
                aria-label="Refresh integration status"
              >
                Refresh status
              </button>
            ) : null}
            {!showCapabilityCatalog ? (
              <button
                type="button"
                onClick={() => setShowSetupDetails((shown) => !shown)}
                className="min-h-11 max-w-full whitespace-normal rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-3 py-2 text-xs font-medium hover:bg-[var(--card-hover)]"
                aria-pressed={showSetupDetails}
              >
                {showSetupDetails ? "Hide setup details" : "Show setup details"}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => {
                setShowCapabilityCatalog((shown) => !shown);
                if (!showCapabilityCatalog) setShowSetupDetails(false);
              }}
              className="min-h-11 max-w-full whitespace-normal rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-3 py-2 text-xs font-medium hover:bg-[var(--card-hover)]"
              aria-pressed={showCapabilityCatalog}
            >
              {showCapabilityCatalog ? "Back to integration catalog" : "Browse capability catalog"}
            </button>
          </div> : null}
        </div> : null}
        {activeTab === "marketplace" ? (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <CapabilityMarketplaceCatalog
              scopeLabel={scope === "workspace" ? "Workspace" : "Personal"}
              onOpenAgents={() => onNavigate?.("custom-agents")}
              onOpenSkills={() => selectTab("skills")}
              onOpenMcp={() => selectTab("mcp")}
              onOpenConnectors={() => selectTab("connectors")}
              onOpenMemory={() => selectTab("memory")}
              onImportPlugin={() => selectTab("plugins")}
            />
          </div>
        ) : null}
        {activeTab !== "marketplace" ? <Tabs className="flex min-h-0 flex-1 flex-col" value={activeTab} onValueChange={(next) => { if (next) selectTab(next as typeof activeTab); }}>
          <TabsList aria-label="Integration category" className="shrink-0 gap-1 overflow-x-auto bg-[var(--panel)] px-4 lg:px-8">
            {([['templates', 'Templates'], ['plugins', 'Plugins'], ['skills', 'Skills'], ['mcp', 'MCP servers'], ['connectors', 'Connectors'], ['memory', 'Memory'], ['logins', 'Saved logins']] as const).map(([id, label]) => (
              <TabsTab key={id} value={id} className="min-h-11 shrink-0 px-3 text-xs font-semibold data-[selected]:text-[var(--text-link)]">
                {label}
              </TabsTab>
            ))}
          </TabsList>
          <TabsPanel key={activeTab} value={activeTab} className="flex min-h-0 flex-1 flex-col">
        {activeTab === "connectors" && !showCapabilityCatalog && showSetupDetails ? (
          <section aria-labelledby="connection-management-heading" className="mx-4 mt-4 shrink-0 rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)] p-4 shadow-[var(--sh-card)] lg:mx-8">
            <h3 id="connection-management-heading" className="text-sm font-semibold text-[var(--fg)]">Connection management</h3>
            <p className="mt-1.5 max-w-3xl text-xs leading-relaxed text-[var(--muted-foreground-2)]">Connection status, account scope, and employee permissions are separate. Connecting an app does not grant any employee access.</p>
            {onOpenSettings && onNavigate ? (
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" onClick={() => onOpenSettings("connected-apps")} className="min-h-11 rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--button)] px-3 text-xs font-medium text-[var(--fg)] hover:bg-[var(--button-hover)]">Review app setup</button>
                <button type="button" onClick={() => onNavigate("employee-tools")} className="min-h-11 rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--button)] px-3 text-xs font-medium text-[var(--fg)] hover:bg-[var(--button-hover)]">Review employee permissions</button>
              </div>
            ) : null}
          </section>
        ) : null}
        {activeTab === "templates" ? (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 lg:px-8">
            <div className="mx-auto max-w-6xl">
              <div className="rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)] p-4 shadow-[var(--sh-card)]">
                <h3 className="text-sm font-semibold">Hire from reviewed role briefs</h3>
                <p className="mt-1 max-w-3xl text-xs leading-relaxed text-[var(--muted-foreground-2)]">These are the same templates available in the Employees directory. Hiring creates configuration only; model access, tools, repositories, schedules, and execution still require explicit setup and approval.</p>
                <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {AGENT_TEMPLATES.map((template) => (
                    <article key={template.id} className="flex min-h-44 flex-col rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--panel)] p-4">
                      <div className="flex items-start justify-between gap-3"><h4 className="text-sm font-semibold">{template.name}</h4><span className="border border-[var(--border-1)] px-2 py-0.5 font-mono text-[12px] uppercase text-[var(--muted-foreground-2)]">{template.categories[0]}</span></div>
                      <p className="mt-2 text-xs leading-relaxed text-[var(--muted-foreground-2)]">{template.description}</p>
                      <p className="mt-3 font-mono text-[12px] text-[var(--muted-foreground-2)]">{template.skills.slice(0, 3).join(" · ") || "Role instructions"}</p>
                      <button type="button" onClick={() => onNavigate?.("custom-agents")} className="mt-auto inline-flex min-h-11 items-center justify-center border border-[var(--primary)] px-3 pt-0 text-xs font-semibold text-[var(--primary)] disabled:opacity-50" disabled={!onNavigate}>Open in Agents</button>
                    </article>
                  ))}
                </div>
              </div>
            </div>
          </div>
        ) : activeTab === "plugins" ? (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 lg:px-8">
            <div className="mx-auto max-w-4xl rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)] p-4 shadow-[var(--sh-card)]">
              <h3 className="text-sm font-semibold">Import a static agent package</h3>
              <p className="mt-1 text-xs leading-relaxed text-[var(--muted-foreground-2)]">Works the same in a local self-hosted Worker and a cloud deployment because translation uses the same authenticated `/api/employee-bundles/manifest-preview` route. Remote MCP entries are requirements only until you connect and grant them separately.</p>
              {marketplaceMessage ? <p role="status" className="mt-3 border border-[var(--border-1)] bg-[var(--panel)] p-2 text-xs">{marketplaceMessage}</p> : null}
              {bundleRecipe ? <EmployeeBundleReview recipe={bundleRecipe} translationNotice={manifestNotice} onClose={() => { setBundleRecipe(null); setManifestNotice(null); }} onImported={(result) => { setMarketplaceMessage(`Imported archived employee with ${result.skillIds.length} draft skills. Review it in Agents before use; nothing was connected or executed.`); setBundleRecipe(null); setManifestNotice(null); }} /> : null}
              <AgentPackageManifestImport onTranslated={(recipe, notice) => { setMarketplaceMessage("Review the translated bundle before importing. Nothing has been created, connected, or executed yet."); setBundleRecipe(recipe); setManifestNotice(notice); }} />
            </div>
          </div>
        ) : activeTab === "memory" ? (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 lg:px-8">
            <div className="mx-auto grid max-w-5xl gap-4 md:grid-cols-3">
              {[
                ["Banked facts", "Add manual facts, edit them, search recall, and forget them when they should no longer shape employee work."],
                ["Private sources", "Connect files, notes, and source material through the existing knowledge surfaces instead of installing memory code."],
                ["Employee working memory", "Runtime memory stays inspectable through Shiba and is not copied silently by a template or plugin bundle."],
              ].map(([title, copy]) => <article key={title} className="rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)] p-4 shadow-[var(--sh-card)]"><h3 className="text-sm font-semibold">{title}</h3><p className="mt-2 text-xs leading-relaxed text-[var(--muted-foreground-2)]">{copy}</p></article>)}
              <div className="md:col-span-3 rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--panel)] p-4">
                <p className="text-xs text-[var(--muted-foreground-2)]">Memory is built in and user-controlled. It is available in local and cloud deployments through the same Worker memory APIs; there is no third-party memory plugin runtime yet.</p>
                <button type="button" onClick={() => onNavigate?.("memory")} disabled={!onNavigate} className="mt-3 min-h-11 border border-[var(--primary)] px-3 text-xs font-semibold text-[var(--primary)] disabled:opacity-50">Open Memory</button>
              </div>
            </div>
          </div>
        ) : activeTab === "logins" ? (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 lg:px-8">
            <BrowserLoginVault key={actorId ?? "personal"} />
          </div>
        ) : activeTab === "skills" ? <SkillsView embedded scope={scope} /> : activeTab === "mcp" ? <ExtensionMcpServersView scope={scope} /> : showCapabilityCatalog ? (
        <div className="min-h-0 flex-1">
          {providersError ? <p className="border-b border-[var(--border-1)] px-4 py-2 text-xs text-[var(--warning-fg)]" role="status">{providersError} Provider state may be stale. Retry refresh before relying on the last displayed state.</p> : null}
          {toolDirectoryError ? <p className="border-b border-[var(--border-1)] px-4 py-2 text-xs text-[var(--warning-fg)]" role="status">{toolDirectoryError} MCP schemas are withheld from the dashboard directory.</p> : null}
          <CapabilityCatalog items={catalogItems} invocations={invocations} invocationHistoryError={invocationHistoryError} onConfigure={(item) => onNavigate?.(item.kind === "skill" ? "skills" : item.kind === "mcp" ? "providers" : "settings")} onReconnect={(item) => onNavigate?.(item.kind === "mcp" ? "providers" : "settings")} onConnectMcp={() => onNavigate?.("agents")} onViewToolHistory={() => onNavigate?.("approvals")} />
        </div>
      ) : showSetupDetails ? (
        <div className="flex-1 overflow-y-auto p-4 lg:p-8">
        <div className="max-w-6xl mx-auto flex flex-col gap-6">
          {failed ? <LoadErrorState message={failed.message} onRetry={reloadAll} /> : null}

          <McpCoworkerPanel onOpenAgents={() => onNavigate?.("agents")} />

          <label className="flex flex-col gap-1">
            <span className="text-[12px] font-mono font-semibold text-[var(--muted-foreground-2)]">
              Search integrations
            </span>
            <input
              type="search"
              value={setupSearch}
              onChange={(event) => setSetupSearch(event.target.value)}
              placeholder="Filter by name (GitHub, Slack, …)"
              className="w-full max-w-md rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-3 py-2 text-xs text-[var(--fg)]"
              aria-label="Search integrations"
            />
          </label>

          <ReasonNetworkSetup />

          <IntegrationGroup
            title="Apps"
            hint="OAuth apps your agents work with. AI-agent providers live in Agents & MCP."
          >
            {rowVisible("GitHub") ? (
            <IntegrationRow
              name="GitHub"
              status={githubChip(status?.github, loading)}
              action={
                status && !(status.github.publish && status.github.webhookSecret)
                  ? {
                      label: "Connect ↗",
                      href: "https://github.com/settings/tokens/new?scopes=repo,workflow&description=shiba",
                    }
                  : undefined
              }
            >
              <p>Open pull requests and react to repo events. PAT or GitHub App installation tokens (multi-repo).</p>
              {status?.github.publish ? (
                <div className="mt-2">
                  <ConnectionTestButton
                    endpoint="/api/integrations/github/test"
                    name="GitHub"
                    className="min-h-11 rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-2.5 py-1 text-[12px] font-mono font-medium text-[var(--text-link)] disabled:opacity-50"
                  />
                </div>
              ) : null}
              {status && !(status.github.publish && status.github.webhookSecret) ? (
                <>
                <p className="mt-0.5 text-[12px]">
                  {status.github.publish
                    ? "Publishing access is saved. Add webhook verification so repository events can trigger automations."
                    : "Connect GitHub in your deployment settings, then add webhook verification for repository events."}
                  {status.github.app ? " GitHub App access detected." : null}
                </p>
                <details className="mt-1 text-[12px] text-[var(--muted-foreground-2)]">
                  <summary className="cursor-pointer font-medium text-[var(--text-link)]">Technical details for operators</summary>
                  <code className="mt-1 block font-mono">GITHUB_TOKEN or GitHub App credentials; GITHUB_WEBHOOK_SECRET</code>
                </details>
                </>
              ) : null}
            </IntegrationRow>
            ) : null}
            {rowVisible("Linear") ? (
            <IntegrationRow
              name="Linear"
              status={linearChip(status?.linear, loading)}
              action={{
                label: "Agent docs ↗",
                href: "/docs/linear-agent-session/",
              }}
              data-testid="integration-linear"
            >
              <p>Agent sessions: delegate an issue to Shiba and stream progress back via agent activities.</p>
              <>
              <p className="mt-0.5 text-[12px]">
                Needs a Linear webhook, an API token, and a default repository. Live workspace access is not verified here.
              </p>
              <details className="mt-1 text-[12px] text-[var(--muted-foreground-2)]">
                <summary className="cursor-pointer font-medium text-[var(--text-link)]">Technical details for operators</summary>
                <code className="mt-1 block font-mono">LINEAR_WEBHOOK_SECRET / LINEAR_DEFAULT_REPO_URL</code>
              </details>
              </>
            </IntegrationRow>
            ) : null}
          </IntegrationGroup>

          <IntegrationGroup
            title="Chat & approval channels"
            hint="Chat apps where you can queue tasks and approve runs."
          >
            {rowVisible("Slack") ? (
            <IntegrationRow
              name="Slack"
              status={slackChip(status?.slack, loading)}
              action={
                status && !(status.slack.signingSecret && status.slack.botToken)
                  ? { label: "Open Slack apps ↗", href: "https://api.slack.com/apps" }
                  : undefined
              }
            >
              <p>Approve runs and talk to your employees from Slack.</p>
              <p className="mt-0.5 text-[12px]">
                Requires credentials from a real Slack app. Present credential values do not prove live Slack access or delivery.
              </p>
              {status && !(status.slack.signingSecret && status.slack.botToken) ? (
                <p className="mt-0.5 text-[12px]">
                  {status.slack.signingSecret || status.slack.botToken
                    ? "Setup is partially complete — finish it in your deployment settings."
                    : "Not set up yet — connect a Slack app in your deployment settings."}
                </p>
              ) : null}
            </IntegrationRow>
            ) : null}
            {rowVisible("Telegram") ? (
            <IntegrationRow
              name="Telegram"
              status={<ToneChip tone="neutral" label="Available via deployment" />}
              action={{ label: "Open BotFather ↗", href: "https://t.me/BotFather" }}
            >
              <p>Send tasks and approvals through a Telegram bot.</p>
              <p className="mt-0.5 text-[12px]">
                Set up by your deployment operator — the dashboard can&apos;t verify it.
              </p>
            </IntegrationRow>
            ) : null}
            {rowVisible("Discord") ? (
            <IntegrationRow
              name="Discord"
              status={<DiscordStatusChip connection={discord} />}
              action={{
                label: "Open Discord portal ↗",
                href: "https://discord.com/developers/applications",
              }}
            >
              <DiscordConnectionPanel connection={discord} />
            </IntegrationRow>
            ) : null}
            {rowVisible("Microsoft Teams") || rowVisible("Teams") ? (
            <IntegrationRow
              name="Microsoft Teams"
              status={teamsChip(status?.teams, loading)}
              action={{ label: "Teams setup guide ↗", href: "/docs/teams-setup/" }}
              data-testid="integration-teams"
            >
              <p>Queue repository tasks, approve them with Adaptive Cards, and receive the run result in the originating Teams conversation.</p>
              <p className="mt-0.5 text-[12px]">
                Requires deployment Teams settings, a native workspace owner enabling the connection, and app installation in Teams. Teams execution uses the deployment runtime and does not open pull requests from Teams approvals.
              </p>
            </IntegrationRow>
            ) : null}
          </IntegrationGroup>

          <IntegrationGroup title="Email" hint="Inbound triage, approval-gated outbound mail, and read-only Gmail.">
            {rowVisible("Gmail") || rowVisible("Email") ? <GmailConnection /> : null}
            {rowVisible("Mailbox") ? (
            <IntegrationRow
              name="Mailbox"
              status={
                mailboxList === undefined ? (
                  <ToneChip
                    tone="neutral"
                    label={mailboxes.state.kind === "error" ? "Status error" : mailboxes.state.kind === "loading" ? "Checking…" : "Not set up"}
                  />
                ) : mailboxList.length > 0 ? (
                  <ToneChip tone="pending" label={`${mailboxList.length} registered locally`} />
                ) : (
                  <ToneChip tone="neutral" label="Not set up" />
                )
              }
              action={
                onNavigate
                  ? { label: "Open Mailbox →", onClick: () => onNavigate("inbox") }
                  : undefined
              }
            >
              <p>Inbound mail triage and drafts; outbound sends wait for your approval.</p>
              <p className="mt-0.5 text-[12px]">
                A registered mailbox is local configuration only. Cloudflare Email Routing must deliver it to this Worker, and live delivery is not verified here.
              </p>
              {mailboxList && mailboxList.length > 0 ? (
                <p className="mt-0.5 font-mono text-[12px]">
                  {mailboxList
                    .slice(0, 4)
                    .map((mailbox) => mailbox.address)
                    .join(" · ")}
                  {mailboxList.length > 4 ? ` · +${mailboxList.length - 4} more` : ""}
                </p>
              ) : null}
            </IntegrationRow>
            ) : null}
          </IntegrationGroup>
        </div>
      </div>
      ) : (
        <>
          <div className="min-h-0 flex-1 overflow-y-auto p-4 lg:p-8">
            <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
              <IntegrationsSetupCard />
              {failed ? <LoadErrorState message={failed.message} onRetry={reloadAll} /> : null}
              <section aria-labelledby="connection-management-heading" className="flex flex-col gap-3 rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--panel)] px-4 py-3 md:flex-row md:items-center md:justify-between">
                <div className="min-w-0">
                  <h2 id="connection-management-heading" className="text-sm font-semibold text-[var(--fg)]">Connection management</h2>
                  <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-[var(--muted-foreground-2)]">
                    Connection status, account scope, and employee permissions are separate. Connecting an app does not grant any employee access.
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <button type="button" onClick={() => setShowSetupDetails(true)} className="min-h-11 rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-3 text-xs font-medium text-[var(--fg)] hover:bg-[var(--card-hover)]">Review app setup</button>
                  <button type="button" onClick={() => onNavigate?.("employee-tools")} className="min-h-11 rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-3 text-xs font-medium text-[var(--fg)] hover:bg-[var(--card-hover)]">Review employee permissions</button>
                </div>
              </section>
              <WorkspaceConnectorsPanel bindingInputs={bindingInputs} actorId={actorId} onManagePermissions={() => onNavigate?.("employee-tools")} onChooseWorkspace={onChooseWorkspace} onChanged={() => setCatalogRefresh((value) => value + 1)} />
              <ChannelMatrix connections={channelConnections} />
            </div>
          </div>
        </>
      )}
          </TabsPanel>
        </Tabs> : null}
      </div>
    </MainCard>
  );
}
