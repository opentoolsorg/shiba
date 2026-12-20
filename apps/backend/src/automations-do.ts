/**
 * Durable Object that owns automation records and the fire path.
 * Workspace instances share trigger accounting within their own scope.
 */
import { APPROVAL_TTL_MS } from "./pending-approvals.js";
import { LOCAL_INTAKE_HEADER } from "@shiba/shared";
import { signInternalRequest } from "./edge-identity.js";
import { listAutomationWorkflowRuns } from "./platform/automation-workflow-store.js";
import { blockedWritesFor } from "./dry-run.js";
import type { DryRunBlockedAction } from "@shiba/shared";
import { MAX_APPROVED_TASK_CHARS } from "./task-limits.js";
import { generateInboundSecret, verifyInboundSignature } from "./webhooks/inbound-signing.js";
import { openInboundSecret, sealInboundSecret } from "./webhooks/secrets.js";
import { computeNextRunAt } from "./automation-schedules.js";
import { getAgentByName } from "agents/routing";
import {
  prHeadReviewDedupeKey,
  prOwnerStorageKey,
  type PrOwnerRecord,
} from "@shiba/shared";
import { reviewerTask } from "./review/prompt.js";
import {
  automationThreadKey,
  fireMatchingAutomations,
  buildAutomationTask,
  githubWebhookToEvent,
  linearEventToAutomation,
  slackEventToAutomation,
  type FireAutomationDeps,
  type QueueAutomationRunInput,
} from "./automation-runner.js";
import { isGitHubPublishConfigured } from "./github-auth.js";
import {
  AutomationStore,
  AUTOMATION_OCCURRENCE_HISTORY_LIMIT,
  automationsEnabled,
  collectDueSchedules,
  createAutomation,
  matchAutomationEvent,
  recordSkip,
  isValidAutomationTimeZone,
  recordTrigger,
  parseAutomationWebhookPath,
  validateCron,
  verifyWebhookSecret,
  type Automation,
  type AutomationMatchEvent,
  type CreateAutomationInput,
  type ScheduleOccurrence,
  reviewedSkillPinSha256,
} from "./automations.js";
import type { Env } from "./env.js";
import { InputError } from "./security.js";
import {
  ROUTINE_WATCH_LEASE_MS,
  acknowledgeRoutineWatchState,
  applyRoutineWatchProbe,
  probeRoutineWatch,
  type RoutineWatchChange,
} from "./routine-watch.js";
import { orchestratorFor } from "./platform/do-resolver.js";
import { AutomationsScope } from "./platform/automations-scope.js";
import { readPrOwner } from "./pr-owner-index.js";
import { sha256Hex } from "./agent-tokens.js";
import { getCustomAgentById } from "./custom-agents-store.js";
import { DASHBOARD_ORG_ID } from "./org-request-auth.js";
import { log } from "./obs/log.js";
import {
  conversationReminderInputSchema,
  routineDeliveryInputSchema,
  ROUTINE_DELIVERY_LIMITS,
  type ConversationReminder,
  type RoutineDeliveryReceipt,
} from "@shiba/shared";
import {
  addReminder,
  conversationRemindersEnabled,
  dueReminders,
  listReminders,
  settleReminder,
} from "./conversation-reminders.js";

export interface AutomationsState {
  items: Automation[];
}

export interface OrchestratorStub {
  fetch: (request: Request) => Promise<Response>;
}

const REMINDERS_KEY = "conversation-reminders";
/** Reminders fired per tick; the rest wait for the next tick. */
const REMINDERS_PER_TICK = 25;
/** A reminder whose conversation stays unreachable this long after its time is marked failed. */
const REMINDER_GIVE_UP_MS = 24 * 60 * 60_000;
const WEBHOOK_BATCH_PREFIX = "webhook-batch:";
const WEBHOOK_QUEUE_INTENT_PREFIX = "webhook-queue-intent:";
const WEBHOOK_MAX_BODY_BYTES = 32_000;
const WEBHOOK_MAX_BATCH_BODIES = 32;
// Leave room below Durable Object's 128 KiB value limit for record metadata.
const WEBHOOK_MAX_BATCH_BYTES = 96_000;
const WEBHOOK_RETRY_BASE_MS = 30_000;
const WEBHOOK_RETRY_MAX_MS = 300_000;

interface WebhookBatch {
  bodies: string[];
  firstAt: number;
  windowSeconds: number;
  /** Persisted before queue I/O; a frozen batch cannot accept new payloads. */
  commandId?: string;
  attempts?: number;
  retryAt?: number;
  approvalId?: string;
  chargedAt?: number;
}

interface WebhookQueueIntent extends Omit<QueueAutomationRunInput, "task"> {
  prompt: string;
}

class QueueFailure extends Error {
  constructor(message: string, readonly retryable: boolean) { super(message); }
}

/** Read the authenticated webhook without allocating an unbounded request body. */
async function webhookBody(request: Request): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    bytes += chunk.value.byteLength;
    if (bytes > WEBHOOK_MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(chunk.value);
  }
  const joined = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(joined);
}
const DEDUPE_PREFIX = "dedupe:";
const GITHUB_PAYLOAD_PREFIX = "github-payload-replay:";
const DEDUPE_TTL_MS = 3_600_000;
const DEDUPE_GC_INTERVAL_MS = 60_000;
const DEDUPE_GC_STATE_KEY = "automation-dedupe-gc:last-success";
const DEDUPE_GC_DELETE_LIMIT = 128;

async function queueOnOrchestrator(
  stub: OrchestratorStub,
  input: {
    routineRun?: QueueAutomationRunInput["routineRun"];
    repoUrl: string;
    executionTarget?: QueueAutomationRunInput["executionTarget"];
    task: string;
    publishPullRequest: boolean;
    threadKey: string;
    role?: string;
    codingModel?: string;
    commandId?: string;
    customAgentId?: string;
    expectedCustomAgentVersion?: number;
    orgId?: string;
  },
  env?: Env,
): Promise<{ approvalId: string; deduped?: boolean }> {
  const request = new Request("https://internal/api/runs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(30_000),
  });
  if (input.routineRun && env) {
    request.headers.set(
      LOCAL_INTAKE_HEADER,
      `routine:${encodeURIComponent(input.routineRun.automationId)}:${input.routineRun.test ? "test" : "scheduled"}${input.routineRun.dryRun ? ":dry" : ""}`,
    );
    await signInternalRequest(request, env);
  }
  const queued = await stub.fetch(request);
  if (!queued.ok) throw new QueueFailure(
    `Queue failed (${queued.status}).`,
    queued.status === 408 || queued.status === 429 || queued.status >= 500,
  );
  const body = (await queued.json().catch(() => ({}))) as { approvalId?: string; deduped?: boolean };
  if (typeof body.approvalId !== "string" || !body.approvalId) {
    throw new QueueFailure("Orchestrator did not return an approval id.", true);
  }
  return { approvalId: body.approvalId, deduped: body.deduped === true };
}

async function resolveOnOrchestrator(
  stub: OrchestratorStub,
  input: { threadKey: string; approvalId: string; approved: boolean; decidedBy: string },
): Promise<void> {
  const resolved = await stub.fetch(
    new Request("https://internal/api/approvals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(30_000),
    }),
  );
  if (!resolved.ok) throw new QueueFailure(
    `Auto-approve failed (${resolved.status}).`,
    // A pending approval returns 409 when all coding slots are busy.
    resolved.status === 408 || resolved.status === 409 || resolved.status === 429 || resolved.status >= 500,
  );
}

