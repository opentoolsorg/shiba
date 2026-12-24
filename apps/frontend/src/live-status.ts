/**
 * Live deployment status reads shared by the Integrations, Settings, and
 * Analytics surfaces. Every hook settles to an explicit state — data, an
 * error, or "route dark" — so a panel reports what the deployment proves
 * and never renders optimistic state.
 */

import type { AuthSnapshot, ChannelSetupStatuses, OutboxEntry, PaidWorkspacePlanId, SpineEvent, UsageBreakdown, UsageBreakdownPeriod, WorkspaceBilling } from "@shiba/shared";
import { MAX_SPINE_EVENTS } from "@shiba/shared";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { AgentPrincipal, InboxMailbox } from "./types";
import { fetchEarly } from "./early-reads";
import { POLL_REQUEST_TIMEOUT_MS } from "./polling";
import { teamWorkspaceHeaders } from "./team-workspaces-client";

/** Wire shape of `GET /api/setup/status` (backend `setup-status.ts`): presence facts and counts, never secret values. */
export interface SetupStatus {
  /** Present on current backends; optional so older local fixtures or deployments remain parseable. */
  channels?: ChannelSetupStatuses;
  slack: { signingSecret: boolean; botToken: boolean; approvers: number; channelRepos: boolean };
  github: { token: boolean; app: boolean; publish: boolean; webhookSecret: boolean };
  linear: { webhookSecret: boolean; apiToken: boolean; defaultRepo: boolean };
  slackVerification: { signingSecret: boolean };
  teams?: {
    appId: boolean;
    appPassword: boolean;
    tenantId: boolean;
    workspaceId: boolean;
    approvers: number;
    channelRepos: boolean;
  };
  gateway: { id: string; token: boolean; reachable: "yes" | "unauthorized" | "error" | "unknown"; hostedAccessStopped?: boolean };
  access: { required: boolean };
  betterAuth: { configured: boolean };
  models: { orchestrator: string; coding: string; harness: string; roles: RoleModelWire[] };
  automations: { enabled: boolean; typeSafe: boolean };
  mailbox: { addressOverride: boolean; sendEnabled: boolean };
  transactionalEmail: { senderConfigured: boolean; queueBound: boolean };
  modelRoute?: { ready: boolean; via: "personal-provider" | "gateway" | "connection" | null; fix: { kind: string; label: string; href: string } | null };
  toolSetup?: { id: string; label: string; ready: boolean; env: string }[];
  doctor: SetupDoctorWire;
}

export interface SetupDoctorWire {
  ok: boolean;
  checkedAt: number;
  findings: { id: string; severity: "ok" | "warn" | "error"; message: string; fix?: string }[];
  roles: {
    role: string;
    harness: string;
    model: string;
    connectionId: string | null;
    ok: boolean;
    message?: string;
    fix?: string;
  }[];
}

/**
 * One `models.roles[]` entry — the backend's RoleModelStatus
 * (agents/roles.ts) served verbatim. `source` says which env layer the
 * resolved pair came from; `error` marks a broken pin.
 */
export interface RoleModelWire {
  role: string;
  source: "dashboard" | "role-map" | "role-env" | "connection-default" | "default";
  connectionId?: string;
  harness: string;
  model: string;
  error?: string;
}

/**
 * Wire shape of one `agents[]` entry from `GET /api/agents` — the backend's
 * AgentCliInfo (harness/catalog.ts) served verbatim. Projected locally: the
 * dashboard must not import `apps/backend` sources.
 */
export interface AgentCliEntry {
  id: string;
  label: string;
  binary: string;
  version: string;
  defaultModel: string;
  credential: {
    kind: "ai-gateway-byok" | "worker-secret" | "oauth-signin";
    label: string;
    /** true = secret present, false = missing, null = not introspectable. */
    configured: boolean | null;
    setupHint: string | null;
  };
  docsUrl: string;
}

