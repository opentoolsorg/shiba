/**
 * GET /api/setup/status — reports which deploy-time pieces are configured so
 * the onboarding checklist can show live state instead of static steps.
 * Returns presence signals and relevant setting names, never secret values.
 */
import { getSsoReadiness } from "@shiba/auth/better-auth";
import type { Env } from "./env.js";
import { isGitHubPublishConfigured } from "./github-auth.js";
import { describeRoleModels, type RoleModelStatus } from "./agents/roles.js";
import { isBetterAuthConfigured } from "./better-auth.js";
import { readModelConfig } from "./model-policy.js";
import { isAccessConfigured } from "./request-auth.js";
import { isHostedProviderAccessStopped } from "./hosted-provider-kill-switch.js";
import { runSetupDoctor, type SetupDoctorReport } from "./setup-doctor.js";
import { listMissingSetupSecrets, type SetupSecretRow } from "./setup-missing-secrets.js";
import { isTeamWorkspaceId, LOCAL_RUNTIME_FLAG, type ChannelSetupStatuses } from "@shiba/shared";
import { readModelRoute, readToolSetup, type ModelRouteStatus, type ToolSetupRow } from "./model-route-status.js";
import { cacheHealthyProbe } from "./probe-cache.js";
import { getIntegrationProvider } from "./ports/connector/registry.js";
import { mailboxDirectoryStub } from "./mailbox-do.js";
import { EMAIL_ADDRESS_RE } from "./email-task-validation.js";
import { parseChannelRepoMap } from "./slack-context.js";

const TEAMS_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export interface SetupStatus {
  channels: ChannelSetupStatuses;
  slack: {
    signingSecret: boolean;
    botToken: boolean;
    approvers: number;
    channelRepos: boolean;
  };
  github: { token: boolean; app: boolean; publish: boolean; webhookSecret: boolean };
  linear: { webhookSecret: boolean; apiToken: boolean; defaultRepo: boolean };
  slackVerification: { signingSecret: boolean };
  teams: {
    appId: boolean;
    appPassword: boolean;
    tenantId: boolean;
    workspaceId: boolean;
    approvers: number;
    channelRepos: boolean;
  };
  gateway: { id: string; token: boolean; reachable: "yes" | "unauthorized" | "error" | "unknown"; hostedAccessStopped: boolean };
  access: { required: boolean };
  betterAuth: { configured: boolean };
  /** `enabled` means the OIDC handler will mount; lists hold setting names only. */
  sso: { enabled: boolean; configured: string[]; missing: string[]; conflicting: string[] };
  models: { orchestrator: string; coding: string; harness: string; roles: RoleModelStatus[] };
  automations: { enabled: boolean; typeSafe: boolean };
  mailbox: { addressOverride: boolean; sendEnabled: boolean };
  /** WS02 transactional email lane (verification, reset, invitations). */
  transactionalEmail: { senderConfigured: boolean; queueBound: boolean };
  /** Feature flags the dashboard can use without probing dark routes. */
  deployment: {
    localRuntime: boolean;
    /** A service binding or URL is present, even if the adapter is disabled. */
    openConnectorBound: boolean;
    openConnectorEnabled: boolean;
    operatorReviewEnabled: boolean;
    workspaceEvents: boolean;
  };
  missingSecrets: SetupSecretRow[];
  /** Can this workspace start a task right now, and if not, what to do. */
  modelRoute: ModelRouteStatus;
  toolSetup: ToolSetupRow[];
  doctor: SetupDoctorReport;
}

/** HEAD the resolved gateway URL: distinguishes reachable/401/other without a body. */
const probeGateway = cacheHealthyProbe<SetupStatus["gateway"]["reachable"]>(async (env) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2_500);
  try {
    const url = await env.AI.gateway(env.GATEWAY_ID || "default").getUrl("google-ai-studio");
    const response = await fetch(url, { method: "HEAD", signal: controller.signal });
    if (response.status === 401 || response.status === 403) return "unauthorized";
    return response.status < 500 ? "yes" : "error";
  } catch {
    return "error";
  } finally {
    clearTimeout(timer);
  }
}, (reachable) => reachable === "yes");

/**
 * Count the mailbox registry without making setup status depend on it. `null`
 * means the dashboard could not read local registry state; it never means zero.
 */
interface RegisteredMailboxSummary {
  count: number;
  addresses: ReadonlySet<string>;
}

