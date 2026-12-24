import type { JSX } from "react";
import { OUTPUT_QUICK_PICKS } from "../../execution-target-input";
import type { ComposerDraft } from "../../state/composer-draft";
import { inputClass, sectionLabelClass } from "./composer-ui";

export function ArtifactOutputFiles({ id, runTarget, artifactDeliverables, onDraftChange }: {
  id: string;
  runTarget: ComposerDraft["runTarget"];
  artifactDeliverables: string;
  onDraftChange: (patch: Partial<ComposerDraft>) => void;
}): JSX.Element {
  return (
    <div className="rounded-button border border-(--border-1) bg-[color-mix(in_oklch,var(--panel)_60%,transparent)] p-2.5 flex flex-col gap-1.5">
      <label htmlFor={id} className={sectionLabelClass}>Output files ({runTarget === "local" ? "required" : "optional"}, one path per line)</label>
      <textarea
        id={id}
        aria-label="Artifact deliverables"
        value={artifactDeliverables}
        onChange={(event) => onDraftChange({ artifactDeliverables: event.target.value })}
        rows={2}
        className={`${inputClass} resize-y font-mono`}
        placeholder="deliverables/brief.md"
      />
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Output quick picks">
        {OUTPUT_QUICK_PICKS.map((pick) => (
          <button key={pick.path} type="button" className="rounded-full border border-(--border-1) px-2 py-0.5 text-[12px] text-(--fg) hover:bg-(--card)"
            onClick={() => onDraftChange({ artifactDeliverables: pick.path })}>
            {pick.label}
          </button>
        ))}
      </div>
      <p className="text-[12px] leading-relaxed text-(--muted-foreground-2)">
        {runTarget === "local"
          ? "List the files to export: at most 8 files. Text 16 KiB, HTML 512 KiB, PDF 10 MiB each. Only approved paths are captured after approval."
          : "Leave blank to collect all final files in out/ as a ZIP. Drafts are saved as workspace artifacts after approval."}
      </p>
    </div>
  );
}