export interface AgentsDirectory {
  agents: AgentCliEntry[];
  principals: AgentPrincipal[];
}

/** One fetch's settled state: still in flight, failed, or carrying data. */
export type LoadState<T> =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "data"; data: T };

const inflightGets = new Map<string, Promise<Response>>();

/**
 * `generation` is the caller's own "my data may have changed" counter (a
 * refresh token, a reload attempt), prefixed with the caller's name so two
 * callers of one path never share a generation by coincidence. Reads only ever
 * join reads of the same generation, so a refresh, a socket hint or a reload after a write always
 * issues a request and never reuses an older answer. The key ignores only what
 * never changes the server's answer: `session=default` (the backend resolves an
 * absent session and the default session to the same store). The workspace
 * selector header does change the answer, so it is part of the key.
 */
function sharedGetKey(path: string, options: SharedGetOptions): string {
  const [pathname, query = ""] = path.split("?", 2);
  const params = new URLSearchParams(query);
  if (params.get("session") === "default") params.delete("session");
  params.sort();
  const rest = params.toString();
  return `${options.headers?.["X-Shiba-Workspace"] ?? ""}|${options.generation ?? ""}|${pathname}${rest ? `?${rest}` : ""}`;
}

/**
 * The generation for a caller's `count`-th change signal. The first load of
 * every caller has none (nothing has signalled yet), so first-paint loaders of
 * one resource still join each other; later ones carry the caller's own name so
 * two callers' counters never match by coincidence.
 */
export function sharedGetGeneration(caller: string, count: number): string | undefined {
  return count === 0 ? undefined : `${caller}:${count}`;
}

export interface SharedGetOptions {
  headers?: Record<string, string>;
  generation?: number | string;
}

/**
 * A successful read stays joinable this long after it answers, for the same
 * generation only: first-paint loaders re-run when a dependency flips (the
 * session API becomes available, a flag settles) without anything having
 * changed, so the second caller often lands just after the first has settled.
 * Failures are never reused.
 */
const SHARED_GET_REUSE_MS = 500;

/**
 * Concurrent identical read-only GETs share one network request; every caller
 * still reads its own cloned body, and its own abort signal only detaches that
 * caller. Used where several hooks load the same resource on first paint.
 */
export function fetchSharedGet(path: string, signal?: AbortSignal, options: SharedGetOptions = {}): Promise<Response> {
  const key = sharedGetKey(path, options);
  let shared = inflightGets.get(key);
  if (!shared) {
    // A generation says that the data may have changed, so only a first read takes the early answer.
    const request = (options.generation === undefined ? fetchEarly : fetch)(path, {
      credentials: "same-origin",
      cache: "no-store",
      // Without a limit, a request that never answers stays in the map, and every later read joins it.
      signal: AbortSignal.timeout(POLL_REQUEST_TIMEOUT_MS),
      ...(options.headers ? { headers: options.headers } : {}),
    });
    shared = request;
    inflightGets.set(key, request);
    const clear = () => {
      if (inflightGets.get(key) === request) inflightGets.delete(key);
    };
    request.then(
      (response) => {
        if (response.ok) window.setTimeout(clear, SHARED_GET_REUSE_MS);
        else clear();
      },
      clear,
    );
  }
  const mine = shared.then((response) => (typeof response.clone === "function" ? response.clone() : response));
  if (!signal) return mine;
  return new Promise<Response>((resolve, reject) => {
    const abort = () => reject(new DOMException("Aborted", "AbortError"));
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    mine.then(resolve, reject);
  });
}

/** Forget every shared read, so a test that stubs fetch never joins the previous test's answer. */
export function clearSharedGets(): void {
  inflightGets.clear();
}

const REVALIDATE_JOIN_MS = 500;

const SHARED_USE_API_JSON_PATHS = new Set(["/api/agents", "/api/setup/status"]);

