import { type JSX, useState } from "react";
import { saveAsNote } from "../../jobs-client";
import { viewButtonClass } from "../ui/button-classes";
import { CopyButton } from "../ui/CopyButton";

/** Copy a finished brief, or save it as a private note. */
export function BriefActions({
  workspaceId,
  title,
  text,
}: {
  workspaceId: string | null;
  title: string;
  text: string;
}): JSX.Element {
  const [saved, setSaved] = useState<"no" | "saving" | "yes">("no");
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setSaved("saving");
    setError(null);
    try {
      await saveAsNote(workspaceId, { title, markdown: text });
      setSaved("yes");
    } catch (cause) {
      setSaved("no");
      setError(cause instanceof Error ? cause.message : "The note could not be saved.");
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <CopyButton text={text} label="Copy the brief" />
        <button
          type="button"
          className={viewButtonClass}
          disabled={saved !== "no"}
          onClick={() => void save()}
        >
          {saved === "yes" ? "Saved in Notes" : saved === "saving" ? "Saving" : "Save as a note"}
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-(--destructive)">
          {error}
        </p>
      ) : null}
    </div>
  );
}
