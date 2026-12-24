/**
 * Explicit structured envelope for parent to child agent-tool input.
 * The parent formats with formatAgentToolInput; the child parses with
 * parseAgentToolInput. The child never scrapes arbitrary prose.
 */
import { z } from "zod";
import { computerDisplaySchema, personalExecutionSnapshotSchema, personalExecutionClaimSchema, runOutputArchivePolicySchema } from "@shiba/shared";
import { AGENT_ROLES, HARNESS_IDS, MAX_RUN_ATTACHMENTS, RUN_ATTACHMENT_NAME, RUN_SIGNAL_KINDS, runtimeSelectionSchema, VERIFIER_KINDS, testCommandSchema, expectedDeliverablesSchema, executionTargetSchema, isSafeDeliverablePath } from "@shiba/shared";
import { isApprovedRoute, type ApprovedRoute } from "./model-connections.js";
import { parseGitHubRepoUrl } from "./security.js";
import { onboardingSourceSnapshotSchema, draftTaskReferenceSchema } from "@shiba/shared";
import { prPublicationProposalSchema } from "./pr-publish-approval.js";

export const TOOL_INPUT_MARKER = "SHIBA_AI_COWORKER_CODING_TASK_JSON";
export const RESULT_MARKER = "SHIBA_AI_COWORKER_CODING_RESULT_JSON";