function useApiJson<T>(path: string, enabled = true, workspaceId?: string): {
  state: LoadState<T>;
  reload: () => void;
  /** Reload for entering a view: skipped when a read started under half a second ago. */
  revalidate: () => void;
  /** True while a fetch is in flight — pollers must wait for it to settle. */
  inFlight: boolean;
} {
  const [state, setState] = useState<LoadState<T>>({ kind: "loading" });
  const [inFlight, setInFlight] = useState(enabled);
  const [attempt, setAttempt] = useState(0);
  const lastStart = useRef(0);
  const instance = useId();
  useEffect(() => {
    if (!enabled) {
      setState({ kind: "loading" });
      setInFlight(false);
      return;
    }
    lastStart.current = Date.now();
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12_000);
    let cancelled = false;
    setInFlight(true);
    void (SHARED_USE_API_JSON_PATHS.has(path)
      ? fetchSharedGet(path, controller.signal, { generation: sharedGetGeneration(`reload:${instance}`, attempt), headers: teamWorkspaceHeaders(workspaceId) })
      : fetch(path, { credentials: "same-origin", signal: controller.signal, cache: "no-store", headers: teamWorkspaceHeaders(workspaceId) })
    )
      .then(async (response) => {
        if (!response.ok) throw new Error(`GET ${path} failed: ${response.status}`);
        const body = (await response.json()) as T;
        if (body === null || typeof body !== "object") {
          throw new Error(`GET ${path} did not return a JSON object.`);
        }
        if (!cancelled) setState({ kind: "data", data: body });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const aborted = error instanceof DOMException && error.name === "AbortError";
        setState({
          kind: "error",
          message: aborted
            ? `GET ${path} timed out. Retry.`
            : error instanceof Error
              ? error.message
              : String(error),
        });
      })
      .finally(() => {
        window.clearTimeout(timer);
        if (!cancelled) setInFlight(false);
      });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [path, attempt, enabled, instance, workspaceId]);
  const reload = useCallback(() => {
    setInFlight(true);
    setAttempt((n) => n + 1);
  }, []);
  // A reload for entering a view, not for a change: skipped while the hook is
  // off (it loads when enabled) or a read that just started is still fresh.
  const revalidate = useCallback(() => {
    if (enabled && Date.now() - lastStart.current >= REVALIDATE_JOIN_MS) reload();
  }, [enabled, reload]);
  return { state: enabled ? state : { kind: "loading" }, reload, revalidate, inFlight: enabled && inFlight };
}

export function useSetupStatus(): {
  state: LoadState<SetupStatus>;
  reload: () => void;
  inFlight: boolean;
} {
  return useApiJson<SetupStatus>("/api/setup/status");
}

export function useAgentsDirectory(enabled = true, workspaceId?: string): {
  state: LoadState<AgentsDirectory>;
  reload: () => void;
  revalidate: () => void;
  inFlight: boolean;
} {
  return useApiJson<AgentsDirectory>("/api/agents", enabled, workspaceId);
}

/** GET /api/whoami — the dashboard's signed-in identity and which auth lane proved it. */
export interface WhoamiWire {
  agent: string;
  auth?: "better-auth" | "access" | "none";
}

export function useWhoami(): {
  state: LoadState<WhoamiWire>;
  reload: () => void;
  inFlight: boolean;
} {
  return useApiJson<WhoamiWire>("/api/whoami");
}

export function useMailboxes(): {
  state: LoadState<{ mailboxes: InboxMailbox[] }>;
  reload: () => void;
} {
  return useApiJson<{ mailboxes: InboxMailbox[] }>("/api/mailboxes");
}

/**
 * Wire shape of `GET /api/usage` — daily aggregates over the retained run
 * store plus the deployment's optional daily budget. Every token/cost field
 * is optional: the backend only reports what harnesses emitted, so an
 * absent field means "not reported", not zero.
 */
export interface UsageGroupWire {
  harness: string | null;
  provider: string | null;
  role: string | null;
  runs: number;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
}

