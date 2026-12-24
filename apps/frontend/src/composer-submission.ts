import type { ChatCommand, ComputerDisplay, ReasoningEffort, RunAttachment } from "@shiba/shared";
import { chatCommandHelpText, chatReplyTierEffort, HARNESS_REASONING_EFFORTS, parseChatCommand } from "@shiba/shared";
import type { ConversationMode } from "./conversation-mode";
import {
  buildExecutionTargetFields,
  type DashboardExecutionTargetFields,
  parseArtifactDeliverables,
} from "./execution-target-input";
import type { OnboardingDraftRef } from "./onboarding-draft";
import { normalizeRepositoryInput, REPOSITORY_INPUT_ERROR } from "./repository-input";

type SkillPin = { skillId: string; version: number };
type EnvVar = { name: string; value: string };

/** Where a work task runs: a GitHub repository or a fresh artifact workspace. */
export interface ComposerTargetInput {
  executionTargetKind: "repository" | "artifact-workspace";
  repoUrl: string;
  baseBranch: string;
  artifactWorkspaceName: string;
  artifactDeliverables: string;
}

export interface ResolvedComposerTarget {
  kind: "repository" | "artifact-workspace";
  /** Normalized GitHub URL, or the trimmed input when it does not normalize. */
  repoUrl: string;
  baseBranch: string;
  workspaceName: string;
  deliverables: string[];
}

/**
 * Validates the composer's execution target. Sending a task and "Repeat this…"
 * both go through here so they reject the same repositories and output paths;
 * each caller words its own notice for the failure reason.
 */
export function resolveComposerTarget(
  input: ComposerTargetInput,
): { ok: true; target: ResolvedComposerTarget } | { ok: false; reason: "repository" | "deliverables" } {
  const normalizedRepoUrl = normalizeRepositoryInput(input.repoUrl);
  if (input.executionTargetKind === "repository" && !normalizedRepoUrl) {
    return { ok: false, reason: "repository" };
  }
  const deliverables = parseArtifactDeliverables(input.artifactDeliverables);
  if (input.executionTargetKind === "artifact-workspace" && !deliverables.success) {
    return { ok: false, reason: "deliverables" };
  }
  return {
    ok: true,
    target: {
      kind: input.executionTargetKind,
      repoUrl: normalizedRepoUrl ?? input.repoUrl.trim(),
      baseBranch: input.baseBranch.trim() || "main",
      workspaceName: input.artifactWorkspaceName,
      deliverables: deliverables.success ? deliverables.data : [],
    },
  };
}

export function composerTargetFields(target: ResolvedComposerTarget): DashboardExecutionTargetFields {
  return target.kind === "repository"
    ? buildExecutionTargetFields({
        kind: "repository",
        repoUrl: target.repoUrl,
        baseBranch: target.baseBranch,
      })
    : buildExecutionTargetFields({
        kind: "artifact-workspace",
        workspaceName: target.workspaceName,
        expectedDeliverables: target.deliverables,
      });
}

/** Everything the composer submit path reads, as plain values. */
export interface ComposerSubmissionInput extends ComposerTargetInput {
  task: string;
  conversationMode: ConversationMode;
  forceWork: boolean;
  chatInFlight: boolean;
  appToolsWork: boolean;
  appToolsIssue: string | null;
  selectedOnboardingDraftRef: OnboardingDraftRef | null;
  activeOnboardingRef: OnboardingDraftRef | null;
  onboardingExecutionIssue: string | null;
  customAgentId: string;
  customAgentsLoading: boolean;
  customAgentsError: boolean;
  customAgentAvailable: boolean;
  attachments: readonly RunAttachment[];
  envVars: readonly EnvVar[];
  runSetup: boolean;
  useCloudComputer: boolean;
  computerDisplay: ComputerDisplay;
  teamWorkspaceId: string;
  runTarget: "sandbox" | "local";
  selectedLocalMachineId: string | null | undefined;
  localComputersLoading: boolean;
  localComputersError: string | null | undefined;
  sessionApiAvailable: boolean;
  selectedSessionId: string;
  orchestratorName: string | null;
  identityError: string | null;
  agentConnectionError: { message?: string } | null | undefined;
  agentIdentified: boolean;
  harness: string;
  codingModel: string;
  connectionId: string;
  reasoningEffort: ReasoningEffort | "";
  publishPullRequest: boolean;
  reviewAfterPublish: boolean;
  projectContextId: string;
  skillPins: SkillPin[];
}