const codingTaskInputSchema = z.object({
  routineRun: z.object({ automationId: z.string().min(1), test: z.boolean(), dryRun: z.boolean().optional() }).optional(),
  draftTaskId: draftTaskReferenceSchema.shape.draftTaskId.optional(),
  draftTaskVersion: draftTaskReferenceSchema.shape.draftTaskVersion.optional(),
  onboardingSourceSnapshot: onboardingSourceSnapshotSchema.optional(),
  // Empty only for an explicitly selected artifact-workspace target. The
  // historical repository route still requires and validates a GitHub URL.
  repoUrl: z.string().max(2048),
  task: z.string().min(1),
  baseBranch: z.string().min(1),
  publishPullRequest: z.boolean(),
  outputArchive: runOutputArchivePolicySchema.optional(),
  /** Worker-authored. Publishing proposes a separate human action after the sandbox settles. */
  deferPullRequestPublish: z.boolean().optional(),
  sandboxId: z.string().min(1),
  /** Run identity for the dry-run ledger; carried, never trusted for policy. */
  runId: z.string().min(1).max(512).optional(),
  /** Org context for per-org sandbox settings and model keys. */
  orgId: z.string().min(1).max(128).optional(),
  /** Frozen sandbox provider id for this run (task/org/agent override). */
  sandboxProvider: z.string().min(1).max(64).optional(),
  customAgentId: z.string().min(1).max(128).optional(),
  customAgentVersion: z.number().int().positive().optional(),
  /** Worker-authored: this private task reads and saves its employee's lasting files. */
  employeeFiles: z.literal(true).optional(),
  skillPins: z.array(z.object({
    skillId: z.string().regex(/^skill-[a-f0-9]{24}$/),
    version: z.number().int().positive(),
    name: z.string().min(1).max(100),
    sourceUrl: z.string().url().startsWith("https://").optional(),
  }).strict()).max(5).optional(),
  codingModel: z.string().min(1),
  /** Which coding agent runs the task. Validated at approval time, never in the container. */
  harness: z.enum(HARNESS_IDS).optional(),
  /**
   * T52: the delegation role this run executes under. The parent resolved
   * harness+model from the operator's role pin before minting this
   * envelope; carried here as frozen provenance like every other field.
   */
  role: z.enum(AGENT_ROLES).optional(),
  /**
   * T48: which subscription account a subscription-authed harness runs
   * under — maps to `CLAUDE_SUBSCRIPTION_TOKEN` (default) or
   * `CLAUDE_SUBSCRIPTION_TOKEN_<ACCOUNT>` Worker secrets. Frozen by the
   * approval hash like every other input field; never the credential.
   */
  authAccount: z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/).optional(),
  /** Dashboard user whose ChatGPT subscription credential egress may use. */
  initiatorUserId: z.string().min(1).max(254).optional(),
  /** Worker-only: short-lived ChatGPT plan access token for codex-subscription runs. */
  chatgptAccessToken: z.string().min(1).optional(),
  chatgptThreadId: z.string().min(1).optional(),
  /** Sandbox-volume device-auth path — auth.json never leaves the user's volume. */
  codexAuthMode: z.enum(["siwc", "device-auth"]).optional(),
  /**
   * The frozen, approval-gated route (connection/model/harness ids only —
   * spec MODEL-CONNECTIONS-ARCHITECTURE.md §4). Validated with
   * {@link isApprovedRoute} after parsing; absent on pre-route envelopes.
   */
  route: z.unknown().optional(),
  /**
   * Slack thread to post progress into while the run executes. Set only for
   * Slack-originated runs; the child posts throttled coworker-voice updates
   * with the bot token — channel/ts are routing data, not credentials.
   */
  slackThread: z
    .object({
      channelId: z.string().min(1),
      threadTs: z.string().min(1),
    })
    .optional(),
  /**
   * T45: the project's test command as argv (e.g. ["pnpm","test"]). Runs
   * inside the sandbox through the scoped executor — it must match the
   * harness's declared execAllowlist, and verify fails the run when it is
   * refused or exits nonzero.
   */
  testCommand: testCommandSchema.optional(),
  expectedDeliverables: expectedDeliverablesSchema.optional(),
  /** Role-keyed deliverable verifier resolved server-side at intake from the pinned employee profile. */
  verifierKind: z.enum(VERIFIER_KINDS).optional(),
  executionTarget: executionTargetSchema.optional(),
  /**
   * Run-fork lineage: `refs/shiba/checkpoints/<parentSandboxId>/<seq>` in
   * the parent worktree this run resumes from. The executor restores that
   * ref into its clone (image support pending — the field rides the
   * frozen input so dispatch cannot silently drop it).
   */
  forkCheckpointRef: z.string().regex(/^refs\/shiba\/checkpoints\//).optional(),
  /**
   * T68: approved env, sealed for `envOwner` (the orchestrator name) and
   * bound to `envDigest`. This envelope is persisted in the child's chat
   * history, so the values only ever appear here sealed.
   */
  envSealed: z.string().min(1).optional(),
  envDigest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  /** Orchestrator that owns every artifact, including runs without sealed env. */
  accessAgent: z.string().min(1).max(320).optional(),
  approvalThreadKey: z.string().min(1).max(512).optional(),
  runRoom: z.object({
    ownerId: z.string().min(1).max(320),
    sessionId: z.string().min(1).max(128),
    runId: z.string().min(1).max(512),
  }).strict().optional(),
  envOwner: z.string().min(1).max(320).optional(),
  /** T72: the human opted in to running the repo's `.shiba/setup.json` initialize. */
  runSetup: z.boolean().optional(),
  computer: z.boolean().optional(),
  /** Bounded desktop dimensions frozen with the cloud-computer opt-in. */
  computerDisplay: computerDisplaySchema.optional(),
  /** T69: approved files, read from R2 under `attachmentOwner` (the orchestrator name). */
  attachments: z
    .array(z.object({ name: z.string().regex(RUN_ATTACHMENT_NAME), sha256: z.string().regex(/^[a-f0-9]{64}$/), size: z.number().int().nonnegative() }))
    .max(MAX_RUN_ATTACHMENTS)
    .optional(),
  attachmentOwner: z.string().min(1).max(320).optional(),
  /**
   * T51: the approved runtime. `"local"` runs on the operator's machine
   * via the dispatch mailbox — admissible only from a dashboard intake
   * under SHIBA_LOCAL_RUNTIME=1; every chat surface refuses it at intake.
   */
  runtime: runtimeSelectionSchema.optional(),
  /** Pins a local run to one paired machine (hashed into the approved run). */
  targetMachineId: z.string().min(1).max(128).optional(),
  personalExecution: personalExecutionSnapshotSchema.optional(),
  personalExecutionClaim: personalExecutionClaimSchema.optional(),
  /** HMAC seal proving the orchestrator parent dispatched this envelope. */
  dispatchApprovalId: z.string().min(1).max(512).optional(),
  dispatchInputHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  dispatchEnvelopeHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  dispatchIssuedAt: z.number().int().nonnegative().optional(),
  dispatchExpiresAt: z.number().int().positive().optional(),
  dispatchSig: z.string().regex(/^(?:v1:[a-f0-9]{16}:)?[a-f0-9]{64}$/).optional(),
});