export interface UsageDayWire {
  date: string;
  runs: number;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  computeCostUsd?: number;
  computeCpuSeconds?: number;
  computeRamGbSeconds?: number;
  computeDiskGbSeconds?: number;
  groups: UsageGroupWire[];
}

export interface UsageBudgetPeriodWire {
  llmUsd: number;
  computeUsd: number;
  totalUsd: number;
  limitUsd: number | null;
  remainingUsd: number | null;
  reached: boolean;
  startsAt: number;
  resetsAt: number;
}

export interface UsageBudgetPolicyWire {
  dailyLimitUsd: number | null;
  monthlyLimitUsd: number | null;
  perRunLimitUsd: number | null;
  onExceed: "stop" | "ask";
  updatedAt: number;
  updatedBy: string;
}

export interface UsageBudgetWire {
  policy: UsageBudgetPolicyWire;
  today: UsageBudgetPeriodWire;
  month: UsageBudgetPeriodWire;
  blocked: boolean;
  blockedPeriods: ("daily" | "monthly")[];
}

export interface UsageReportWire {
  generatedAt: number;
  timezone: string;
  budgetUsd: number | null;
  budget?: UsageBudgetWire;
  days: UsageDayWire[];
}

export type UsageBudgetPolicyInput = Pick<
  UsageBudgetPolicyWire,
  "dailyLimitUsd" | "monthlyLimitUsd" | "perRunLimitUsd" | "onExceed"
>;

/** PUT /api/usage/budget — save the spending limits. Throws on non-2xx. */
export async function putUsageBudgetPolicy(
  input: UsageBudgetPolicyInput,
  sessionId?: string,
  sessionApiAvailable = false,
): Promise<UsageBudgetPolicyWire> {
  const path = sessionApiAvailable && sessionId !== undefined
    ? `/api/usage/budget?session=${encodeURIComponent(sessionId)}`
    : "/api/usage/budget";
  const response = await fetch(path, {
    method: "PUT",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...input, updatedAt: 0, updatedBy: "dashboard" }),
  });
  const body = (await response.json().catch(() => null)) as { policy?: UsageBudgetPolicyWire; error?: string } | null;
  if (!response.ok || body?.policy === undefined) {
    throw new Error(body?.error ?? `PUT ${path} failed: ${response.status}`);
  }
  return body.policy;
}

export function useUsageReport(
  sessionId: string,
  sessionApiAvailable: boolean,
): { state: LoadState<UsageReportWire>; reload: () => void; inFlight: boolean } {
  const path = sessionApiAvailable
    ? `/api/usage?session=${encodeURIComponent(sessionId)}`
    : "/api/usage";
  const result = useApiJson<UsageReportWire>(path);
  const state = useMemo<LoadState<UsageReportWire>>(
    () => (result.state.kind === "data" ? { kind: "data", data: normalizeUsageReport(result.state.data) } : result.state),
    [result.state],
  );
  return { ...result, state };
}

/** Older or partial backends can omit the lists; default them here so the usage page never reads an undefined array. */
function normalizeUsageReport(report: UsageReportWire): UsageReportWire {
  const days = Array.isArray(report.days) ? report.days : [];
  return {
    ...report,
    budgetUsd: report.budgetUsd ?? null,
    days: days.map((day) => (Array.isArray(day.groups) ? day : { ...day, groups: [] })),
  };
}

// ---------------------------------------------------------------------------
// Workspace credits (GET /api/billing, POST /api/billing/checkout|portal)
// ---------------------------------------------------------------------------

function billingPath(path: string, sessionId: string, sessionApiAvailable: boolean, workspaceId?: string | null): string {
  const params: string[] = [];
  if (sessionApiAvailable) params.push(`session=${encodeURIComponent(sessionId)}`);
  if (workspaceId) params.push(`workspace=${encodeURIComponent(workspaceId)}`);
  return params.length ? `${path}?${params.join("&")}` : path;
}