export class Automations {
  private readonly scope: AutomationsScope;
  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: Env,
  ) { this.scope = new AutomationsScope(ctx, env); }

  private storeFrom(items: Automation[]): AutomationStore {
    const store = new AutomationStore();
    for (const item of items) store.upsert(item);
    return store;
  }

  private async load(): Promise<AutomationStore> {
    const state = (await this.ctx.storage.get<AutomationsState>("state")) ?? { items: [] };
    return this.storeFrom(state.items);
  }

  /**
   * Merge the in-flight fire's accounting into the latest persisted state.
   * Queue calls yield to PATCH/DELETE requests, so replacing the old snapshot
   * after an await could undo a pause or resurrect a deleted automation.
   */
  private async mergeFireState(before: Automation[], after: Automation[]): Promise<void> {
    const beforeById = new Map(before.map((item) => [item.id, item]));
    const afterById = new Map(after.map((item) => [item.id, item]));
    await this.ctx.storage.transaction(async (transaction) => {
      const state = await transaction.get<AutomationsState>("state") ?? { items: [] };
      const items = state.items.map((latest) => {
        const base = beforeById.get(latest.id);
        const fired = afterById.get(latest.id);
        return base && fired ? mergeAutomationFireState(base, fired, latest) : latest;
      });
      await transaction.put("state", { items } satisfies AutomationsState);
    });
  }

  /**
   * Refresh persisted occurrence links from the orchestrator's retained approvals and runs.
   * These source listings are bounded (25 decided approvals, 500 recent runs); older
   * entries retain their last known state instead of claiming indefinite recovery.
   */
  private async reconcileScheduleOccurrences(orchestrator: OrchestratorStub, nowMs: number): Promise<void> {
    const state = await this.ctx.storage.get<AutomationsState>("state") ?? { items: [] };
    if (!state.items.some((item) => item.occurrences?.some((occurrence) => occurrence.approvalId))) return;
    try {
      const [approvalResponse, runResponse] = await Promise.all([
        orchestrator.fetch(new Request("https://internal/api/approvals", { method: "GET", signal: AbortSignal.timeout(10_000) })),
        orchestrator.fetch(new Request("https://internal/api/runs?limit=500&view=summary", { method: "GET", signal: AbortSignal.timeout(10_000) })),
      ]);
      if (!approvalResponse.ok || !runResponse.ok) return;
      const approvals = await approvalResponse.json() as { approvals?: { approvalId?: string; status?: string }[]; decided?: { approvalId?: string; status?: string }[] };
      const runs = await runResponse.json() as { runs?: { runId?: string; status?: string }[] };
      const pendingIds = new Set((approvals.approvals ?? []).map((item) => item.approvalId).filter((id): id is string => Boolean(id)));
      const decided = new Map((approvals.decided ?? []).flatMap((item) => item.approvalId ? [[item.approvalId, item.status ?? "unknown"] as const] : []));
      const runStatuses = new Map((runs.runs ?? []).flatMap((item) => item.runId && item.status ? [[item.runId, item.status] as const] : []));
      const trustProblems: Array<{ automation: Automation; outcome: "error" | "aborted" | "rejected" }> = [];
      await this.ctx.storage.transaction(async (transaction) => {
        const latest = await transaction.get<AutomationsState>("state") ?? { items: [] };
        const items = latest.items.map((automation) => {
          if (!automation.occurrences?.length) return automation;
          let changed = false;
          const occurrences = automation.occurrences.map((occurrence) => {
            if (!occurrence.approvalId) return occurrence;
            let outcome: "approval-pending" | "approved" | "rejected" | "running" | "completed" | "error" | "aborted" | "cancelled" | "expired" | undefined;
            if (pendingIds.has(occurrence.approvalId)) outcome = "approval-pending";
            else {
              const runStatus = occurrence.runId ? runStatuses.get(occurrence.runId) : undefined;
              const approvalStatus = decided.get(occurrence.approvalId);
              if (runStatus && ["pending", "running", "completed", "error", "aborted", "cancelled"].includes(runStatus)) {
                outcome = runStatus === "pending" ? "approved" : runStatus as "running" | "completed" | "error" | "aborted" | "cancelled";
              } else if (approvalStatus === "rejected") outcome = "rejected";
              else if (approvalStatus === "approved") outcome = "approved";
              else if (occurrence.outcome === "approval-pending" && nowMs - occurrence.updatedAt > APPROVAL_TTL_MS) {
                // A successful authoritative read no longer lists this known
                // approval, and its queue-time TTL has elapsed. Unknown queue
                // outcomes remain blocked until their receipt is recovered.
                outcome = "expired";
              }
            }
            if (!outcome || occurrence.outcome === outcome) return occurrence;
            changed = true;
            if ((outcome === "error" || outcome === "aborted" || outcome === "rejected") && automation.customAgentPin) {
              trustProblems.push({ automation, outcome });
            }
            const status: ScheduleOccurrence["status"] = outcome === "approval-pending" ? "queued" : outcome;
            return { ...occurrence, status, outcome, updatedAt: nowMs };
          });
          return changed ? { ...automation, occurrences } : automation;
        });
        if (items.some((item, index) => item !== latest.items[index])) {
          await transaction.put("state", { items } satisfies AutomationsState);
        }
      });
      await this.stopTrustOnProblems(trustProblems, nowMs);
    } catch {
      // A read-side reconciliation failure must not stall schedule dispatch;
      // the last known outcome and stable command receipt remain available.
    }
  }


  /**
   * Trusted mode fallback: a failed, aborted or rejected run of an agent's
   * routine stops that agent's trust grants. Best effort; it never blocks
   * schedule reconciliation.
   */
  private async stopTrustOnProblems(
    problems: ReadonlyArray<{ automation: Automation; outcome: "error" | "aborted" | "rejected" }>,
    nowMs: number,
  ): Promise<void> {
    if (problems.length === 0 || !this.env.AGENT_AUDIT) return;
    try {
      const { applyTrustFallback } = await import("./agent-builder/trust-check.js");
      for (const { automation, outcome } of problems) {
        const pin = automation.customAgentPin;
        if (!pin) continue;
        await applyTrustFallback(this.env.AGENT_AUDIT, { workspaceId: pin.orgId, employeeId: pin.id }, {
          kind: outcome === "rejected" ? "approval_rejected" : "run_failed",
        }, "trust:system", nowMs);
      }
    } catch {
      // Trust bookkeeping must not stall routines; grants are re-checked on every use.
    }
  }

  /** Lease and evaluate watched schedules before they can wake a model. */
  private async gateWatchedSchedules(
    due: Automation[],
    nowMs: number,
  ): Promise<{ automations: Automation[]; watches: NonNullable<Extract<AutomationMatchEvent, { kind: "schedule" }>["watches"]> }> {
    const automations: Automation[] = [];
    const watches: NonNullable<Extract<AutomationMatchEvent, { kind: "schedule" }>["watches"]> = {};
    for (const automation of due) {
      const matched = matchAutomationEvent(automation, { kind: "schedule", nowMs });
      const triggerIndex = matched?.triggerIndex ?? -1;
      const trigger = triggerIndex >= 0 ? automation.triggers[triggerIndex] : undefined;
      if (trigger?.kind !== "schedule" || !trigger.watch) {
        automations.push(automation);
        continue;
      }
      const stateKey = `t${triggerIndex}`;
      const leaseKey = `watch-lease:${automation.id}:${stateKey}`;
      const token = crypto.randomUUID();
      const claimed = await this.ctx.storage.transaction(async (transaction) => {
        const existing = await transaction.get<{ token: string; expiresAt: number }>(leaseKey);
        if (existing && existing.expiresAt > nowMs) return false;
        await transaction.put(leaseKey, { token, expiresAt: nowMs + ROUTINE_WATCH_LEASE_MS });
        return true;
      });
      if (!claimed) {
        await this.recordWatchGateSkip(automation, "Watch check already in progress.", nowMs);
        continue;
      }
      const watch = trigger.watch;
      const probe = await probeRoutineWatch(watch);
      const folded = await this.ctx.storage.transaction(async (transaction) => {
        const lease = await transaction.get<{ token: string; expiresAt: number }>(leaseKey);
        if (lease?.token !== token) return null;
        const state = await transaction.get<AutomationsState>("state") ?? { items: [] };
        const latest = state.items.find((item) => item.id === automation.id);
        const latestTrigger = latest?.triggers[triggerIndex];
        if (!latest || latestTrigger?.kind !== "schedule" || latestTrigger.watch?.url !== watch.url) {
          await transaction.delete(leaseKey);
          return null;
        }
        const change = applyRoutineWatchProbe(latest.watchStates?.[stateKey], probe, nowMs);
        let updated: Automation = {
          ...latest,
          watchStates: { ...(latest.watchStates ?? {}), [stateKey]: change.state },
        };
        if (change.action === "baseline") updated = recordSkip(updated, "Watch baseline recorded; the first observation does not wake the model.", nowMs);
        if (change.action === "unchanged") updated = recordSkip(updated, "Watched output unchanged; model was not woken.", nowMs);
        if (change.action === "error") updated = recordSkip(updated, change.state.lastError ?? "Watch check failed.", nowMs);
        await transaction.put("state", {
          items: state.items.map((item) => item.id === automation.id ? updated : item),
        } satisfies AutomationsState);
        await transaction.delete(leaseKey);
        return { automation: updated, change };
      });
      if (!folded) continue;
      if (folded.change.action === "changed") {
        watches[automation.id] = {
          kind: "url",
          url: watch.url,
          output: folded.change.output,
          outputHash: folded.change.outputHash,
          bytes: folded.change.bytes,
          attempts: folded.change.attempts,
        };
        automations.push(folded.automation);
      }
    }
    return { automations, watches };
  }

  /** Promote a changed hash only after its wake is durably queued. */
  private async acknowledgeWatchedWakes(
    results: Array<{ fired: boolean; automation: Automation }>,
    event: Extract<AutomationMatchEvent, { kind: "schedule" }>,
  ): Promise<void> {
    if (!event.watches) return;
    for (const result of results) {
      if (!result.fired) continue;
      const watch = event.watches[result.automation.id];
      if (!watch) continue;
      const triggerIndex = result.automation.triggers.findIndex((trigger) =>
        trigger.kind === "schedule" && trigger.watch?.kind === "url" && trigger.watch.url === watch.url
      );
      if (triggerIndex < 0) continue;
      const stateKey = `t${triggerIndex}`;
      await this.ctx.storage.transaction(async (transaction) => {
        const state = await transaction.get<AutomationsState>("state") ?? { items: [] };
        await transaction.put("state", {
          items: state.items.map((item) => item.id !== result.automation.id ? item : {
            ...item,
            watchStates: {
              ...(item.watchStates ?? {}),
              [stateKey]: acknowledgeRoutineWatchState(item.watchStates?.[stateKey], watch.outputHash),
            },
          }),
        } satisfies AutomationsState);
      });
    }
  }

  private async recordWatchGateSkip(automation: Automation, reason: string, nowMs: number): Promise<void> {
    await this.ctx.storage.transaction(async (transaction) => {
      const state = await transaction.get<AutomationsState>("state") ?? { items: [] };
      await transaction.put("state", {
        items: state.items.map((item) => item.id === automation.id ? recordSkip(item, reason, nowMs) : item),
      } satisfies AutomationsState);
    });
  }

  private fireDeps(orchestrator: OrchestratorStub, nowMs: number): FireAutomationDeps {
    return {
      ai: this.env.AI,
      model: this.env.ORCHESTRATOR_MODEL,
      typeSafeApiKey: this.env.TYPESAFE_API_KEY,
      nowMs,
      globalEnabled: automationsEnabled(this.env.AUTOMATIONS_ENABLED),
      canPublishPullRequest: isGitHubPublishConfigured(this.env),
      queueRun: (input) => queueOnOrchestrator(orchestrator, {
        ...input,
        ...(this.env.SHIBA_SCOPED_DO === "1" ? { orgId: this.scope.workspaceId } : {}),
      }, this.env),
      env: this.env,
      resolveCustomAgentPin: async (pin) => {
        if (!this.env.AGENT_AUDIT) return null;
        const current = await getCustomAgentById(this.env, pin.orgId, pin.id);
        return current ? { version: current.version, configSha256: await sha256Hex(JSON.stringify(current.config)), instructions: current.config.instructions } : null;
      },
      resolveApproval: (input) => resolveOnOrchestrator(orchestrator, input),
    };
  }

  async fireEvent(
    event: AutomationMatchEvent,
    orchestrator: OrchestratorStub,
    nowMs = Date.now(),
    onlyId?: string,
  ): Promise<{ fired: number; skipped: number }> {
    const store = await this.load();
    const all = store.list();
    const target = onlyId ? all.filter((a) => a.id === onlyId) : all;
    const { results, automations } = await fireMatchingAutomations(
      target,
      event,
      this.fireDeps(orchestrator, nowMs),
    );
    await this.mergeFireState(target, automations);
    if (event.kind === "hook" && results.some((result) => result.reason.startsWith("Queue failed:"))) throw new Error("Webhook queue failed.");
    return {
      fired: results.filter((r) => r.fired).length,
      skipped: results.filter((r) => !r.fired).length,
    };
  }

  async tick(orchestrator: OrchestratorStub, nowMs = Date.now()): Promise<{ fired: number }> {
    try {
      await this.fireDueReminders(nowMs);
    } catch (error) {
      log.warn("conversation_reminders_tick_failed", { error: error instanceof Error ? error.message.slice(0, 200) : "unknown" });
    }
    await this.reconcileScheduleOccurrences(orchestrator, nowMs);
    const batchStore = await this.load();
    let fired = 0;
    fired += await this.flushWebhookBatches(orchestrator, batchStore, nowMs);
    // Each flushed batch persists its firing and daily budget through
    // fireEvent. Schedules must use that updated state: saving the snapshot
    // from before the flush would erase webhook counts and could authorize
    // another run after the automation had already spent its daily budget.
    const store = await this.load();
    const due = collectDueSchedules(store.list(), nowMs);
    if (due.length === 0) return { fired };
    const gated = await this.gateWatchedSchedules(due, nowMs);
    if (gated.automations.length === 0) return { fired };
    const gatedIds = new Set(gated.automations.map((automation) => automation.id));
    const candidates = store.list().map((automation) => gated.automations.find((item) => item.id === automation.id) ?? automation)
      .filter((automation) => !due.some((item) => item.id === automation.id) || gatedIds.has(automation.id));
    const event: AutomationMatchEvent = { kind: "schedule", nowMs, watches: gated.watches };
    const { results, automations } = await fireMatchingAutomations(
      candidates,
      event,
      this.fireDeps(orchestrator, nowMs),
    );
    await this.acknowledgeWatchedWakes(results, event);
    await this.mergeFireState(store.list(), automations);
    return { fired: fired + results.filter((r) => r.fired).length };
  }

  private async flushWebhookBatches(
    orchestrator: OrchestratorStub,
    store: AutomationStore,
    nowMs: number,
  ): Promise<number> {
    const batches = await this.ctx.storage.list<WebhookBatch>({
      prefix: WEBHOOK_BATCH_PREFIX,
    });
    let fired = 0;
    for (const [key] of batches) {
      const automationId = key.slice(WEBHOOK_BATCH_PREFIX.length);
      const intentKey = WEBHOOK_QUEUE_INTENT_PREFIX + automationId;
      const automation = store.get(automationId);
      // Claim/freeze atomically with ingress appends. Never drop a payload
      // accepted between the initial list and the external queue request.
      const batch = await this.ctx.storage.transaction(async (transaction) => {
        const current = await transaction.get<WebhookBatch>(key);
        if (!current || !Array.isArray(current.bodies) || current.bodies.length === 0) return null;
        if (nowMs < Math.max(current.firstAt + current.windowSeconds * 1000, current.retryAt ?? 0)) return null;
        if (!automation?.webhookSecret) {
          await transaction.delete(key);
          await transaction.delete(intentKey);
          return null;
        }
        const frozen: WebhookBatch = {
          ...current,
          commandId: current.commandId ?? `webhook-batch:${automationId}:${crypto.randomUUID()}`,
          // Concurrent cron calls share this durable attempt lease. If the
          // isolate dies before acknowledgement, a later tick can recover.
          retryAt: nowMs + WEBHOOK_RETRY_MAX_MS,
        };
        await transaction.put(key, frozen);
        return frozen;
      });
      if (!batch || !automation?.webhookSecret) continue;
      let retryableFailure = false;
      const deps = this.fireDeps(orchestrator, nowMs);
      const priorIntent = await this.ctx.storage.get<WebhookQueueIntent>(intentKey);
      const frozenIntent = priorIntent?.commandId === batch.commandId ? priorIntent : undefined;
      // A saved approval has already charged this batch. Exclude only its
      // own same-day charge while rechecking current policy for resolution.
      const ownCharge = batch.approvalId && batch.chargedAt !== undefined
        && automation.runDayStartedAt === Math.floor(batch.chargedAt / 86_400_000) * 86_400_000
        && Math.floor(batch.chargedAt / 86_400_000) === Math.floor(nowMs / 86_400_000);
      const evaluation = {
        ...automation,
        // Evaluate today's permissions against the repository and PR intent
        // that was actually queued, rather than a subsequently edited task.
        ...(frozenIntent ? {
          repoUrl: frozenIntent.repoUrl,
          prompt: frozenIntent.prompt,
          // A previously attempted queue has a durable input intent. Do not
          // let later employee edits turn that same command into a different
          // (or unpinned) profile dispatch; queueRun below reuses the frozen
          // command receipt and exact input fields.
          customAgentId: frozenIntent.customAgentId,
          customAgentPin: undefined,
          skillPins: undefined,
          executionTarget: frozenIntent.executionTarget,
        } : {}),
        ...(ownCharge ? { runsToday: Math.max(0, (automation.runsToday ?? 0) - 1) } : {}),
      };
      const result = await fireMatchingAutomations(
        [evaluation],
        { kind: "webhook", secret: automation.webhookSecret, batchedBodies: batch.bodies },
        {
          ...deps,
          ...(frozenIntent ? { canPublishPullRequest: frozenIntent.publishPullRequest } : {}),
          queueRun: async (input) => {
            try {
              if (batch.approvalId) return { approvalId: batch.approvalId };
              const intent = await this.ctx.storage.transaction(async (transaction) => {
                const existing = await transaction.get<WebhookQueueIntent>(intentKey);
                if (existing && existing.commandId === batch.commandId) return existing;
                // Bodies live in one record only: duplicating the full task
                // here could exceed the per-value Durable Object size limit.
                const { task: _task, ...fields } = input;
                const frozen = { ...fields, prompt: automation.prompt, commandId: batch.commandId! };
                await transaction.put(intentKey, frozen);
                return frozen;
              });
              const { prompt, ...fields } = intent;
              const queued = await deps.queueRun({
                ...fields,
                task: `${prompt}\n\n---\nWebhook payloads (${batch.bodies.length}):\n${batch.bodies.join("\n---\n")}`,
              });
              const committedBatch = await this.ctx.storage.transaction(async (transaction) => {
                const current = await transaction.get<WebhookBatch>(key);
                if (!current || current.commandId !== batch.commandId) throw new Error("Webhook batch changed during queueing.");
                if (current.approvalId) return current;
                const state = await transaction.get<AutomationsState>("state") ?? { items: [] };
                const items = state.items.map((item) => item.id === automationId ? recordTrigger(item, nowMs) : item);
                const next = { ...current, approvalId: queued.approvalId, chargedAt: nowMs };
                await transaction.put("state", { items } satisfies AutomationsState);
                await transaction.put(key, next);
                return next;
              });
              Object.assign(batch, committedBatch);
              return queued;
            }
            catch (error) {
              retryableFailure = !(error instanceof QueueFailure) || error.retryable;
              throw error;
            }
          },
          resolveApproval: async (input) => {
            try { await deps.resolveApproval!(input); }
            catch (error) {
              retryableFailure = !(error instanceof QueueFailure) || error.retryable;
              throw error;
            }
          },
        },
      );
      const outcome = result.results[0]!;
      // If the outcome of an attempted queue is still unknown, a changed
      // policy must pause recovery rather than discard its accepted payload.
      // Never-attempted policy skips remain terminal and visible.
      if (!outcome.fired && !batch.approvalId && !retryableFailure) {
        const priorIntent = await this.ctx.storage.get<WebhookQueueIntent>(intentKey);
        if (priorIntent?.commandId === batch.commandId && !outcome.reason.startsWith("Queue failed:")) {
          retryableFailure = true;
        }
      }
      // A successful queue's charge is already durable with its saved
      // approval ID. Deleting the batch can never charge it a second time.
      const committed = await this.ctx.storage.transaction(async (transaction) => {
        const state = await transaction.get<AutomationsState>("state") ?? { items: [] };
        const currentBatch = await transaction.get<WebhookBatch>(key);
        if (currentBatch?.commandId !== batch.commandId) return false;
        const items = state.items.map((item) => item.id !== automationId || outcome.fired ? item
          : { ...item, lastSkip: { at: nowMs, reason: automation.enabled ? outcome.reason : "Automation is disabled." } });
        await transaction.put("state", { items } satisfies AutomationsState);
        if (retryableFailure) {
          const attempts = (batch.attempts ?? 0) + 1;
          await transaction.put(key, {
            ...batch, attempts,
            retryAt: nowMs + Math.min(WEBHOOK_RETRY_MAX_MS, WEBHOOK_RETRY_BASE_MS * 2 ** Math.min(attempts - 1, 4)),
          } satisfies WebhookBatch);
        } else {
          // Success, permanent invalid input, and deliberate policy skips
          // are terminal. The latter two retain their visible lastSkip.
          await transaction.delete(key);
          await transaction.delete(intentKey);
        }
        return true;
      });
      if (committed && outcome.fired) fired += 1;
    }
    return fired;
  }

  /**
   * Post due reminders through each conversation's own orchestrator, which
   * applies the "only if nobody replied" check and the thread post-back rules.
   * The orchestrator dedupes on the reminder id, so a retried tick never posts
   * twice; an unreachable conversation is retried until a day past its time.
   */
  async fireDueReminders(
    nowMs: number,
    resolve: (conversation: string) => Promise<OrchestratorStub> = (conversation) => getAgentByName(this.env.WorkOrchestrator, conversation),
  ): Promise<number> {
    if (!conversationRemindersEnabled(this.env)) return 0;
    const due = dueReminders(await this.ctx.storage.get<ConversationReminder[]>(REMINDERS_KEY) ?? [], nowMs).slice(0, REMINDERS_PER_TICK);
    let settled = 0;
    for (const reminder of due) {
      let outcome: { status: "delivered" | "skipped" | "failed"; detail?: string } | null = null;
      try {
        const response = await (await resolve(reminder.conversation)).fetch(new Request("https://internal/internal/reminders/deliver", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: reminder.id, text: reminder.text, onlyIfNoReply: reminder.onlyIfNoReply, anchorMessageId: reminder.anchorMessageId }),
          signal: AbortSignal.timeout(15_000),
        }));
        const body = await response.json().catch(() => ({})) as { status?: string; detail?: string };
        if (response.ok && (body.status === "delivered" || body.status === "skipped" || body.status === "failed")) {
          outcome = { status: body.status, ...(typeof body.detail === "string" ? { detail: body.detail } : {}) };
        }
      } catch {
        // Retried on the next tick until the give-up window below.
      }
      if (!outcome && nowMs - reminder.dueAt > REMINDER_GIVE_UP_MS) outcome = { status: "failed", detail: "The conversation could not be reached." };
      if (!outcome) continue;
      const final = outcome;
      await this.ctx.storage.transaction(async (transaction) => {
        const latest = await transaction.get<ConversationReminder[]>(REMINDERS_KEY) ?? [];
        await transaction.put(REMINDERS_KEY, settleReminder(latest, reminder.id, final, nowMs));
      });
      settled += 1;
    }
    return settled;
  }

  /**
   * Recent test runs of this routine with what each run refused. Widget data
   * only: every write is already refused at its own boundary, so a read
   * failure here hides the report and never enables a write.
   */
  private async readTestRuns(automation: Automation): Promise<unknown[]> {
    try {
      const response = await (await this.orchestrator()).fetch(
        new Request("https://internal/api/runs?limit=500&view=summary", { method: "GET", signal: AbortSignal.timeout(10_000) }),
      );
      if (!response.ok) return [];
      const body = await response.json() as {
        runs?: { runId?: string; status?: string; createdAt?: number; routineRun?: { automationId?: string; dryRun?: boolean } }[];
      };
      const matches = (body.runs ?? []).filter((run) =>
        run.runId && run.routineRun?.dryRun === true && run.routineRun.automationId === automation.id);
      return await Promise.all(matches.slice(0, 3).map(async (run) => ({
        runId: run.runId,
        status: run.status ?? "unknown",
        at: run.createdAt ?? null,
        blocked: blockedWritesFor(automation.testRunBlocked, run.runId!),
      })));
    } catch {
      return [];
    }
  }

  private async orchestrator(): Promise<OrchestratorStub> {
    return orchestratorFor(this.env, { workspaceId: this.scope.workspaceId });
  }

  private async orchestratorForAgent(agentName: string): Promise<OrchestratorStub> {
    return getAgentByName(this.env.WorkOrchestrator, agentName);
  }

  private async lookupPrOwner(repoFullName: string, pullNumber: number): Promise<PrOwnerRecord | null> {
    if (this.env.SHIBA_SCOPED_DO === "1") return readPrOwner(this.env, repoFullName, pullNumber);
    if (!repoFullName || !Number.isInteger(pullNumber) || pullNumber < 1) return null;
    const record = await this.ctx.storage.get<PrOwnerRecord>(prOwnerStorageKey(repoFullName, pullNumber));
    if (!record || typeof record.agentName !== "string" || record.agentName === "") return null;
    return record;
  }

  /** False when this head already claimed a review intent cluster-wide. */
  private async claimHeadReviewIntent(
    repoFullName: string,
    pullNumber: number,
    headSha: string,
  ): Promise<boolean> {
    const key = prHeadReviewDedupeKey(repoFullName, pullNumber, headSha);
    const storageKey = DEDUPE_PREFIX + key.slice(0, 200);
    if (await this.ctx.storage.get<number>(storageKey)) return false;
    await this.ctx.storage.put(storageKey, Date.now());
    return true;
  }

  private async releaseHeadReviewIntent(
    repoFullName: string,
    pullNumber: number,
    headSha: string,
  ): Promise<void> {
    const key = prHeadReviewDedupeKey(repoFullName, pullNumber, headSha);
    const storageKey = DEDUPE_PREFIX + key.slice(0, 200);
    await this.ctx.storage.delete(storageKey);
  }

  private async invokePrLifecycle(
    orchestrator: OrchestratorStub,
    githubEvent: string,
    mapped: object,
    payload: unknown,
  ): Promise<{ queuedReview: boolean }> {
    const response = await orchestrator.fetch(
      new Request("https://internal/internal/pr-lifecycle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ githubEvent, mapped, payload }),
      }),
    );
    const body = (await response.json().catch(() => ({}))) as { queued?: string };
    return { queuedReview: body.queued === "review" };
  }

  /**
   * Bounded cleanup for durable delivery keys. Sweep state lives outside the
   * dedupe namespace so it can never be mistaken for a delivery record.
   * The timestamp advances only after a successful list+delete pass; callers
   * catch failures so cleanup trouble never turns an accepted delivery into a
   * failed request whose retry then looks like a duplicate.
   */
  private async sweepDedupe(nowMs: number): Promise<void> {
    const lastSweep = await this.ctx.storage.get<unknown>(DEDUPE_GC_STATE_KEY);
    if (
      typeof lastSweep === "number" &&
      Number.isFinite(lastSweep) &&
      nowMs - lastSweep < DEDUPE_GC_INTERVAL_MS
    ) {
      return;
    }
    const all = await this.ctx.storage.list<unknown>({ prefix: DEDUPE_PREFIX });
    // Move legacy permanent replay keys out of the periodically scanned namespace.
    const legacyPayloads = [...all.entries()]
      .filter(([key]) => key.startsWith(`${DEDUPE_PREFIX}gh-payload:`))
      .slice(0, DEDUPE_GC_DELETE_LIMIT);
    for (const [key, seenAt] of legacyPayloads) {
      await this.ctx.storage.put(GITHUB_PAYLOAD_PREFIX + key.slice(DEDUPE_PREFIX.length), seenAt);
    }
    if (legacyPayloads.length > 0) await this.ctx.storage.delete(legacyPayloads.map(([key]) => key));
    const stale = [...all.entries()]
      .filter(([key, seenAt]) => {
        // Signed GitHub bodies stay valid indefinitely; never forget payload hashes.
        if (key.startsWith(`${DEDUPE_PREFIX}gh-payload:`)) return false;
        return typeof seenAt !== "number" || seenAt < nowMs - DEDUPE_TTL_MS;
      })
      .map(([key]) => key)
      .sort()
      .slice(0, DEDUPE_GC_DELETE_LIMIT);
    if (stale.length > 0) {
      await this.ctx.storage.delete(stale);
    }
    await this.ctx.storage.put(DEDUPE_GC_STATE_KEY, nowMs);
  }

  async fetch(request: Request): Promise<Response> {
    return this.scope.fetch(request, (scopedRequest) => this.fetchLocal(scopedRequest));
  }

  /** Reminder store. `/internal/*` is reached only by Worker code; `/api/reminders` is the authenticated list. */
  private async handleReminders(request: Request, url: URL): Promise<Response | null> {
    if (request.method === "GET" && url.pathname === "/api/reminders") {
      const reminders = await this.ctx.storage.get<ConversationReminder[]>(REMINDERS_KEY) ?? [];
      return Response.json({ reminders: listReminders(reminders), enabled: conversationRemindersEnabled(this.env) });
    }
    if (request.method === "GET" && url.pathname === "/internal/reminders") {
      const conversation = url.searchParams.get("conversation") ?? "";
      if (!conversation) return Response.json({ error: "Reminder needs a conversation." }, { status: 400 });
      const reminders = await this.ctx.storage.get<ConversationReminder[]>(REMINDERS_KEY) ?? [];
      return Response.json({ reminders: listReminders(reminders, conversation) });
    }
    if (request.method === "POST" && url.pathname === "/internal/reminders") {
      if (!conversationRemindersEnabled(this.env)) return Response.json({ error: "Reminders are turned off on this deployment." }, { status: 409 });
      const body = await request.json().catch(() => null) as Record<string, unknown> | null;
      const parsed = conversationReminderInputSchema.safeParse({ text: body?.text, dueAt: body?.dueAt, onlyIfNoReply: body?.onlyIfNoReply ?? false });
      if (!body || !parsed.success || typeof body.conversation !== "string" || typeof body.createdBy !== "string" ||
          (body.anchorMessageId !== undefined && typeof body.anchorMessageId !== "string")) {
        return Response.json({ error: "Invalid reminder." }, { status: 400 });
      }
      const conversation = body.conversation;
      const createdBy = body.createdBy;
      const anchorMessageId = typeof body.anchorMessageId === "string" ? body.anchorMessageId : undefined;
      return this.ctx.storage.transaction(async (transaction) => {
        const latest = await transaction.get<ConversationReminder[]>(REMINDERS_KEY) ?? [];
        const added = addReminder(latest, parsed.data, { conversation, createdBy, nowMs: Date.now(), ...(anchorMessageId ? { anchorMessageId } : {}) });
        if (!added.ok) return Response.json({ error: added.error }, { status: 400 });
        await transaction.put(REMINDERS_KEY, added.reminders);
        return Response.json({ reminder: added.reminder }, { status: 201 });
      });
    }
    const cancelId = request.method === "DELETE" ? /^\/api\/reminders\/([^/]+)\/?$/.exec(url.pathname)?.[1] : undefined;
    const internalCancel = request.method === "POST" && url.pathname === "/internal/reminders/cancel";
    if (cancelId || internalCancel) {
      let id = "";
      let conversation: string | undefined;
      if (internalCancel) {
        const body = await request.json().catch(() => null) as Record<string, unknown> | null;
        if (typeof body?.id !== "string" || typeof body.conversation !== "string") return Response.json({ error: "Invalid reminder." }, { status: 400 });
        id = body.id;
        conversation = body.conversation;
      } else {
        try { id = decodeURIComponent(cancelId ?? ""); } catch { return Response.json({ error: "Reminder not found." }, { status: 404 }); }
      }
      return this.ctx.storage.transaction(async (transaction) => {
        const latest = await transaction.get<ConversationReminder[]>(REMINDERS_KEY) ?? [];
        const target = latest.find((item) => item.id === id && item.status === "scheduled" &&
          (conversation === undefined || item.conversation === conversation));
        if (!target) return Response.json({ error: "Reminder not found." }, { status: 404 });
        await transaction.put(REMINDERS_KEY, settleReminder(latest, id, { status: "cancelled" }, Date.now()));
        return Response.json({ ok: true, id });
      });
    }
    return null;
  }

  /**
   * Delivery targets are written only by the Worker route after it verified
   * them against the caller's own access, so they are not part of create or
   * PATCH. Receipts are written by the settle hook.
   */
  private async handleDelivery(request: Request, url: URL): Promise<Response | null> {
    const deliveryId = request.method === "PUT" ? /^\/internal\/automations\/([^/]+)\/delivery\/?$/.exec(url.pathname)?.[1] : undefined;
    if (deliveryId) {
      const body = await request.json().catch(() => null) as Record<string, unknown> | null;
      const parsed = routineDeliveryInputSchema.safeParse({ delivery: body?.delivery });
      if (!parsed.success || (body?.owner !== undefined && body.owner !== null && typeof body.owner !== "string")) {
        return Response.json({ error: "Invalid delivery targets." }, { status: 400 });
      }
      let id: string;
      try { id = decodeURIComponent(deliveryId); } catch { return Response.json({ error: "Automation not found." }, { status: 404 }); }
      const owner = typeof body?.owner === "string" ? body.owner.trim().toLowerCase() : undefined;
      return this.ctx.storage.transaction(async (transaction) => {
        const state = await transaction.get<AutomationsState>("state") ?? { items: [] };
        const latest = state.items.find((item) => item.id === id);
        if (!latest) return Response.json({ error: "Automation not found." }, { status: 404 });
        if (!latest.triggers.some((trigger) => trigger.kind === "schedule")) {
          return Response.json({ error: "Only scheduled routines deliver reports." }, { status: 400 });
        }
        const { delivery: _delivery, deliveryOwner: _owner, ...rest } = latest;
        const updated: Automation = {
          ...rest,
          ...(parsed.data.delivery.length ? { delivery: parsed.data.delivery } : {}),
          ...(parsed.data.delivery.length && owner ? { deliveryOwner: owner } : {}),
        };
        await transaction.put("state", { items: state.items.map((item) => item.id === id ? updated : item) } satisfies AutomationsState);
        return Response.json({ automation: publicAutomation(updated) });
      });
    }
    if (request.method === "POST" && url.pathname === "/internal/delivery-receipts") {
      const body = await request.json().catch(() => null) as { automationId?: unknown; receipts?: unknown } | null;
      if (typeof body?.automationId !== "string" || !Array.isArray(body.receipts)) return Response.json({ error: "Invalid receipts." }, { status: 400 });
      const receipts = body.receipts.flatMap((item): RoutineDeliveryReceipt[] => {
        const value = item as Record<string, unknown>;
        return typeof value?.runId === "string" && typeof value.target === "string" && typeof value.at === "number" &&
          (value.status === "posted" || value.status === "failed" || value.status === "skipped")
          ? [{ runId: value.runId.slice(0, 200), target: value.target.slice(0, 320), status: value.status, at: value.at,
            ...(typeof value.detail === "string" ? { detail: value.detail.slice(0, 200) } : {}) }]
          : [];
      });
      const automationId = body.automationId;
      return this.ctx.storage.transaction(async (transaction) => {
        const state = await transaction.get<AutomationsState>("state") ?? { items: [] };
        if (!state.items.some((item) => item.id === automationId)) return Response.json({ error: "Automation not found." }, { status: 404 });
        await transaction.put("state", { items: state.items.map((item) => item.id === automationId
          ? { ...item, deliveryReceipts: [...(item.deliveryReceipts ?? []), ...receipts].slice(-ROUTINE_DELIVERY_LIMITS.receiptHistory) }
          : item) } satisfies AutomationsState);
        return Response.json({ ok: true });
      });
    }
    return null;
  }

  private async fetchLocal(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const reminderResponse = await this.handleReminders(request, url);
    if (reminderResponse) return reminderResponse;
    const deliveryResponse = await this.handleDelivery(request, url);
    if (deliveryResponse) return deliveryResponse;
    if (request.method === "POST" && url.pathname === "/internal/test-run-blocked") {
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return Response.json({ error: "Request body is not valid JSON." }, { status: 400 });
      }
      const record = typeof body === "object" && body !== null ? body as Record<string, unknown> : {};
      const kinds = ["repository_write", "pull_request", "connector_write", "unknown_write"];
      if (typeof record.automationId !== "string" || typeof record.runId !== "string" ||
          typeof record.target !== "string" || typeof record.kind !== "string" || !kinds.includes(record.kind)) {
        return Response.json({ error: "Invalid blocked-write record." }, { status: 400 });
      }
      const entry = {
        runId: record.runId.slice(0, 200),
        kind: record.kind as DryRunBlockedAction["kind"],
        target: record.target.slice(0, 512),
        at: Number.isFinite(record.at) ? Number(record.at) : Date.now(),
      };
      return this.ctx.storage.transaction(async (transaction) => {
        const state = await transaction.get<AutomationsState>("state") ?? { items: [] };
        const latest = state.items.find((item) => item.id === record.automationId);
        if (!latest) return Response.json({ error: "Automation not found." }, { status: 404 });
        // Keep the newest 100 refusals; the report only shows recent test runs.
        const testRunBlocked = [...(latest.testRunBlocked ?? []), entry].slice(-100);
        await transaction.put("state", {
          items: state.items.map((item) => item.id === latest.id ? { ...item, testRunBlocked } : item),
        } satisfies AutomationsState);
        return Response.json({ ok: true });
      });
    }
    if (request.method === "POST" && url.pathname === "/internal/tick") {
      const result = await this.tick(await this.orchestrator());
      return Response.json(result);
    }
    if (request.method === "POST" && url.pathname === "/internal/github") {
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return Response.json({ error: "Request body is not valid JSON." }, { status: 400 });
      }
      const record = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
      const githubEvent = typeof record.event === "string" ? record.event : "unknown";
      const mapped = githubWebhookToEvent(githubEvent, record.payload);
      const orchestratorDefault = await this.orchestrator();
      const result = await this.fireEvent(
        {
          kind: "github",
          ...mapped,
          ...(typeof record.deliveryId === "string" && record.deliveryId !== ""
            ? { deliveryId: record.deliveryId }
            : {}),
        },
        orchestratorDefault,
      );
      if (this.scope.workspaceId !== DASHBOARD_ORG_ID) return Response.json(result);
      const repoFullName = typeof mapped.repo === "string" ? mapped.repo : "";
      const pullNumber = typeof mapped.pullNumber === "number" ? mapped.pullNumber : 0;
      const headSha = typeof mapped.headSha === "string" ? mapped.headSha : "";
      const owner =
        repoFullName && pullNumber > 0 ? await this.lookupPrOwner(repoFullName, pullNumber) : null;
      const targetOrchestrator = owner
        ? await this.orchestratorForAgent(owner.agentName)
        : orchestratorDefault;

      const isPullReview =
        automationsEnabled(this.env.AUTOMATIONS_ENABLED) &&
        mapped.event === "pull_request" &&
        (mapped.action === "opened" || mapped.action === "synchronize") &&
        repoFullName !== "" &&
        headSha !== "" &&
        pullNumber > 0;

      let reviewQueued = false;
      let headClaimed = true;
      if (isPullReview) {
        headClaimed = await this.claimHeadReviewIntent(repoFullName, pullNumber, headSha);
      }

      let lifecycleCompleted = false;
      if (headClaimed) {
        try {
          const lifecycle = await this.invokePrLifecycle(
            targetOrchestrator,
            githubEvent,
            { ...mapped },
            record.payload,
          );
          lifecycleCompleted = true;
          if (lifecycle.queuedReview) reviewQueued = true;
        } catch (error) {
          log.error(
            `pr lifecycle wake failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }

      // Built-in lane: only for PRs with no dashboard owner index (automation-only reviews).
      if (isPullReview && headClaimed && owner === null) {
        try {
          const diffRef = mapped.diffRef ?? `https://github.com/${repoFullName}/pull/${pullNumber}.diff`;
          const task = reviewerTask({
            repoUrl: `https://github.com/${repoFullName}`,
            pullNumber,
            headSha,
            diffUrl: diffRef,
            ...(typeof mapped.branch === "string" ? { headBranch: mapped.branch } : {}),
          });
          await queueOnOrchestrator(orchestratorDefault, {
            repoUrl: `https://github.com/${repoFullName}`,
            task,
            publishPullRequest: false,
            role: "reviewer",
            codingModel: this.env.REVIEW_RUN_MODEL?.trim() || "opencode-go/gpt-6.1-sol",
            threadKey: `review:${repoFullName}#${pullNumber}`,
            commandId:
              typeof record.deliveryId === "string" && record.deliveryId !== ""
                ? `review:${record.deliveryId}`
                : `review:${repoFullName}:${headSha}`,
          });
          reviewQueued = true;
        } catch (error) {
          log.error(
            `pr review lane queue failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }

      if (isPullReview && headClaimed && !reviewQueued) {
        const shouldRelease = owner === null || !lifecycleCompleted;
        if (shouldRelease) {
          await this.releaseHeadReviewIntent(repoFullName, pullNumber, headSha);
        }
      }

      return Response.json({ ...result, reviewQueued });
    }
    if (request.method === "POST" && url.pathname === "/internal/sentry") {
      // Sentry issue-alert lane: the verified webhook hands the run fields
      // over; this lane puts it on the SAME approval-gated queue path every
      // automation uses. No auto-approve — the card waits for an operator.
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return Response.json({ error: "Request body is not valid JSON." }, { status: 400 });
      }
      const record = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
      const repoUrl = typeof record.repoUrl === "string" ? record.repoUrl : "";
      const task = typeof record.task === "string" ? record.task : "";
      const eventId = typeof record.eventId === "string" ? record.eventId : "";
      if (repoUrl === "" || task === "" || eventId === "") {
        return Response.json({ error: "repoUrl, task, and eventId are required." }, { status: 400 });
      }
      const queued = await queueOnOrchestrator(await this.orchestrator(), {
        repoUrl,
        task,
        publishPullRequest: Boolean(this.env.GITHUB_TOKEN),
        threadKey: `sentry:${eventId}`,
        commandId: `sentry:${eventId}`,
      });
      return Response.json({ ok: true, approvalId: queued.approvalId });
    }
    if (url.pathname === "/internal/pr-owner") {
      if (request.method === "PUT") {
        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return Response.json({ error: "Request body is not valid JSON." }, { status: 400 });
        }
        const record = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
        const repoFullName = typeof record.repoFullName === "string" ? record.repoFullName.trim() : "";
        const pullNumber = typeof record.pullNumber === "number" ? record.pullNumber : 0;
        const agentName = typeof record.agentName === "string" ? record.agentName.trim() : "";
        const codingRunId = typeof record.codingRunId === "string" ? record.codingRunId.trim() : "";
        const updatedAt = typeof record.updatedAt === "number" ? record.updatedAt : Date.now();
        if (!repoFullName || !Number.isInteger(pullNumber) || pullNumber < 1 || !agentName || !codingRunId) {
          return Response.json({ error: "repoFullName, pullNumber, agentName, codingRunId required." }, { status: 400 });
        }
        const owner: PrOwnerRecord = { agentName, codingRunId, updatedAt };
        await this.ctx.storage.put(prOwnerStorageKey(repoFullName, pullNumber), owner);
        return Response.json({ ok: true, owner });
      }
      if (request.method === "GET") {
        const repoFullName = url.searchParams.get("repo")?.trim() ?? "";
        const pullNumber = Number(url.searchParams.get("pull"));
        if (!repoFullName || !Number.isInteger(pullNumber) || pullNumber < 1) {
          return Response.json({ error: "repo and pull query params required." }, { status: 400 });
        }
        const owner = await this.lookupPrOwner(repoFullName, pullNumber);
        if (!owner) return Response.json({ error: "not_found" }, { status: 404 });
        return Response.json({ ok: true, owner });
      }
      return Response.json({ error: "Method not allowed." }, { status: 405 });
    }
    if (request.method === "POST" && url.pathname === "/internal/dedupe") {
      // Cross-isolate idempotency for retried Slack event deliveries:
      // {key} → {seen}. Keys are bounded and expire after one hour — Slack retries stop
      // long before that, so the set stays tiny.
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return Response.json({ error: "Request body is not valid JSON." }, { status: 400 });
      }
      const key = (body as { key?: unknown })?.key;
      if (typeof key !== "string" || !key) {
        return Response.json({ error: "Missing dedupe key." }, { status: 400 });
      }
      if (key.length > 256 || [...key].some((char) => { const code = char.charCodeAt(0); return code < 32 || code === 127; })) {
        return Response.json({ error: "Invalid dedupe key." }, { status: 400 });
      }
      const isGitHubPayload = key.startsWith("gh-payload:");
      const storageKey = (isGitHubPayload ? GITHUB_PAYLOAD_PREFIX : DEDUPE_PREFIX) + key;
      const legacyGitHubKey = isGitHubPayload ? DEDUPE_PREFIX + key : "";
      const now = Date.now();
      // The check and insert are one storage transaction. Concurrent retries
      // may interleave around individual gets/puts even inside one Durable
      // Object; neither may pass the admission check twice.
      const seen = await this.ctx.storage.transaction(async (transaction) => {
        if (
          await transaction.get<number>(storageKey) ||
          (legacyGitHubKey && await transaction.get<number>(legacyGitHubKey))
        ) {
          return true;
        }
        await transaction.put(storageKey, now);
        return false;
      });
      if (seen) return Response.json({ seen: true });
      try {
        await this.sweepDedupe(now);
      } catch (error) {
        log.warn(
          "automation dedupe sweep failed: " +
            (error instanceof Error ? error.message : String(error)),
        );
      }
      return Response.json({ seen: false });
    }
    if (request.method === "POST" && url.pathname === "/internal/linear") {
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return Response.json({ error: "Request body is not valid JSON." }, { status: 400 });
      }
      const record = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
      const action = typeof record.event === "object" && record.event !== null
        ? String((record.event as { action?: unknown }).action ?? "created")
        : "created";
      const teamKey =
        typeof record.teamKey === "string"
          ? record.teamKey
          : typeof record.event === "object" &&
              record.event !== null &&
              typeof (record.event as { agentSession?: { issue?: { team?: { key?: string } } } }).agentSession?.issue
                ?.team?.key === "string"
            ? (record.event as { agentSession: { issue: { team: { key: string } } } }).agentSession.issue.team.key
            : undefined;
      const sessionId = typeof record.sessionId === "string" ? record.sessionId : undefined;
      const mapped = linearEventToAutomation({ action, ...(teamKey ? { teamKey } : {}), ...(sessionId ? { sessionId } : {}) });
      const result = await this.fireEvent({ kind: "linear", ...mapped }, await this.orchestrator());
      if (this.scope.workspaceId !== DASHBOARD_ORG_ID) return Response.json(result);
      const task = typeof record.task === "string" ? record.task : "";
      const repoUrl =
        (typeof record.repoUrl === "string" ? record.repoUrl : "") ||
        this.env.LINEAR_DEFAULT_REPO_URL?.trim() ||
        "";
      let linearQueued = false;
      if (task && repoUrl && sessionId) {
        try {
          await queueOnOrchestrator(await this.orchestrator(), {
            repoUrl,
            task,
            publishPullRequest: isGitHubPublishConfigured(this.env),
            threadKey: `linear:session:${sessionId}`,
            commandId: `linear:${sessionId}:${action}`,
          });
          linearQueued = true;
        } catch (error) {
          log.error(
            `linear session lane queue failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      return Response.json({ ...result, linearQueued });
    }
    if (request.method === "POST" && url.pathname === "/internal/slack") {
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return Response.json({ error: "Request body is not valid JSON." }, { status: 400 });
      }
      const mapped = slackEventToAutomation(body);
      const result = await this.fireEvent({ kind: "slack", ...mapped }, await this.orchestrator());
      return Response.json(result);
    }
    if (request.method === "GET" && url.pathname === "/api/automations") {
      const store = await this.load();
      return Response.json({ automations: store.list().map(publicAutomation) });
    }
    if (request.method === "POST" && url.pathname === "/api/automations") {
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return Response.json({ error: "Request body is not valid JSON." }, { status: 400 });
      }
      try {
        const input = body as CreateAutomationInput;
        if (input.customAgentId?.trim()) {
          if (!this.env.AGENT_AUDIT) return Response.json({ error: "Bot storage is not configured." }, { status: 503 });
          const agent = await getCustomAgentById(this.env, this.scope.workspaceId, input.customAgentId.trim());
          if (!agent) return Response.json({ error: "Bot not found or unavailable." }, { status: 404 });
          if (agent.config.toolScopes?.length) return Response.json({ error: "Bot toolScopes are not supported." }, { status: 400 });
          input.customAgentId = agent.id;
          input.customAgentPin = {
            id: agent.id,
            orgId: agent.orgId,
            version: agent.version,
            configSha256: await sha256Hex(JSON.stringify(agent.config)),
          };
        }
        for (const pin of input.skillPins ?? []) {
          if (await reviewedSkillPinSha256(pin) !== pin.sha256) {
            return Response.json({ error: `Reviewed skill pin ${pin.id} does not match its content hash.` }, { status: 400 });
          }
        }
        const created = createAutomation(input);
        let hookSecret: string | undefined;
        if (created.automation.triggers.some((trigger) => trigger.kind === "webhook")) {
          hookSecret = generateInboundSecret();
          try { created.automation.hookSecret = await sealInboundSecret(this.env, created.automation.id, hookSecret); }
          catch { return Response.json({ error: "MODEL_CREDENTIAL_KEY is not configured for inbound webhooks." }, { status: 503 }); }
        }
        const inserted = await this.ctx.storage.transaction(async (transaction) => {
          const state = await transaction.get<AutomationsState>("state") ?? { items: [] };
          if (state.items.some((item) => item.id === created.automation.id)) return false;
          await transaction.put("state", { items: [...state.items, created.automation] } satisfies AutomationsState);
          return true;
        });
        if (!inserted) {
          return Response.json({ error: "Automation id already exists." }, { status: 409 });
        }
        return Response.json(
          { automation: publicAutomation(created.automation), webhookSecret: created.webhookSecret, hookSecret },
          { status: 201 },
        );
      } catch (error) {
        const message = error instanceof InputError ? error.message : "Invalid automation.";
        return Response.json({ error: message }, { status: 400 });
      }
    }
    // Update configuration and delete. Trigger membership and execution targets stay immutable;
    // the single schedule trigger's cron/timezone can be edited through the explicit schedule patch.
    const itemId = /^\/api\/automations\/([^/]+)\/?$/.exec(url.pathname)?.[1];
    if (itemId && request.method === "GET") {
      let id: string;
      try { id = decodeURIComponent(itemId); }
      catch { return Response.json({ error: "Automation not found." }, { status: 404 }); }
      const automation = (await this.load()).get(id);
      if (!automation) return Response.json({ error: "Automation not found." }, { status: 404 });
      const runs = this.env.AGENT_AUDIT ? await listAutomationWorkflowRuns(this.env, id) : [];
      const testRuns = await this.readTestRuns(automation);
      return Response.json({ automation: publicAutomation(automation), runs, testRuns });
    }
    if (itemId && (request.method === "PATCH" || request.method === "DELETE")) {
      let id: string;
      try {
        id = decodeURIComponent(itemId);
      } catch {
        return Response.json({ error: "Automation not found." }, { status: 404 });
      }
      if (request.method === "DELETE") {
        return this.ctx.storage.transaction(async (transaction) => {
          const state = await transaction.get<AutomationsState>("state") ?? { items: [] };
          if (!state.items.some((item) => item.id === id)) return Response.json({ error: "Automation not found." }, { status: 404 });
          await transaction.put("state", { items: state.items.filter((item) => item.id !== id) } satisfies AutomationsState);
          return Response.json({ ok: true, id });
        });
      }
      const automation = (await this.load()).get(id);
      if (!automation) {
        return Response.json({ error: "Automation not found." }, { status: 404 });
      }
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return Response.json({ error: "Request body is not valid JSON." }, { status: 400 });
      }
      const patch = (typeof body === "object" && body !== null ? body : {}) as {
        name?: unknown;
        skipWhilePending?: unknown;
        enabled?: unknown;
        prompt?: unknown;
        customAgentId?: unknown;
        reviewCustomAgent?: unknown;
        skillPins?: unknown;
        reviewSkillPins?: unknown;
        executionTarget?: unknown;
        triggers?: unknown;
        schedule?: unknown;
      };
      if (patch.executionTarget !== undefined || patch.triggers !== undefined) {
        return Response.json({ error: "Execution target, deliverables, and trigger membership are immutable after creation." }, { status: 400 });
      }
      const schedulePatch = typeof patch.schedule === "object" && patch.schedule !== null && !Array.isArray(patch.schedule)
        ? patch.schedule as Record<string, unknown>
        : undefined;
      const scheduleKeys = schedulePatch ? Object.keys(schedulePatch) : [];
      const scheduleCron = schedulePatch?.cron;
      const scheduleTimezone = schedulePatch?.timezone;
      if (
        patch.schedule !== undefined &&
        (!schedulePatch ||
          scheduleKeys.some((key) => key !== "cron" && key !== "timezone") ||
          typeof scheduleCron !== "string" ||
          !validateCron(scheduleCron) ||
          (scheduleTimezone !== undefined && (typeof scheduleTimezone !== "string" || !isValidAutomationTimeZone(scheduleTimezone.trim()))))
      ) {
        return Response.json({ error: "Invalid schedule update; expected a valid five-field cron and optional IANA timezone." }, { status: 400 });
      }
      const validSchedulePatch = patch.schedule === undefined || !schedulePatch ? undefined : {
        cron: String(scheduleCron).trim(),
        timezone: typeof scheduleTimezone === "string" && scheduleTimezone.trim() ? scheduleTimezone.trim() : "UTC",
      };
      if (
        (patch.name !== undefined && (typeof patch.name !== "string" || !patch.name.trim() || patch.name.trim().length > 120)) ||
        (patch.skipWhilePending !== undefined && typeof patch.skipWhilePending !== "boolean") ||
        (patch.enabled !== undefined && typeof patch.enabled !== "boolean") ||
        (patch.prompt !== undefined && (typeof patch.prompt !== "string" || !patch.prompt.trim())) ||
        (patch.customAgentId !== undefined &&
          patch.customAgentId !== null &&
          typeof patch.customAgentId !== "string") ||
        (patch.reviewCustomAgent !== undefined && typeof patch.reviewCustomAgent !== "boolean") ||
        (patch.reviewSkillPins !== undefined && typeof patch.reviewSkillPins !== "boolean")
      ) {
        return Response.json(
          { error: "Invalid automation update fields." },
          { status: 400 },
        );
      }
      const customAgentId =
        patch.customAgentId === null
          ? undefined
          : typeof patch.customAgentId === "string" && patch.customAgentId.trim()
            ? patch.customAgentId.trim()
            : automation.customAgentId;
      if (patch.customAgentId !== undefined && patch.customAgentId !== null && customAgentId !== automation.customAgentId && patch.reviewCustomAgent !== true) {
        return Response.json({ error: "Changing an employee profile requires reviewCustomAgent: true." }, { status: 400 });
      }
      let customAgentPin = patch.customAgentId === null ? undefined : automation.customAgentPin;
      if (customAgentId && patch.reviewCustomAgent === true) {
        if (!this.env.AGENT_AUDIT) return Response.json({ error: "Bot storage is not configured." }, { status: 503 });
        const agent = await getCustomAgentById(this.env, this.scope.workspaceId, customAgentId);
        if (!agent) return Response.json({ error: "Bot not found or unavailable." }, { status: 404 });
        if (agent.config.toolScopes?.length) return Response.json({ error: "Bot toolScopes are not supported." }, { status: 400 });
        customAgentPin = { id: agent.id, orgId: agent.orgId, version: agent.version, configSha256: await sha256Hex(JSON.stringify(agent.config)) };
      }
      let skillPins = automation.skillPins;
      if (patch.skillPins !== undefined) {
        if (patch.reviewSkillPins !== true || !Array.isArray(patch.skillPins) || patch.skillPins.length > 16) {
          return Response.json({ error: "Changing skill pins requires reviewSkillPins: true and a skill pin list." }, { status: 400 });
        }
        try {
          for (const pin of patch.skillPins) {
            const item = pin as { id?: unknown; version?: unknown; source?: unknown; instructions?: unknown; sha256?: unknown; enabled?: unknown };
            if (typeof item.id !== "string" || typeof item.version !== "string" || typeof item.source !== "string" || typeof item.instructions !== "string" || typeof item.sha256 !== "string" || await reviewedSkillPinSha256(item as Pick<import("./automations.js").ReviewedSkillPin, "id" | "version" | "source" | "instructions">) !== item.sha256) {
              return Response.json({ error: "Reviewed skill pin content does not match its hash." }, { status: 400 });
            }
          }
          const validated = createAutomation({
            id: automation.id,
            prompt: automation.prompt,
            repoUrl: automation.repoUrl,
            ...(automation.executionTarget ? { executionTarget: automation.executionTarget } : {}),
            triggers: automation.triggers,
            customAgentId,
            ...(customAgentPin ? { customAgentPin } : {}),
            skillPins: patch.skillPins as CreateAutomationInput["skillPins"],
          });
          skillPins = validated.automation.skillPins;
        } catch (error) {
          return Response.json({ error: error instanceof Error ? error.message : "Invalid reviewed skill pins." }, { status: 400 });
        }
      }
      const selectsCustomAgent = patch.customAgentId === null || (typeof patch.customAgentId === "string" && patch.customAgentId.trim() !== "");
      const config = {
        ...(typeof patch.name === "string" ? { name: patch.name.trim() } : {}),
        ...(typeof patch.skipWhilePending === "boolean" ? { skipWhilePending: patch.skipWhilePending } : {}),
        ...(typeof patch.enabled === "boolean" ? { enabled: patch.enabled } : {}),
        ...(typeof patch.prompt === "string" ? { prompt: patch.prompt.trim() } : {}),
        ...(selectsCustomAgent ? { customAgentId } : {}),
        ...(patch.customAgentId === null || patch.reviewCustomAgent === true ? { customAgentPin } : {}),
        ...(patch.skillPins !== undefined ? { skillPins } : {}),
      };
      // Validation can yield to ticks, other edits, and deletion. Only requested
      // configuration fields belong to PATCH; runtime state belongs to the fire path.
      return this.ctx.storage.transaction(async (transaction) => {
        const state = await transaction.get<AutomationsState>("state") ?? { items: [] };
        const latest = state.items.find((item) => item.id === id);
        if (!latest) return Response.json({ error: "Automation not found." }, { status: 404 });
        if ((!selectsCustomAgent && patch.reviewCustomAgent === true && latest.customAgentId !== customAgentId) ||
            (selectsCustomAgent && patch.customAgentId !== null && latest.customAgentId !== customAgentId && patch.reviewCustomAgent !== true)) {
          return Response.json({ error: "Automation employee changed during review. Reload before updating it." }, { status: 409 });
        }
        let triggers = latest.triggers;
        let scheduleFiredAt = latest.scheduleFiredAt;
        if (validSchedulePatch) {
          const scheduleIndexes = latest.triggers.flatMap((trigger, index) => trigger.kind === "schedule" ? [index] : []);
          if (scheduleIndexes.length !== 1) {
            return Response.json({ error: "Schedule editing requires exactly one schedule trigger." }, { status: 400 });
          }
          const scheduleIndex = scheduleIndexes[0]!;
          const current = latest.triggers[scheduleIndex];
          if (current?.kind !== "schedule") {
            return Response.json({ error: "Automation schedule changed during update. Reload before editing it." }, { status: 409 });
          }
          const { structured: _structured, ...scheduleBase } = current;
          const scheduleChanged = current.cron !== validSchedulePatch.cron || (current.timezone ?? "UTC") !== validSchedulePatch.timezone;
          triggers = latest.triggers.map((trigger, index) => index === scheduleIndex
            ? { ...scheduleBase, cron: validSchedulePatch.cron, timezone: validSchedulePatch.timezone }
            : trigger);
          if (scheduleChanged) {
            // Do not let the old schedule's fire marker suppress the first future
            // occurrence of the edited schedule. The edit time is the watermark:
            // an occurrence whose minute already passed before this save must not
            // fire merely because it still falls inside the coalescing window.
            scheduleFiredAt = { ...(latest.scheduleFiredAt ?? {}), [`t${scheduleIndex}`]: Date.now() };
          }
        }
        const updated: Automation = { ...latest, ...config, triggers, ...(scheduleFiredAt ? { scheduleFiredAt } : {}) };
        await transaction.put("state", { items: state.items.map((item) => item.id === id ? updated : item) } satisfies AutomationsState);
        return Response.json({ automation: publicAutomation(updated) });
      });
    }
    const testRunId = /^\/api\/automations\/([^/]+)\/test-run\/?$/.exec(url.pathname)?.[1];
    if (testRunId && request.method === "POST") {
      let id: string;
      try { id = decodeURIComponent(testRunId); }
      catch { return Response.json({ error: "Automation not found." }, { status: 404 }); }
      const automation = (await this.load()).get(id);
      if (!automation) {
        return Response.json({ error: "Automation not found." }, { status: 404 });
      }
      if (!automationsEnabled(this.env.AUTOMATIONS_ENABLED)) {
        return Response.json({ error: "Automations are disabled globally." }, { status: 409 });
      }
      // A test run is a rehearsal: it may run while the routine is paused, and
      // it never publishes, because every write is refused downstream.
      try {
        const queued = await queueOnOrchestrator(await this.orchestrator(), {
          routineRun: { automationId: automation.id, test: true, dryRun: true },
          repoUrl: automation.repoUrl,
          ...(automation.executionTarget !== undefined ? { executionTarget: automation.executionTarget } : {}),
          task: buildAutomationTask(automation, { kind: "manual" }),
          publishPullRequest: false,
          threadKey: automationThreadKey(automation.id),
          ...(automation.customAgentId ? { customAgentId: automation.customAgentId } : {}),
          ...(automation.customAgentPin ? {
            expectedCustomAgentVersion: automation.customAgentPin.version,
            orgId: automation.customAgentPin.orgId,
          } : {}),
          // Same scoped routing as scheduled dispatch, so the run belongs to
          // this workspace's orchestrator and not the dashboard org.
          ...(this.env.SHIBA_SCOPED_DO === "1" ? { orgId: this.scope.workspaceId } : {}),
        }, this.env);
        return Response.json({ ok: true, id: automation.id, approvalId: queued.approvalId, dryRun: true });
      } catch (error) {
        return Response.json({
          error: error instanceof Error ? error.message : "Test run could not be queued.",
        }, { status: 502 });
      }
    }
    // Agent builder replay: a test run with a server-built case task. Reached
    // only through the Worker's internal stub, never through a public route.
    const replayId = /^\/internal\/automations\/([^/]+)\/replay-run\/?$/.exec(url.pathname)?.[1];
    if (replayId && request.method === "POST") {
      let id: string;
      try { id = decodeURIComponent(replayId); }
      catch { return Response.json({ error: "Automation not found." }, { status: 404 }); }
      const automation = (await this.load()).get(id);
      if (!automation) return Response.json({ error: "Automation not found." }, { status: 404 });
      if (!automationsEnabled(this.env.AUTOMATIONS_ENABLED)) {
        return Response.json({ error: "Automations are disabled globally." }, { status: 409 });
      }
      const body = await request.json().catch(() => null) as { task?: unknown } | null;
      const task = typeof body?.task === "string" ? body.task.trim().slice(0, MAX_APPROVED_TASK_CHARS) : "";
      if (!task) return Response.json({ error: "Replay task is required." }, { status: 400 });
      try {
        const queued = await queueOnOrchestrator(await this.orchestrator(), {
          routineRun: { automationId: automation.id, test: true, dryRun: true },
          repoUrl: automation.repoUrl,
          ...(automation.executionTarget !== undefined ? { executionTarget: automation.executionTarget } : {}),
          task,
          publishPullRequest: false,
          threadKey: automationThreadKey(automation.id),
          ...(automation.customAgentId ? { customAgentId: automation.customAgentId } : {}),
          ...(automation.customAgentPin ? {
            expectedCustomAgentVersion: automation.customAgentPin.version,
            orgId: automation.customAgentPin.orgId,
          } : {}),
          ...(this.env.SHIBA_SCOPED_DO === "1" ? { orgId: this.scope.workspaceId } : {}),
        }, this.env);
        return Response.json({ ok: true, id: automation.id, approvalId: queued.approvalId, dryRun: true });
      } catch (error) {
        return Response.json({ error: error instanceof Error ? error.message : "Replay run could not be queued." }, { status: 502 });
      }
    }
    const manualId = /^\/api\/automations\/([^/]+)\/run\/?$/.exec(url.pathname)?.[1];
    if (manualId && request.method === "POST") {
      const store = await this.load();
      const automation = store.get(decodeURIComponent(manualId));
      if (!automation) {
        return Response.json({ error: "Automation not found." }, { status: 404 });
      }
      if (!automation.triggers.some((t) => t.kind === "manual")) {
        return Response.json({ error: "Automation has no manual trigger." }, { status: 400 });
      }
      const result = await this.fireEvent({ kind: "manual" }, await this.orchestrator(), Date.now(), automation.id);
      return Response.json({ ok: true, id: automation.id, ...result });
    }
    const secretId = /^\/api\/automations\/([^/]+)\/hook-secret\/?$/.exec(url.pathname)?.[1];
    if (secretId && (request.method === "POST" || request.method === "DELETE")) {
      let id: string;
      try { id = decodeURIComponent(secretId); } catch { return Response.json({ error: "Invalid route." }, { status: 400 }); }
      const secret = request.method === "POST" ? generateInboundSecret() : undefined;
      let sealed: Automation["hookSecret"];
      if (secret) {
        try { sealed = await sealInboundSecret(this.env, id, secret); }
        catch { return Response.json({ error: "MODEL_CREDENTIAL_KEY is not configured for inbound webhooks." }, { status: 503 }); }
      }
      return this.ctx.storage.transaction(async (transaction) => {
        const state = await transaction.get<AutomationsState>("state") ?? { items: [] };
        const automation = state.items.find((item) => item.id === id);
        if (!automation?.triggers.some((trigger) => trigger.kind === "webhook")) return Response.json({ error: "Webhook routine not found." }, { status: 404 });
        if (sealed) automation.hookSecret = sealed;
        else delete automation.hookSecret;
        await transaction.put("state", state);
        return Response.json({ ok: true, hookSecret: secret });
      });
    }
    const hookId = /^\/api\/hooks\/([^/]+)\/?$/.exec(url.pathname)?.[1];
    if (hookId && request.method === "POST") {
      let id = hookId;
      try { id = decodeURIComponent(id); } catch { /* Invalid ids use the same denial. */ }
      const automation = (await this.load()).get(id);
      const body = await webhookBody(request);
      if (body === null) return Response.json({ error: "Webhook payload exceeds 32000 bytes." }, { status: 413 });
      let secret = `whsec_${btoa("0".repeat(32))}`;
      if (automation?.hookSecret) {
        try { secret = await openInboundSecret(this.env, id, automation.hookSecret); }
        catch { return Response.json({ error: "Inbound webhook secret storage unavailable." }, { status: 503 }); }
      }
      const now = Date.now();
      const deliveryId = await verifyInboundSignature(request.headers, body, secret, now);
      if (!deliveryId || !automation?.hookSecret || !automation.triggers.some((trigger) => trigger.kind === "webhook")) return Response.json({ error: "Invalid webhook signature." }, { status: 401 });
      if (buildAutomationTask(automation, { kind: "hook", deliveryId, body }).length > MAX_APPROVED_TASK_CHARS) {
        return Response.json({ error: `Webhook payload, routine prompt and selected skill instructions exceed the ${MAX_APPROVED_TASK_CHARS}-character task limit.` }, { status: 413 });
      }
      const db = this.env.AGENT_AUDIT;
      if (!db) return Response.json({ error: "Inbound webhook receipt storage unavailable." }, { status: 503 });
      const cutoff = now - 7 * 24 * 60 * 60 * 1000;
      try {
        const receipt = await db.prepare("INSERT INTO inbound_webhook_receipts (route_id, delivery_id, received_at, state) VALUES (?, ?, ?, 'pending') ON CONFLICT(route_id, delivery_id) DO UPDATE SET received_at = excluded.received_at, state = 'pending' WHERE inbound_webhook_receipts.received_at <= ? OR (inbound_webhook_receipts.state = 'pending' AND inbound_webhook_receipts.received_at <= ?)").bind(id, deliveryId, now, cutoff, now - 60000).run();
        if (!receipt.meta.changes) {
          const existing = await db.prepare("SELECT state FROM inbound_webhook_receipts WHERE route_id = ? AND delivery_id = ?").bind(id, deliveryId).first<{ state: string }>();
          if (existing?.state === "done") return Response.json({ ok: true, duplicate: true });
          return Response.json({ error: "Webhook delivery is processing. Retry delivery." }, { status: 409, headers: { "Retry-After": "60" } });
        }
        try {
          const result = await this.fireEvent({ kind: "hook", deliveryId, body }, await this.orchestrator(), now, id);
          await db.prepare("UPDATE inbound_webhook_receipts SET state = 'done' WHERE route_id = ? AND delivery_id = ? AND received_at = ? AND state = 'pending'").bind(id, deliveryId, now).run();
          await db.prepare("DELETE FROM inbound_webhook_receipts WHERE received_at < ?").bind(cutoff).run().catch(() => undefined);
          return Response.json({ ok: true, ...result });
        } catch {
          await db.prepare("DELETE FROM inbound_webhook_receipts WHERE route_id = ? AND delivery_id = ? AND received_at = ?").bind(id, deliveryId, now).run();
          return Response.json({ error: "Webhook queue unavailable. Retry delivery." }, { status: 503 });
        }
      } catch { return Response.json({ error: "Inbound webhook receipt storage unavailable." }, { status: 503 }); }
    }
    const webhookId = parseAutomationWebhookPath(url.pathname);
    if (webhookId && request.method === "POST") {
      const store = await this.load();
      let decodedId = webhookId;
      try {
        decodedId = decodeURIComponent(webhookId);
      } catch {
        // Malformed escapes use the raw id and receive the same auth denial.
      }
      const automation = store.get(decodedId);
      // Header only: a ?secret= query param lands in proxy and access logs,
      // which is exactly where a credential must not appear.
      const secret = request.headers.get("x-automation-secret") ?? "";
      // Missing ids still perform the secret comparison; never disclose existence.
      const candidate = automation ?? { webhookSecret: "0".repeat(64) };
      const secretValid = verifyWebhookSecret(candidate, secret);
      if (!automation || !secretValid) {
        return Response.json({ error: "Invalid automation secret." }, { status: 401 });
      }
      const webhookTrigger = automation.triggers.find((t) => t.kind === "webhook");
      const batchWindow =
        webhookTrigger?.kind === "webhook" ? webhookTrigger.batchWindowSeconds ?? 0 : 0;
      const rawPayload = await webhookBody(request);
      if (rawPayload === null) {
        return Response.json({ error: "Webhook payload exceeds 32000 bytes." }, { status: 413 });
      }
      const now = Date.now();
      if (batchWindow > 0) {
        const storageKey = WEBHOOK_BATCH_PREFIX + automation.id;
        return this.ctx.storage.transaction(async (transaction) => {
          const existing = await transaction.get<WebhookBatch>(storageKey);
          if (existing?.commandId) {
            return Response.json({ error: "Webhook batch is processing. Retry this delivery later." }, {
              status: 503, headers: { "Retry-After": "30" },
            });
          }
          const bodies = [...(existing?.bodies ?? []), rawPayload];
          if (bodies.length > WEBHOOK_MAX_BATCH_BODIES || new TextEncoder().encode(JSON.stringify(bodies)).byteLength > WEBHOOK_MAX_BATCH_BYTES) {
            return Response.json({ error: "Webhook batch is full. Retry this delivery later." }, {
              status: 429, headers: { "Retry-After": String(Math.min(300, Math.max(1, batchWindow))) },
            });
          }
          await transaction.put(storageKey, {
            bodies, firstAt: existing?.firstAt ?? now,
            windowSeconds: Math.min(300, Math.max(1, batchWindow)),
          } satisfies WebhookBatch);
          return Response.json({ ok: true, id: automation.id, batched: true, pending: bodies.length });
        });
      }
      const result = await this.fireEvent(
        { kind: "webhook", secret, batchedBodies: rawPayload ? [rawPayload] : [] },
        await this.orchestrator(),
        now,
        automation.id,
      );
      return Response.json({ ok: true, id: automation.id, ...result });
    }
    return Response.json({ error: "Not found." }, { status: 404 });
  }
}

