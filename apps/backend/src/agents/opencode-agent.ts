/**
 * Sandbox coding sub-agent. It receives an explicit structured envelope
 * from the parent (never scraped prose), runs the deterministic sandbox
 * flow, streams progress, and returns a structured result envelope.
 * It makes no model calls of its own.
 */
import { AIChatAgent, type ChatRecoveryContext, type ChatRecoveryOptions, type OnChatMessageOptions } from "@cloudflare/ai-chat";
import { sandboxRegistryFor, type SandboxRegistry } from "../ports/sandbox/registry.js";
import type { SandboxSelectionContext } from "../sandbox/selection.js";
import type { SandboxInstance } from "../ports/sandbox/interface.js";
import {
  createUIMessageStream,
  createUIMessageStreamResponse,
  type GenerateTextOnFinishCallback,
  type ToolSet,
} from "ai";
import type { Env } from "../env.js";
import { createRunTracer, recordRunOutcome, type RunTracer } from "../observability.js";
import { runTraceSpanId } from "../run-trace.js";
import { flag } from "../config/flags.js";
import { publishFilesAsPullRequest } from "../github.js";
import {
  addPullToProject,
  pullRequestNodeId,
  resolveProject,
  setItemStatus,
} from "../github-project.js";
import { allowedHostsFor, resolveHarness } from "../harness/index.js";
import type { EgressOverride } from "../harness/types.js";
import { assertHarnessAuthorized } from "../auth/index.js";
import { revalidatePersonalExecutionSnapshot } from "../personal-execution-store.js";
import {
  formatAgentResult,
  parseAgentToolInput,
  type CodingTaskInput,
  type CodingTaskResult,
} from "../opencode-input.js";
import { parseReviewEnvelope, isEphemeralWorkspace } from "@shiba/shared";
import {
  createRuntimeAdapter,
  LOCAL_DISPATCH_MESSAGE,
  type LocalDispatchClient,
  type ProgressEvent,
  type SandboxOps,
} from "../runtime.js";
import { LOCAL_RUNTIME_FLAG, verifyStandinEnabled } from "@shiba/shared";
import {
  formatStandInReviewOutput,
  isReviewerStandIn,
  runVerifyStandInTask,
} from "../verify-standin.js";
import { persistRunDeliverables, persistWorkspaceArchive, verifyExpectedDeliverables } from "../run-deliverables.js";
import { localDispatchStub } from "../local-dispatch.js";
import { chatGptAuthStub } from "../chatgpt-auth-do.js";
import { codexDeviceAuthDeploymentEnabled } from "../harness/codex-device-auth.js";
import { readUserOpenAiAuthMode } from "../subscription-device-auth.js";
import { runComputerCredentialIssue } from "../run-computer-credentials.js";
import { modelCredentialKeyConfigured } from "../subscription-credentials.js";
import { acquireSandboxOps } from "../sandbox/lifecycle.js";
import { HARNESS_RETRY, withRetry } from "../harness/retry.js";
import type { RunSignal } from "@shiba/shared";
import { boundTail, parseGitHubRepoUrl, redactSecrets } from "../security.js";
import { captureBrowserE2eEvidence, formatBrowserE2ePrSection } from "../browser-e2e/capture.js";
import { captureRunPreview } from "../screenshot.js";
import { guardRunEnvLeak, openRunEnv, runEnvDiffLeakName, runEnvLeakName, runEnvScrubber } from "../run-env-seal.js";
import { openRunAttachment } from "../run-attachments.js";
import { assertChildDispatchAuthorized } from "../child-dispatch.js";
import { createSlackRunProgress } from "../slack.js";
import { slackIdentityForEmployee } from "../chat-employee.js";
import { slackChannelAudience } from "../slack-reply-review.js";
import type { SlackProgressReporter } from "../slack-persona.js";
import { messageText, renderRunTranscript } from "../transcript.js";
import { createRunRoomPublisher } from "../run-room-events.js";
import { assertWorkspaceArtifactConfiguration } from "../artifact-download.js";
import { stagePrPublishApproval } from "../pr-publish-approval.js";
import { ExecutionRecoveryStore, type ExecutionRecoveryStorage } from "../execution-recovery-store.js";
import { createRunJournalPublisher } from "../run-journal-publisher.js";
import type { PreparedRuntimeExecution } from "../runtime-recovery.js";
import { prepareRunOutputArchive } from "../run-output-archive-admission.js";
import { isQuietRoutine } from "../routine-outcome.js";
import { recordBlockedWrite } from "../dry-run.js";
import { DASHBOARD_ORG_ID } from "../org-request-auth.js";
import { saveRunComputerRecording, saveRunComputerScreenshot } from "../run-computer-output.js";
import { type EmployeeFileChanges, employeeFileBytes, EmployeeFilesError, type EmployeeFilesRef, loadEmployeeFiles, saveEmployeeFiles } from "../employee-files.js";
import { log } from "../obs/log.js";

export async function pinSandboxEgress(
  env: Env,
  sandboxId: string,
  repoUrl: string | null,
  egressHosts?: string[],
  egressOverrides?: EgressOverride[],
  selection: SandboxSelectionContext = {},
  registry: SandboxRegistry = sandboxRegistryFor(env),
): Promise<void> {
  const instance = await registry.get(sandboxId, selection);
  if (!instance.pinEgress) {
    throw new Error(
      `Sandbox provider "${flag(env, "SHIBA_SANDBOX_PROVIDER") ?? "cloudflare"}" cannot pin egress at the edge.`,
    );
  }
  const outboundByHost =
    egressOverrides && egressOverrides.length > 0
      ? Object.fromEntries(
          egressOverrides.map((o) => [
            o.host,
            { handler: o.handler, ...(o.params ? { params: o.params } : {}) },
          ]),
        )
      : undefined;
  const githubRepoPath = repoUrl === null ? undefined : (() => {
    const { owner, repo } = parseGitHubRepoUrl(repoUrl);
    return `/${owner}/${repo}`;
  })();
  await instance.pinEgress({
    allowedHosts: egressHosts ?? [],
    ...(outboundByHost ? { outboundByHost } : {}),
    ...(githubRepoPath ? { githubRepoPath } : {}),
    ...(githubRepoPath && selection.dryRun ? { dryRun: selection.dryRun } : {}),
    ...(selection.orgId ? { orgId: selection.orgId } : {}),
    ...(selection.initiatorUserId ? { initiatorUserId: selection.initiatorUserId } : {}),
  });
}