export function useWorkspaceBilling(
  sessionId: string,
  sessionApiAvailable: boolean,
  workspaceId?: string | null,
): { state: LoadState<{ billing?: WorkspaceBilling }>; reload: () => void } {
  return useApiJson<{ billing?: WorkspaceBilling }>(billingPath("/api/billing", sessionId, sessionApiAvailable, workspaceId), true, workspaceId ?? undefined);
}

/** GET /api/usage/breakdown — spend by person, employee, thread, automation and model. */
export function useUsageBreakdown(
  sessionId: string,
  sessionApiAvailable: boolean,
  days: UsageBreakdownPeriod,
  workspaceId?: string | null,
): { state: LoadState<{ breakdown?: UsageBreakdown | null; reason?: string }>; reload: () => void } {
  const base = billingPath("/api/usage/breakdown", sessionId, sessionApiAvailable, workspaceId);
  return useApiJson<{ breakdown?: UsageBreakdown | null; reason?: string }>(`${base}${base.includes("?") ? "&" : "?"}days=${days}`, true, workspaceId ?? undefined);
}

/** POST a billing action and return the Stripe-hosted URL to open. Throws with the Worker's message. */
async function billingRedirect(path: string, body: unknown, workspaceId?: string | null): Promise<string> {
  const response = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", ...teamWorkspaceHeaders(workspaceId ?? undefined) },
    body: JSON.stringify(body),
  });
  const result = (await response.json().catch(() => null)) as { url?: string; error?: string } | null;
  if (!response.ok || typeof result?.url !== "string" || !result.url.startsWith("https://")) {
    throw new Error(result?.error ?? `POST ${path} failed: ${response.status}`);
  }
  return result.url;
}

export function startWorkspaceTopUp(amountUsd: number, sessionId: string, sessionApiAvailable: boolean, workspaceId?: string | null): Promise<string> {
  return billingRedirect(billingPath("/api/billing/checkout", sessionId, sessionApiAvailable, workspaceId), { amountUsd }, workspaceId);
}

export function openWorkspaceBillingPortal(sessionId: string, sessionApiAvailable: boolean, workspaceId?: string | null): Promise<string> {
  return billingRedirect(billingPath("/api/billing/portal", sessionId, sessionApiAvailable, workspaceId), {}, workspaceId);
}

/** Subscription Checkout for a Shiba Cloud plan; resolves to the Stripe-hosted URL. */
export function startWorkspacePlanCheckout(plan: PaidWorkspacePlanId, sessionId: string, sessionApiAvailable: boolean, workspaceId?: string | null): Promise<string> {
  return billingRedirect(billingPath("/api/billing/plan/checkout", sessionId, sessionApiAvailable, workspaceId), { plan }, workspaceId);
}

/** Starts the one free trial for a team workspace. Throws with the Worker's message. */
export async function startWorkspacePlanTrial(sessionId: string, sessionApiAvailable: boolean, workspaceId?: string | null): Promise<void> {
  const path = billingPath("/api/billing/plan/trial", sessionId, sessionApiAvailable, workspaceId);
  const response = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", ...teamWorkspaceHeaders(workspaceId ?? undefined) },
    body: "{}",
  });
  if (!response.ok) {
    const result = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(result?.error ?? `POST ${path} failed: ${response.status}`);
  }
}

// ---------------------------------------------------------------------------
// Activity report (GET /api/activity)
// ---------------------------------------------------------------------------

/** One KPI's current-vs-previous window; null = the backend has no data for it. */
export interface ActivityMetricWire {
  now: number | null;
  last: number | null;
}

/** Wire shape of `GET /api/activity` — workspace activity aggregates. */
export interface ActivityReportWire {
  generatedAt: number;
  period: { from: number; to: number };
  previous: { from: number; to: number };
  projects: string[];
  members: string[];
  metrics: {
    contribution: ActivityMetricWire;
    issuesDetected: ActivityMetricWire;
    prsContributed: ActivityMetricWire;
    prsMerged: ActivityMetricWire;
    feedbackLoops: ActivityMetricWire;
    agentHours: ActivityMetricWire;
  };
  /** UTC days oldest-first across the trailing 52-week window. */
  contribution: { date: string; count: number }[];
  pullRequests: {
    total: { date: string; count: number }[];
    byMember: { member: string; count: number }[];
  };
}

