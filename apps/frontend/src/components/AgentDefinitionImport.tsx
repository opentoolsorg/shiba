import { useState, type JSX } from "react";
import {
  AGENT_DEFINITION_IMPORT_MAX_FILES,
  AGENT_DEFINITION_SOURCE_FORMATS,
  type AgentDefinitionFile,
  type AgentDefinitionSourceFormat,
  type AgentDefinitionTranslationNotice,
  type EmployeeBundle,
  type EmployeeBundlePreview,
} from "@shiba/shared";
import { teamWorkspaceHeaders } from "../team-workspaces-client";

const inputClass = "w-full border border-[var(--border-1)] bg-[var(--bg)] p-2 font-mono text-xs";
const buttonClass = "min-h-11 border border-[var(--primary)] px-3 py-1.5 text-xs disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--primary)]";

type PreviewResponse = EmployeeBundlePreview & { translation?: AgentDefinitionTranslationNotice; error?: string };

function formatLabel(format: AgentDefinitionSourceFormat): string {
  return format === "claude-code" ? "Claude Code" : format === "codex" ? "Codex" : format === "cursor" ? "Cursor" : "OpenClaw";
}

/** Static paste/file import. Files are sent as text for parsing only; source hooks or commands never run. */
export function AgentDefinitionImport({ workspaceId, onTranslated }: {
  workspaceId?: string;
  onTranslated: (recipe: EmployeeBundle, notice: AgentDefinitionTranslationNotice | null) => void;
}): JSX.Element {
  const [sourceFormat, setSourceFormat] = useState<"auto" | AgentDefinitionSourceFormat>("auto");
  const [agentId, setAgentId] = useState("");
  const [name, setName] = useState("");
  const [pastePath, setPastePath] = useState("CLAUDE.md");
  const [pasteText, setPasteText] = useState("");
  const [files, setFiles] = useState<AgentDefinitionFile[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const replaceFile = (path: string, content: string) => {
    setFiles((old) => [...old.filter((file) => file.path.toLowerCase() !== path.toLowerCase()), { path, content }]);
  };
  const addPaste = () => {
    setError(""); setStatus("");
    if (!pastePath.trim()) { setError("Name the pasted source file, for example CLAUDE.md or .claude/settings.json."); return; }
    replaceFile(pastePath.trim(), pasteText);
    setPasteText("");
    setStatus(`${pastePath.trim()} added to the import set.`);
  };
  const addUploads = async (list: FileList | null) => {
    if (!list?.length) return;
    setError(""); setStatus("");
    if (list.length > AGENT_DEFINITION_IMPORT_MAX_FILES) { setError(`Choose at most ${AGENT_DEFINITION_IMPORT_MAX_FILES} source files.`); return; }
    try {
      const selected = Array.from(list);
      for (const file of selected) replaceFile((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name, await file.text());
      setStatus(`${selected.length} file${selected.length === 1 ? "" : "s"} added to the import set.`);
    } catch { setError("Could not read the selected file as text."); }
  };
  const translate = async () => {
    setBusy(true); setError(""); setStatus("");
    try {
      if (!files.length) throw new Error("Add at least one pasted or uploaded source file.");
      if (files.length > AGENT_DEFINITION_IMPORT_MAX_FILES) throw new Error(`Remove source files until at most ${AGENT_DEFINITION_IMPORT_MAX_FILES} remain.`);
      const response = await fetch("/api/employee-bundles/definition-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...teamWorkspaceHeaders(workspaceId) },
        body: JSON.stringify({
          ...(sourceFormat === "auto" ? {} : { sourceFormat }), ...(agentId.trim() ? { agentId: agentId.trim() } : {}),
          ...(name.trim() ? { name: name.trim() } : {}), files,
        }),
      });
      const body = await response.json() as PreviewResponse;
      if (!response.ok) throw new Error(body.error ?? `Agent definition translation failed (${response.status}).`);
      onTranslated(body.recipe, body.translation ?? null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Agent definition translation failed.");
    } finally { setBusy(false); }
  };

  return <details className="mt-4 border-t border-[var(--border-1)] pt-3">
    <summary className="min-h-11 cursor-pointer py-3 text-xs font-semibold">Import Claude Code, Codex, Cursor, or OpenClaw definition</summary>
    <p className="my-2 text-xs text-[var(--muted-foreground-2)]">Add source configuration as text. Shiba parses static instructions, rules, tool entries, and remote MCP metadata only. Hooks, shell commands, stdio servers, scripts, package code, and secrets are never executed. Every imported tool grant remains approval-required.</p>
    <div className="grid gap-2 sm:grid-cols-2">
      <label className="block text-xs font-medium">Source format
        <select aria-label="Agent definition source format" value={sourceFormat} onChange={(event) => setSourceFormat(event.target.value as typeof sourceFormat)} className="mt-1 min-h-11 w-full border border-[var(--border-1)] bg-[var(--bg)] px-2 text-xs">
          <option value="auto">Detect from filenames</option>
          {AGENT_DEFINITION_SOURCE_FORMATS.map((format) => <option key={format} value={format}>{formatLabel(format)}</option>)}
        </select>
      </label>
      <label className="block text-xs font-medium">Employee name (optional)
        <input aria-label="Imported employee name" value={name} onChange={(event) => setName(event.target.value)} className="mt-1 min-h-11 w-full border border-[var(--border-1)] bg-[var(--bg)] px-2 text-xs" placeholder="Imported reviewer" />
      </label>
      <label className="block text-xs font-medium">OpenClaw agent id (optional)
        <input aria-label="OpenClaw agent id" value={agentId} onChange={(event) => setAgentId(event.target.value)} className="mt-1 min-h-11 w-full border border-[var(--border-1)] bg-[var(--bg)] px-2 text-xs" placeholder="main" />
      </label>
      <label className="block text-xs font-medium">Upload source files
        <input aria-label="Upload agent definition files" type="file" multiple onChange={(event) => void addUploads(event.target.files)} className="mt-1 min-h-11 w-full border border-[var(--border-1)] bg-[var(--bg)] px-2 py-2 text-xs file:mr-2 file:border file:border-[var(--border-1)] file:bg-transparent file:px-2 file:py-1 file:text-xs" />
      </label>
    </div>
    <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,15rem)_1fr]">
      <label className="block text-xs font-medium">Pasted file path
        <input aria-label="Pasted source file path" value={pastePath} onChange={(event) => setPastePath(event.target.value)} className="mt-1 min-h-11 w-full border border-[var(--border-1)] bg-[var(--bg)] px-2 font-mono text-xs" placeholder="CLAUDE.md" />
      </label>
      <label className="block text-xs font-medium">Pasted file content
        <textarea aria-label="Pasted agent definition content" value={pasteText} onChange={(event) => setPasteText(event.target.value)} rows={6} className={`${inputClass} mt-1`} placeholder="# Project instructions…" />
      </label>
    </div>
    <div className="mt-2 flex flex-wrap gap-2">
      <button type="button" onClick={addPaste} className="min-h-11 border border-[var(--border-1)] px-3 py-1.5 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--primary)]">Add pasted file</button>
      {files.map((file) => <button type="button" key={file.path} onClick={() => setFiles((old) => old.filter((item) => item.path !== file.path))} className="min-h-11 border border-[var(--border-1)] px-3 py-1.5 font-mono text-xs" aria-label={`Remove ${file.path}`}>{file.path} ×</button>)}
    </div>
    <button type="button" disabled={busy || !files.length} onClick={() => void translate()} className={`${buttonClass} mt-2`}>{busy ? "Translating…" : "Review parsed employee bundle"}</button>
    {status ? <p role="status" className="mt-2 text-xs text-[var(--muted-foreground-2)]">{status}</p> : null}
    {error ? <p role="alert" className="mt-2 text-xs text-[var(--danger,var(--primary))]">{error}</p> : null}
  </details>;
}
