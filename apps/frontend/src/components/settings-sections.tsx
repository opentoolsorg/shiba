import { normalizeRepositoryInput, REPOSITORY_INPUT_ERROR } from "../repository-input";
/**
 * Settings section bodies mounted by SettingsPage.
 * Sections mount only the live data they need from /api/setup/status,
 * /api/agents, and /api/whoami, /api/auth/*) rather than duplicating
 * internals; sections with no real data source are omitted, not stubbed.
 */
import { type JSX, type ReactNode, useCallback, useEffect, useState } from "react";
import { version as dashboardVersion } from "../../package.json";
import { type RoleModelWire, type SetupStatus, useSetupStatus, useWhoami } from "../live-status";
import type { AppNavView } from "./AppNavRail";
import { LoadErrorState } from "./LoadErrorState";
import { SkeletonLines, StatusNotice } from "./surface";
import { ChatGptSubscriptionCard } from "./ChatGptSubscriptionCard";
import { PurposeRoutingCard, RolePinsCard } from "./ModelRoutingSection";
import { Card } from "./settings-ui";
import { SlackSetupCard } from "./SetupCards";
import { AccountSettings } from "./account/AccountSettings";
import { ApiKeysSettingsPanel } from "./settings/ApiKeys";
import { WebhooksSettingsPanel } from "./settings/Webhooks";
import { ToneChip } from "./ToneChip";
import { useTheme } from "./ThemeProvider";
import { useSavedRepos, saveRepo, removeRepo } from "../saved";
import { NotificationPrefsSection } from "./settings/NotificationPrefsSection";
import { SlackImportSection } from "./settings/SlackImportSection";
import { SlackSyncSection } from "./settings/SlackSyncSection";
import { TeamsSyncSection } from "./settings/TeamsSyncSection";
import { SlackInstallationsPanel } from "./SlackInstallationsPanel";
import { ProvidersView } from "./ProvidersView";
import { ConnectedApps } from "./settings/ConnectedApps";
import { WorkspaceFactsSettings } from "./settings/WorkspaceFacts";

export type SettingsSectionId =
  | "providers"
  | "account"
  | "api-keys"
  | "webhooks"
  | "appearance"
  | "connected-apps"
  | "repositories"
  | "automations"
  | "mailbox"
  | "models"
  | "sandbox"
  | "environments"
  | "deployment"
  | "notifications"
  | "slack"
  | "slack-import"
  | "workspace-facts";

/** Single source for section labels — the modal nav groups render from this. */
export const SETTINGS_SECTION_LABELS: Record<SettingsSectionId, { label: string; blurb: string }> =
  {
    providers: { label: "Providers", blurb: "Your AI accounts & default provider" },
    account: { label: "Account", blurb: "Identity, auth lane & sign out" },
    "api-keys": { label: "API keys", blurb: "Org-scoped /api/v1 bearer keys" },
    webhooks: { label: "Webhooks", blurb: "Signed outbound event deliveries" },
    appearance: { label: "Appearance", blurb: "Theme" },
    "connected-apps": { label: "Connected apps", blurb: "External MCP clients authorized for /mcp" },
    repositories: { label: "Repositories", blurb: "Saved GitHub targets" },
    automations: { label: "Automations", blurb: "Kill switch & TypeSafe key" },
    mailbox: { label: "Mailbox", blurb: "Agent mailbox & email sending" },
    models: { label: "Models", blurb: "Per-role agent routing" },
    sandbox: { label: "Sandbox", blurb: "Org sandbox provider & capabilities" },
    environments: {
      label: "Environments",
      blurb: "Deployment configuration the Worker proves",
    },
    deployment: { label: "Deployment", blurb: "Serving host, experimental flags & kill switches" },
    notifications: { label: "Notifications", blurb: "Mentions and Needs you inbox" },
    slack: { label: "Slack", blurb: "Slack app setup and deployment requirements" },
    "slack-import": { label: "Chat sync & import", blurb: "Synchronize Slack/Teams channels or copy Slack history into a room" },
    "workspace-facts": { label: "Workspace facts", blurb: "Shared Slack notes (deployment admin)" },
  };

function SectionShell({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <section className="flex flex-col gap-4">
      <div>
        <h3 className="text-sm font-semibold text-[var(--fg)]">{title}</h3>
        <p className="mt-0.5 text-xs text-[var(--muted-foreground-2)]">{description}</p>
      </div>
      {children}
    </section>
  );
}

/** Deep-link out of settings into a first-class app view. */
function ViewLink({
  view,
  label,
  onNavigate,
}: {
  view: AppNavView;
  label: string;
  onNavigate?: (view: AppNavView) => void;
}): JSX.Element | null {
  if (!onNavigate) return null;
  return (
    <button
      type="button"
      onClick={() => onNavigate(view)}
      className="self-start text-xs font-semibold text-[var(--text-link)] transition-colors hover:text-[var(--text-link)]"
    >
      {label} →
    </button>
  );
}

/** Jump to another settings section. */
function SectionLink({ label, onClick }: { label: string; onClick: () => void }): JSX.Element {
  return (
    <button type="button" onClick={onClick} className="min-h-11 self-start text-xs font-semibold text-[var(--text-link)]">
      {label} →
    </button>
  );
}

function LinkRow({ children }: { children: ReactNode }): JSX.Element {
  return <div className="flex flex-wrap items-center gap-x-4 gap-y-1">{children}</div>;
}

/** A titled card of read-only rows with an optional footer. */
function GroupCard({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }): JSX.Element {
  return (
    <Card>
      <h4 className="border-b border-[var(--border-1)] px-4 py-2.5 font-mono text-[11px] font-semibold text-[var(--muted-foreground-2)]">
        {title}
      </h4>
      {children}
      {footer ? <div className="px-4 py-2 text-xs text-[var(--muted-foreground-2)]">{footer}</div> : null}
    </Card>
  );
}

