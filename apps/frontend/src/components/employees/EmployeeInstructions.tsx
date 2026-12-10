import { useState, type JSX } from "react";
import { formatTimeAgo } from "../../ui-helpers";
import { ACTION, MUTED } from "./employee-styles";

const COLLAPSED_LINES = 6;
const COLLAPSE_ABOVE_CHARS = 600;

export interface EmployeeInstructionsProps {
  instructions: string;
  version: number;
  savedAt?: number;
  /** Absent when the viewer may not edit: the control is not rendered, since it would never apply. */
  onEdit?: () => void;
}

/** The full instructions as saved, with the version and time they were saved. Long text collapses; nothing is summarised or edited here. */
export function EmployeeInstructions({ instructions, version, savedAt, onEdit }: EmployeeInstructionsProps): JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const text = instructions.trim();
  const long = text.length > COLLAPSE_ABOVE_CHARS || text.split("\n").length > COLLAPSED_LINES;
  return <section aria-label="Instructions" className="flex flex-col gap-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h3 className="text-xs font-medium">Instructions</h3>
        <p className={`text-[12px] ${MUTED}`}>Version {version}{savedAt !== undefined ? ` · updated ${formatTimeAgo(savedAt)}` : ""}</p>
      </div>
      {onEdit ? <button type="button" className={ACTION} onClick={onEdit}>Edit instructions</button> : null}
    </div>
    {text === "" ? <p className={`text-sm ${MUTED}`}>This employee has no instructions.</p> : <>
      <p
        id="employee-instructions-text"
        className={`whitespace-pre-wrap break-words text-sm text-[var(--fg)] ${long && !expanded ? "line-clamp-6" : ""}`}
      >{text}</p>
      {long ? <div><button type="button" className={ACTION} aria-expanded={expanded} aria-controls="employee-instructions-text" onClick={() => setExpanded((value) => !value)}>{expanded ? "Show less" : "Show all"}</button></div> : null}
    </>}
  </section>;
}
