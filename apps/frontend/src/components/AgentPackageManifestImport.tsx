import { useState, type JSX } from "react";
import type { AgentPackageTranslationNotice, EmployeeBundle, EmployeeBundlePreview } from "@shiba/shared";
import { teamWorkspaceHeaders } from "../team-workspaces-client";

const inputClass = "w-full border border-[var(--border-1)] bg-[var(--bg)] p-2 font-mono text-xs";
const buttonClass = "min-h-11 border border-[var(--accent-border)] px-3 py-1.5 text-xs disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]";

type PreviewResponse = EmployeeBundlePreview & { translation?: AgentPackageTranslationNotice; error?: string };

/** Paste-only static manifest import. JSON.parse is data parsing; no package code runs in the browser or Worker. */
export function AgentPackageManifestImport({ workspaceId, onTranslated }: {
  workspaceId?: string;
  onTranslated: (recipe: EmployeeBundle, notice: AgentPackageTranslationNotice | null) => void;
}): JSX.Element {
  const [manifestText, setManifestText] = useState("");
  const [mcpText, setMcpText] = useState("");
  const [manifestPath, setManifestPath] = useState("plugin.json");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const translate = async () => {
    setBusy(true); setError("");
    try {
      let manifest: unknown;
      let mcp: unknown;
      try { manifest = JSON.parse(manifestText); } catch { throw new Error("Paste valid plugin manifest JSON."); }
      if (mcpText.trim()) {
        try { mcp = JSON.parse(mcpText); } catch { throw new Error("Optional mcp.json must be valid JSON."); }
      }
      const response = await fetch("/api/employee-bundles/manifest-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...teamWorkspaceHeaders(workspaceId) },
        body: JSON.stringify({ manifestPath, manifest, ...(mcp === undefined ? {} : { mcp }) }),
      });
      const body = await response.json() as PreviewResponse;
      if (!response.ok) throw new Error(body.error ?? `Manifest translation failed (${response.status}).`);
      onTranslated(body.recipe, body.translation ?? null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Manifest translation failed.");
    } finally { setBusy(false); }
  };

  return <details className="mt-4 border-t border-[var(--border-1)] pt-3">
    <summary className="min-h-11 cursor-pointer py-3 text-xs font-semibold">Import agent package manifest</summary>
    <p className="my-2 text-xs text-[var(--muted-foreground-2)]">Paste a static OpenClaw, Hermes, Grok, or ChatGPT-style <code>plugin.json</code>. Shiba translates declarative metadata only: hooks, commands, scripts, stdio MCP servers, package code, secrets, and network installation are never executed.</p>
    <label className="mt-2 block text-xs font-medium">Manifest path
      <select value={manifestPath} onChange={(event) => setManifestPath(event.target.value)} className="mt-1 min-h-11 w-full border border-[var(--border-1)] bg-[var(--bg)] px-2 text-xs">
        {["plugin.json", "openclaw.plugin.json", ".codex-plugin/plugin.json", ".grok-plugin/plugin.json"].map((path) => <option key={path} value={path}>{path}</option>)}
      </select>
    </label>
    <label className="mt-2 block text-xs font-medium">plugin.json
      <textarea aria-label="Agent package manifest JSON" value={manifestText} onChange={(event) => setManifestText(event.target.value)} rows={6} className={`${inputClass} mt-1`} placeholder='{"name":"Research assistant","instructions":"..."}' />
    </label>
    <label className="mt-2 block text-xs font-medium">Optional mcp.json
      <textarea aria-label="Optional remote MCP JSON" value={mcpText} onChange={(event) => setMcpText(event.target.value)} rows={4} className={`${inputClass} mt-1`} placeholder='{"mcpServers":{"crm":{"type":"streamable-http","url":"https://mcp.example.com/mcp"}}}' />
    </label>
    <button type="button" disabled={busy || !manifestText.trim()} onClick={() => void translate()} className={`${buttonClass} mt-2`}>{busy ? "Translating…" : "Review translated bundle"}</button>
    {error ? <p role="alert" className="mt-2 text-xs text-[var(--danger,var(--primary))]">{error}</p> : null}
  </details>;
}
