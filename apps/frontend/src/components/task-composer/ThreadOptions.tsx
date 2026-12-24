import type { JSX } from "react";
import { Bot, Check, GitPullRequest } from "lucide-react";
import type { ComposerDraft } from "../../state/composer-draft";
import { AgentAvatar } from "../AgentAvatar";
import { menuCheckClass, menuIconClass } from "./composer-ui";

export function RepositoryRunOptions({ draft, onDraftChange }: {
  draft: ComposerDraft;
  onDraftChange: (patch: Partial<ComposerDraft>) => void;
}): JSX.Element {
  const { executionTargetKind, publishPullRequest, reviewAfterPublish, runSetup } = draft;
  return (
    <>
      {/* PR Toggle */}
      {executionTargetKind === "repository" ? <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={publishPullRequest}
        className="flex items-center gap-2 text-xs text-(--fg) hover:bg-(--secondary-hover) p-1.5 rounded-button transition-colors cursor-pointer text-left"
        onClick={() => onDraftChange({ publishPullRequest: !publishPullRequest })}
      >
        <GitPullRequest aria-hidden="true" className={menuIconClass} />
        <span className="flex-1">Create pull request <span className="sr-only">Create PR</span></span>
        {publishPullRequest ? (
          <Check aria-hidden="true" className={menuCheckClass} />
        ) : null}
      </button> : null}
      {executionTargetKind === "repository" && publishPullRequest ? (
        <button
          type="button"
          role="menuitemcheckbox"
          aria-checked={reviewAfterPublish}
          aria-label="Read-only review after publish"
          className="flex items-center gap-2 text-xs text-(--fg) hover:bg-(--secondary-hover) p-1.5 rounded-button transition-colors cursor-pointer text-left"
          onClick={() => onDraftChange({ reviewAfterPublish: !reviewAfterPublish })}
        >
          <span className="flex-1">Read-only review after publish</span>
          {reviewAfterPublish ? <Check aria-hidden="true" className={menuCheckClass} /> : null}
        </button>
      ) : null}

      {executionTargetKind === "repository" ? <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={runSetup}
        aria-label="Run repo setup"
        className="flex items-center gap-2 text-xs text-(--fg) hover:bg-(--secondary-hover) p-1.5 rounded-button transition-colors cursor-pointer text-left"
        onClick={() => onDraftChange({ runSetup: !runSetup })}
      >
        <span className="flex-1 min-w-0">
          <span className="block">Run repo setup</span>
          <span className="block text-[12px] text-(--muted-foreground-2)">
            Runs .shiba/setup.json initialize before the agent
          </span>
        </span>
        {runSetup ? <Check aria-hidden="true" className={menuCheckClass} /> : null}
      </button> : null}
    </>
  );
}

export function EmployeeOptions({ customAgents, customAgentId, onDraftChange }: {
  customAgents: readonly { id: string; name: string; slug: string; emoji?: string }[];
  customAgentId: string;
  onDraftChange: (patch: Partial<ComposerDraft>) => void;
}): JSX.Element {
  return (
    <div className="border-t border-(--border-1) pt-2 flex flex-col gap-1.5">
      <span className="text-xs text-(--muted-foreground-1)">Employee</span>
      <button
        type="button"
        role="menuitemradio"
        aria-checked={customAgentId === ""}
        className={`flex min-h-11 items-center gap-2 text-xs p-1.5 rounded-button ${
          customAgentId === ""
            ? "bg-(--secondary-hover) font-medium text-(--fg)"
            : "text-(--muted-foreground-1) hover:bg-(--secondary)"
        }`}
        onClick={() => onDraftChange({ customAgentId: "" })}
      >
        <AgentAvatar id="shiba" name="Shiba" size={24} decorative /><span className="flex-1 truncate">Shiba</span>
        {customAgentId === "" ? <Check aria-hidden="true" className={menuCheckClass} /> : null}
      </button>
      {customAgents.map((agent) => (
        <button
          key={agent.id}
          type="button"
          role="menuitemradio"
          aria-checked={agent.id === customAgentId}
          className={`flex min-h-11 items-center gap-2 text-xs p-1.5 rounded-button ${
            agent.id === customAgentId
              ? "bg-(--secondary-hover) font-medium text-(--fg)"
              : "text-(--muted-foreground-1) hover:bg-(--secondary)"
          }`}
          onClick={() => onDraftChange({ customAgentId: agent.id })}
        >
          <span className="flex-1 truncate text-left">
            {agent.emoji ? `${agent.emoji} ` : ""}
            {agent.name}
            <span className="text-[12px] text-(--muted-foreground-2) ml-1">{agent.slug}</span>
          </span>
          {agent.id === customAgentId ? <Check aria-hidden="true" className={menuCheckClass} /> : null}
        </button>
      ))}
    </div>
  );
}

export function HarnessOptions({ harnessOptions, harness, onDraftChange }: {
  harnessOptions: readonly { value: string; label: string; desc: string }[];
  harness: string;
  onDraftChange: (patch: Partial<ComposerDraft>) => void;
}): JSX.Element {
  return (
    <div className="border-t border-(--border-1) pt-2 flex flex-col gap-1.5">
      <span className="text-xs text-(--muted-foreground-1)">Agent harness</span>
      <div className="flex flex-col gap-1">
        {harnessOptions.map((opt) => (
          <button
            key={opt.value}
            type="button"
            role="menuitemradio"
            aria-checked={opt.value === harness}
            className={`flex min-h-11 items-center gap-2 text-xs p-1.5 rounded-button ${
              opt.value === harness ? "bg-(--secondary-hover) font-medium text-(--fg)" : "text-(--muted-foreground-1) hover:bg-(--secondary)"
            }`}
            onClick={() => {
              onDraftChange({ harness: opt.value });
            }}
          >
            <Bot aria-hidden="true" className="size-3.5 text-(--icon-muted) shrink-0" />
            <span className="flex-1 text-left"><span className="block">{opt.label}</span><span className="block text-[12px] text-(--muted-foreground-2)">{opt.desc}</span></span>
            {opt.value === harness ? <Check aria-hidden="true" className={menuCheckClass} /> : null}
          </button>
        ))}
      </div>
    </div>
  );
}