const codingTaskInputWithRouteSchema = codingTaskInputSchema.superRefine((input, ctx) => {
  if ((input.draftTaskId !== undefined || input.draftTaskVersion !== undefined || input.onboardingSourceSnapshot !== undefined) &&
    (!input.draftTaskId || !input.draftTaskVersion || !input.onboardingSourceSnapshot)) {
    ctx.addIssue({ code: "custom", message: "Onboarding provenance requires a complete goal reference and approved source snapshot." });
  }
  if (input.route !== undefined && !isApprovedRoute(input.route)) {
    ctx.addIssue({ code: "custom", message: "route must be an ApprovedRoute (connection/model/harness ids only)." });
  }
  if ((input.computerDisplay !== undefined && !input.computer) ||
      (input.computer && (input.runtime !== "sandbox" || input.sandboxProvider !== "cloudflare" ||
      input.envSealed || input.personalExecution || input.orgId?.startsWith("team:")))) {
    ctx.addIssue({ code: "custom", message: "A cloud computer requires a private Cloudflare sandbox without run environment variables." });
  }
  if (input.personalExecution) {
    const personal = input.personalExecution;
    if (input.runtime !== "local" || input.targetMachineId !== personal.machineId || input.harness !== personal.harness ||
      input.codingModel !== personal.codingModel || input.repoUrl !== personal.repoUrl || input.publishPullRequest ||
      input.outputArchive || input.runSetup || input.envSealed || input.authAccount || input.chatgptAccessToken || input.forkCheckpointRef || input.testCommand?.length ||
      input.personalExecutionClaim?.snapshot.grantId !== personal.grantId ||
      JSON.stringify(input.personalExecutionClaim.snapshot) !== JSON.stringify(personal)) {
      ctx.addIssue({ code: "custom", message: "Personal execution requires its exact approved local account, machine and claim proof." });
    }
  } else if (input.personalExecutionClaim) ctx.addIssue({ code: "custom", message: "Personal claim proof requires an approved personal execution snapshot." });
  const target = input.executionTarget;
  if (target?.kind === "repository") {
    if (input.repoUrl !== target.repoUrl || input.baseBranch !== target.baseBranch) {
      ctx.addIssue({ code: "custom", message: "Repository executionTarget must match repoUrl and baseBranch." });
    }
  } else if (target?.kind === "artifact-workspace") {
    if (input.repoUrl !== "") ctx.addIssue({ code: "custom", message: "Artifact-workspace runs must not name a repository." });
    if (input.publishPullRequest) ctx.addIssue({ code: "custom", message: "Artifact-workspace runs cannot publish a pull request." });
    if (input.runtime === "local" && target.expectedDeliverables.length === 0) {
      ctx.addIssue({ code: "custom", message: "Local artifact work requires explicit nonempty deliverables; directory discovery is not supported." });
    }
    if (JSON.stringify(input.expectedDeliverables ?? []) !== JSON.stringify(target.expectedDeliverables)) {
      ctx.addIssue({ code: "custom", message: "Artifact-workspace deliverables must match the frozen execution target." });
    }
  } else if (target?.kind === "connected-app") {
    ctx.addIssue({ code: "custom", message: "Connected-app execution is not available until a permissioned adapter is implemented." });
  } else if (input.repoUrl.length === 0) {
    ctx.addIssue({ code: "custom", message: "Repository runs require repoUrl." });
  }
});

export type CodingTaskInput = Omit<z.infer<typeof codingTaskInputSchema>, "route"> & {
  route?: ApprovedRoute;
};

const changedFileSchema = z.object({
  path: z.string().min(1),
  content: z.string().nullable(),
  encoding: z.enum(["utf8", "base64"]),
});

const codingTaskResultSchema = z.object({
  routineOutcome: z.object({ noUpdate: z.boolean(), failureReason: z.string().max(500).optional() }).optional(),
  status: z.enum(["completed", "error"]),
  /** Runtime uncertainty survives the structured child boundary without parsing prose. */
  errorCode: z.enum(["outcome_unknown", "container_lost"]).optional(),
  /** Worker-captured repository commit before setup or harness mutations. */
  baseRevision: z.string().regex(/^[a-f0-9]{40}$/).optional(),
  exitCode: z.number(),
  stderrTail: z.string(),
  /** Preserved raw technical failure text (secret-redacted) for debugging; never a projection trigger — composed guidance may occupy summary/error while detail preserves the raw transcript. */
  errorDetail: z.string().max(4000).optional(),
  changedFiles: z.array(z.string()),
  diff: z.string(),
  files: z.array(changedFileSchema),
  deliverables: z.array(z.object({
    path: z.string().max(240).refine(isSafeDeliverablePath),
    mediaType: z.string().max(100),
    bytes: z.number().int().positive().max(16_384),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  })).max(8).refine((items) => items.reduce((sum, item) => sum + item.bytes, 0) <= 65_536).optional(),
  artifactBundle: z.object({
    path: z.literal("artifacts.zip"),
    mediaType: z.literal("application/zip"),
    bytes: z.number().int().min(22).max(8_500_000),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    fileCount: z.number().int().min(0).max(64),
    downloadUrl: z.string().url().startsWith("https://").max(4096),
    expiresAt: z.number().int().positive(),
  }).strict().optional(),
  publicationProposal: prPublicationProposalSchema.optional(),
  summary: z.string(),
  /**
   * The PR the child published, when it did. Carried on the envelope so the
   * parent reads it from structured output — never scraped out of rendered
   * text, where agent stdout could plant a fake `Pull request:` line.
   */
  pullUrl: z.string().optional(),
  /**
   * Stored screenshot link captured at run end (T33), carried on the
   * envelope like pullUrl so the parent records it from structured output.
   * The sandbox preview URL itself is ephemeral and never leaves the worker.
   */
  screenshotUrl: z.string().optional(),
  /** Phase 3: browser E2E frame manifest served from this Worker. */
  browserE2eManifestUrl: z.string().optional(),
  /**
   * T46: evidence that a declared testCommand actually ran — command (shell-
   * joined form), exit code, and a bounded output tail. Rides the envelope so
   * the PR body quotes the real verification output instead of a summary.
   */
  testEvidence: z
    .object({
      command: z.string(),
      exitCode: z.number(),
      outputTail: z.string(),
    })
    .optional(),
  /**
   * T42 typed run signals, in emission order. The orchestrator persists
   * them on the run row so a waiter reads the milestone it needs instead
   * of ordering by convention. Partial on a failed run.
   */
  signals: z
    .array(
      z.object({
        kind: z.enum(RUN_SIGNAL_KINDS),
        at: z.number(),
        detail: z.string().optional(),
      }),
    )
    .optional(),
  /**
   * Token/cost usage the harness's event stream reported (T-usage). Rides
   * the envelope so the parent persists real numbers on the run row; absent
   * when the harness emitted no usage — never estimated.
   */
  usage: z
    .object({
      inputTokens: z.number().nonnegative().optional(),
      outputTokens: z.number().nonnegative().optional(),
      costUsd: z.number().nonnegative().optional(),
    })
    .optional(),
  /** Reviewer-only structured findings (frozen on the result envelope). */
  findings: z.array(z.unknown()).optional(),
});