async function readRegisteredMailboxSummary(env: Env): Promise<RegisteredMailboxSummary | null> {
  if (!env.Mailbox || typeof env.Mailbox.get !== "function" || typeof env.Mailbox.idFromName !== "function") {
    return null;
  }
  try {
    const response = await mailboxDirectoryStub(env).fetch(new Request("https://internal/internal/mailbox/mailboxes"));
    if (!response.ok) return null;
    const body = (await response.json()) as { mailboxes?: unknown };
    if (!Array.isArray(body.mailboxes)) return null;
    const addresses = new Set<string>();
    for (const row of body.mailboxes) {
      if (typeof row === "object" && row !== null && typeof (row as { address?: unknown }).address === "string") {
        addresses.add((row as { address: string }).address.trim().toLowerCase());
      }
    }
    return { count: body.mailboxes.length, addresses };
  } catch {
    return null;
  }
}

function hasConfiguredSender(raw: string | undefined): boolean {
  return Boolean(raw?.split(",").some((entry) => EMAIL_ADDRESS_RE.test(entry.trim())));
}

function readChannelSetupStatuses(env: Env, approverCount: number, registeredMailboxes: RegisteredMailboxSummary | null): ChannelSetupStatuses {
  const slackMissing: string[] = [];
  if (!env.SLACK_SIGNING_SECRET?.trim()) slackMissing.push("SLACK_SIGNING_SECRET");
  if (!env.SLACK_BOT_TOKEN?.trim()) slackMissing.push("SLACK_BOT_TOKEN");
  if (approverCount === 0) slackMissing.push("SLACK_APPROVERS");
  const slackCredentials = !slackMissing.includes("SLACK_SIGNING_SECRET") && !slackMissing.includes("SLACK_BOT_TOKEN");

  const emailMissing: string[] = [];
  const sendersConfigured = hasConfiguredSender(env.EMAIL_TASK_SENDERS);
  const employeeMap = Object.fromEntries(Object.entries(parseChannelRepoMap(env.EMAIL_TASK_EMPLOYEES))
    .filter(([address, employee]) => EMAIL_ADDRESS_RE.test(address) && employee.trim().length > 0));
  const employeesConfigured = Object.keys(employeeMap).length > 0;
  // Runtime lookup is the exact lowercase envelope recipient key; do not
  // normalize away a config spelling that would miss at runtime.
  const registeredTaskMailbox = registeredMailboxes !== null && Object.keys(employeeMap)
    .some((address) => registeredMailboxes.addresses.has(address));
  if (!sendersConfigured) emailMissing.push("EMAIL_TASK_SENDERS");
  if (!employeesConfigured) emailMissing.push("EMAIL_TASK_EMPLOYEES");
  if (registeredMailboxes?.count === 0) {
    emailMissing.push("REGISTERED_MAILBOX");
  } else if (employeesConfigured && registeredMailboxes !== null && !registeredTaskMailbox) {
    emailMissing.push("REGISTERED_TASK_MAILBOX");
  }
  if (env.SEND_EMAIL === undefined) emailMissing.push("SEND_EMAIL");
  const emailKnownPieces = [
    sendersConfigured,
    employeesConfigured,
    registeredMailboxes !== null ? registeredMailboxes.count > 0 : null,
    env.SEND_EMAIL !== undefined,
  ];
  const emailConfigured = registeredMailboxes !== null && registeredTaskMailbox && emailMissing.length === 0;

  return {
    slack: {
      localConfiguration: slackMissing.length === 0 ? "configured" : slackMissing.length === 3 ? "missing" : "partial",
      liveConnection: "unverified",
      credentialValuesPresent: slackCredentials,
      approversConfigured: approverCount > 0,
      missingPieces: slackMissing,
      requirements: ["slack-app-credentials"],
    },
    email: {
      localConfiguration: registeredMailboxes === null
        ? "unknown"
        : emailConfigured
          ? "configured"
          : emailKnownPieces.some((piece) => piece === true)
            ? "partial"
            : "missing",
      liveDelivery: "unverified",
      registeredMailboxes: registeredMailboxes?.count ?? null,
      registeredTaskMailbox,
      intakeConfigured: sendersConfigured && employeesConfigured,
      outboundConfigured: env.SEND_EMAIL !== undefined,
      missingPieces: emailMissing,
      requirements: ["registered-mailbox", "cloudflare-email-routing"],
    },
  };
}