/** One row of the environments checklist: a label, a proven boolean, and a detail line. */
function ChecklistRow({
  label,
  ok,
  detail,
  statusLabel,
}: {
  label: string;
  /** true = present, false = absent, null = local state could not be read. */
  ok: boolean | null;
  detail: string;
  statusLabel?: string;
}): JSX.Element {
  const status = statusLabel ?? (ok === true ? "Set up" : ok === null ? "Unknown" : "Not set up");
  return (
    <div className="flex items-start gap-2.5 border-b border-[var(--border-1)] px-4 py-2.5 last:border-b-0">
      <span
        aria-hidden="true"
        className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-[var(--radius-button)] border text-[11px] font-bold ${
          ok === true
            ? "border-[color-mix(in_oklch,var(--success)_40%,transparent)] bg-[color-mix(in_oklch,var(--success)_12%,transparent)] text-[var(--success-fg)]"
            : ok === false
              ? "border-[color-mix(in_oklch,var(--warning)_45%,transparent)] bg-[var(--warning-subtle)] text-[var(--warning-fg)]"
              : "border-[var(--border-2)] bg-[var(--secondary)] text-[var(--muted-foreground-2)]"
        }`}
      >
        {ok === true ? "✓" : ok === null ? "?" : "·"}
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-xs font-medium text-[var(--fg)]">{label}</div>
        <div className="mt-0.5 text-[11px] leading-relaxed text-[var(--muted-foreground-2)]">{detail}</div>
      </div>
      <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${ok === true ? "border-[color-mix(in_oklch,var(--success)_30%,transparent)] text-[var(--success-fg)]" : ok === false ? "border-[color-mix(in_oklch,var(--warning)_45%,transparent)] text-[var(--warning-fg)]" : "border-[var(--border-1)] text-[var(--muted-foreground-2)]"}`}>
        {status}
      </span>
    </div>
  );
}

