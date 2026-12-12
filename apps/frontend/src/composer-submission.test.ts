import { DEFAULT_COMPUTER_DISPLAY } from "@shiba/shared";
import { describe, expect, it } from "vitest";
import { REPOSITORY_INPUT_ERROR } from "./repository-input";
import {
  type ComposerSubmissionInput,
  composerTargetFields,
  dashboardCommandOutcome,
  decideComposerSubmission,
  orchestratorTaskMessage,
  resolveComposerTarget,
} from "./composer-submission";

const workInput: ComposerSubmissionInput = {
  task: "Fix the login bug",
  conversationMode: "work",
  forceWork: false,
  chatInFlight: false,
  appToolsWork: false,
  appToolsIssue: null,
  selectedOnboardingDraftRef: null,
  activeOnboardingRef: null,
  onboardingExecutionIssue: null,
  customAgentId: "",
  customAgentsLoading: false,
  customAgentsError: false,
  customAgentAvailable: false,
  attachments: [],
  envVars: [],
  runSetup: false,
  useCloudComputer: false,
  computerDisplay: DEFAULT_COMPUTER_DISPLAY,
  teamWorkspaceId: "",
  runTarget: "sandbox",
  selectedLocalMachineId: null,
  localComputersLoading: false,
  localComputersError: null,
  sessionApiAvailable: true,
  selectedSessionId: "default",
  orchestratorName: "work-orchestrator",
  identityError: null,
  agentConnectionError: null,
  agentIdentified: true,
  harness: "claude-code",
  codingModel: "",
  connectionId: "",
  reasoningEffort: "",
  publishPullRequest: false,
  reviewAfterPublish: false,
  projectContextId: "",
  skillPins: [],
  executionTargetKind: "repository",
  repoUrl: "https://github.com/acme/app",
  baseBranch: "main",
  artifactWorkspaceName: "",
  artifactDeliverables: "",
};

const localInput: ComposerSubmissionInput = {
  ...workInput,
  runTarget: "local",
  selectedLocalMachineId: "machine-1",
};

const attachment = { name: "brief.pdf" } as ComposerSubmissionInput["attachments"][number];

function blockedNotice(input: ComposerSubmissionInput): string {
  const decision = decideComposerSubmission(input);
  if (decision.kind !== "blocked") throw new Error(`expected a blocked submission, got ${decision.kind}`);
  return decision.notice;
}

