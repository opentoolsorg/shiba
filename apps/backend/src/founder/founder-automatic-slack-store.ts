/** Helpers that the Stripe and reconciliation Slack reports share. */
import { REPORT_SLACK_MAX_BYTES } from "@shiba/shared";
import type { Env } from "../env.js";
import type { WorkspaceNativeMember } from "../workspace-native-authority.js";
import { WorkspaceIntegrationError } from "../workspace-integrations-store.js";
import { isApprover, parseApproverAllowlist } from "../slack-approval.js";
import { redactSecrets } from "../security.js";

export type AutomaticSlackDeliveryState = "sending" | "sent" | "blocked" | "failed" | "unknown";
export interface AutomaticSlackGuard {
  sql: string;
  values: unknown[];
}
function automaticSlackFail(code: string, status = 409): never {
  throw new WorkspaceIntegrationError(code, status);
}
export function automaticSlackApprover(env: Env, member: WorkspaceNativeMember): boolean {
  return (
    member.role !== "member" &&
    isApprover(member.userId, parseApproverAllowlist(env.DASHBOARD_APPROVERS))
  );
}

/** Pack only fixed server predicates, never HTTP or model-provided SQL. */
export function packAutomaticSlackGuard(guard: AutomaticSlackGuard): AutomaticSlackGuard {
  let at = 0;
  const sql = guard.sql.replaceAll("?", () => `json_extract(asg.value,'$[${at++}]')`);
  if (at !== guard.values.length) automaticSlackFail("automatic_slack_guard_invalid", 503);
  return {
    sql: `EXISTS(SELECT 1 FROM json_each(?) asg WHERE ${sql})`,
    values: [JSON.stringify([guard.values])],
  };
}
/** Full, deterministic plain text. No model, mentions, hidden bytes or silent truncation. */
export function renderAutomaticSlackReport(markdown: string): string {
  const raw = `Scheduled fixed-read evidence. Captures are bounded; dataset completeness is unknown and business success is unverified.\n\n${markdown}`;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Delivered data must not contain hidden control bytes.
  if (!markdown.trim() || /[\x00-\x08\x0b-\x1f\x7f]/.test(raw) || redactSecrets(raw) !== raw)
    automaticSlackFail("automatic_slack_content_unreviewable", 400);
  const content = raw.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  if (new TextEncoder().encode(content).length > REPORT_SLACK_MAX_BYTES)
    automaticSlackFail("automatic_slack_complete_report_too_large", 413);
  return content;
}
/** Receipt hash is SHA-256 of the exact delivered UTF-8 bytes, matching browser verification. */
export async function automaticSlackContentHash(content: string): Promise<string> {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content))),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
}