/** Fields shared by a queued run request and an orchestrator task message. */
interface WorkPlan {
  target: ResolvedComposerTarget;
  effort: ReasoningEffort | "";
}

export type ComposerSubmission =
  | { kind: "blocked"; notice: string }
  /** An in-chat control command (`!stop`, `!fast`, …); it never sends or queues anything. */
  | { kind: "command"; command: ChatCommand }
  | { kind: "chat" }
  | { kind: "app-tools" }
  /** Queue a run directly: local computer, selected employee, or artifact workspace. */
  | (WorkPlan & { kind: "queue-run"; fields: QueuedRunFields; namedEnvVars: EnvVar[] })
  /** Hand the task to the orchestrator conversation, sealing env vars first. */
  | (WorkPlan & { kind: "orchestrator"; namedEnvVars: EnvVar[] });

export type QueuedRunFields = ReturnType<typeof queuedRunFields>;

function queuedRunFields(input: ComposerSubmissionInput, plan: WorkPlan) {
  const { activeOnboardingRef, codingModel, connectionId, publishPullRequest } = input;
  return {
    ...composerTargetFields(plan.target),
    task: input.task.trim(),
    ...(activeOnboardingRef
      ? {
          draftTaskId: activeOnboardingRef.draftTaskId,
          draftTaskVersion: activeOnboardingRef.version,
        }
      : {}),
    skillPins: input.skillPins,
    ...(input.harness ? { harness: input.harness } : {}),
    ...(codingModel.trim() ? { codingModel: codingModel.trim() } : {}),
    ...(connectionId.trim() ? { connectionId: connectionId.trim() } : {}),
    ...(plan.effort ? { reasoningEffort: plan.effort } : {}),
    publishPullRequest,
    ...(input.useCloudComputer ? { computer: true, computerDisplay: input.computerDisplay } : {}),
    ...(publishPullRequest && input.reviewAfterPublish ? { reviewAfterPublish: true } : {}),
    ...(input.customAgentId ? { customAgentId: input.customAgentId } : {}),
    ...(input.projectContextId ? { projectContextId: input.projectContextId } : {}),
    ...(input.attachments.length ? { attachments: input.attachments } : {}),
  };
}

const blocked = (notice: string): ComposerSubmission => ({ kind: "blocked", notice });

export const CHAT_ATTACHMENT_NOTICE =
  "Attachments are supported for sandbox work tasks. Switch to Work mode or remove the files first.";

/**
 * Decides what a composer submit does — send chat, send app-tools work, queue a
 * run, or hand a task to the orchestrator — or which notice blocks it. The
 * checks run in the order the person should fix them, so the first notice is
 * the one shown. The caller first checks that this thread's draft is restored
 * and on screen; network calls, draft clearing and restore stay with it.
 */