/** Filters for the activity report; `project`/`member` are omitted when unset. */
export interface ActivityReportQuery {
  days?: number;
  from?: number;
  to?: number;
  runtime: "all" | "cloud" | "local";
  project?: string;
  member?: string;
}

export function useActivityReport(
  sessionId: string,
  sessionApiAvailable: boolean,
  query: ActivityReportQuery,
): { state: LoadState<ActivityReportWire>; reload: () => void; inFlight: boolean } {
  const params = new URLSearchParams();
  if (query.from !== undefined && query.to !== undefined) {
    params.set("from", String(query.from));
    params.set("to", String(query.to));
  } else {
    params.set("days", String(query.days ?? 30));
  }
  params.set("runtime", query.runtime);
  if (query.project) params.set("project", query.project);
  if (query.member) params.set("member", query.member);
  if (sessionApiAvailable) params.set("session", sessionId);
  return useApiJson<ActivityReportWire>(`/api/activity?${params.toString()}`);
}

// ---------------------------------------------------------------------------
// Model config (Project 4 — purpose-aware model routing) + spine (P9)
// ---------------------------------------------------------------------------

/** Wire shape of one `connections[]` entry — the ModelConfig DO's record. */
export interface ModelConnectionWire {
  id: string;
  service: string;
  displayName: string;
  status: "unconfigured" | "ready" | "invalid" | "disabled";
  credentialRef: string | null;
  lastCheckedAt?: number | null;
}

/** Wire shape of the purpose policy — purpose → Workers AI model id. */
export interface PurposePolicyWire {
  version: number;
  models: Partial<Record<string, string>>;
  rolePins?: Partial<Record<string, { harness: string; model?: string }>>;
  updatedAt: number;
}

export interface ModelConfigWire {
  connections: ModelConnectionWire[];
  connectionOrder: string[];
  policy: PurposePolicyWire;
  purposes: string[];
  effectiveRoles?: RoleModelWire[];
}

export function useModelConfig(enabled = true): {
  state: LoadState<ModelConfigWire>;
  reload: () => void;
  revalidate: () => void;
  inFlight: boolean;
} {
  return useApiJson<ModelConfigWire>("/api/model-config", enabled);
}

/** One ready connection as the coding-model picker lists it (state/model-pickers.ts). */
export interface ConnectionOption {
  id: string;
  label: string;
  service: string;
  status: ModelConnectionWire["status"];
}

/**
 * Only `ready` connections feed the coding pickers — an unverified or
 * disabled credential path must not offer models the run can't pay for.
 */
export function readyConnectionOptions(connections: ModelConnectionWire[]): ConnectionOption[] {
  return connections
    .filter((c) => c.status === "ready")
    .map((c) => ({
      id: c.id,
      label: `${c.displayName} · ${c.service}`,
      service: c.service,
      status: c.status,
    }));
}

/**
 * Offer only models the backend would accept: the provider namespace must
 * have a ready connection — and match the selected one when one is picked.
 * No ready connection means no filter (the catalog is still informative).
 */
export function codingModelOptions(
  models: string[],
  connections: ConnectionOption[],
  connectionId: string,
): string[] {
  const selected = connections.find((c) => c.id === connectionId);
  const allowedProviders = new Set((selected ? [selected] : connections).map((c) => c.service));
  return [
    ...new Set(
      allowedProviders.size === 0
        ? models
        : models.filter((m) => allowedProviders.has(m.slice(0, m.indexOf("/")))),
    ),
  ];
}

