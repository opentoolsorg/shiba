import { useState, type JSX } from "react";
import type { EmployeeResult } from "../../employee-result";
import type { TeamWorkItem } from "../../team-work-items";
import { formatTimeAgo } from "../../ui-helpers";
import { MarkdownPreview } from "../TaskDetailSections";
import { ACTION, MUTED } from "./employee-styles";

export interface EmployeeResultSectionProps {
  result: EmployeeResult;
  onInspectRun?: (runId: string) => void;
  onOpenSharedTask?: (task: TeamWorkItem) => void;
}

/** The last finished work, to read, copy or open. The page shows it only when there is one. */
export function EmployeeResultSection({ result, onInspectRun, onOpenSharedTask }: EmployeeResultSectionProps): JSX.Element {
  const [copied, setCopied] = useState(false);
  const summary = result.kind === "run" ? result.run.summary?.trim() : undefined;
  const files = result.kind === "run" ? result.run.deliverables ?? [] : [];
  const pullUrl = result.kind === "run" ? result.run.pullUrl : undefined;
  const open = result.kind === "run"
    ? onInspectRun && (() => onInspectRun(result.run.runId))
    : onOpenSharedTask && (() => onOpenSharedTask(result.task));
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(summary ?? "");
      setCopied(true);
    } catch { /* The text is on screen, so a person can still select it. */ }
  };
  return <div className="flex min-w-0 flex-col gap-3 text-sm">
    <div className="min-w-0">
      <h3 className="wrap-break-word text-sm font-medium text-(--fg)">{result.kind === "run" ? result.run.task : result.task.title}</h3>
      <p className={`mt-1 text-xs ${MUTED}`}>Finished {formatTimeAgo(result.at)}</p>
    </div>
    {summary ? <div className="flex min-w-0 flex-col gap-2 wrap-anywhere"><MarkdownPreview source={summary} allowMailto={false} /></div> : null}
    {files.length ? <ul aria-label="Files" className="flex flex-col gap-1 break-all font-mono text-xs">{files.map((file) => <li key={file.path}>{file.path}</li>)}</ul> : null}
    <div className="flex flex-wrap gap-2">
      {open ? <button type="button" className={ACTION} onClick={open}>Open result</button> : null}
      {summary ? <button type="button" className={ACTION} onClick={() => void copy()}>{copied ? "Copied" : "Copy"}</button> : null}
      {pullUrl ? <a className={ACTION} href={pullUrl} target="_blank" rel="noopener noreferrer">Open pull request</a> : null}
    </div>
  </div>;
}
