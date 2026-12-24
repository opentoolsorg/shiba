import type { JSX } from "react";
import type { ComposerDraft } from "../../state/composer-draft";

export function ProjectContextPicker({ id, projects, projectContextId, onApplyProjectDefaults, onDraftChange }: {
  id: string;
  projects: readonly { id: string; name: string; defaultCustomAgentId: string | null; defaultHarness: string | null }[];
  projectContextId: string;
  onApplyProjectDefaults?: (project: { defaultCustomAgentId: string | null; defaultHarness: string | null }) => void;
  onDraftChange: (patch: Partial<ComposerDraft>) => void;
}): JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <label className="text-(--muted-foreground-2)" htmlFor={id}>Project context</label>
      <select id={id} aria-label="Project context" value={projectContextId} onChange={(event) => onDraftChange({ projectContextId: event.target.value })} className="max-w-64 bg-(--secondary) px-2 py-1 text-(--fg)">
        <option value="">No project context</option>
        {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
      </select>
      {projectContextId && onApplyProjectDefaults ? <button type="button" className="underline text-(--muted-foreground-1)" onClick={() => { const project = projects.find((item) => item.id === projectContextId); if (project) onApplyProjectDefaults({ defaultCustomAgentId: project.defaultCustomAgentId, defaultHarness: project.defaultHarness }); }}>Apply project defaults</button> : null}
      {projectContextId ? <span className="text-(--muted-foreground-2)">Snapshot freezes for approval; source text is untrusted.</span> : null}
    </div>
  );
}