describe("decideComposerSubmission", () => {
  it("sends a chat turn in Chat mode, but keeps a forced work task out of the chat path", () => {
    expect(decideComposerSubmission({ ...workInput, conversationMode: "chat" })).toEqual({ kind: "chat" });
    const forced = decideComposerSubmission({ ...workInput, conversationMode: "chat", forceWork: true });
    expect(forced.kind).toBe("orchestrator");
  });

  it("treats a whole-message chat command as a command in either mode, before any work checks", () => {
    expect(decideComposerSubmission({ ...workInput, task: "!stop", repoUrl: "" })).toEqual({ kind: "command", command: { name: "stop" } });
    expect(decideComposerSubmission({ ...workInput, task: " !deep ", conversationMode: "chat" })).toEqual({ kind: "command", command: { name: "deep" } });
    expect(decideComposerSubmission({ ...workInput, task: "!stop the build" }).kind).toBe("orchestrator");
  });

  it("blocks attachments in Chat mode and in app-tools work", () => {
    const notice = "Attachments are supported for sandbox work tasks. Switch to Work mode or remove the files first.";
    expect(blockedNotice({ ...workInput, conversationMode: "chat", attachments: [attachment] })).toBe(notice);
    expect(blockedNotice({ ...workInput, appToolsWork: true, attachments: [attachment] })).toBe(notice);
  });

  it("blocks work when the linked first-task draft is stale", () => {
    expect(blockedNotice({
      ...workInput,
      selectedOnboardingDraftRef: { draftTaskId: "draft-1", version: 2 },
      activeOnboardingRef: null,
    })).toBe("The linked first task draft is unavailable or changed. Review its saved version before sending.");
  });

  it("blocks with the onboarding execution issue when one is present", () => {
    expect(blockedNotice({ ...workInput, onboardingExecutionIssue: "Connect GitHub first." })).toBe("Connect GitHub first.");
  });

  it("blocks app-tools work while another app task is in flight", () => {
    expect(blockedNotice({ ...workInput, appToolsWork: true, chatInFlight: true })).toBe(
      "Wait for the current app task to finish before sending another.",
    );
  });

  it("blocks app-tools work with the reported issue, or asks for a task when empty", () => {
    expect(blockedNotice({ ...workInput, appToolsWork: true, appToolsIssue: "Grant the Gmail app first." })).toBe(
      "Grant the Gmail app first.",
    );
    expect(blockedNotice({ ...workInput, appToolsWork: true, task: "  " })).toBe("Enter a task first.");
  });

  it("sends app-tools work once the task is ready", () => {
    expect(decideComposerSubmission({ ...workInput, appToolsWork: true })).toEqual({ kind: "app-tools" });
  });

  it("blocks while the selected employee is loading", () => {
    expect(blockedNotice({ ...workInput, customAgentId: "agent-1", customAgentsLoading: true })).toBe(
      "Wait for the selected employee to load before sending.",
    );
  });

  it("blocks when the selected employee is unavailable", () => {
    expect(blockedNotice({ ...workInput, customAgentId: "agent-1", customAgentsError: true })).toBe(
      "The selected employee is unavailable. Choose an available employee before sending.",
    );
    expect(blockedNotice({ ...workInput, customAgentId: "agent-1", customAgentAvailable: false })).toBe(
      "The selected employee is unavailable. Choose an available employee before sending.",
    );
  });

  it("asks for a repository and task, or only a task for an artifact workspace", () => {
    expect(blockedNotice({ ...workInput, task: " " })).toBe("Enter a repository URL and a task first.");
    expect(blockedNotice({ ...workInput, repoUrl: " " })).toBe("Enter a repository URL and a task first.");
    expect(blockedNotice({ ...workInput, executionTargetKind: "artifact-workspace", task: "" })).toBe("Enter a task first.");
  });

  it("blocks a repository URL that does not normalize", () => {
    expect(blockedNotice({ ...workInput, repoUrl: "https://gitlab.com/acme/app" })).toBe(REPOSITORY_INPUT_ERROR);
  });

  it("blocks deliverable paths that are unsafe", () => {
    expect(blockedNotice({
      ...workInput,
      executionTargetKind: "artifact-workspace",
      artifactDeliverables: "../private.md",
    })).toBe("Use 1–8 safe relative .md, .txt, .json, or .csv output paths.");
  });

  it("blocks cloud computers with a team workspace or named environment variables", () => {
    const notice = "Cloud computers are only available for private runs without environment variables.";
    expect(blockedNotice({ ...workInput, useCloudComputer: true, teamWorkspaceId: "team-1" })).toBe(notice);
    expect(blockedNotice({ ...workInput, useCloudComputer: true, envVars: [{ name: "TOKEN", value: "x" }] })).toBe(notice);
  });

  it("blocks a local run until a paired computer is chosen and checked", () => {
    expect(blockedNotice({ ...localInput, selectedLocalMachineId: null })).toBe(
      "Choose an online paired computer that supports this employee before sending.",
    );
    expect(blockedNotice({ ...localInput, localComputersLoading: true })).toBe(
      "Wait for paired computers to be checked before sending.",
    );
    expect(blockedNotice({ ...localInput, localComputersError: "Pairing lost." })).toBe("Pairing lost.");
  });

  it("blocks a non-default conversation while its session connection is unavailable", () => {
    expect(blockedNotice({ ...localInput, sessionApiAvailable: false, selectedSessionId: "session-2" })).toBe(
      "This conversation cannot queue tasks until its session connection is available. Retry after reconnecting.",
    );
  });

  it("blocks environment variables only on a run on this computer", () => {
    const envVars = [{ name: "TOKEN", value: "x" }];
    expect(blockedNotice({ ...localInput, envVars })).toBe(
      "Environment variables aren't supported for runs on this computer yet.",
    );
    expect(decideComposerSubmission({ ...workInput, customAgentId: "agent-1", customAgentAvailable: true, envVars })).toMatchObject({
      kind: "queue-run",
      namedEnvVars: envVars,
    });
  });

  it("blocks repo setup for direct repository runs but ignores it for artifact work", () => {
    expect(blockedNotice({ ...localInput, runSetup: true })).toBe("Repo setup isn't supported for runs on this computer yet.");
    expect(blockedNotice({ ...workInput, customAgentId: "agent-1", customAgentAvailable: true, runSetup: true })).toBe(
      "Repo setup isn't supported for cloud runs yet.",
    );
    expect(decideComposerSubmission({
      ...workInput,
      executionTargetKind: "artifact-workspace",
      artifactDeliverables: "brief.md",
      runSetup: true,
    })).toMatchObject({ kind: "queue-run" });
  });

  it("blocks attachments on a run on this computer but carries them on cloud direct runs", () => {
    expect(blockedNotice({ ...localInput, attachments: [attachment] })).toBe(
      "Attachments aren't supported for runs on this computer yet.",
    );
    expect(decideComposerSubmission({
      ...workInput,
      executionTargetKind: "artifact-workspace",
      artifactDeliverables: "brief.md",
      attachments: [attachment],
    })).toMatchObject({ kind: "queue-run", fields: { attachments: [attachment] } });
  });

  it("queues a direct run with the resolved target and the composer fields", () => {
    const decision = decideComposerSubmission({ ...localInput, task: "  Summarize the logs  ", codingModel: " gpt-x ", connectionId: "conn-1", reasoningEffort: "high" });
    expect(decision).toMatchObject({
      kind: "queue-run",
      target: { kind: "repository", repoUrl: "https://github.com/acme/app", baseBranch: "main" },
      effort: "high",
      fields: { task: "Summarize the logs", codingModel: "gpt-x", connectionId: "conn-1", reasoningEffort: "high" },
    });
  });

  it("blocks a task while the orchestrator identity is pending or failed", () => {
    expect(blockedNotice({ ...workInput, orchestratorName: null })).toBe("Task not sent: still resolving your agent identity.");
    expect(blockedNotice({ ...workInput, orchestratorName: null, identityError: "not found" })).toBe(
      "Task not sent: agent identity failed to resolve (not found).",
    );
  });

  it("blocks a task on a connection error, or while the orchestrator is still connecting", () => {
    expect(blockedNotice({ ...workInput, agentConnectionError: { message: "socket closed" } })).toBe(
      "Task not sent: connection error: socket closed.",
    );
    expect(blockedNotice({ ...workInput, agentConnectionError: {} })).toBe("Task not sent: connection error: unknown.");
    expect(blockedNotice({ ...workInput, agentIdentified: false })).toBe("Task not sent: still connecting to the orchestrator.");
  });

  it("hands a repository task to the orchestrator with only named environment variables", () => {
    const decision = decideComposerSubmission({
      ...workInput,
      envVars: [
        { name: "API_KEY", value: "secret" },
        { name: "   ", value: "ignored" },
      ],
    });
    expect(decision).toMatchObject({
      kind: "orchestrator",
      namedEnvVars: [{ name: "API_KEY", value: "secret" }],
    });
  });
});