export function decideComposerSubmission(input: ComposerSubmissionInput): ComposerSubmission {
  const command = parseChatCommand(input.task);
  if (command) return { kind: "command", command };
  const chatMode = !input.forceWork && input.conversationMode === "chat";
  if (input.attachments.length > 0 && (chatMode || input.appToolsWork)) {
    return blocked(CHAT_ATTACHMENT_NOTICE);
  }
  if (chatMode) return { kind: "chat" };
  if (input.selectedOnboardingDraftRef && !input.activeOnboardingRef) {
    return blocked(
      "The linked first task draft is unavailable or changed. Review its saved version before sending.",
    );
  }
  if (input.onboardingExecutionIssue) return blocked(input.onboardingExecutionIssue);
  if (input.appToolsWork) {
    if (input.chatInFlight) {
      return blocked("Wait for the current app task to finish before sending another.");
    }
    if (input.appToolsIssue || !input.task.trim()) {
      return blocked(input.appToolsIssue ?? "Enter a task first.");
    }
    return { kind: "app-tools" };
  }
  if (
    input.customAgentId &&
    (input.customAgentsLoading || input.customAgentsError || !input.customAgentAvailable)
  ) {
    return blocked(
      input.customAgentsLoading
        ? "Wait for the selected employee to load before sending."
        : "The selected employee is unavailable. Choose an available employee before sending.",
    );
  }
  const repository = input.executionTargetKind === "repository";
  if (!input.task.trim() || (repository && !input.repoUrl.trim())) {
    return blocked(
      repository ? "Enter a repository URL and a task first." : "Enter a task first.",
    );
  }
  const resolved = resolveComposerTarget(input);
  if (!resolved.ok) {
    return blocked(
      resolved.reason === "repository"
        ? REPOSITORY_INPUT_ERROR
        : "Use 1–8 safe relative .md, .txt, .json, or .csv output paths.",
    );
  }
  const hasNamedEnvVars = input.envVars.some((entry) => entry.name.trim() !== "");
  if (input.useCloudComputer && (input.teamWorkspaceId || hasNamedEnvVars)) {
    return blocked(
      "Cloud computers are only available for private runs without environment variables.",
    );
  }
  const plan: WorkPlan = {
    target: resolved.target,
    effort:
      input.reasoningEffort &&
      (HARNESS_REASONING_EFFORTS[input.harness] ?? []).includes(input.reasoningEffort)
        ? input.reasoningEffort
        : "",
  };
  if (input.runTarget === "local" || input.customAgentId || !repository) {
    if (
      input.runTarget === "local" &&
      (!input.selectedLocalMachineId || input.localComputersLoading || input.localComputersError)
    ) {
      return blocked(
        input.localComputersError ??
          (input.localComputersLoading
            ? "Wait for paired computers to be checked before sending."
            : "Choose an online paired computer that supports this employee before sending."),
      );
    }
    if (!input.sessionApiAvailable && input.selectedSessionId !== "default") {
      return blocked(
        "This conversation cannot queue tasks until its session connection is available. Retry after reconnecting.",
      );
    }
    const directTarget = input.runTarget === "local" ? "runs on this computer" : "cloud runs";
    if (input.runTarget === "local" && hasNamedEnvVars) {
      return blocked(`Environment variables aren't supported for ${directTarget} yet.`);
    }
    // The setup control only exists for repository targets; a stale enabled
    // value must not block an artifact task it cannot even apply to.
    if (input.runSetup && repository) return blocked(`Repo setup isn't supported for ${directTarget} yet.`);
    if (input.runTarget === "local" && input.attachments.length > 0) {
      return blocked("Attachments aren't supported for runs on this computer yet.");
    }
    return {
      kind: "queue-run",
      ...plan,
      fields: queuedRunFields(input, plan),
      namedEnvVars: input.envVars.filter((entry) => entry.name.trim() !== ""),
    };
  }
  if (!input.orchestratorName) {
    return blocked(
      input.identityError
        ? `Task not sent: agent identity failed to resolve (${input.identityError}).`
        : "Task not sent: still resolving your agent identity.",
    );
  }
  // Without a live agent connection sendMessage resolves silently, so the
  // task would vanish as if it had been accepted.
  if (input.agentConnectionError || !input.agentIdentified) {
    return blocked(
      `Task not sent: ${
        input.agentConnectionError
          ? `connection error: ${input.agentConnectionError.message ?? "unknown"}`
          : "still connecting to the orchestrator"
      }.`,
    );
  }
  return {
    kind: "orchestrator",
    ...plan,
    // Unnamed rows are dropped, like the queued-run guard above; parseRunEnv rejects a blank name.
    namedEnvVars: input.envVars.filter((entry) => entry.name.trim() !== ""),
  };
}

export interface SealedEnvironment {
  sealed: string;
  names: string[];
  digest: string;
}

