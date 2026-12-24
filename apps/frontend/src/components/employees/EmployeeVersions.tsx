/** The earlier texts of an employee. Using one again saves it as a new version, so nothing is lost. */
import { type EmployeeVersion, isResponseStylePreset, RESPONSE_STYLE_GUIDANCE } from "@shiba/shared";
import { type JSX, useEffect, useId, useState } from "react";
import { restoreBotWords } from "../../bot-library";
import { failureText, listEmployeeVersions } from "../../employee-builder-client";
import { formatTimeAgo } from "../../ui-helpers";
import type { CustomAgentWire } from "../CustomAgentsView";
import { confirmAction } from "../ui/ConfirmDialog";
import { ACTION, MUTED } from "./employee-styles";

export function EmployeeVersions({ employee, workspaceId, onChanged }: {
  employee: CustomAgentWire;
  workspaceId?: string;
  onChanged: (employee: CustomAgentWire) => void;
}): JSX.Element | null {
  const [open, setOpen] = useState(false);
  const [versions, setVersions] = useState<EmployeeVersion[] | null>(null);
  const [shown, setShown] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const id = useId();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new version adds a line to the list.
  useEffect(() => {
    if (!open) return;
    let current = true;
    setError("");
    listEmployeeVersions(employee.id, workspaceId).then(
      (list) => { if (current) setVersions(list); },
      (failure: unknown) => { if (current) setError(failureText(failure, "The earlier versions could not be loaded.")); },
    );
    return () => { current = false; };
  }, [open, employee.id, employee.version, workspaceId]);
  if (employee.version < 2) return null;
  const earlier = versions?.filter((version) => version.version !== employee.version);
  const restore = async (version: EmployeeVersion) => {
    if (busy || !await confirmAction({
      title: `Use version ${version.version} again?`,
      description: "The job title, instructions, response style and required files of that version come back as a new version. The name, the apps and the access stay as they are now.",
      confirmLabel: "Use this version",
      cancelLabel: "Cancel",
    })) return;
    setBusy(true);
    setError("");
    try {
      onChanged(await restoreBotWords(employee, {
        title: version.title,
        instructions: version.instructions,
        responseStyle: isResponseStylePreset(version.responseStyle) ? version.responseStyle : null,
        expectedDeliverables: version.expectedDeliverables,
      }, workspaceId));
      setShown(null);
    } catch (failure) {
      setError(failureText(failure, "The version could not be saved. Try again."));
    } finally {
      setBusy(false);
    }
  };
  return <div className="mt-4 flex flex-col gap-2">
    <div><button type="button" aria-expanded={open} aria-controls={id} className={ACTION} onClick={() => setOpen(!open)}>{open ? "Hide earlier versions" : "Earlier versions"}</button></div>
    <div id={id} hidden={!open} className="flex flex-col gap-2">
      {error ? <p role="alert" className="text-xs text-(--destructive)">{error}</p> : null}
      {!versions && !error ? <p role="status" className={`text-xs ${MUTED}`}>Loading earlier versions…</p> : null}
      {earlier?.length === 0 ? <p className={`text-xs ${MUTED}`}>There is no earlier version to show.</p> : null}
      {earlier?.length ? <ul aria-label="Earlier versions" className="divide-y divide-(--border-1)">
        {earlier.map((version) => <li key={version.version} className="flex flex-col gap-2 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-(--fg)">Version {version.version} <span className={MUTED}>· {formatTimeAgo(version.savedAt)}</span></p>
            <button type="button" className={ACTION} aria-expanded={shown === version.version} aria-label={`${shown === version.version ? "Hide" : "Show"} version ${version.version}`} onClick={() => setShown(shown === version.version ? null : version.version)}>{shown === version.version ? "Hide" : "Show"}</button>
          </div>
          {shown === version.version ? <>
            <p className="max-h-72 overflow-auto whitespace-pre-wrap wrap-break-word rounded-(--radius-card) border border-(--border-1) p-3 text-sm text-(--fg)">{version.instructions}</p>
            <dl className="grid gap-1 text-xs text-(--fg)">
              <div><dt className={`inline ${MUTED}`}>Job title: </dt><dd className="inline wrap-break-word">{version.title ?? "None"}</dd></div>
              <div><dt className={`inline ${MUTED}`}>Response style: </dt><dd className="inline">{isResponseStylePreset(version.responseStyle) ? RESPONSE_STYLE_GUIDANCE[version.responseStyle].label : "Workspace default"}</dd></div>
              <div><dt className={`inline ${MUTED}`}>Required files: </dt><dd className="inline break-all">{version.expectedDeliverables.join(", ") || "None"}</dd></div>
            </dl>
            <div><button type="button" disabled={busy} className={ACTION} onClick={() => void restore(version)}>{busy ? "Saving…" : "Use this version again"}</button></div>
          </> : null}
        </li>)}
      </ul> : null}
    </div>
  </div>;
}
