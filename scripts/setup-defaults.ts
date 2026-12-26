/**
 * What `pnpm run bootstrap` can work out without a question. Node stdlib only.
 * The bootstrap asks only for what it cannot find, unless `--advanced` is set.
 */

export const WORKER_NAME = "shiba-ai-coworker";

export type AccountChoice = { id: string; name: string };

const ACCOUNT_ID = /^[a-f0-9]{32}$/;

/** The accounts that the Cloudflare sign-in can use, with a valid id. */
export function accountChoices(rows: unknown[]): AccountChoice[] {
  const out: AccountChoice[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const { id, name } = row as { id?: unknown; name?: unknown };
    if (typeof id !== "string" || !ACCOUNT_ID.test(id)) continue;
    out.push({ id, name: typeof name === "string" && name.trim() ? name.trim() : id });
  }
  return out;
}

/** One account is picked without a question. Several need the person to choose. */
export function chooseAccount(rows: unknown[]): { account: AccountChoice } | { choices: AccountChoice[] } {
  const choices = accountChoices(rows);
  const [only] = choices;
  return only && choices.length === 1 ? { account: only } : { choices };
}

/** An answer to the account list: its number, or an account id. Anything else is no choice. */
export function pickAccountAnswer(answer: string, choices: AccountChoice[]): string | undefined {
  const text = answer.trim().toLowerCase();
  if (ACCOUNT_ID.test(text)) return text;
  const index = Number(text);
  return Number.isInteger(index) && index >= 1 ? choices[index - 1]?.id : undefined;
}

/** The `<x>` of `*.<x>.workers.dev`, from `GET /accounts/:id/workers/subdomain`. */
export function subdomainOf(result: unknown): string | undefined {
  const value = (result as { subdomain?: unknown } | null)?.subdomain;
  return typeof value === "string" && /^[a-z0-9-]+$/i.test(value) ? value.toLowerCase() : undefined;
}

export function defaultWorkerHostname(subdomain: string): string {
  return `${WORKER_NAME}.${subdomain}.workers.dev`;
}

/** Monitoring choices. An unset value gets this default without a question. */
export const MONITORING_DEFAULTS: [name: string, hint: string, fallback: string][] = [
  ["SHIBA_ERROR_REPORTING", "none or sentry", "none"],
  ["SHIBA_ANALYTICS", "none or posthog", "none"],
  ["SHIBA_OPEN_TELEMETRY", "1 to export lifecycle metrics and run traces; 0 keeps them off", "0"],
];

/** Optional features. Blank keeps the default of the Worker, so only `--advanced` asks. */
export const FEATURE_PROMPTS: [name: string, hint: string][] = [
  ["SHIBA_CLAUDE_SUBSCRIPTION", "Claude Pro/Max subscription runs"],
  ["SHIBA_CODEX_SUBSCRIPTION", "ChatGPT/Codex subscription runs"],
  ["SHIBA_ANTIGRAVITY_SUBSCRIPTION", "Antigravity (Gemini) subscription runs"],
  ["SHIBA_CURSOR_SUBSCRIPTION", "Cursor subscription connect lane"],
  ["SHIBA_LOCAL_RUNTIME", "allow runs on your local machine via the daemon"],
  ["AUTOMATIONS_ENABLED", "scheduled automations"],
  ["MEMORY_ENABLED", "memory subsystem (Vectorize)"],
  ["AGENT_HARNESS", "default harness: opencode | claude-code | codex | grok | *-subscription | acp"],
  ["ACP_REGISTRY_ALLOWLIST", "ACP registry agent ids allowed to run, comma-separated or * (blank = lane dark)"],
  ["ACP_REGISTRY_JSON", "pinned ACP registry.json snapshot (optional; needed only when the lane is on)"],
  ["TELEGRAM_APPROVERS", "Telegram approver user ids, comma-separated (optional)"],
  ["TELEGRAM_CHAT_REPOS", "Telegram chat→repo map (optional)"],
  ["EMAIL_TASK_SENDERS", "exact sender addresses allowed to email tasks (optional)"],
  ["EMAIL_TASK_EMPLOYEES", "email mailbox→saved employee ID or slug map (optional)"],
  ["EMAIL_TASK_REPOS", "email mailbox→repo map (optional)"],
  ["DISCORD_APPROVERS", "Discord approver user ids, comma-separated (optional)"],
  ["DISCORD_CHANNEL_REPOS", "Discord channel→repo map (optional)"],
  ["BETTER_AUTH_VERIFICATION_FROM", "sender address that you verified in Cloudflare Email Sending (blank = these emails stay off)"],
  ["AGENT_MAILBOX", "address the agent uses to sign up/receive OTPs (blank = dev@tryshiba.dev)"],
];

/**
 * A new hostname with Access uses lock-first without a question when no Worker
 * exists yet: there is no older install to upgrade. An existing Worker still asks.
 */
export function lockFirstWithoutAsking({ usesAccess, workerExists }: { usesAccess: boolean; workerExists: boolean }): boolean {
  return usesAccess && !workerExists;
}
