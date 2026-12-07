import { useEffect, useState, type JSX } from "react";
import type { EmployeeGoalDeliverableHistory, EmployeeGoalDeliverableVersionsResponse } from "@shiba/shared";
import { diffTextLines, type TextDiffLine } from "../text-diff";

const MUTED = "text-[var(--muted-foreground-2)]";
const SELECT = "min-h-11 rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-2 text-xs text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]";
const ACTION = "inline-flex min-h-11 items-center justify-center rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] px-4 text-xs font-medium text-[var(--fg)] hover:bg-[var(--card-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-50";

type LoadState = "loading" | "error" | "ready";

/** Goal-lineage versions per deliverable path. Bodies load only through the authenticated run download route. */
export function GoalDeliverableVersions({ goalId, refreshKey }: { goalId: string; refreshKey?: number }): JSX.Element | null {
  const [state, setState] = useState<LoadState>("loading");
  const [deliverables, setDeliverables] = useState<EmployeeGoalDeliverableHistory[]>([]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey is the explicit re-fetch signal.
  useEffect(() => {
    let active = true;
    setState("loading");
    void fetch(`/api/employee-goals/${encodeURIComponent(goalId)}/deliverable-versions`, { headers: { accept: "application/json" } })
      .then(async (response) => response.ok ? await response.json() as EmployeeGoalDeliverableVersionsResponse : null)
      .then((body) => {
        if (!active) return;
        if (!body) { setState("error"); return; }
        setDeliverables(Array.isArray(body.deliverables) ? body.deliverables : []);
        setState("ready");
      })
      .catch(() => { if (active) setState("error"); });
    return () => { active = false; };
  }, [goalId, refreshKey]);
  if (state === "loading") return null;
  if (state === "error") return <p className={`text-xs ${MUTED}`}>Deliverable version history is temporarily unavailable.</p>;
  const withVersions = deliverables.filter((item) => item.versions.length > 0);
  if (withVersions.length === 0) return null;
  return (
    <section aria-label="Deliverable versions" className="grid gap-2 border-t border-[var(--border-1)] pt-3">
      <h4 className="text-xs font-semibold text-[var(--fg)]">Deliverable versions</h4>
      <p className={`text-xs ${MUTED}`}>Versions are numbered across this goal and its follow-ups, oldest first.</p>
      <ul className="grid gap-3">
        {withVersions.map((item) => <DeliverableVersionHistory key={`${item.path}:${item.versions.length}`} item={item} />)}
      </ul>
    </section>
  );
}

function DeliverableVersionHistory({ item }: { item: EmployeeGoalDeliverableHistory }): JSX.Element {
  const latest = item.versions[item.versions.length - 1]!;
  const [selected, setSelected] = useState(latest.version);
  const [base, setBase] = useState(Math.max(1, latest.version - 1));
  const [diff, setDiff] = useState<TextDiffLine[] | null>(null);
  const [diffMessage, setDiffMessage] = useState("");
  const [comparing, setComparing] = useState(false);
  const current = item.versions.find((version) => version.version === selected) ?? latest;
  const fileName = item.path.split("/").pop();
  const compare = async () => {
    const from = item.versions.find((version) => version.version === base);
    if (!from || from.version === current.version) {
      setDiff(null);
      setDiffMessage("Choose two different versions to compare.");
      return;
    }
    setComparing(true);
    setDiffMessage("");
    try {
      const [before = "", after = ""] = await Promise.all([from, current].map(async (version) => {
        const response = await fetch(version.downloadPath);
        if (!response.ok) throw new Error("download failed");
        return await response.text();
      }));
      const lines = diffTextLines(before, after);
      setDiff(lines);
      if (!lines) setDiffMessage("These versions are too long to compare here. Download both to compare.");
      else if (lines.every((line) => line.kind === "same")) setDiffMessage("No text changes between these versions.");
    } catch {
      setDiff(null);
      setDiffMessage("Could not load both versions to compare.");
    } finally {
      setComparing(false);
    }
  };
  return (
    <li className="grid gap-2 text-xs">
      <code className="break-all text-[var(--fg)]">{item.path}</code>
      <label className={`flex flex-wrap items-center gap-2 ${MUTED}`}>
        Version
        <select aria-label={`Version of ${item.path}`} className={SELECT} value={selected} disabled={comparing} onChange={(event) => { setSelected(Number(event.target.value)); setDiff(null); setDiffMessage(""); }}>
          {item.versions.map((version) => (
            <option key={`${version.runId}:${version.index}`} value={version.version}>
              v{version.version} · {version.reviewStatus.replaceAll("_", " ")}
            </option>
          ))}
        </select>
      </label>
      <span className={MUTED}>
        v{current.version} · {current.bytes.toLocaleString()} bytes · {new Date(current.createdAt).toLocaleString()} · run {current.runId}
      </span>
      <code className={`text-[12px] break-all ${MUTED}`}>SHA-256: {current.sha256}</code>
      <a href={current.downloadPath} download={fileName} className="w-fit text-[var(--text-link)] underline">
        Download {fileName} v{current.version}
      </a>
      {item.textDiffable && item.versions.length > 1 ? (
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <label className={`flex items-center gap-2 ${MUTED}`}>
              Compare with
              <select aria-label={`Compare ${item.path} with version`} className={SELECT} value={base} disabled={comparing} onChange={(event) => { setBase(Number(event.target.value)); setDiff(null); setDiffMessage(""); }}>
                {item.versions.map((version) => (
                  <option key={`${version.runId}:${version.index}`} value={version.version}>v{version.version}</option>
                ))}
              </select>
            </label>
            <button type="button" className={ACTION} disabled={comparing} onClick={() => void compare()}>
              {comparing ? "Comparing…" : `Compare v${base} → v${current.version}`}
            </button>
          </div>
          {diffMessage ? <p role="status" className={`text-xs ${MUTED}`}>{diffMessage}</p> : null}
          {diff?.some((line) => line.kind !== "same") ? (
            <section aria-label={`Changes in ${item.path} from v${base} to v${current.version}`}>
            <pre className="max-h-80 overflow-auto rounded-[var(--radius-card-sm)] border border-[var(--border-1)] bg-[var(--bg)] p-2 font-mono text-[12px] leading-5">
              {diff.map((line, position) => (
                <div
                  // biome-ignore lint/suspicious/noArrayIndexKey: diff lines are positional and have no other identity.
                  key={position}
                  className={line.kind === "added"
                    ? "bg-[var(--diff-add-wash)] text-[var(--diff-add)]"
                    : line.kind === "removed"
                      ? "bg-[var(--diff-del-wash)] text-[var(--diff-del)]"
                      : "text-[var(--fg)]"}
                >
                  {line.kind === "added" ? "+ " : line.kind === "removed" ? "- " : "  "}{line.text}
                </div>
              ))}
            </pre>
            </section>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