/**
 * Progress relay for Slack-originated runs: the thread ids come frozen in
 * the task envelope, the bot token from env. No thread or no token means
 * no relay — the run itself is unaffected either way.
 */
async function createSlackProgress(
  env: Env, input: Pick<CodingTaskInput, "slackThread" | "orgId" | "customAgentId">,
): Promise<SlackProgressReporter | null> {
  const thread = input.slackThread;
  const token = env.SLACK_BOT_TOKEN?.trim();
  if (!thread || !token) return null;
  return createSlackRunProgress(token, thread, await slackIdentityForEmployee(env, input.orgId, input.customAgentId) ?? "fixer", async () =>
    await slackChannelAudience(token, thread.channelId) === "internal");
}

export function createSandboxOps(
  env: Env,
  sandboxId: string,
  egressHosts?: string[],
  egressOverrides?: EgressOverride[],
  selection: SandboxSelectionContext = {},
  registry: SandboxRegistry = sandboxRegistryFor(env),
): SandboxOps {
  let instancePromise: Promise<SandboxInstance> | undefined;
  const instance = () => {
    instancePromise ??= registry.get(sandboxId, selection);
    return instancePromise;
  };
  return {
    async supportsJournal() {
      return (await registry.resolveForSelection(selection)).capabilities.journaledExec === true;
    },
    async pinEgress() {
      await pinSandboxEgress(env, sandboxId, null, egressHosts, egressOverrides, selection, registry);
    },
    async gitCheckout(repoUrl, opts) {
      // The clone runs before anything else, so it is where this run's egress
      // is pinned down: the selected harness's hosts only, and the GitHub
      // credential scoped to this one repo. The pin + clone pair
      // is one retried unit — a half-pinned sandbox must not be reused.
      await withRetry(HARNESS_RETRY, async () => {
        await pinSandboxEgress(env, sandboxId, repoUrl, egressHosts, egressOverrides, selection, registry);
        await (await instance()).gitCheckout(repoUrl, { branch: opts.branch, targetDir: opts.targetDir });
      });
    },
    async writeFile(path, content) {
      await (await instance()).writeFile(path, content);
    },
    async writeFileStream(path, body) {
      const sandbox = await instance();
      if (sandbox.writeFileStream === undefined) throw new Error("This sandbox provider can't take attachments yet.");
      await sandbox.writeFileStream(path, body);
    },
    async exec(command, opts) {
      opts?.signal?.throwIfAborted();
      const execPromise = (await instance()).exec(command, {
        cwd: opts?.cwd,
        timeoutMs: opts?.timeoutMs,
        env: opts?.env,
        onOutput: opts?.onOutput,
        signal: opts?.signal,
        journal: opts?.journal,
        onJournalFrame: opts?.onJournalFrame,
        requiredJournalJobId: opts?.requiredJournalJobId,
        ...(opts?.activeOnly ? { activeOnly: true } : {}),
      });
      if (!opts?.signal) return execPromise;
      if (opts.signal.aborted) {
        execPromise.catch(() => {});
        throw new Error("Run cancelled.");
      }
      return Promise.race([
        execPromise,
        new Promise<never>((_, reject) => {
          const onAbort = () => {
            execPromise.catch(() => {});
            reject(new Error("Run cancelled."));
          };
          opts.signal!.addEventListener("abort", onAbort, { once: true });
        }),
      ]);
    },
    async readFile(path, opts) {
      return (await instance()).readFile(path, opts);
    },
  };
}

/**
 * The production LocalDispatchClient — adapter requests ride the
 * intra-deployment DO stub; the bearer-token front door is for the
 * operator daemon only, so these calls carry no credential.
 */
function workerLocalDispatchClient(env: Env, ownerId?: string): LocalDispatchClient {
  // Legacy operator jobs have no authenticated owner and retain the default owner mailbox.
  const stub = () => localDispatchStub(env, ownerId);
  return {
    async dispatch(envelope, targetMachineId, dashboardOwnerId) {
      const res = await stub().fetch(new Request("https://local-dispatch/dispatch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ envelope, ...(targetMachineId !== undefined ? { targetMachineId } : {}), ...(dashboardOwnerId !== undefined ? { dashboardOwnerId } : {}) }),
      }));
      if (!res.ok) throw new Error(`dispatch: ${res.status} ${await res.text()}`);
    },
    async status(sandboxId) {
      const res = await stub().fetch(new Request(`https://local-dispatch/status?sandboxId=${encodeURIComponent(sandboxId)}`));
      if (!res.ok) throw new Error(`status: ${res.status} ${await res.text()}`);
      return res.json();
    },
    async cancel(sandboxId) {
      await stub().fetch(new Request("https://local-dispatch/cancel", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sandboxId }),
      }));
    },
  };
}