function mergeAutomationFireState(base: Automation, fired: Automation, latest: Automation): Automation {
  const updated: Automation = { ...latest };
  const newHookCommands = (fired.chargedHookCommands ?? []).filter((id) => !base.chargedHookCommands?.includes(id));
  const repeatedHookCharges = newHookCommands.filter((id) => latest.chargedHookCommands?.includes(id)).length;
  if (newHookCommands.length > 0) updated.chargedHookCommands = [...new Set([...(latest.chargedHookCommands ?? []), ...newHookCommands])].slice(-50);
  const runCountDelta = Math.max(0, fired.runCount - base.runCount - repeatedHookCharges);
  if (runCountDelta > 0) updated.runCount = latest.runCount + runCountDelta;

  const firedDay = fired.runDayStartedAt;
  const baseDay = base.runDayStartedAt;
  const firedTodayDelta = Math.max(0, (firedDay === baseDay
    ? Math.max(0, (fired.runsToday ?? 0) - (base.runsToday ?? 0))
    : fired.runsToday ?? 0) - repeatedHookCharges);
  if (firedTodayDelta > 0 && firedDay !== undefined) {
    if (latest.runDayStartedAt === firedDay) {
      updated.runsToday = (latest.runsToday ?? 0) + firedTodayDelta;
    } else if (latest.runDayStartedAt === undefined || latest.runDayStartedAt < firedDay) {
      updated.runDayStartedAt = firedDay;
      updated.runsToday = fired.runsToday ?? firedTodayDelta;
    }
  }

  if (fired.lastTriggeredAt !== base.lastTriggeredAt && fired.lastTriggeredAt !== undefined) {
    updated.lastTriggeredAt = Math.max(latest.lastTriggeredAt ?? Number.NEGATIVE_INFINITY, fired.lastTriggeredAt);
  }
  const scheduleFiredAt = { ...(latest.scheduleFiredAt ?? {}) };
  for (const [key, value] of Object.entries(fired.scheduleFiredAt ?? {})) {
    if (value !== base.scheduleFiredAt?.[key]) {
      scheduleFiredAt[key] = Math.max(scheduleFiredAt[key] ?? Number.NEGATIVE_INFINITY, value);
    }
  }
  if (Object.keys(scheduleFiredAt).length > 0) updated.scheduleFiredAt = scheduleFiredAt;

  const firedSkip = fired.lastSkip;
  const baseSkip = base.lastSkip;
  if (firedSkip && (firedSkip.at !== baseSkip?.at || firedSkip.reason !== baseSkip.reason)
      && (!latest.lastSkip || latest.lastSkip.at <= firedSkip.at)) {
    updated.lastSkip = firedSkip;
  }
  const occurrenceMap = new Map((latest.occurrences ?? []).map((item) => [item.id, item]));
  for (const occurrence of fired.occurrences ?? []) {
    const previous = base.occurrences?.find((item) => item.id === occurrence.id);
    if (!previous || JSON.stringify(previous) !== JSON.stringify(occurrence)) {
      const current = occurrenceMap.get(occurrence.id);
      if (!current || current.updatedAt <= occurrence.updatedAt) occurrenceMap.set(occurrence.id, occurrence);
    }
  }
  const occurrences = [...occurrenceMap.values()].sort((a, b) => a.scheduledAt - b.scheduledAt).slice(-AUTOMATION_OCCURRENCE_HISTORY_LIMIT);
  if (occurrences.length > 0) updated.occurrences = occurrences;
  return updated;
}

function publicAutomation(automation: Automation): Omit<Automation, "webhookSecret" | "hookSecret" | "chargedHookCommands"> & { hasWebhookSecret: boolean; hasHookSecret: boolean; nextRunAt: number | null } {
  const { webhookSecret, hookSecret, chargedHookCommands: _chargedHookCommands, ...rest } = automation;
  const schedule = automation.triggers.find((trigger) => trigger.kind === "schedule");
  return { ...rest, hasWebhookSecret: Boolean(webhookSecret), hasHookSecret: Boolean(hookSecret), nextRunAt: automation.enabled && schedule ? computeNextRunAt(schedule) : null };
}
