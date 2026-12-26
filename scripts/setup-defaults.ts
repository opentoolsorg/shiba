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

type SetupEnv = Record<string, string | undefined>;
type Prompt = (name: string, hint: string, fallback: string) => Promise<string>;
type BootstrapApi = {
  listAccounts(): Promise<unknown[]>;
  getWorkerService(account: string, worker: string): Promise<unknown>;
  request(method: string, path: string): Promise<unknown>;
};
const trimmed = (value: string | undefined) => value?.trim() ?? "";

export function bootstrapOverride(processEnv: SetupEnv, name: string): string | undefined {
  // The deploy already treats a blank hostname as no override.
  const value = processEnv[name];
  return value === undefined || (name === "WORKER_HOSTNAME" && !value.trim()) ? undefined : value.trim();
}

/** Return the exact target to inspect, save and pass to deploy. Never silently move a saved installation to another account. */
export async function collectBootstrapTarget({ saved, processEnv, advanced, api, ask, choose, notice }: {
  saved: SetupEnv; processEnv: SetupEnv; advanced: boolean; api: BootstrapApi; ask: Prompt;
  choose: (choices: AccountChoice[]) => Promise<string>; notice: (message: string) => void;
}) {
  const savedAccount = trimmed(saved.CLOUDFLARE_ACCOUNT_ID);
  const exportedAccount = bootstrapOverride(processEnv, "CLOUDFLARE_ACCOUNT_ID");
  let account = exportedAccount ?? savedAccount;
  if (exportedAccount === undefined && !account) {
    const found = chooseAccount(await api.listAccounts().catch(() => []));
    if ("account" in found) {
      account = found.account.id;
      notice(`Cloudflare account ${found.account.name}`);
    } else if (found.choices.length) {
      account = pickAccountAnswer(await choose(found.choices), found.choices) ?? "";
    }
  }
  if (exportedAccount === undefined && (advanced || !account))
    account = trimmed(await ask("CLOUDFLARE_ACCOUNT_ID", "32-character account id (not a secret)", account));
  if (!ACCOUNT_ID.test(account)) throw new Error("CLOUDFLARE_ACCOUNT_ID must be 32 lowercase hexadecimal characters. Nothing was saved.");
  if (savedAccount && account !== savedAccount)
    throw new Error("The selected account differs from the saved .env installation. Use a separate checkout and .env to bootstrap another account; nothing was saved.");

  const savedSubdomain = trimmed(saved.WORKERS_SUBDOMAIN);
  const exportedSubdomain = bootstrapOverride(processEnv, "WORKERS_SUBDOMAIN");
  let subdomain = exportedSubdomain ?? savedSubdomain;
  if (exportedSubdomain === undefined && !subdomain) {
    subdomain = subdomainOf(await api.request("GET", `/accounts/${account}/workers/subdomain`).catch(() => null)) ?? "";
    if (subdomain) notice(`workers.dev subdomain ${subdomain}`);
  }
  if (exportedSubdomain === undefined && (advanced || !subdomain))
    subdomain = trimmed(await ask("WORKERS_SUBDOMAIN", "your account's workers.dev subdomain (the <x> in *.<x>.workers.dev)", subdomain));
  if (subdomain && !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(subdomain))
    throw new Error("WORKERS_SUBDOMAIN must be a lowercase DNS label. Nothing was saved.");

  const savedHost = trimmed(saved.WORKER_HOSTNAME);
  const exportedHost = bootstrapOverride(processEnv, "WORKER_HOSTNAME");
  // A previously generated workers.dev default follows the chosen subdomain. An explicit custom host does not.
  const generated = !savedHost || (savedSubdomain && savedHost === defaultWorkerHostname(savedSubdomain));
  let host = exportedHost ?? (generated ? (subdomain ? defaultWorkerHostname(subdomain) : "") : savedHost);
  if (exportedHost === undefined && (advanced || !host))
    host = trimmed(await ask("WORKER_HOSTNAME", "public dashboard hostname", host));
  if (!host || host.length > 253 || !host.includes(".") || !host.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))
    throw new Error("WORKER_HOSTNAME must be a lowercase DNS hostname. Nothing was saved.");
  if (host.endsWith(".workers.dev") && (!subdomain || host !== defaultWorkerHostname(subdomain)))
    throw new Error("WORKER_HOSTNAME does not match this workers.dev subdomain. Nothing was saved.");
  notice(`dashboard hostname ${host}`);
  return { CLOUDFLARE_ACCOUNT_ID: account, WORKERS_SUBDOMAIN: subdomain, WORKER_HOSTNAME: host };
}

/** Only a confirmed absence is a new Worker. Unknown or malformed settings must never authorize new keys. */
export async function inspectBootstrapWorker(api: BootstrapApi, account: string, minted: string[]) {
  const worker = await api.getWorkerService(account, WORKER_NAME);
  if (worker === null) return { workerExists: false, kept: [] as string[] };
  if (!worker || typeof worker !== "object" || Array.isArray(worker))
    throw new Error("Cloudflare returned an invalid Worker service response.");
  const candidates = minted.filter((name) => name !== "BETTER_AUTH_BOOTSTRAP_TOKEN");
  if (!candidates.length) return { workerExists: true, kept: [] as string[] };
  const settings = await api.request("GET", `/accounts/${account}/workers/scripts/${WORKER_NAME}/settings`);
  const bindings = (settings as { bindings?: unknown } | null)?.bindings;
  if (!Array.isArray(bindings) || bindings.some((binding) => !binding || typeof binding !== "object" ||
    typeof binding.name !== "string" || typeof binding.type !== "string"))
    throw new Error("Cloudflare returned invalid Worker secret settings.");
  const kept = candidates.filter((name) => bindings.some((binding) => binding.type === "secret_text" && binding.name === name));
  return { workerExists: true, kept };
}

export function bootstrapAccessChoice(saved: SetupEnv, processEnv: SetupEnv, hasApiToken: boolean, accountEmail: string) {
  const override = bootstrapOverride(processEnv, "ACCESS_EMAILS");
  const emails = override ?? trimmed(saved.ACCESS_EMAILS ?? (hasApiToken ? accountEmail : ""));
  return { emails, ask: hasApiToken && override === undefined, requiresToken: Boolean(emails && !hasApiToken) };
}
