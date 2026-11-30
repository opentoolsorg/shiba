import type { EncryptedPayload } from "./crypto.ts";
import { UserInputError } from "./errors.ts";

export const INSTALLER_STEPS = [
  { id: "authenticated/account", label: "Authenticate and select account" },
  { id: "gateway", label: "Create or adopt AI Gateway" },
  { id: "resources", label: "Create or adopt data resources" },
  { id: "access", label: "Lock artifact, then Access" },
  { id: "upload", label: "Upload open Worker artifact" },
  { id: "publish", label: "Publish hostname and schedules" },
  { id: "wake", label: "Wake and verify health" },
] as const;

export type InstallerStepId = (typeof INSTALLER_STEPS)[number]["id"];
export type StepStatus = "pending" | "running" | "complete" | "failed" | "blocked";
export type RunStatus = "idle" | "running" | "failed" | "blocked" | "complete";

export interface StepError {
  message: string;
  code?: string;
  at: string;
  manualSteps?: string[];
}

export interface StepState {
  status: StepStatus;
  attempts: number;
  startedAt?: string;
  completedAt?: string;
  error?: StepError;
  nextRetryAt?: string;
}

export interface InstallerConfig {
  accountId: string;
  workerName: string;
  workerHost: string;
  workersSubdomain?: string;
  accessEmails: string[];
}

export interface InstallerEvent {
  at: string;
  level: "info" | "warning" | "error";
  step?: InstallerStepId;
  message: string;
}

export interface InstallerRunState {
  status: RunStatus;
  startedAt?: string;
  completedAt?: string;
  heartbeatAt?: string;
  error?: StepError;
}

export interface OAuthState {
  status: "not_started" | "pending" | "connected" | "failed" | "disconnected";
  state?: string;
  nonce?: string;
  verifier?: EncryptedPayload;
  tokens?: EncryptedPayload;
  tokenExpiresAt?: number;
  tokenType?: string;
  connectedAt?: string;
  error?: string;
}

export interface SessionState {
  version: 1;
  sessionId: string;
  createdAt: string;
  updatedAt: string;
  csrfToken: string;
  config?: InstallerConfig;
  configLocked: boolean;
  oauth: OAuthState;
  artifact?: {
    sha256: string;
    id: string;
    version: string;
    loadedAt: string;
  };
  resources: Record<string, unknown>;
  steps: Record<InstallerStepId, StepState>;
  run: InstallerRunState;
  events: InstallerEvent[];
}

export function initialSteps(): Record<InstallerStepId, StepState> {
  return Object.fromEntries(
    INSTALLER_STEPS.map((step) => [step.id, { status: "pending", attempts: 0 }]),
  ) as Record<InstallerStepId, StepState>;
}

export function initialSessionState(
  sessionId: string,
  csrfToken: string,
  now = new Date(),
): SessionState {
  return {
    version: 1,
    sessionId,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    csrfToken,
    configLocked: false,
    oauth: { status: "not_started" },
    resources: {},
    steps: initialSteps(),
    run: { status: "idle" },
    events: [],
  };
}

const hostnamePattern = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/u;
const dnsLabelPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const workerNamePattern = /^[a-z][a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new UserInputError("request body must be a JSON object");
  return value as Record<string, unknown>;
}

function requiredString(object: Record<string, unknown>, key: string): string {
  const value = object[key];
  if (typeof value !== "string" || !value.trim()) throw new UserInputError(`${key} is required`);
  return value.trim();
}

export function parseInstallerConfig(input: unknown): InstallerConfig {
  const object = asObject(input);
  const accountId = requiredString(object, "accountId").toLowerCase();
  if (!/^[a-f0-9]{32}$/u.test(accountId))
    throw new UserInputError("accountId must be the 32 lowercase hex Cloudflare account id");

  const workerName = requiredString(object, "workerName").toLowerCase();
  if (!workerNamePattern.test(workerName)) {
    throw new UserInputError(
      "workerName must be a valid Cloudflare Worker name: lowercase letters, digits and hyphens, starting with a letter",
    );
  }

  const workerHost = requiredString(object, "workerHost").toLowerCase().replace(/\/+$/u, "");
  if (
    workerHost.includes("://") ||
    workerHost.includes("/") ||
    !hostnamePattern.test(workerHost) ||
    workerHost.includes("..")
  ) {
    throw new UserInputError(
      "workerHost must be a lowercase DNS hostname without a scheme or path",
    );
  }
  if (workerHost === "app.tryshiba.dev") {
    throw new UserInputError(
      "app.tryshiba.dev is the upstream production hostname and is refused for self-hosted installs",
    );
  }

  const workersSubdomainValue = object.workersSubdomain;
  const workersSubdomain =
    typeof workersSubdomainValue === "string" && workersSubdomainValue.trim()
      ? workersSubdomainValue.trim().toLowerCase()
      : undefined;
  if (workersSubdomain && !dnsLabelPattern.test(workersSubdomain)) {
    throw new UserInputError("workersSubdomain must be one lowercase DNS label");
  }
  if (workerHost.endsWith(".workers.dev")) {
    const expected = workersSubdomain ? `${workerName}.${workersSubdomain}.workers.dev` : "";
    if (!workersSubdomain || workerHost !== expected) {
      throw new UserInputError(
        `a workers.dev workerHost must be exactly ${expected || "<worker>.<subdomain>.workers.dev"}`,
      );
    }
  }

  const rawEmails = object.accessEmails;
  if (!Array.isArray(rawEmails) || rawEmails.length === 0 || rawEmails.length > 20) {
    throw new UserInputError("accessEmails must contain between 1 and 20 email addresses");
  }
  const accessEmails = [
    ...new Set(
      rawEmails.map((email) => {
        if (typeof email !== "string")
          throw new UserInputError("accessEmails must contain only email strings");
        return email.trim().toLowerCase();
      }),
    ),
  ];
  if (accessEmails.some((email) => !emailPattern.test(email)))
    throw new UserInputError("accessEmails must contain valid email addresses");

  return {
    accountId,
    workerName,
    workerHost,
    ...(workersSubdomain ? { workersSubdomain } : {}),
    accessEmails,
  };
}

export function publicStep(step: StepState): StepState {
  return {
    status: step.status,
    attempts: step.attempts,
    ...(step.startedAt ? { startedAt: step.startedAt } : {}),
    ...(step.completedAt ? { completedAt: step.completedAt } : {}),
    ...(step.error ? { error: step.error } : {}),
    ...(step.nextRetryAt ? { nextRetryAt: step.nextRetryAt } : {}),
  };
}