async function awaitRunWithSignal<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return pending;
  let onAbort: (() => void) | undefined;
  try {
    return await new Promise<T>((resolve, reject) => {
      onAbort = () => reject(signal.reason ?? new Error("Run cancelled."));
      signal.addEventListener("abort", onAbort, { once: true });
      pending.then(resolve, reject);
      if (signal.aborted) onAbort();
    });
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

export class OpenCodeAgent extends AIChatAgent<Env> {
  private executionActive = false;

  private recoveryStore(): ExecutionRecoveryStore | undefined {
    const storage = this.ctx?.storage as ExecutionRecoveryStorage | undefined;
    return storage ? new ExecutionRecoveryStore(storage) : undefined;
  }

  /** Binding RPC only. The parent checks its existing run registry before resolving this facet. */
  async inspectExecutionRecovery(input: CodingTaskInput): Promise<{
    phase: "harness" | "complete"; envelopeHash: string; expiresAt: number;
  } | null> {
    try {
      await assertChildDispatchAuthorized(this.env, input);
      const record = await this.recoveryStore()?.read(input);
      if (!record || !["harness", "complete"].includes(record.phase) || record.expiresAt <= Date.now()) return null;
      return { phase: record.phase as "harness" | "complete", envelopeHash: record.envelopeHash, expiresAt: record.expiresAt };
    } catch {
      return null;
    }
  }

  protected override async onChatRecovery(ctx: ChatRecoveryContext): Promise<ChatRecoveryOptions> {
    if (this.executionActive) return { continue: false };
    try {
      const savedInput = ctx.lastBody?.agentToolInput;
      const input = parseAgentToolInput(savedInput !== undefined
        ? [{ role: "user", text: typeof savedInput === "string" ? savedInput : JSON.stringify(savedInput) }]
        : ctx.messages.map((message) => ({ role: message.role, text: messageText(message) })));
      return { continue: await this.inspectExecutionRecovery(input) !== null };
    } catch {
      return { continue: false };
    }
  }

  override async onBeforeSubAgent(): Promise<Response> {
    return Response.json({ error: "Child agents cannot delegate tasks." }, { status: 403 });
  }

  override async onChatMessage(
    _onFinish: GenerateTextOnFinishCallback<ToolSet>,
    options?: OnChatMessageOptions,
  ): Promise<Response | undefined> {
    if (this.executionActive) throw new Error("An execution is already active in this child.");
    this.executionActive = true;
    let signal = options?.abortSignal;
    let deadlineSignal: AbortSignal | undefined;
    const checkCancelled = () => {
      if (signal?.aborted) throw new Error("Run cancelled.");
    };
    // ai-chat 0.12 persists the returned SSE in _reply; manually persisting
    // here would duplicate the assistant message or race the turn's save.
    const stream = createUIMessageStream({
      onError: (error) => this.safeText(error instanceof Error ? error.message : String(error), 4000),
      execute: async ({ writer }) => {
        const id = "run-log";
        writer.write({ type: "start" });
        writer.write({ type: "text-start", id });
        const write = (text: string) => writer.write({ type: "text-delta", id, delta: `${text}\n` });
        let progressChars = 0;
        let progressCount = 0;
        let slackProgress: SlackProgressReporter | null = null;
        let roomPublisher: ReturnType<typeof createRunRoomPublisher> | undefined;
        let journalPublisher: Awaited<ReturnType<typeof createRunJournalPublisher>> | undefined;
        let recoveryStore: ExecutionRecoveryStore | undefined;
        let executionInput: CodingTaskInput | undefined;
        let runTrace: RunTracer | undefined;
        let recovering = false;
        // The adapter and the publish step append milestones here;
        // the result envelope carries them back to the orchestrator.
        const runSignals: RunSignal[] = [];
        const noteSignal = (kind: RunSignal["kind"], detail?: string) => {
          runSignals.push(detail !== undefined ? { kind, at: Date.now(), detail } : { kind, at: Date.now() });
        };
        const emit = async (event: ProgressEvent) => {
          checkCancelled();
          if (progressCount >= 100 || progressChars >= 20_000) return;
          const message = this.safeText(event.message, Math.min(2000, 20_000 - progressChars));
          const phase = this.safeText(event.phase, 40);
          progressChars += message.length;
          progressCount++;
          write(`[${phase}] ${message}`);
          await this.reportProgress({ message, fraction: event.fraction, phase });
          if (roomPublisher) await roomPublisher.publish({ kind: "status", status: phase, message });
          // Coworker cadence in the same Slack thread — the reporter
          // throttles and swallows its own failures, so this can't stall
          // or fail the run. Safe values only: raw event text can carry
          // secrets that safeText already stripped for the dashboard.
          void slackProgress?.onEvent({ phase, message }).catch(() => undefined);
        };
        try {
          checkCancelled();
          const savedInput = options?.body?.agentToolInput;
          const input = parseAgentToolInput(savedInput !== undefined
            ? [{ role: "user", text: typeof savedInput === "string" ? savedInput : JSON.stringify(savedInput) }]
            : this.messages.map((message) => ({ role: message.role, text: messageText(message) })));
          executionInput = input;
          const traceRunId = input.runId ?? `agent-tool:${input.dispatchApprovalId ?? input.sandboxId}`;
          runTrace = createRunTracer(this.env, {
            runId: traceRunId,
            ...(input.dispatchApprovalId ? { approvalId: input.dispatchApprovalId } : {}),
            ...(input.dispatchInputHash ? { inputHash: input.dispatchInputHash } : {}),
            ...(input.dispatchEnvelopeHash ? { envelopeHash: input.dispatchEnvelopeHash } : {}),
          }, (promise) => (this.ctx as DurableObjectState | undefined)?.waitUntil?.(promise));
          if (input.personalExecution && (verifyStandinEnabled(this.env) ||
            !await revalidatePersonalExecutionSnapshot(this.env, input.personalExecution))) {
            throw new Error("Personal execution cannot use a stand-in or an expired account grant.");
          }
          if (!verifyStandinEnabled(this.env)) {
            await assertChildDispatchAuthorized(this.env, input);
            if (input.dispatchExpiresAt !== undefined) {
              deadlineSignal = AbortSignal.timeout(Math.max(1, input.dispatchExpiresAt - Date.now()));
              signal = signal ? AbortSignal.any([signal, deadlineSignal]) : deadlineSignal;
            }
          }
          recoveryStore = verifyStandinEnabled(this.env) ? undefined : this.recoveryStore();
          const recoveryRecord = await recoveryStore?.read(input);
          recovering = recoveryRecord !== undefined;
          if (recoveryRecord?.phase === "complete") {
            write(recoveryRecord.finalText!);
            writer.write({ type: "text-end", id });
            writer.write({ type: "finish", finishReason: "stop" });
            return;
          }
          if (recoveryRecord && recoveryRecord.phase !== "harness") {
            throw new Error("Execution was interrupted outside the recoverable harness phase. Execution outcome is uncertain.");
          }
          if (recoveryStore && !recoveryRecord) await recoveryStore.begin(input);
          const recovery = recoveryRecord?.capsule;
          if (input.runRoom) {
            roomPublisher = createRunRoomPublisher(this.env, input.runRoom, (text) => this.safeText(text, text.length));
          }
          if (isEphemeralWorkspace(input.executionTarget)) assertWorkspaceArtifactConfiguration(this.env);
          if (input.publishPullRequest && input.deferPullRequestPublish !== true && !input.routineRun?.dryRun && !this.env.GITHUB_TOKEN) {
            throw new Error("publishPullRequest was requested but GITHUB_TOKEN is not configured.");
          }
          slackProgress = await createSlackProgress(this.env, input);
          let result: CodingTaskResult;
          let computerScreenshot: string | undefined;
          let computerRecording: string | undefined;
          const employeeFilesRef: EmployeeFilesRef | undefined = input.employeeFiles && input.customAgentId && input.initiatorUserId
            ? { orgId: input.orgId ?? DASHBOARD_ORG_ID, employeeId: input.customAgentId, ownerId: input.initiatorUserId } : undefined;
          let employeeFileChanges: EmployeeFileChanges | undefined;
          let employeeFilesLeak = false;
          if (verifyStandinEnabled(this.env)) {
            result = await runVerifyStandInTask(input, emit);
          } else {
            // The approval froze the harness (and model) for this run. The
            // deployment default is only the fallback for pre-harness inputs.
            const harness = resolveHarness(input.harness ?? this.env.AGENT_HARNESS, this.env);
            if (input.computer) {
              const issue = runComputerCredentialIssue(harness.name, input);
              if (issue) throw new Error(issue);
            }
            // Subscription-authed harnesses must have a succeeded auth
            // flow before a container spins up — assert at the admission seam,
            // after the harness is resolved, before any sandbox work starts.
            await assertHarnessAuthorized(this.env, harness, input);
            // Only the runtime frozen on the approved envelope may run.
            // The deployment RUNTIME default never upgrades an absent field to local.
            const runtimeName = input.runtime ?? "sandbox";
            if (runtimeName === "local" && input.runtime !== "local") {
              throw new Error('runtime "local" was not approved for this task.');
            }
            let adapter;
            if (runtimeName === "local") {
              if (this.env[LOCAL_RUNTIME_FLAG] !== "1") {
                throw new Error(LOCAL_DISPATCH_MESSAGE);
              }
              adapter = createRuntimeAdapter("local", harness, {
                client: workerLocalDispatchClient(this.env, input.personalExecution?.ownerAccountId ?? input.initiatorUserId),
              });
            } else {
              adapter = createRuntimeAdapter(runtimeName, harness);
            }
            let runInput = input;
            if (harness.name === "codex-subscription" && input.initiatorUserId) {
              const deviceAuth =
                codexDeviceAuthDeploymentEnabled(this.env) &&
                (await readUserOpenAiAuthMode(this.env, input.initiatorUserId)) === "device-auth";
              if (deviceAuth) {
                runInput = { ...input, codexAuthMode: "device-auth" };
                if (input.computer) throw new Error(runComputerCredentialIssue(harness.name, runInput));
              } else if (this.env.ChatGptAuth && modelCredentialKeyConfigured(this.env)) {
                const accessResponse = await chatGptAuthStub(this.env, input.initiatorUserId).fetch(
                  "https://chatgpt-auth.internal/access",
                );
                if (!accessResponse.ok) {
                  const body = (await accessResponse.json().catch(() => null)) as { error?: string } | null;
                  throw new Error(body?.error ?? "ChatGPT plan access is not available for this user.");
                }
                const access = (await accessResponse.json()) as {
                  accessToken?: unknown;
                  threadId?: string | null;
                  planUsageEnabled?: boolean;
                };
                if (typeof access.accessToken !== "string" || access.accessToken === "" || access.planUsageEnabled === false) {
                  throw new Error(
                    access.planUsageEnabled === false
                      ? "ChatGPT is connected but plan usage is disabled. Re-consent in Providers."
                      : "ChatGPT plan access is not available for this user.",
                  );
                }
                runInput = {
                  ...input,
                  ...(access.threadId ? { chatgptThreadId: access.threadId } : {}),
                };
              }
            }
            // A wrong owner or digest fails to open — the run fails rather than running unapproved env.
            const runEnv =
              runInput.envSealed === undefined
                ? undefined
                : await openRunEnv(this.env, runInput.envOwner ?? "", runInput.envSealed, runInput.envDigest ?? "");
            this.envScrub = runEnv !== undefined ? runEnvScrubber(runEnv) : null;
            const openJournal = async (capsule: PreparedRuntimeExecution) => {
              if (!input.runRoom) return;
              const archive = input.outputArchive ? await prepareRunOutputArchive(this.env, input, capsule) : undefined;
              // safeText applies the approved env scrubber to complete values,
              // including JSON escapes. The journal flushes one line at a time,
              // so also protect eligible fragments of multiline values. Apply
              // its collision policy to each fragment, not the combined value.
              const envParts = Object.entries(runEnv ?? {}).flatMap(([name, value]) =>
                value.includes("\n") ? value.split(/\r?\n/).filter((part) =>
                  runEnvScrubber({ [name]: part })(part) !== part) : []);
              const parts = [...(this.env.GITHUB_TOKEN ?? "").split(/\r?\n/), ...envParts]
                .filter(Boolean).sort((a, b) => b.length - a.length);
              journalPublisher = await createRunJournalPublisher(this.env, input.runRoom,
                { jobId: capsule.jobId, generation: capsule.envelopeHash, ...(archive ? { archive } : {}) },
                // The publisher bounds complete redacted lines. Do not truncate
                // between whole-value and fragment scrubbing: expanded markers
                // could otherwise cut a credential before its fragment matches.
                (text) => parts.reduce((safe, part) => safe.split(part).join("[redacted]"), this.safeText(text, Number.MAX_SAFE_INTEGER)));
            };
            if (recovery) await openJournal(recovery);
            const hosts = allowedHostsFor(harness, runInput.codingModel, runInput);
            const overrides = harness.egressOverrides?.(runInput);
            const effectiveOrgId = runInput.orgId || runInput.initiatorUserId || "self-hosted";
            const ops = await acquireSandboxOps(this.env, runInput.sandboxId, hosts, overrides, {
              orgId: effectiveOrgId,
              initiatorUserId: runInput.initiatorUserId,
              taskProviderId: runInput.sandboxProvider,
              ...(runInput.routineRun?.dryRun && runInput.runId
                ? { dryRun: { runId: runInput.runId, automationId: runInput.routineRun.automationId } }
                : {}),
            });
            result = await awaitRunWithSignal(adapter.runCodingTask(ops, runInput, emit, {
              signal,
              signals: runSignals,
              approvedInput: input,
              trace: runTrace,
              ...(recovery ? { recovery } : {}),
              ...(recoveryStore ? {
                onPrepared: async (capsule: PreparedRuntimeExecution) => {
                  await recoveryStore!.prepared(input, capsule);
                  await openJournal(capsule);
                },
                onSettlementStarted: () => recoveryStore!.settling(input),
              } : {}),
              onJournalFrame: async (frame) => { await journalPublisher?.accept(frame); },
              onJournalEnd: async (exitCode) => { await journalPublisher?.end(exitCode); },
              ...(roomPublisher ? {
                onTerminal: (stream: "stdout" | "stderr", data: string) => { if (!journalPublisher) roomPublisher?.terminal(stream, data); },
                onDiff: (diff: string) => { void roomPublisher?.diff(diff); },
                onDiffPreviewStatus: (status: "limited" | "unavailable", reason?: string) => {
                  void roomPublisher?.publish({ kind: "status", status: `diff_${status}`,
                    message: this.safeText(reason || "The current diff preview is unavailable. Showing the last complete snapshot.", 1_000) });
                },
                onStreamGap: () => { void roomPublisher?.publish({ kind: "status", status: "stream_gap", message: "Harness transport ended before its outcome was confirmed. Execution outcome is uncertain." }); },
              } : {}),
              ...(runEnv !== undefined && this.envScrub !== null ? { env: runEnv, scrub: this.envScrub } : {}),
              ...(runInput.attachments?.length
                ? { openAttachment: (attachment) => openRunAttachment(this.env, runInput.attachmentOwner ?? "", attachment) }
                : {}),
              ...(runInput.computer === true && input.initiatorUserId && input.runRoom?.ownerId === input.initiatorUserId
                ? {
                    exportComputerScreenshot: async (screenshotBase64) => { computerScreenshot = screenshotBase64; },
                    exportComputerRecording: async (recordingBase64) => { computerRecording = recordingBase64; },
                  }
                : {}),
              ...(employeeFilesRef ? {
                loadEmployeeFiles: () => loadEmployeeFiles(this.env, employeeFilesRef),
                onEmployeeFiles: (changes: EmployeeFileChanges) => {
                  employeeFileChanges = changes;
                  employeeFilesLeak = runEnv !== undefined && changes.files.some((file) =>
                    runEnvLeakName(new TextDecoder().decode(employeeFileBytes(file)), runEnv) !== undefined);
                },
              } : {}),
              // T44: an oversize diff lands in R2 instead of being truncated
              // away — the settle receipt carries this key.
              exportDiff: async (diff) => {
                const leaked = runEnv !== undefined ? runEnvDiffLeakName(diff, runEnv) : undefined;
                if (leaked !== undefined) {
                  throw new Error(`The change contains the value of approved environment variable ${leaked}; refusing to export it.`);
                }
                const key = `diffs/${input.sandboxId}.patch`;
                await this.env.ATTACHMENTS.put(key, diff, { httpMetadata: { contentType: "text/plain" } });
                return key;
              },
            }), signal);
            if (runEnv !== undefined) result = guardRunEnvLeak(result, runEnv);
            if (input.role === "reviewer" && result.status === "completed") {
              const envelope = parseReviewEnvelope(
                result.findings !== undefined ? { summary: result.summary, findings: result.findings } : result.summary,
              );
              if (!envelope.findingsPresent || envelope.rejected > 0) {
                result = {
                  ...result,
                  status: "error",
                  summary: envelope.rejected > 0 ? "Review output contains invalid structured findings." : "Review output is missing structured findings.",
                };
              } else {
                result = {
                  ...result,
                  findings: envelope.findings,
                  summary: envelope.summary || result.summary,
                };
              }
            }
          }
          checkCancelled();
          if (result.status === "completed" && isEphemeralWorkspace(input.executionTarget)) {
            if (!input.accessAgent || !input.dispatchApprovalId) throw new Error("Ephemeral archive export requires the approved run owner and identity.");
            const artifactBundle = await persistWorkspaceArchive(this.env, {
              ownerId: input.accessAgent,
              runId: `agent-tool:${input.dispatchApprovalId}`,
              sandboxId: input.sandboxId,
            }, result.files, Date.now(), signal);
            result = { ...result, artifactBundle };
            checkCancelled();
          }
          if (result.status === "completed" && input.expectedDeliverables?.length) {
            const artifacts = await verifyExpectedDeliverables(input.expectedDeliverables, result.files, { verifierKind: input.verifierKind });
            const deliverables = await persistRunDeliverables(this.env, input.sandboxId, artifacts);
            result = { ...result, deliverables };
            checkCancelled();
          }
          // UNINTERRUPTIBLE: publish + result commit. Once the remote PR write
          // starts, an abort must not lose the outcome — a fake-failed real PR
          // is worse than a late commit. The only abort check inside
          // publishResult sits before the first remote write.
          let pullUrl: string | undefined;
          let screenshotUrl: string | undefined;
          let browserE2eManifestUrl: string | undefined;
          // A routine test run reports what it would publish instead of writing.
          const dryRun = input.routineRun?.dryRun === true;
          const automationId = input.routineRun?.automationId;
          if (dryRun && input.publishPullRequest && automationId && input.runId) {
            await recordBlockedWrite(this.env, {
              runId: input.runId,
              automationId,
              kind: "pull_request",
              target: input.repoUrl || "artifact-workspace",
              workspaceId: input.orgId ?? DASHBOARD_ORG_ID,
            });
          }
          const publishPullRequest = !dryRun && input.publishPullRequest && (!input.routineRun ||
            result.changedFiles.length > 0 || result.files.length > 0 || result.diff.trim() !== "");
          if (result.status === "completed" && input.routineRun && publishPullRequest && result.routineOutcome?.noUpdate) {
            result = { ...result, routineOutcome: { ...result.routineOutcome, noUpdate: false } };
          }
          if (result.status === "completed" && publishPullRequest && input.deferPullRequestPublish === true) {
            if (!input.accessAgent || !input.dispatchApprovalId) throw new Error("Publication proposals require the approved run owner and identity.");
            const publicationProposal = await stagePrPublishApproval(this.env, {
              ownerId: input.accessAgent,
              runId: `agent-tool:${input.dispatchApprovalId}`,
              sandboxId: input.sandboxId,
              repoUrl: input.repoUrl,
              baseBranch: input.baseBranch,
              task: this.safeText(input.task, 4000),
              threadKey: input.approvalThreadKey ?? input.accessAgent,
              result,
            });
            result = { ...result, publicationProposal };
            checkCancelled();
          }
          if (result.status === "completed" && publishPullRequest && input.deferPullRequestPublish !== true) {
            const publishStart = Date.now();
            let publishFailed = false;
            let published: Awaited<ReturnType<OpenCodeAgent["publishResult"]>>;
            try {
              published = await this.publishResult(input, result, signal);
            } catch (error) {
              publishFailed = true;
              throw error;
            } finally {
              runTrace?.record({
                kind: "effect",
                name: "effect.pull_request_publish",
                startTime: publishStart,
                endTime: Date.now(),
                ok: !publishFailed,
                parentSpanId: runTraceSpanId(traceRunId, "tool", "tool.delegate_coding_task"),
                attributes: { "shiba.effect": "pull_request_publish" },
              });
            }
            pullUrl = published.pullUrl;
            screenshotUrl = published.screenshotUrl;
            browserE2eManifestUrl = published.browserE2eManifestUrl;
            if (screenshotUrl) noteSignal("screenshot.captured", screenshotUrl);
            if (browserE2eManifestUrl) {
              noteSignal("e2e.completed", browserE2eManifestUrl);
            }
            noteSignal("pr.opened", pullUrl);
          }
          // Last: a task that failed above must not change what the employee keeps.
          if (employeeFilesRef && result.status === "completed" && !verifyStandinEnabled(this.env)) {
            const note = employeeFilesLeak
              ? "The employee's saved files did not change: one contains the value of an approved environment variable."
              : await this.keepEmployeeFiles(employeeFilesRef, employeeFileChanges, input.runId ?? input.sandboxId, signal);
            if (note) result = { ...result, summary: `${result.summary}\n\n${note}` };
          }
          const safeResult = this.uiResult(result);
          const quiet = isQuietRoutine({ routineRun: input.routineRun, routineOutcome: safeResult.routineOutcome, status: safeResult.status === "completed" ? "completed" : "error" });
          if (!quiet) await slackProgress?.finish(safeResult.status === "completed" ? "completed" : "error",
            safeResult.routineOutcome?.failureReason ? `Routine run failed: ${safeResult.routineOutcome.failureReason}` : safeResult.summary);
          if (roomPublisher && !quiet) {
            await roomPublisher.publish({ kind: "status", status: result.status, message: safeResult.summary });
            await roomPublisher.flush().catch(() => write("Live stream delivery is unavailable."));
          }
          // The transcript commit below is part of the same UNINTERRUPTIBLE
          // span: no abort checks between publish and these writes.
          const safeInput = {
            ...input,
            task: this.safeText(input.task, 4000),
            repoUrl: this.safeText(input.repoUrl, 2048),
            baseBranch: this.safeText(input.baseBranch, 256),
            sandboxId: this.safeText(input.sandboxId, 63),
          };
          // Progress was already streamed. Never repeat it or retain a second copy.
          for (const line of renderRunTranscript({ input: safeInput, progress: [], result: safeResult, pullUrl })) {
            write(this.safeText(line, 24_000));
          }
          // pullUrl rides the envelope: the parent's text scrape of the
          // transcript is only a legacy fallback, never the source of truth.
          let finalText: string;
          if (verifyStandinEnabled(this.env) && isReviewerStandIn(input)) {
            finalText = formatStandInReviewOutput({
              ...safeResult,
              findings: result.findings ?? [],
            });
          } else {
            finalText = formatAgentResult({
              ...safeResult,
              ...(pullUrl ? { pullUrl } : {}),
              ...(screenshotUrl ? { screenshotUrl } : {}),
              ...(browserE2eManifestUrl ? { browserE2eManifestUrl } : {}),
              signals: runSignals,
            });
          }
          if (recoveryStore) {
            if (safeResult.status === "completed") await recoveryStore.complete(input, finalText);
            else await recoveryStore.failed(input);
          }
          if (safeResult.status === "completed" && !signal?.aborted &&
              input.initiatorUserId && input.runRoom?.ownerId === input.initiatorUserId) {
            // Files name a team by its workspace id, without the prefix that a run uses.
            const workspaceId = (input.orgId ?? DASHBOARD_ORG_ID).replace(/^team:/, "");
            if (computerScreenshot) {
              await saveRunComputerScreenshot(this.env, {
                screenshotBase64: computerScreenshot,
                userId: input.initiatorUserId,
                workspaceId,
                runId: input.runRoom.runId,
              }).catch(() => undefined);
            }
            if (computerRecording) {
              await saveRunComputerRecording(this.env, {
                recordingBase64: computerRecording,
                userId: input.initiatorUserId,
                workspaceId,
                runId: input.runRoom.runId,
              }).catch(() => undefined);
            }
          }
          write(finalText);
          (this.ctx as DurableObjectState | undefined)?.waitUntil?.(
            recordRunOutcome(this.env, safeResult.status === "completed" ? "completed" : "failed"),
          );
          writer.write({ type: "text-end", id });
          if (safeResult.status === "error") writer.write({ type: "error", errorText: safeResult.summary });
          writer.write({ type: "finish", finishReason: safeResult.status === "error" ? "error" : "stop" });
        } catch (error) {
          (this.ctx as DurableObjectState | undefined)?.waitUntil?.(
            recordRunOutcome(this.env, signal?.aborted ? "cancelled" : "failed"),
          );
          if (executionInput && recoveryStore) await recoveryStore.failed(executionInput).catch(() => undefined);
          const summary = deadlineSignal?.aborted
            ? "Run execution deadline expired."
            : signal?.aborted ? "Run cancelled." : this.safeText(error instanceof Error ? error.message : String(error), 4000);
          const result: CodingTaskResult = {
            status: "error", exitCode: -1, summary,
            ...(recovering && !signal?.aborted ? { errorCode: "outcome_unknown" as const } : {}),
            stderrTail: "", changedFiles: [], diff: "", files: [],
            // Partial signals ride the error envelope too — a waiter's
            // missing milestone names the phase that never completed.
            signals: runSignals,
          };
          if (roomPublisher) {
            await roomPublisher.publish({ kind: "status", status: "error", message: summary });
            await roomPublisher.flush().catch(() => undefined);
          }
          write(`Failed: ${summary}`);
          await slackProgress?.finish(signal?.aborted ? "cancelled" : "error", summary);
          write(formatAgentResult(result));
          writer.write({ type: "text-end", id });
          writer.write({ type: "error", errorText: summary });
          writer.write({ type: "finish", finishReason: "error" });
        } finally {
          this.executionActive = false;
        }
      },
    });
    return createUIMessageStreamResponse({ stream });
  }

  /** Saves what the task changed. Returns what the person must know: a finished task stays finished when this fails. */
  private async keepEmployeeFiles(
    ref: EmployeeFilesRef, changes: EmployeeFileChanges | undefined, runId: string, signal: AbortSignal | undefined,
  ): Promise<string | undefined> {
    const lost = "The employee's saved files did not change:";
    if (!changes || changes.problem) return `${lost} ${changes?.problem ?? "the changes of this task could not be read."}`;
    try {
      await saveEmployeeFiles(this.env, ref, changes, runId, signal);
    } catch (error) {
      log.warn("employee_files_not_saved", { runId, error: error instanceof Error ? error.message : String(error) });
      return `${lost} ${error instanceof EmployeeFilesError ? error.message : "the save failed."}`;
    }
    const some = (paths: string[]) => `${paths.slice(0, 5).join(", ")}${paths.length > 5 ? " and more" : ""}`;
    const notes = [
      ...(changes.skipped.length > 0 ? [`These files were not kept for the next task: ${some(changes.skipped)}. An employee cannot keep a link, a hidden or unusual name, a file that Git ignores, a Git repository or a file over 1 MB.`] : []),
      ...(changes.held.length > 0 ? [`These saved files stay, because it is not certain that the task wanted to delete them: ${some(changes.held)}. You can remove them under Saved files.`] : []),
    ];
    return notes.length > 0 ? notes.join("\n\n") : undefined;
  }

  /** T68: set once the run's sealed env opens; every safeText output passes through it. */
  private envScrub: ((text: string) => string) | null = null;

  private safeText(text: string, maxChars: number): string {
    const token = this.env.GITHUB_TOKEN;
    const withoutToken = token ? text.split(token).join("[redacted]") : text;
    const withoutEnv = this.envScrub ? this.envScrub(withoutToken) : withoutToken;
    return boundTail(redactSecrets(withoutEnv), maxChars);
  }

  private uiResult(result: CodingTaskResult): CodingTaskResult {
    return {
      ...(result.routineOutcome ? { routineOutcome: {
        noUpdate: result.routineOutcome.noUpdate,
        ...(result.routineOutcome.failureReason ? { failureReason: this.safeText(result.routineOutcome.failureReason, 500) } : {}),
      } } : {}),
      status: result.status,
      ...(result.errorCode ? { errorCode: result.errorCode } : {}),
      exitCode: result.exitCode,
      summary: this.safeText(result.summary, 4000),
      ...(result.errorDetail ? { errorDetail: this.safeText(result.errorDetail, 4000) } : {}),
      stderrTail: this.safeText(result.stderrTail, 8000),
      changedFiles: result.changedFiles.slice(0, 50).map((path) => this.safeText(path, 1024)),
      diff: this.safeText(result.diff, 20_000),
      files: [],
      ...(result.baseRevision ? { baseRevision: result.baseRevision } : {}),
      ...(result.deliverables ? { deliverables: result.deliverables } : {}),
      ...(result.artifactBundle ? { artifactBundle: result.artifactBundle } : {}),
      ...(result.publicationProposal ? { publicationProposal: result.publicationProposal } : {}),
      ...(result.usage ? { usage: result.usage } : {}),
      ...(result.findings ? { findings: parseReviewEnvelope({ findings: result.findings }).findings.map((finding) => ({
        ...finding,
        path: this.safeText(finding.path, 1024),
        title: this.safeText(finding.title, 4000),
        failureScenario: this.safeText(finding.failureScenario, 8000),
      })) } : {}),
      ...(result.testEvidence
        ? {
            testEvidence: {
              command: this.safeText(result.testEvidence.command, 200),
              exitCode: result.testEvidence.exitCode,
              outputTail: this.safeText(result.testEvidence.outputTail, 8000),
            },
          }
        : {}),
    };
  }

  private async publishResult(
    input: CodingTaskInput,
    result: CodingTaskResult,
    signal?: AbortSignal,
  ): Promise<{ pullUrl: string; screenshotUrl?: string; browserE2eManifestUrl?: string }> {
    const token = this.env.GITHUB_TOKEN;
    if (!token) throw new Error("publishPullRequest was requested but GITHUB_TOKEN is not configured.");
    if (!result.baseRevision || !/^[a-f0-9]{40}$/.test(result.baseRevision)) {
      throw new Error("Publishing requires the exact captured base revision.");
    }
    signal?.throwIfAborted();
    // Render the finished workdir through the preview port and screenshot
    // it BEFORE the PR is written so the links land in the body. captureRunPreview
    // is fail-safe — it returns null rather than throwing, so a Browser Rendering
    // or sandbox problem can never lose a publish.
    const capture = verifyStandinEnabled(this.env)
      ? null
      : await captureRunPreview(this.env, { sandboxId: input.sandboxId, accessAgent: input.accessAgent });
    const e2eCapture = verifyStandinEnabled(this.env)
      ? null
      : await captureBrowserE2eEvidence(this.env, { sandboxId: input.sandboxId, accessAgent: input.accessAgent });
    signal?.throwIfAborted();
    const bodyLines = [
      this.safeText(result.summary, 4000),
      "",
      `Sandbox: ${input.sandboxId}`,
    ];
    // Proof section: a reviewer verifies from the PR body without reading
    // the diff line by line. The stored screenshot is the durable proof; the
    // tokenized exposePort URL is a bearer credential and never leaves the
    // Worker. When no capture exists (no servable app), the body says
    // so instead of implying proof that isn't there.
    if (capture?.screenshotUrl) bodyLines.push("", `[Preview screenshot](${capture.screenshotUrl})`);
    else bodyLines.push("", "No preview captured — this change has no servable app; verify via the diff and test evidence.");
    if (e2eCapture?.manifestUrl && e2eCapture.manifest.ok) {
      bodyLines.push(formatBrowserE2ePrSection(e2eCapture));
    }
    if (result.testEvidence) {
      bodyLines.push(
        "",
        `**Test evidence:** \`${this.safeText(result.testEvidence.command, 200)}\` → exit ${result.testEvidence.exitCode}`,
        "```",
        this.safeText(result.testEvidence.outputTail, 4000),
        "```",
      );
    }
    // The screenshot link is served by this Worker behind the read-API auth gate.
    const published = await publishFilesAsPullRequest(
      {
        repoUrl: input.repoUrl,
        baseBranch: input.baseBranch,
        baseRevision: result.baseRevision,
        newBranch: `shiba/${input.sandboxId}`,
        title: `AI Coworker: ${this.safeText(input.task, 80)}`,
        body: bodyLines.join("\n"),
        files: result.files,
        token,
        message: `AI Coworker: ${this.safeText(input.task, 120)}`,
      },
      {
        ...(this.env.GITHUB_API_BASE ? { apiBase: this.env.GITHUB_API_BASE } : {}),
      },
    );
    // Board sync is best-effort and chains up to ~150s of GraphQL calls —
    // never let it delay the run's terminal transition or PR post-back.
    // this.ctx is absent on test stubs, hence the optional call.
    (this.ctx as DurableObjectState | undefined)?.waitUntil?.(
      this.syncProjectBoard(input.repoUrl, published.pullNumber),
    );
    return {
      pullUrl: published.pullUrl,
      ...(capture?.screenshotUrl ? { screenshotUrl: capture.screenshotUrl } : {}),
      ...(e2eCapture?.manifestUrl && e2eCapture.manifest.ok
        ? { browserE2eManifestUrl: e2eCapture.manifestUrl }
        : {}),
    };
  }

  // Board sync is best-effort: a missing PAT or a broken board never fails a published PR.
  private async syncProjectBoard(repoUrl: string, pullNumber: number): Promise<void> {
    const token = this.env.GITHUB_PROJECT_TOKEN;
    const projectNumber = this.env.GITHUB_PROJECT_NUMBER;
    if (!token || !projectNumber) return;
    try {
      const { owner } = parseGitHubRepoUrl(repoUrl);
      const board = await resolveProject(owner, Number(projectNumber), token);
      const nodeId = await pullRequestNodeId(repoUrl, pullNumber, token);
      const itemId = await addPullToProject(board.projectId, nodeId, token);
      await setItemStatus(board.projectId, itemId, "In review", token);
    } catch (error) {
      log.warn(`project board sync failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