describe("resolveComposerTarget", () => {
  it("reports a repository reason for a repository target that does not normalize", () => {
    expect(resolveComposerTarget({ ...workInput, repoUrl: "not a repo" })).toEqual({ ok: false, reason: "repository" });
  });

  it("reports a deliverables reason for an artifact workspace with unsafe paths", () => {
    expect(resolveComposerTarget({ ...workInput, executionTargetKind: "artifact-workspace", artifactDeliverables: "/etc/passwd" })).toEqual({
      ok: false,
      reason: "deliverables",
    });
  });

  it("keeps a trimmed input URL for an artifact workspace and defaults the base branch to main", () => {
    const resolved = resolveComposerTarget({
      ...workInput,
      executionTargetKind: "artifact-workspace",
      repoUrl: "  not-a-repo  ",
      baseBranch: "   ",
      artifactWorkspaceName: "Research",
      artifactDeliverables: "report.md",
    });
    expect(resolved).toEqual({
      ok: true,
      target: {
        kind: "artifact-workspace",
        repoUrl: "not-a-repo",
        baseBranch: "main",
        workspaceName: "Research",
        deliverables: ["report.md"],
      },
    });
    if (!resolved.ok) throw new Error("fixture target should resolve");
    expect(composerTargetFields(resolved.target)).toMatchObject({
      executionTarget: { kind: "artifact-workspace", workspaceName: "Research", expectedDeliverables: ["report.md"] },
    });
  });
});

