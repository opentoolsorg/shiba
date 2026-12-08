import { DEFAULT_COMPUTER_DISPLAY, type ComputerDisplay, type ReasoningEffort, type RunAttachment } from "@shiba/shared";
import { useCallback, useState } from "react";

export interface ComposerDraft {
  repoUrl: string;
  baseBranch: string;
  publishPullRequest: boolean;
  reviewAfterPublish: boolean;
  runSetup: boolean;
  computerDisplay: ComputerDisplay;
  harness: string;
  customAgentId: string;
  projectContextId: string;
  codingModel: string;
  reasoningEffort: ReasoningEffort | "";
  connectionId: string;
  runTarget: "sandbox" | "local";
  appToolsWork: boolean;
  executionTargetKind: "repository" | "artifact-workspace";
  artifactWorkspaceName: string;
  artifactDeliverables: string;
  selectedSkillIds: string[];
  envVars: { name: string; value: string }[];
  attachments: RunAttachment[];
}

export function createComposerDraft(overrides?: Partial<ComposerDraft>): ComposerDraft {
  return {
    repoUrl: "",
    baseBranch: "main",
    publishPullRequest: false,
    reviewAfterPublish: true,
    runSetup: false,
    computerDisplay: DEFAULT_COMPUTER_DISPLAY,
    harness: "opencode",
    customAgentId: "",
    projectContextId: "",
    codingModel: "",
    reasoningEffort: "",
    connectionId: "",
    runTarget: "sandbox",
    appToolsWork: false,
    executionTargetKind: "repository",
    artifactWorkspaceName: "My workspace",
    artifactDeliverables: "deliverables/brief.md",
    selectedSkillIds: [],
    envVars: [],
    attachments: [],
    ...overrides,
  };
}

type DraftPatch = Partial<ComposerDraft>;

export function useComposerDraft() {
  const [draft, setDraft] = useState(createComposerDraft);
  const update = useCallback((patch: DraftPatch | ((current: ComposerDraft) => DraftPatch)) => {
    setDraft((current) => {
      const changes = typeof patch === "function" ? patch(current) : patch;
      const keys = Object.keys(changes) as (keyof ComposerDraft)[];
      return keys.some((key) => !Object.is(changes[key], current[key]))
        ? { ...current, ...changes }
        : current;
    });
  }, []);
  const reset = useCallback(() => update({ envVars: [], attachments: [] }), [update]);
  return { draft, update, reset };
}