/** The orchestrator chat message for a work task: readable text plus a structured copy. */
export function orchestratorTaskMessage(
  input: ComposerSubmissionInput,
  plan: WorkPlan,
  sealedEnv: SealedEnvironment | null,
) {
  const { activeOnboardingRef, attachments, codingModel, connectionId, harness } = input;
  const { publishPullRequest, reviewAfterPublish, runSetup, useCloudComputer } = input;
  const { target, effort } = plan;
  const text = [
    `Repository: ${target.repoUrl}`,
    `Base branch: ${target.baseBranch}`,
    `Coding agent harness: ${harness || "workspace default"}`,
    ...(codingModel.trim() ? [`Coding model: ${codingModel.trim()}`] : []),
    ...(effort ? [`Reasoning effort: ${effort}`] : []),
    ...(sealedEnv ? [`Environment variables: ${sealedEnv.names.join(", ")}`] : []),
    ...(runSetup ? ["Run repo setup: yes"] : []),
    ...(useCloudComputer ? [`Cloud computer: yes (${input.computerDisplay})`] : []),
    ...(attachments.length ? [`Attachments: ${attachments.map((a) => a.name).join(", ")}`] : []),
    ...(connectionId.trim() ? [`Model connection: ${connectionId.trim()}`] : []),
    `Open a pull request with the result: ${publishPullRequest ? "yes" : "no"}`,
    ...(publishPullRequest
      ? [`Read-only review after the PR opens: ${reviewAfterPublish ? "yes" : "no"}`]
      : []),
    "",
    `Task: ${input.task.trim()}`,
  ].join("\n");
  // Structured copy of the composer fields so the approval card doesn't
  // depend on the LLM echoing them back from `text`.
  const shibaTask = {
    repoUrl: target.repoUrl,
    task: input.task.trim(),
    ...(activeOnboardingRef
      ? {
          draftTaskId: activeOnboardingRef.draftTaskId,
          draftTaskVersion: activeOnboardingRef.version,
        }
      : {}),
    skillPins: input.skillPins,
    baseBranch: target.baseBranch,
    ...(harness ? { harness } : {}),
    publishPullRequest,
    ...(publishPullRequest && reviewAfterPublish ? { reviewAfterPublish: true } : {}),
    ...(codingModel.trim() ? { codingModel: codingModel.trim() } : {}),
    ...(connectionId.trim() ? { connectionId: connectionId.trim() } : {}),
    ...(effort ? { reasoningEffort: effort } : {}),
    ...(sealedEnv ? { environment: { sealed: sealedEnv.sealed, digest: sealedEnv.digest } } : {}),
    ...(runSetup ? { runSetup: true } : {}),
    ...(useCloudComputer ? { computer: true, computerDisplay: input.computerDisplay } : {}),
    ...(input.customAgentId ? { customAgentId: input.customAgentId } : {}),
    ...(input.projectContextId ? { projectContextId: input.projectContextId } : {}),
    ...(attachments.length ? { attachments } : {}),
  };
  return { text, metadata: { shibaMode: "work" as const, shibaTask } };
}

/** What a dashboard chat command does; the caller applies it and shows the notice. */
export interface DashboardCommandOutcome {
  notice: string;
  /** Stop the reply in progress, the same as the composer's Stop button. */
  stop?: true;
  /** Reasoning effort for the next work task only; the picker switches back after it. */
  effort?: ReasoningEffort;
}

/**
 * The dashboard reading of a chat command. This chat belongs to one person,
 * so `!stop` stops their own reply in progress and mute has nothing to
 * silence; `!fast`/`!deep` set a one-shot effort for the next work task.
 */
export function dashboardCommandOutcome(
  command: ChatCommand,
  input: { harness: string; streaming: boolean },
): DashboardCommandOutcome {
  switch (command.name) {
    case "help":
      return { notice: chatCommandHelpText() };
    case "stop":
      return input.streaming
        ? { notice: "Stopped the reply in progress. Cancel a running task from its run card.", stop: true }
        : { notice: "Nothing is replying right now. Cancel a running task from its run card." };
    case "fast":
    case "deep": {
      const effort = chatReplyTierEffort(command.name, input.harness);
      return effort
        ? { notice: `Your next work task uses ${effort} reasoning effort, then the picker switches back.`, effort }
        : { notice: "The selected agent has no reasoning effort setting, so nothing changed." };
    }
    case "mute":
    case "unmute":
      return { notice: "Mute applies to shared channel threads. This chat only answers your own messages." };
  }
}