describe("orchestratorTaskMessage", () => {
  function planFor(input: ComposerSubmissionInput) {
    const resolved = resolveComposerTarget(input);
    if (!resolved.ok) throw new Error("fixture target should resolve");
    return { target: resolved.target, effort: "" as const };
  }

  it("lists the sealed environment names and passes the sealed digest in the structured copy", () => {
    const input = { ...workInput, envVars: [{ name: "API_KEY", value: "secret" }] };
    const message = orchestratorTaskMessage(input, planFor(input), {
      sealed: "sealed-blob",
      names: ["API_KEY"],
      digest: "digest-1",
    });
    expect(message.text).toContain("Environment variables: API_KEY");
    expect(message.text).not.toContain("secret");
    expect(message.metadata.shibaMode).toBe("work");
    expect(message.metadata.shibaTask).toMatchObject({
      repoUrl: "https://github.com/acme/app",
      task: "Fix the login bug",
      environment: { sealed: "sealed-blob", digest: "digest-1" },
    });
  });

  it("omits the environment from the message and the structured copy without sealed variables", () => {
    const message = orchestratorTaskMessage(workInput, planFor(workInput), null);
    expect(message.text).not.toContain("Environment variables");
    expect(message.metadata.shibaTask).not.toHaveProperty("environment");
  });
});

describe("dashboardCommandOutcome", () => {
  it("stops only a reply in progress", () => {
    expect(dashboardCommandOutcome({ name: "stop" }, { harness: "codex", streaming: true })).toMatchObject({ stop: true });
    expect(dashboardCommandOutcome({ name: "stop" }, { harness: "codex", streaming: false })).not.toHaveProperty("stop");
  });

  it("maps fast and deep to the agent's effort, or changes nothing when it has none", () => {
    expect(dashboardCommandOutcome({ name: "fast" }, { harness: "codex", streaming: false }).effort).toBe("low");
    expect(dashboardCommandOutcome({ name: "deep" }, { harness: "claude-code", streaming: false }).effort).toBe("high");
    expect(dashboardCommandOutcome({ name: "deep" }, { harness: "", streaming: false })).toEqual({
      notice: "The selected agent has no reasoning effort setting, so nothing changed.",
    });
  });

  it("explains that mute is for shared threads and lists commands for help", () => {
    expect(dashboardCommandOutcome({ name: "mute" }, { harness: "", streaming: false }).notice).toContain("shared channel threads");
    expect(dashboardCommandOutcome({ name: "help" }, { harness: "", streaming: false }).notice).toContain("!unmute");
  });
});