function TechnicalDetails({ items }: { items: readonly (readonly [string, string])[] }): JSX.Element {
  return (
    <details className="border-t border-[var(--border-1)] px-4 py-2.5 text-xs text-[var(--muted-foreground-2)]">
      <summary className="flex min-h-11 cursor-pointer items-center font-medium text-[var(--text-link)]">
        Technical details for operators
      </summary>
      <dl className="grid gap-2 border-l-2 border-[var(--border-1)] py-1 pl-3">
        {items.map(([label, value]) => (
          <div key={label}>
            <dt className="text-[11px] font-medium text-[var(--fg)]">{label}</dt>
            <dd><code className="font-mono text-[11px] text-[var(--muted-foreground-1)]">{value}</code></dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

interface EmailDeliveryWire {
  suppressions: { to: string; reason: string; lastError: string | null; updatedAt: number }[];
  recent: {
    outboxId: string;
    to: string;
    kind: string;
    status: string;
    attempts: number;
    lastError: string | null;
    updatedAt: number;
  }[];
}

/** Operator-only summary from GET /api/email/delivery-status (no message bodies). */
function EmailDeliveryStatusPanel(): JSX.Element | null {
  const [health, setHealth] = useState<{ suppressions: number; failed: number } | null>(null);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/email/delivery-status", { credentials: "include" });
        if (response.status === 403) {
          if (!cancelled) setHidden(true);
          return;
        }
        if (!response.ok) return;
        const body = (await response.json()) as EmailDeliveryWire;
        if (!cancelled) {
          setHealth({
            suppressions: body.suppressions.length,
            failed: body.recent.filter((row) => row.status === "failed" || row.status === "dead").length,
          });
        }
      } catch {
        /* non-operator or transient — omit panel */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  if (hidden) return null;
  if (!health) {
    return (
      <div className="px-4 py-3 text-xs text-[var(--muted-foreground-2)]" role="status">
        Reading email delivery status…
      </div>
    );
  }
  const healthy = health.suppressions === 0 && health.failed === 0;
  return (
    <ChecklistRow
      label="Delivery health"
      ok={healthy}
      detail={`${health.suppressions} suppressed address(es); ${health.failed} recent failed or dead message(s).`}
    />
  );
}

const ROLE_SOURCE_LABEL: Record<RoleModelWire["source"], string> = {
  dashboard: "Dashboard pin",
  "role-map": "Deployment map",
  "role-env": "Deployment pin",
  "connection-default": "Single connection",
  default: "Deployment default",
};

/**
 * One role row of the Models section. Values are deployment-resolved and
 * displayed as text so read-only state does not look editable.
 */
function RoleModelRow({ row }: { row: RoleModelWire }): JSX.Element {
  const roleVar = `ROLE_MODEL__${row.role.toUpperCase()}`;
  return (
    <div className="border-b border-[var(--border-1)] px-4 py-3 last:border-b-0">
      <div className="flex items-center justify-between gap-3">
        <div className="text-[13px] font-semibold text-[var(--fg)]">{row.role}</div>
        <ToneChip
          tone={row.error ? "danger" : row.source === "default" ? "neutral" : "navy"}
          label={
            row.error
              ? "Pin error"
              : row.source === "role-env"
                ? "Deployment pin"
                : ROLE_SOURCE_LABEL[row.source]
          }
        />
      </div>
      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="border border-[var(--border-1)] bg-[var(--panel)] px-2.5 py-1.5">
          <div className="text-[11px] text-[var(--muted-foreground-2)]">Harness</div>
          <div className="font-mono text-xs text-[var(--fg)]">{row.harness || "Not resolved"}</div>
        </div>
        <div className="border border-[var(--border-1)] bg-[var(--panel)] px-2.5 py-1.5">
          <div className="text-[11px] text-[var(--muted-foreground-2)]">Model</div>
          <div className="break-all font-mono text-xs text-[var(--fg)]">{row.model || "Default"}</div>
        </div>
      </div>
      {row.error ? <div className="mt-1.5 text-[11px] text-[var(--destructive)]">{row.error}</div> : null}
      <details className="mt-1.5 text-[11px] text-[var(--muted-foreground-2)]">
        <summary className="cursor-pointer font-medium text-[var(--text-link)]">Technical details for operators</summary>
        <code className="mt-1 block font-mono text-[11px] text-[var(--muted-foreground-1)]">
          ROLE_MODEL_MAP["{row.role}"] or {roleVar}
        </code>
      </details>
    </div>
  );
}

function ModelsSection({ status }: { status: SetupStatus | undefined }): JSX.Element {
  if (!status) {
    return (
      <Card>
        <div role="status" className="px-4 py-6 text-center text-xs text-[var(--muted-foreground-2)]">
          Reading /api/setup/status…
        </div>
      </Card>
    );
  }
  const rows = status.models.roles ?? [];
  return (
    <>
      <RolePinsCard />
      <Card>
        <div className="border-b border-[var(--border-1)] px-4 py-2.5 text-[11px] font-mono font-semibold text-[var(--muted-foreground-2)]">
          Deploy-time pins (wrangler vars — overridden by dashboard pins above)
        </div>
        {rows.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-[var(--muted-foreground-2)]">
            This deployment doesn't report per-role routing — update the backend.
          </div>
        ) : (
          rows.map((row) => <RoleModelRow key={row.role} row={row} />)
        )}
      </Card>
      <ChatGptSubscriptionCard />
      <PurposeRoutingCard />
    </>
  );
}

/** Shown only while an admin has the hosted-provider kill switch on. */
function HostedModelsStoppedNotice(): JSX.Element | null {
  const setup = useSetupStatus();
  if (setup.state.kind !== "data" || !setup.state.data.gateway?.hostedAccessStopped) return null;
  return (
    <div role="status" className="border border-[color-mix(in_oklch,var(--warning)_30%,transparent)] bg-[var(--warning-subtle)] px-4 py-3">
      <div className="text-sm font-medium text-[var(--warning-fg)]">Hosted models are paused</div>
      <p className="mt-1 text-xs leading-relaxed text-[var(--fg)]">
        An admin turned on the emergency stop, so tasks that use this deployment&apos;s AI Gateway won&apos;t start. Connect your own provider
        or plan below to keep working.
      </p>
    </div>
  );
}

const SLACK_TECHNICAL_DETAILS = [
  ["Slack signing secret", "SLACK_SIGNING_SECRET"],
  ["Slack bot token", "SLACK_BOT_TOKEN"],
  ["Slack approvers", "SLACK_APPROVERS"],
  ["Slack channel repository map", "SLACK_CHANNEL_REPOS"],
] as const;

function SlackReadinessRows({ status }: { status: SetupStatus }): JSX.Element {
  const credentialCount = Number(status.slack.signingSecret) + Number(status.slack.botToken);
  const credentialsReady = credentialCount === 2;
  return (
    <>
      <ChecklistRow
        label="Slack app credentials"
        ok={credentialsReady}
        statusLabel={credentialsReady ? "Connected" : credentialCount === 1 ? "Needs attention" : "Not connected"}
        detail={credentialsReady
          ? "Slack app credentials are saved. Live Slack access is not verified on this page."
          : credentialCount === 1
            ? "One Slack app credential is missing. Finish setup in your deployment secret store."
            : "Slack is not connected yet. Add the credentials from your Slack app."}
      />
      <ChecklistRow
        label="Approval access"
        ok={status.slack.approvers > 0}
        statusLabel={status.slack.approvers > 0 ? "Connected" : "Needs attention"}
        detail={status.slack.approvers > 0
          ? `${status.slack.approvers} configured approver${status.slack.approvers === 1 ? "" : "s"} can review requests from Slack.`
          : "Nobody can approve requests from Slack yet."}
      />
      <ChecklistRow
        label="Repository routing"
        ok={status.slack.channelRepos}
        statusLabel={status.slack.channelRepos ? "Connected" : "Not connected"}
        detail={status.slack.channelRepos
          ? "Bare Slack mentions know which repository to use."
          : "Optional. Bare Slack mentions do not have a default repository yet."}
      />
    </>
  );
}

function GatewayTokenRows({ status }: { status: SetupStatus }): JSX.Element {
  return (
    <>
      <ChecklistRow
        label="Model gateway credential"
        ok={status.gateway.token}
        detail={status.gateway.token
          ? "This deployment has a credential for approved model traffic."
          : "This deployment does not have a model gateway credential."}
      />
      <ChecklistRow
        label="Hosted model access"
        ok={!status.gateway.hostedAccessStopped}
        statusLabel={status.gateway.hostedAccessStopped ? "Needs attention" : "On"}
        detail={status.gateway.hostedAccessStopped
          ? "Gateway-funded runs are paused. Workers AI features still run."
          : "Gateway-funded model access is available."}
      />
    </>
  );
}

function GatewayAccessRows({ status }: { status: SetupStatus }): JSX.Element {
  return (
    <>
      <ChecklistRow
        label="Model gateway"
        ok={status.gateway.reachable === "yes"}
        statusLabel={status.gateway.reachable === "yes" ? "Connected" : status.gateway.reachable === "unknown" ? "Unknown" : "Needs attention"}
        detail={status.gateway.reachable === "yes"
          ? "The model gateway responded to the deployment's check."
          : status.gateway.reachable === "unknown"
            ? "The deployment has not verified the model gateway yet."
            : "The model gateway did not respond to the deployment's check."}
      />
      <ChecklistRow
        label="Sign-in protection"
        ok={status.access.required}
        statusLabel={status.access.required ? "On" : "Off"}
        detail={status.access.required
          ? "People must sign in before using this dashboard."
          : "This deployment is not requiring its hosted sign-in check on every path."}
      />
    </>
  );
}

const GATEWAY_TECHNICAL_DETAILS = [
  ["Model gateway credential variable", "AI_GATEWAY_TOKEN"],
  ["Hosted model access switch", "SHIBA_HOSTED_PROVIDER_KILL_SWITCH"],
  ["Sign-in protection variables", "REQUIRE_ACCESS / ACCESS_AUD"],
] as const;

function AutomationsRows({ status }: { status: SetupStatus }): JSX.Element {
  return (
    <>
      <ChecklistRow
        label="Automations enabled"
        ok={status.automations.enabled}
        statusLabel={status.automations.enabled ? "On" : "Off"}
        detail={status.automations.enabled
          ? "Automations can run when their conditions are met."
          : "The automation emergency stop is on, so no automation fires."}
      />
      <ChecklistRow
        label="TypeSafe judgments"
        ok={status.automations.typeSafe}
        detail={status.automations.typeSafe
          ? "TypeSafe judgments are available to automations."
          : "TypeSafe judgments are not set up for automations."}
      />
    </>
  );
}

const AUTOMATION_TECHNICAL_DETAILS = [
  ["Automations switch variable", "AUTOMATIONS_ENABLED"],
  ["TypeSafe credential variable", "TYPESAFE_API_KEY"],
] as const;

function MailboxRows({ status }: { status: SetupStatus }): JSX.Element {
  const emailChannel = status.channels?.email;
  const registeredDetail = emailChannel === undefined
    ? "This deployment does not report mailbox registration state."
    : emailChannel.registeredMailboxes === null
      ? "Mailbox registration could not be read, so registration is unknown."
      : `${emailChannel.registeredMailboxes} mailbox${emailChannel.registeredMailboxes === 1 ? "" : "es"} registered locally; incoming task mail must be routed to one of them.`;
  return (
    <>
      <ChecklistRow
        label="Custom mailbox address"
        ok={status.mailbox.addressOverride}
        detail={status.mailbox.addressOverride ? "A custom mailbox address is in use." : "The built-in mailbox address is in use."}
      />
      <ChecklistRow
        label="Outbound email binding"
        ok={status.mailbox.sendEnabled}
        detail={status.mailbox.sendEnabled ? "Approved email can be sent from this deployment." : "Approved email cannot be sent until outbound mail is connected."}
      />
      <ChecklistRow
        label="Auth verification sender"
        ok={status.transactionalEmail.senderConfigured}
        detail={status.transactionalEmail.senderConfigured ? "Verification, reset, and invitation mail has a sender." : "Verification, reset, and invitation mail does not have a sender yet."}
      />
      <ChecklistRow
        label="Transactional email queue"
        ok={status.transactionalEmail.queueBound}
        detail={status.transactionalEmail.queueBound ? "Transactional email is queued for durable delivery and retries." : "Transactional email is not queued for durable delivery yet."}
      />
      <ChecklistRow
        label="Email task intake settings"
        ok={emailChannel ? emailChannel.intakeConfigured : null}
        detail={emailChannel?.intakeConfigured ? "Task intake mail is configured locally. Live delivery is not proven here." : "Task intake mail is not fully configured locally."}
      />
      <ChecklistRow
        label="Registered task mailbox"
        ok={emailChannel ? (emailChannel.registeredMailboxes === null ? null : emailChannel.registeredTaskMailbox) : null}
        detail={registeredDetail}
      />
      <div className="border-t border-[var(--border-1)] px-4 py-2.5 text-[11px] leading-relaxed text-[var(--muted-foreground-2)]">
        Cloudflare Email Routing is external to this status. Local mailbox registration and bindings do not prove inbound or outbound live delivery.
      </div>
    </>
  );
}

const MAILBOX_TECHNICAL_DETAILS = [
  ["Custom mailbox address variable", "AGENT_MAILBOX"],
  ["Outbound email binding name", "SEND_EMAIL"],
  ["Auth verification sender variable", "BETTER_AUTH_VERIFICATION_FROM"],
  ["Transactional email queue binding", "EMAIL_QUEUE"],
  ["Email task intake variables", "EMAIL_TASK_SENDERS / EMAIL_TASK_EMPLOYEES"],
  ["Registered task mailbox variable", "REGISTERED_TASK_MAILBOX"],
] as const;

function EnvironmentsSection({
  status,
  onNavigate,
}: {
  status: SetupStatus | undefined;
  onNavigate?: (view: AppNavView) => void;
}): JSX.Element {
  if (!status) {
    return (
      <Card>
        <div role="status" className="px-4 py-6 text-center text-xs text-[var(--muted-foreground-2)]">
          Reading /api/setup/status…
        </div>
      </Card>
    );
  }
  return (
    <>
      {!status.slack.botToken || !status.slack.signingSecret ? <SlackSetupCard /> : null}
      <GroupCard title="Gateway and access">
        <GatewayTokenRows status={status} />
        <GatewayAccessRows status={status} />
        <TechnicalDetails items={GATEWAY_TECHNICAL_DETAILS} />
      </GroupCard>
      <GroupCard title="Slack connection">
        <SlackReadinessRows status={status} />
        <TechnicalDetails items={SLACK_TECHNICAL_DETAILS} />
      </GroupCard>
      <GroupCard title="Automations" footer={onNavigate ? <ViewLink view="automations" label="Open automations" onNavigate={onNavigate} /> : undefined}>
        <AutomationsRows status={status} />
        <TechnicalDetails items={AUTOMATION_TECHNICAL_DETAILS} />
      </GroupCard>
      <GroupCard title="Mailbox" footer={onNavigate ? <ViewLink view="inbox" label="Open mailbox" onNavigate={onNavigate} /> : undefined}>
        <MailboxRows status={status} />
        <TechnicalDetails items={MAILBOX_TECHNICAL_DETAILS} />
      </GroupCard>
      <p className="text-xs text-[var(--muted-foreground-2)]">
        Read-only status surface. Secrets and bindings are managed in the deployment, never in this dashboard.
      </p>
    </>
  );
}

function SlackSection({
  status,
  onNavigate,
  onSelectSection,
}: {
  status: SetupStatus;
  onNavigate?: (view: AppNavView) => void;
  onSelectSection?: (section: string) => void;
}): JSX.Element {
  return (
    <>
      {!status.slack.botToken || !status.slack.signingSecret ? (
        <SlackSetupCard />
      ) : (
        <p role="status">Slack app credentials are saved, but live Slack access is not verified here. <a href="/docs/slack-setup/" className="underline">Check the Slack connection</a>.</p>
      )}
      <GroupCard title="Slack connection">
        <SlackReadinessRows status={status} />
        <GatewayAccessRows status={status} />
        <TechnicalDetails items={[...SLACK_TECHNICAL_DETAILS, ...GATEWAY_TECHNICAL_DETAILS]} />
      </GroupCard>
      <div role="note" className="border border-[color-mix(in_oklch,var(--warning)_30%,transparent)] bg-[var(--warning-subtle)] px-4 py-3 text-xs leading-relaxed text-[var(--fg)]">
        Only configured Slack approvers may approve a request. An empty approver list means nobody can approve from Slack.
      </div>
      <LinkRow>
        <ViewLink view="custom-agents" label="Manage employees" onNavigate={onNavigate} />
        <ViewLink view="collaboration" label="Open rooms" onNavigate={onNavigate} />
        <ViewLink view="approvals" label="Review approvals" onNavigate={onNavigate} />
        <ViewLink view="inbox" label="Open Mailbox" onNavigate={onNavigate} />
        <ViewLink view="integrations" label="Review Slack installations in Integrations" onNavigate={onNavigate} />
        {onSelectSection ? <SectionLink label="Import a Slack channel" onClick={() => onSelectSection("slack-import")} /> : null}
      </LinkRow>
    </>
  );
}

/** Deployment options: this page documents them but cannot read or change Worker vars. */
type FlagLink = { view: AppNavView; label: string };

const EXPERIMENTAL_FLAGS: { title: string; summary: string; setup: string; flag: string; related: string; link: FlagLink }[] = [
  {
    title: "Use a connected computer",
    summary: "Allows approved tasks to run on a paired local computer.",
    setup: "A deployment admin enables this and configures the computer connection token.",
    flag: "SHIBA_LOCAL_RUNTIME=1",
    related: "LOCAL_ADAPTER_TOKEN secret — unset = the surface refuses every request",
    link: { view: "remote", label: "Open Remote Access" },
  },
];

const KILL_SWITCHES: { title: string; summary: string; flag: string; effect: string; link?: FlagLink }[] = [
  {
    title: "Hosted models",
    summary: "Emergency stop for AI Gateway traffic, gateway-backed tasks and team model turns.",
    flag: "SHIBA_HOSTED_PROVIDER_KILL_SWITCH",
    effect: 'Set to "1" to stop those at once. Personal provider keys, ChatGPT or Claude plans, and paired computers keep working. It does not stop Workers AI features: chat replies, note chat, summaries, image generation, voice transcription and search indexing still run.',
  },
  {
    title: "Memory summaries",
    summary: "Controls whether Shiba saves a short summary after a task finishes.",
    flag: "MEMORY_ENABLED",
    effect: 'Set to "false", "0", or "off" to turn off automatic summaries. Tasks still run.',
    link: { view: "memory", label: "Open memory" },
  },
];

const AUTH_LANE_LABEL: Record<string, string> = {
  "better-auth": "Built-in dashboard login",
  access: "Cloudflare Access",
  none: "Open (no auth)",
};

/** Account — the identity the Worker proves via /api/whoami plus sign-out. */
function AccountSection({ onSignOut }: { onSignOut?: () => Promise<void> }): JSX.Element {
  const whoami = useWhoami();
  const identity = whoami.state.kind === "data" ? whoami.state.data : undefined;
  if (whoami.state.kind === "error") {
    return (
      <Card>
        <div className="px-4 py-5">
          <LoadErrorState message={whoami.state.message} onRetry={whoami.reload} />
        </div>
      </Card>
    );
  }
  if (!identity) {
    return (
      <Card>
        <div className="px-4 py-6 text-center text-xs text-[var(--muted-foreground-2)]">Reading /api/whoami…</div>
      </Card>
    );
  }
  return (
    <>
      <Card>
        <div className="flex items-center gap-3 px-4 py-3.5">
          <span
            aria-hidden="true"
            className="flex size-10 shrink-0 items-center justify-center rounded-[var(--radius-button)] border border-[color-mix(in_oklch,var(--accent-border)_40%,transparent)] bg-[var(--primary-soft)] text-sm font-bold uppercase text-[var(--text-link)]"
          >
            {identity.agent.slice(0, 2)}
          </span>
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold text-[var(--fg)]">{identity.agent}</div>
            <div className="font-mono text-[11px] text-[var(--muted-foreground-2)]">
              {AUTH_LANE_LABEL[identity.auth ?? ""] ?? identity.auth ?? "Unknown lane"}
            </div>
          </div>
        </div>
      </Card>
      <AccountSettings identity={identity} onSignOut={onSignOut} />
    </>
  );
}

const THEME_OPTIONS: {
  id: "dark" | "light" | "system";
  label: string;
  hint: string;
  glyph: string;
}[] = [
  { id: "dark", label: "Dark", hint: "Paper-on-ink, low glare", glyph: "◐" },
  { id: "light", label: "Light", hint: "Bright paper surface", glyph: "☀" },
  { id: "system", label: "System", hint: "Follows OS appearance", glyph: "⌘" },
];

/** Appearance — the real next-themes picker the nav rail toggle shares. */
function AppearanceSection(): JSX.Element {
  const { theme, resolvedTheme, setTheme } = useTheme();
  return (
    <Card>
      <div
        role="radiogroup"
        aria-label="Theme"
        className="grid grid-cols-1 gap-2 px-4 py-4 lg:grid-cols-3"
      >
        {THEME_OPTIONS.map((option) => {
          const active = (theme ?? "system") === option.id;
          return (
            <label
              key={option.id}
              data-active={active || undefined}
              className={
                "flex cursor-pointer flex-col items-start gap-1 rounded-[var(--radius-button)] border px-3 py-3 text-left transition-colors focus-within:outline focus-within:outline-2 focus-within:outline-[var(--ring)] " +
                (active
                  ? "border-[color-mix(in_oklch,var(--accent-border)_50%,transparent)] bg-[var(--primary-soft)] shadow-[var(--sh-card)]"
                  : "border-[var(--border-1)] bg-[var(--bg)] hover:border-[var(--border-2)] hover:bg-[var(--panel)]")
              }
            >
              <input
                type="radio"
                name="dashboard-theme"
                value={option.id}
                checked={active}
                onChange={() => setTheme(option.id)}
                className="sr-only"
              />
              <span className="flex w-full items-center justify-between">
                <span aria-hidden="true" className="text-base text-[var(--fg)]">
                  {option.glyph}
                </span>
                {active ? (
                  <span aria-hidden="true" className="text-xs font-bold text-[var(--text-link)]">
                    ✓
                  </span>
                ) : null}
              </span>
              <span className="text-xs font-semibold text-[var(--fg)]">{option.label}</span>
              <span className="text-[11px] leading-snug text-[var(--muted-foreground-2)]">{option.hint}</span>
            </label>
          );
        })}
      </div>
      <div className="border-t border-[var(--border-1)] px-4 py-2.5 font-mono text-[11px] text-[var(--muted-foreground-2)]">
        Active: {theme ?? "system"}
        {theme === "system" && resolvedTheme ? ` (resolved: ${resolvedTheme})` : ""} — keyboard:
        press D anywhere
      </div>
    </Card>
  );
}

interface SandboxProviderRow {
  id: string;
  label: string;
  configured: boolean;
  matrix: {
    exec: boolean;
    files: boolean;
    portsPreview: boolean;
    snapshots: boolean;
    volumes: boolean;
    edgeEgress: boolean;
  };
  detail?: string;
}

function SandboxOrgSettingsSection({
  onNavigate,
}: {
  onNavigate?: (view: AppNavView) => void;
}): JSX.Element {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [providerId, setProviderId] = useState("");
  const [effectiveSource, setEffectiveSource] = useState("");
  const [providers, setProviders] = useState<SandboxProviderRow[]>([]);
  const [computesdkBackend, setComputesdkBackend] = useState("");
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const reload = useCallback(() => {
    setLoading(true);
    setError(null);
    fetch("/api/org/sandbox")
      .then(async (r) => {
        if (!r.ok) throw new Error(`Sandbox settings unavailable (${r.status}).`);
        return (await r.json()) as {
          settings?: { providerId?: string; computesdkBackend?: string } | null;
          effective?: { source?: string; providerId?: string };
          providers?: SandboxProviderRow[];
        };
      })
      .then((body) => {
        const saved = body.settings?.providerId ?? body.effective?.providerId ?? "cloudflare";
        setProviderId(saved);
        setComputesdkBackend(body.settings?.computesdkBackend ?? "");
        setEffectiveSource(body.effective?.source ?? "");
        setProviders(body.providers ?? []);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "Could not load sandbox settings.");
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const save = async () => {
    setSaving(true);
    setNotice(null);
    try {
      const response = await fetch("/api/org/sandbox", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          providerId,
          ...(providerId === "computesdk" && computesdkBackend.trim()
            ? { computesdkBackend: computesdkBackend.trim() }
            : {}),
        }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setNotice({ tone: "err", text: body.error ?? `Save failed (${response.status}).` });
      } else {
        setNotice({ tone: "ok", text: "Sandbox provider saved for this org." });
        reload();
      }
    } catch {
      setNotice({ tone: "err", text: "Save failed: backend unreachable." });
    } finally {
      setSaving(false);
    }
  };

  const matrixKeys = [
    ["exec", "Exec"],
    ["files", "Files"],
    ["portsPreview", "Ports"],
    ["snapshots", "Snapshots"],
    ["volumes", "Volumes"],
    ["edgeEgress", "Egress"],
  ] as const;

  return (
    <SectionShell
      title="Sandbox provider"
      description="Org-default sandbox backend. Capability matrix is computed from each registered provider — including ComputeSDK and custom adapters."
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--panel)] px-3 py-2 text-xs">
        <span className="font-semibold text-[var(--fg)]">Selection order</span>
        <span className="font-mono text-[var(--muted-foreground-1)]">Task → Agent → Organization → Deployment</span>
      </div>
      {loading ? (
        <div role="status" aria-busy="true" aria-label="Loading sandbox settings">
          <SkeletonLines rows={4} />
        </div>
      ) : error ? (
        <LoadErrorState message={error} onRetry={reload} />
      ) : (
        <>
          {effectiveSource ? (
            <p className="text-[11px] font-mono text-[var(--muted-foreground-2)]">
              Effective selection source: {effectiveSource}
            </p>
          ) : null}
          <Card>
            <div className="px-4 py-3 flex flex-col gap-2 border-b border-[var(--border-1)]">
              <label className="text-xs text-[var(--muted-foreground-1)]" htmlFor="org-sandbox-provider">
                Org provider
              </label>
              <select
                id="org-sandbox-provider"
                value={providerId}
                onChange={(e) => setProviderId(e.target.value)}
                className="bg-[var(--input)] border border-[var(--border-1)] rounded-[var(--radius-button)] text-xs px-2 py-1.5"
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                    {p.configured ? "" : " (misconfigured)"}
                  </option>
                ))}
              </select>
              {providerId === "computesdk" ? (
                <input
                  type="text"
                  value={computesdkBackend}
                  onChange={(e) => setComputesdkBackend(e.target.value)}
                  placeholder="ComputeSDK backend — e2b, modal, daytona…"
                  aria-label="ComputeSDK backend"
                  className="bg-[var(--input)] border border-[var(--border-1)] rounded-[var(--radius-button)] text-xs px-2 py-1.5 font-mono"
                />
              ) : null}
              <button
                type="button"
                disabled={saving}
                onClick={() => void save()}
                className="self-start text-[11px] font-semibold text-[var(--text-link)] border border-[color-mix(in_oklch,var(--accent-border)_30%,transparent)] px-2.5 py-1 rounded-[var(--radius-button)]"
              >
                {saving ? "Saving…" : "Save org default"}
              </button>
              {notice ? <StatusNotice tone={notice.tone}>{notice.text}</StatusNotice> : null}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[11px] font-mono">
                <thead className="bg-[var(--bg)] text-[11px] uppercase text-[var(--muted-foreground-2)]">
                  <tr>
                    <th className="p-2">Provider</th>
                    {matrixKeys.map(([, label]) => (
                      <th key={label} className="p-2">{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-1)]">
                  {providers.map((row) => (
                    <tr key={row.id} className={row.id === providerId ? "bg-[color-mix(in_oklch,var(--primary-soft)_40%,transparent)]" : ""}>
                      <td className="p-2 font-semibold text-[var(--fg)]">{row.label}</td>
                      {matrixKeys.map(([key, label]) => (
                        <td key={key} className="p-2 text-center">
                          <span className="sr-only">{row.matrix[key] ? `${label} yes` : `${label} no`}</span>
                          <span aria-hidden="true">{row.matrix[key] ? "✓" : "·"}</span>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <ViewLink view="custom-agents" label="Manage employee-specific defaults" onNavigate={onNavigate} />
        </>
      )}
      <p role="note" className="text-xs leading-relaxed text-[var(--muted-foreground-2)]">
        A configured provider is not permission to execute. The exact task input must still pass the human approval gate before a sandbox starts.
      </p>
    </SectionShell>
  );
}

type LiveSettingsSection = "automations" | "mailbox" | "environments" | "slack";

function LiveSettingsSectionBody({
  section,
  onNavigate,
  onSelectSection,
}: {
  section: LiveSettingsSection;
  onNavigate?: (view: AppNavView) => void;
  onSelectSection?: (section: string) => void;
}): JSX.Element {
  const setup = useSetupStatus();
  const status = setup.state.kind === "data" ? setup.state.data : undefined;
  const content =
    setup.state.kind === "error" ? (
      <LoadErrorState message={setup.state.message} onRetry={setup.reload} />
    ) : status ? (
      section === "slack" ? (
        <SlackSection status={status} onNavigate={onNavigate} onSelectSection={onSelectSection} />
      ) : section === "automations" ? (
        <Card>
          <AutomationsRows status={status} />
        </Card>
      ) : section === "mailbox" ? (
        <Card>
          <MailboxRows status={status} />
          <EmailDeliveryStatusPanel />
        </Card>
      ) : (
        <EnvironmentsSection status={status} onNavigate={onNavigate} />
      )
    ) : (
      <Card>
        <div role="status" className="px-4 py-6 text-center text-xs text-[var(--muted-foreground-2)]">
          Reading /api/setup/status…
        </div>
      </Card>
    );

  if (section === "automations") {
    return (
      <SectionShell
        title="Automations"
        description="Deployment switches the Automations view runs under — booleans from GET /api/setup/status. Triggers themselves are managed in the Automations view."
      >
        {content}
        <ViewLink view="automations" label="Open Automations" onNavigate={onNavigate} />
      </SectionShell>
    );
  }
  if (section === "mailbox") {
    return (
      <SectionShell
        title="Mailbox"
        description="Deployment-backed mailbox configuration. Only booleans are exposed; address values are never returned by the setup endpoint."
      >
        {content}
        <ViewLink view="inbox" label="Open Mailbox" onNavigate={onNavigate} />
      </SectionShell>
    );
  }
  return (
    <SectionShell
      title={section === "slack" ? "Slack" : "Environments"}
      description={section === "slack" ? "Configure the Slack app on your deployment, then install it in your workspace." : "Configuration the deployment itself proves — every row is a boolean from GET /api/setup/status."}
    >
      {content}
    </SectionShell>
  );
}

function WebhooksSettingsSection(): JSX.Element {
  return (
    <SectionShell
      title="Webhooks"
      description="HTTPS endpoints that receive signed Shiba events."
    >
      <WebhooksSettingsPanel />
    </SectionShell>
  );
}

function ApiKeysSettingsSection(): JSX.Element {
  return (
    <SectionShell
      title="API keys"
      description="Mint org-scoped bearer keys for /api/v1. Keys are shown once at creation; store them like passwords."
    >
      <ApiKeysSettingsPanel />
    </SectionShell>
  );
}

function ModelsSettingsSection(): JSX.Element {
  const setup = useSetupStatus();
  const status = setup.state.kind === "data" ? setup.state.data : undefined;
  return (
    <SectionShell
      title="Models"
      description="Which agent and model each kind of work uses, as reported by this deployment. This page is read-only; deployment owners change these values where Shiba is hosted."
    >
      {setup.state.kind === "error" ? (
        <LoadErrorState message={setup.state.message} onRetry={setup.reload} />
      ) : (
        <ModelsSection status={status} />
      )}
    </SectionShell>
  );
}

/**
 * The real settings content for one section. Each data-backed section owns
 * its hooks so static sections do not issue unrelated API requests.
 */
export function SettingsSectionBody({
  section,
  onNavigate,
  onSignOut,
  onSelectSection,
  slackWorkspaceId,
  slackActorId,
  slackSyncWorkspaceId,
}: {
  section: SettingsSectionId;
  onSelectSection?: (section: string) => void;
  onNavigate?: (view: AppNavView) => void;
  onSignOut?: () => Promise<void>;
  slackWorkspaceId?: string;
  slackActorId?: string;
  slackSyncWorkspaceId?: string;
}): JSX.Element {
  const hostname = typeof window !== "undefined" ? window.location.hostname : "";

  if (section === "account") {
    return (
      <SectionShell
        title="Account"
        description="Who you are to this deployment — the identity GET /api/whoami proves, plus the auth lane and sign-out."
      >
        <AccountSection onSignOut={onSignOut} />
      </SectionShell>
    );
  }

  if (section === "api-keys") return <ApiKeysSettingsSection />;
  if (section === "workspace-facts") return (
    <SectionShell title="Workspace facts" description="Review and remove saved notes across Slack workspace connections.">
      <WorkspaceFactsSettings />
    </SectionShell>
  );
  if (section === "webhooks") return <WebhooksSettingsSection />;

  if (section === "appearance") {
    return (
      <SectionShell
        title="Appearance"
        description="Dashboard theme — stored per browser, shared with the nav rail toggle and the D shortcut."
      >
        <AppearanceSection />
        {onSelectSection ? <SectionLink label="Next: notifications" onClick={() => onSelectSection("notifications")} /> : null}
      </SectionShell>
    );
  }

  if (section === "connected-apps") {
    return (
      <SectionShell
        title="Connected apps"
        description="External MCP clients that can call this deployment's /mcp endpoint after OAuth consent."
      >
        <ConnectedApps />
      </SectionShell>
    );
  }

  if (section === "repositories") {
    return (
      <SectionShell
        title="Repositories"
        description="GitHub repos you've saved — they show up as picks in the task composer and fill in automatically when you reuse one."
      >
        <RepositoriesSection onNavigate={onNavigate} onSelectSection={onSelectSection} />
      </SectionShell>
    );
  }

  if (section === "slack-import") {
    return (
      <SectionShell title="Chat sync & import" description="Link Slack or Teams channels bidirectionally, or import selected Slack channel history into a room. Thread replies stay on the same thread root.">
        {slackWorkspaceId && slackActorId ? <SlackInstallationsPanel workspaceId={slackWorkspaceId} actorId={slackActorId} /> : null}
        {slackSyncWorkspaceId ? <SlackSyncSection workspaceId={slackSyncWorkspaceId} /> : null}
        {slackSyncWorkspaceId ? <TeamsSyncSection workspaceId={slackSyncWorkspaceId} /> : null}
        <SlackImportSection />
      </SectionShell>
    );
  }

  if (section === "notifications") {
    return (
      <SectionShell title="Notifications" description="In-app alerts for mentions, thread replies, and approvals.">
        <NotificationPrefsSection onNavigate={onNavigate} />
      </SectionShell>
    );
  }

  if (section === "automations" || section === "mailbox" || section === "environments" || section === "slack") {
    return <LiveSettingsSectionBody section={section} onNavigate={onNavigate} onSelectSection={onSelectSection} />;
  }

  if (section === "providers") return (
    <SectionShell title="Providers" description="Connect your own accounts. Tokens are encrypted for you and attached when a run calls the provider.">
      <HostedModelsStoppedNotice />
      <ProvidersView embedded />
    </SectionShell>
  );

  if (section === "models") return <ModelsSettingsSection />;

  if (section === "sandbox") return <SandboxOrgSettingsSection onNavigate={onNavigate} />;

  return (
    <SectionShell
      title="Deployment"
      description="What this dashboard is served by — the Worker serving this page is the deployment."
    >
      <Card>
        <div className="border-b border-[var(--border-1)] px-4 py-2.5">
          <div className="text-xs font-medium text-[var(--fg)]">Serving host</div>
          <div className="font-mono text-[11px] text-[var(--muted-foreground-2)]">{hostname || "unknown"}</div>
        </div>
        <div className="border-b border-[var(--border-1)] px-4 py-2.5">
          <div className="text-xs font-medium text-[var(--fg)]">Dashboard package</div>
          <div className="font-mono text-[11px] text-[var(--muted-foreground-2)]">
            @shiba/frontend@{dashboardVersion}
          </div>
        </div>
      </Card>
      <section aria-labelledby="deployment-experimental" className="flex flex-col gap-4">
        <div>
          <h4 id="deployment-experimental" className="text-sm font-semibold text-[var(--fg)]">Experimental features</h4>
          <p className="mt-0.5 text-xs text-[var(--muted-foreground-2)]">Deployment options and kill switches for this Shiba installation.</p>
        </div>
        <p className="text-xs text-[var(--muted-foreground-2)]">
          Connect ChatGPT, Claude, Google and Cursor in Settings → Providers. These sign-in lanes are on when storage is ready unless an admin sets their subscription kill switch to 0.
        </p>
        {onSelectSection ? <SectionLink label="Manage in Providers" onClick={() => onSelectSection("providers")} /> : null}
        <Card>
          <div className="border-b border-[var(--border-1)] px-4 py-3">
            <div className="text-sm font-medium text-[var(--fg)]">How to use this page</div>
            <p className="mt-1 text-xs leading-relaxed text-[var(--muted-foreground-2)]">
              These options are managed by the person who runs Shiba. This page is a guide: it cannot
              change deployment settings or check which options are currently turned on.
            </p>
          </div>
          {EXPERIMENTAL_FLAGS.map((flag) => (
            <div key={flag.flag} className="border-b border-[var(--border-1)] px-4 py-4 last:border-b-0">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="text-sm font-medium text-[var(--fg)]">{flag.title}</div>
                <span className="border border-[var(--border-1)] bg-[var(--panel)] px-2 py-1 font-mono text-[11px] text-[var(--muted-foreground-2)]">
                  Admin setup
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[var(--fg)]">{flag.summary}</p>
              <p className="mt-1 text-xs leading-relaxed text-[var(--muted-foreground-2)]">{flag.setup}</p>
              <details className="mt-2 text-xs text-[var(--muted-foreground-2)]">
                <summary className="min-h-11 flex cursor-pointer items-center font-medium text-[var(--text-link)]">
                  Setup details for admins
                </summary>
                <div className="space-y-1 border-l-2 border-[var(--border-1)] py-1 pl-3">
                  <code className="block font-mono text-[11px] text-[var(--fg)]">{flag.flag}</code>
                  <span className="block">{flag.related}</span>
                </div>
              </details>
              <ViewLink view={flag.link.view} label={flag.link.label} onNavigate={onNavigate} />
            </div>
          ))}
        </Card>
        <Card>
          <div className="border-b border-[var(--border-1)] px-4 py-2.5 text-[11px] font-mono font-semibold text-[var(--muted-foreground-2)]">
            Kill switches
          </div>
          {KILL_SWITCHES.map((flag) => (
            <div key={flag.flag} className="border-b border-[var(--border-1)] px-4 py-3 last:border-b-0">
              <div className="text-sm font-medium text-[var(--fg)]">{flag.title}</div>
              <div className="mt-1 text-xs leading-relaxed text-[var(--fg)]">{flag.summary}</div>
              <div className="mt-1 text-xs leading-relaxed text-[var(--muted-foreground-2)]">{flag.effect}</div>
              <details className="mt-2 text-xs text-[var(--muted-foreground-2)]">
                <summary className="min-h-11 flex cursor-pointer items-center font-medium text-[var(--text-link)]">
                  Setup details for admins
                </summary>
                <code className="block border-l-2 border-[var(--border-1)] py-1 pl-3 font-mono text-[11px] text-[var(--fg)]">
                  {flag.flag}
                </code>
              </details>
              {flag.link ? <ViewLink view={flag.link.view} label={flag.link.label} onNavigate={onNavigate} /> : null}
            </div>
          ))}
        </Card>
        {onSelectSection ? (
          <LinkRow>
            <SectionLink label="Model routing" onClick={() => onSelectSection("models")} />
            <SectionLink label="Status checks" onClick={() => onSelectSection("environments")} />
          </LinkRow>
        ) : null}
      </section>
    </SectionShell>
  );
}

/** Read-only GitHub readiness from GET /api/setup/status; never connects anything. */
function GitHubReadinessCard(): JSX.Element | null {
  const setup = useSetupStatus();
  if (setup.state.kind === "error") return <LoadErrorState message={setup.state.message} onRetry={setup.reload} />;
  if (setup.state.kind !== "data") {
    return (
      <Card>
        <div role="status" className="px-4 py-6 text-center text-xs text-[var(--muted-foreground-2)]">
          Reading /api/setup/status…
        </div>
      </Card>
    );
  }
  const github = setup.state.data.github;
  if (!github) return null;
  return (
    <GroupCard
      title="GitHub connection (read-only)"
      footer="Repository connection, employee grants and per-task approval are separate controls. Pull request publishing needs its own approval and a configured GitHub credential."
    >
      <ChecklistRow label="GitHub token" ok={github.token} detail={github.token ? "A repository access credential is saved for approved runs." : "No repository access credential is saved."} />
      <ChecklistRow label="GitHub App" ok={github.app} detail={github.app ? "A GitHub App is connected for repository access." : "No GitHub App is connected."} />
      <ChecklistRow label="Pull request publishing" ok={github.publish} detail="A token or an App installation lets approved runs open pull requests." />
      <ChecklistRow label="Webhook secret" ok={github.webhookSecret} detail={github.webhookSecret ? "Repository events can be verified before they trigger work." : "Repository events cannot be verified yet."} />
      <TechnicalDetails items={[
        ["GitHub token variable", "GITHUB_TOKEN"],
        ["GitHub App variables", "GITHUB_APP_ID / GITHUB_APP_PRIVATE_KEY"],
        ["Webhook secret variable", "GITHUB_WEBHOOK_SECRET"],
      ]} />
    </GroupCard>
  );
}

function RepositoriesSection({
  onNavigate,
  onSelectSection,
}: {
  onNavigate?: (view: AppNavView) => void;
  onSelectSection?: (section: string) => void;
}): JSX.Element {
  const repos = useSavedRepos();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  const add = () => {
    const clean = normalizeRepositoryInput(draft);
    if (!clean) {
      setError(REPOSITORY_INPUT_ERROR);
      return;
    }
    saveRepo(clean);
    setDraft("");
    setError(null);
  };

  return (
    <>
    <Card>
      <div className="px-4 py-3 border-b border-[var(--border-1)] flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={draft}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "settings-repo-error" : undefined}
            onChange={(event) => { setDraft(event.target.value); setError(null); }}
            placeholder="owner/repo or full GitHub URL"
            aria-label="New repository URL"
            className="min-h-11 min-w-0 flex-1 bg-[var(--panel)] border border-[var(--border-1)] rounded-[var(--radius-button)] text-[var(--fg)] px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:border-[var(--accent-border)] focus:ring-1 focus:ring-[color-mix(in_oklch,var(--primary)_40%,transparent)] placeholder-[var(--muted-foreground-3)]/60 transition-colors sm:min-h-0 touch:min-h-11"
          />
          <button
            type="button"
            onClick={add}
            className="min-h-11 text-[11px] bg-[var(--primary-soft)] hover:bg-[var(--primary-soft)] border border-[color-mix(in_oklch,var(--accent-border)_15%,transparent)] text-[var(--text-link)] font-medium py-1.5 px-3 rounded-[var(--radius-button)] transition-colors shrink-0 sm:min-h-0 touch:min-h-11"
          >
            Save repo
          </button>
        </div>
        {error ? <span id="settings-repo-error" role="alert" className="text-[11px] text-[var(--destructive)]">{error}</span> : null}
        <p className="text-[11px] leading-relaxed text-[var(--muted-foreground-2)]">
          Never paste tokens, credentials, or secret URL parameters. A saved local repository draft does not connect GitHub, start a run, or grant access.
        </p>
      </div>
      {repos.length === 0 ? (
        <div className="px-4 py-6 text-center text-xs text-[var(--muted-foreground-2)]">
          None saved yet — repos you run tasks against are saved automatically too.
        </div>
      ) : (
        repos.map((repo) => (
          <div
            key={repo}
            className="border-b border-[var(--border-1)] px-4 py-3 last:border-b-0 flex items-center justify-between gap-3"
          >
            <span className="font-mono text-xs text-[var(--fg)] truncate">{repo}</span>
            <button
              type="button"
              onClick={() => removeRepo(repo)}
              aria-label={`Remove ${repo}`}
              className="shrink-0 text-[11px] bg-transparent hover:bg-[var(--destructive-soft)] border border-[var(--border-1)] hover:border-[color-mix(in_oklch,var(--destructive)_50%,transparent)] text-[var(--muted-foreground-2)] hover:text-[var(--destructive)] font-medium py-1 px-2.5 rounded-[var(--radius-button)] transition-colors"
            >
              Remove
            </button>
          </div>
        ))
      )}
    </Card>
    <GitHubReadinessCard />
    <LinkRow>
      <ViewLink view="work" label="Create a task" onNavigate={onNavigate} />
      {onSelectSection ? <SectionLink label="View environment checks" onClick={() => onSelectSection("environments")} /> : null}
    </LinkRow>
    </>
  );
}