export async function readSetupStatus(env: Env, probe = true, initiatorUserId?: string): Promise<SetupStatus> {
  const approvers = (env.SLACK_APPROVERS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  const teamsApprovers = (env.TEAMS_APPROVERS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  // Start every independent check now. The page waits for the slowest one,
  // not for all of them in turn.
  const gatewayProbe = probe ? probeGateway(env) : Promise.resolve("unknown" as const);
  const [registeredMailboxes, modelSnapshot] = await Promise.all([readRegisteredMailboxSummary(env), readModelConfig(env)]);
  const gatewayToken = Boolean(env.AI_GATEWAY_TOKEN);
  const [gatewayReachable, modelRoute, doctor] = await Promise.all([
    gatewayProbe,
    gatewayProbe.then((reachable) => readModelRoute(env, initiatorUserId, reachable, modelSnapshot)),
    runSetupDoctor(env, { gateway: { token: gatewayToken, reachable: gatewayProbe }, initiatorUserId, modelSnapshot }),
  ]);
  const channels = readChannelSetupStatuses(env, approvers.length, registeredMailboxes);
  const sso = getSsoReadiness(env);
  const rolePins = modelSnapshot.policy.rolePins;
  const base: Omit<SetupStatus, "channels" | "doctor" | "deployment" | "missingSecrets" | "modelRoute" | "toolSetup"> = {
    slack: {
      signingSecret: Boolean(env.SLACK_SIGNING_SECRET),
      botToken: Boolean(env.SLACK_BOT_TOKEN),
      approvers: approvers.length,
      channelRepos: Boolean(env.SLACK_CHANNEL_REPOS),
    },
    github: {
      token: Boolean(env.GITHUB_TOKEN?.trim()),
      app: Boolean(env.GITHUB_APP_ID?.trim() && env.GITHUB_APP_PRIVATE_KEY?.trim()),
      publish: isGitHubPublishConfigured(env),
      webhookSecret: Boolean(env.GITHUB_WEBHOOK_SECRET),
    },
    linear: {
      webhookSecret: Boolean(env.LINEAR_WEBHOOK_SECRET?.trim()),
      apiToken: Boolean(env.LINEAR_API_KEY?.trim() || env.LINEAR_OAUTH_ACCESS_TOKEN?.trim()),
      defaultRepo: Boolean(env.LINEAR_DEFAULT_REPO_URL?.trim()),
    },
    slackVerification: {
      signingSecret: Boolean(env.SLACK_SIGNING_SECRET?.trim()),
    },
    teams: {
      appId: Boolean(env.TEAMS_APP_ID?.trim() && TEAMS_UUID.test(env.TEAMS_APP_ID.trim())),
      appPassword: Boolean(env.TEAMS_APP_PASSWORD?.trim()),
      tenantId: Boolean(env.TEAMS_APP_TENANT_ID?.trim() && TEAMS_UUID.test(env.TEAMS_APP_TENANT_ID.trim())),
      workspaceId: isTeamWorkspaceId(env.TEAMS_WORKSPACE_ID?.trim()),
      approvers: teamsApprovers.length,
      channelRepos: Boolean(env.TEAMS_CHANNEL_REPOS?.trim()),
    },
    gateway: {
      id: env.GATEWAY_ID || "default",
      token: gatewayToken,
      reachable: gatewayReachable,
      hostedAccessStopped: isHostedProviderAccessStopped(env),
    },
    access: { required: isAccessConfigured(env) },
    betterAuth: { configured: isBetterAuthConfigured(env) },
    sso: {
      enabled: sso.ready,
      configured: sso.settings.filter(name => !sso.missing.includes(name) && !sso.conflicting.includes(name)),
      missing: sso.missing,
      conflicting: sso.conflicting,
    },
    models: {
      orchestrator: env.ORCHESTRATOR_MODEL,
      coding: env.CODING_MODEL,
      harness: env.AGENT_HARNESS ?? "opencode",
      roles: describeRoleModels(env, rolePins, modelSnapshot),
    },
    automations: {
      enabled:
        env.AUTOMATIONS_ENABLED !== "false" &&
        env.AUTOMATIONS_ENABLED !== "0" &&
        env.AUTOMATIONS_ENABLED !== "off",
      typeSafe: Boolean(env.TYPESAFE_API_KEY),
    },
    mailbox: {
      addressOverride: Boolean(env.AGENT_MAILBOX?.trim()),
      sendEnabled: env.SEND_EMAIL !== undefined,
    },
    transactionalEmail: {
      senderConfigured: Boolean(env.BETTER_AUTH_VERIFICATION_FROM?.trim()),
      queueBound: env.EMAIL_QUEUE !== undefined,
    },
  };
  const missingSecrets = listMissingSetupSecrets(env);
  const openConnectorBound = Boolean(env.OPEN_CONNECTOR) || Boolean(env.OPEN_CONNECTOR_URL?.trim());
  return {
    ...base,
    channels,
    deployment: {
      localRuntime: env[LOCAL_RUNTIME_FLAG] === "1" && env.LocalDispatch !== undefined,
      openConnectorBound,
      openConnectorEnabled: getIntegrationProvider(env).capabilities.configured,
      operatorReviewEnabled: env.OPEN_CONNECTOR_OPERATOR_REVIEW_ENABLED === "true",
      workspaceEvents: env.WorkspaceEvents !== undefined,
    },
    missingSecrets,
    modelRoute,
    toolSetup: readToolSetup(env),
    doctor,
  };
}