/** One spine event — the orchestrator's durable decision record (P9). */
export type SpineEventWire = Omit<SpineEvent, "kind" | "payload"> & {
  /** Loose on purpose: the renderer must tolerate kinds newer than this build. */
  kind: string;
  payload?: Record<string, unknown>;
};

/** One outbox row — a side effect the orchestrator owes. */
export type OutboxEntryWire = OutboxEntry;

export interface SpineWire {
  events: SpineEventWire[];
  outbox: OutboxEntryWire[];
  executionBudget?: {
    accounting: "harness_reported";
    spentUsd: number;
    reportedRuns: number;
    unreportedRuns: number;
    dailyLimitUsd?: number;
    limitReached: boolean;
    activeRuns: number;
    maxConcurrentRuns: number;
    dispatchAvailable: boolean;
  };
  /** Log-window markers the since-parameterized route adds. */
  earliestSeq?: number;
  latestSeq?: number;
  totalEvents?: number;
}

/** Merge an incremental or replayed page without duplicating/staling sequence entries. */
export function mergeSpineEvents(
  current: SpineEventWire[],
  incoming: SpineEventWire[],
  maxEvents = MAX_SPINE_EVENTS,
): SpineEventWire[] {
  const bySeq = new Map<number, SpineEventWire>();
  for (const event of current) bySeq.set(event.seq, event);
  for (const event of incoming) {
    const prior = bySeq.get(event.seq);
    if (prior === undefined || event.at >= prior.at) bySeq.set(event.seq, event);
  }
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq).slice(-maxEvents);
}

/**
 * Spine poller with an incremental cursor: after the first snapshot it
 * asks for `?since=<last seen seq>` and merges by seq — the route used
 * to resend the whole retained log every 5s. The accumulated buffer
 * lives outside render state so an error-then-recover poll keeps the
 * history it already had; a rotated log (earliestSeq past the cursor)
 * forces a full resync.
 */
export function useSpine(
  sessionId: string,
  sessionApiAvailable: boolean,
): { state: LoadState<SpineWire>; reload: () => void; inFlight: boolean } {
  const base = sessionApiAvailable
    ? `/api/spine?session=${encodeURIComponent(sessionId)}`
    : "/api/spine";
  const [state, setState] = useState<LoadState<SpineWire>>({ kind: "loading" });
  const [inFlight, setInFlight] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const buffer = useRef<{ base: string; seq: number | null; events: SpineEventWire[] }>({
    base,
    seq: null,
    events: [],
  });
  useEffect(() => {
    // A new session target owns a different log — the cursor can't cross it.
    if (buffer.current.base !== base) buffer.current = { base, seq: null, events: [] };
    const since = buffer.current.seq;
    const path = since === null ? base : `${base}${base.includes("?") ? "&" : "?"}since=${since}`;
    let cancelled = false;
    setInFlight(true);
    void fetch(path)
      .then(async (response) => {
        if (!response.ok) throw new Error(`GET ${path} failed: ${response.status}`);
        return (await response.json()) as SpineWire;
      })
      .then((body) => {
        if (cancelled) return;
        if (since !== null && body.earliestSeq !== undefined && body.earliestSeq > since + 1) {
          // The server pruned past the cursor — merging would leave a
          // gap; drop it and let the next fetch resync from the tail.
          buffer.current = { base, seq: null, events: [] };
          setAttempt((n) => n + 1);
          return;
        }
        const latest =
          body.latestSeq ??
          (body.events.length > 0 ? body.events[body.events.length - 1]!.seq : (since ?? 0));
        buffer.current = {
          base,
          seq: latest,
          events: mergeSpineEvents(buffer.current.events, body.events),
        };
        setState({ kind: "data", data: { ...body, events: buffer.current.events } });
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setState({
            kind: "error",
            message: error instanceof Error ? error.message : String(error),
          });
        }
      })
      .finally(() => {
        if (!cancelled) setInFlight(false);
      });
    return () => {
      cancelled = true;
    };
  }, [base, attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { state, reload, inFlight };
}
