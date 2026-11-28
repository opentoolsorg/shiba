/**
 * Local configuration validation for the email task lane. The lane itself
 * stays fail-closed; this module only turns silent misconfiguration into
 * counts that setup status can show without exposing sender, mailbox, or
 * repository values.
 */
import type { Env } from "./env.js";
import { parseGitHubRepoUrl } from "./security.js";

/** Syntax the email channel accepts for one mailbox address. */
export const EMAIL_ADDRESS_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

export interface EmailTaskIntakeDiagnostics {
  /** Any EMAIL_TASK_* setting has non-blank content. */
  configured: boolean;
  /** At least one syntactically valid sender and effective mailbox→employee entry exist. */
  enabled: boolean;
  /** Every present setting parses cleanly and every entry is usable by the lane. */
  wellFormed: boolean;
  /** Enabled and well-formed locally; external Email Routing delivery is not proven. */
  locallyReady: boolean;
  /** Replies can be sent through the SEND_EMAIL binding. */
  replyConfigured: boolean;
  senders: { configured: boolean; validEntries: number; invalidEntries: number };
  employees: { configured: boolean; validMailboxes: number; invalidEntries: number };
  repos: { configured: boolean; validMailboxes: number; invalidEntries: number };
}

function senderDiagnostics(raw: string | undefined): EmailTaskIntakeDiagnostics["senders"] {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return { configured: false, validEntries: 0, invalidEntries: 0 };
  let validEntries = 0;
  let invalidEntries = 0;
  for (const entry of trimmed.split(",")) {
    if (EMAIL_ADDRESS_RE.test(entry.trim())) validEntries += 1;
    else invalidEntries += 1;
  }
  return { configured: true, validEntries, invalidEntries };
}

function mailboxMapDiagnostics(
  raw: string | undefined,
  valueIsUsable: (value: string) => boolean,
): { configured: boolean; validMailboxes: number; invalidEntries: number } {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return { configured: false, validMailboxes: 0, invalidEntries: 0 };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { configured: true, validMailboxes: 0, invalidEntries: 1 };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { configured: true, validMailboxes: 0, invalidEntries: 1 };
  }
  let validMailboxes = 0;
  let invalidEntries = 0;
  for (const [mailbox, value] of Object.entries(parsed as Record<string, unknown>)) {
    // Inbound recipients are normalized lowercase before lookup, so an
    // uppercase or syntactically invalid key can never become effective.
    const usableMailbox = mailbox === mailbox.toLowerCase() && EMAIL_ADDRESS_RE.test(mailbox);
    const usableValue = typeof value === "string" && value.trim() !== "" && valueIsUsable(value);
    if (usableMailbox && usableValue) validMailboxes += 1;
    else invalidEntries += 1;
  }
  return { configured: true, validMailboxes, invalidEntries };
}

function validRepoUrl(value: string): boolean {
  try {
    parseGitHubRepoUrl(value);
    return true;
  } catch {
    return false;
  }
}

/** Validate only local env shape; never include configured addresses or URLs in the result. */
export function describeEmailTaskIntake(env: Env): EmailTaskIntakeDiagnostics {
  const senders = senderDiagnostics(env.EMAIL_TASK_SENDERS);
  const employees = mailboxMapDiagnostics(env.EMAIL_TASK_EMPLOYEES, () => true);
  const repos = mailboxMapDiagnostics(env.EMAIL_TASK_REPOS, validRepoUrl);
  const configured = senders.configured || employees.configured || repos.configured;
  const enabled = senders.validEntries > 0 && employees.validMailboxes > 0;
  const wellFormed =
    senders.invalidEntries === 0 && employees.invalidEntries === 0 && repos.invalidEntries === 0;
  return {
    configured,
    enabled,
    wellFormed,
    locallyReady: enabled && wellFormed,
    replyConfigured: env.SEND_EMAIL !== undefined,
    senders,
    employees,
    repos,
  };
}
