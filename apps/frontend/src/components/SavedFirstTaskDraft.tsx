import type { JSX } from "react";
import type { OnboardingDraft } from "../onboarding-draft";

/** The first task that setup saved, above the composer until the person uses it. */
export function SavedFirstTaskDraft({
  draftTask,
  onReview,
  onUse,
  onConfigureEmployee,
}: {
  draftTask: OnboardingDraft;
  onReview: () => void;
  onUse?: () => void;
  onConfigureEmployee: () => void;
}): JSX.Element {
  return (
    <section
      aria-label="Saved first task draft"
      className="mx-3 mt-3 rounded-(--radius-panel) border border-(--border-1) bg-(--card) p-3 text-xs text-(--fg)"
    >
      <strong>
        {draftTask.preparedAt
          ? "First task draft saved"
          : "First task setup saved"}
      </strong>
      <p className="mt-1 wrap-break-word">
        {draftTask.goal ||
          "Continue shaping your first outcome."}
      </p>
      <div className="mt-2 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={onReview}
          className="text-(--text-link)"
        >
          Review setup draft
        </button>
        {onUse ? (
          <button
            type="button"
            onClick={onUse}
            className="text-(--text-link)"
          >
            Use first task draft
          </button>
        ) : null}
      </div>
      <p className="mt-2 text-(--muted-foreground-2)">
        Saved brief only. Employee configuration and access are checked before
        work starts.
      </p>
      {draftTask.employeeTemplateId &&
      !draftTask.employeeId ? (
        <button
          type="button"
          className="mt-2 text-(--text-link)"
          onClick={onConfigureEmployee}
        >
          Configure suggested employee
        </button>
      ) : null}
    </section>
  );
}