export type CodingTaskResult = z.infer<typeof codingTaskResultSchema>;

export function formatAgentToolInput(input: CodingTaskInput): string {
  const parsed = codingTaskInputWithRouteSchema.parse(input);
  // Validate the repo URL eagerly so a bad URL fails before approval.
  if (parsed.executionTarget?.kind !== "artifact-workspace") parseGitHubRepoUrl(parsed.repoUrl);
  return `${TOOL_INPUT_MARKER}\n${JSON.stringify(parsed)}`;
}

export interface ChatTextMessage {
  role: string;
  text: string;
}

/**
 * Parse the most recent user message carrying the envelope. Accepts the
 * marker-prefixed JSON string, a JSON-encoded wrapping of that string, or
 * the raw input object. Throws when nothing structured is found. The
 * payload is always validated with zod; free prose is never interpreted.
 */
export function parseAgentToolInput(messages: ChatTextMessage[]): CodingTaskInput {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i] as ChatTextMessage;
    if (message.role !== "user") continue;
    for (const candidate of candidatePayloads(message.text)) {
      const parsed = codingTaskInputWithRouteSchema.safeParse(candidate);
      if (parsed.success) {
        if (parsed.data.executionTarget?.kind !== "artifact-workspace") {
          parseGitHubRepoUrl(parsed.data.repoUrl);
        }
        return parsed.data as CodingTaskInput;
      }
    }
  }
  throw new Error("No structured coding task envelope found in chat history.");
}

function* candidatePayloads(text: string): Generator<unknown> {
  const marker = `${TOOL_INPUT_MARKER}\n`;
  if (text.startsWith(marker)) {
    yield safeJson(text.slice(marker.length));
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return;
  }
  if (typeof parsed === "string") {
    if (parsed.startsWith(marker)) {
      yield safeJson(parsed.slice(marker.length));
    }
    return;
  }
  if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
    yield parsed;
    for (const value of Object.values(parsed)) {
      if (typeof value === "string" && value.startsWith(marker)) {
        yield safeJson(value.slice(marker.length));
      }
    }
  }
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export function formatAgentResult(result: CodingTaskResult): string {
  const parsed = codingTaskResultSchema.parse(result);
  return `${RESULT_MARKER}\n${JSON.stringify(parsed)}`;
}

export function parseAgentResultText(text: string): CodingTaskResult {
  const marker = `${RESULT_MARKER}\n`;
  const index = text.lastIndexOf(marker);
  if (index < 0) {
    throw new Error("No structured coding result envelope found.");
  }
  let json: unknown;
  try {
    json = JSON.parse(text.slice(index + marker.length));
  } catch {
    throw new Error("Coding result envelope is not valid JSON.");
  }
  return codingTaskResultSchema.parse(json);
}

/**
 * Non-throwing result parser for the orchestrator. Returns the validated
 * envelope or null when absent/malformed so callers never mark a failed
 * or garbled run as silently successful.
 */
export function parseAgentResult(text: string): CodingTaskResult | null {
  try {
    return parseAgentResultText(text);
  } catch {
    return null;
  }
}
