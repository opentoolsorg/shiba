import { useState, type JSX } from "react";
import { validateAgentTemplate, validateEmployeeBundle, type AgentDefinitionTranslationNotice, type AgentPackageTranslationNotice, type EmployeeBundle } from "@shiba/shared";
import { teamWorkspaceHeaders } from "../team-workspaces-client";
import { AgentDefinitionImport } from "./AgentDefinitionImport";
import { AgentPackageManifestImport } from "./AgentPackageManifestImport";
import { EmployeeBundleReview } from "./EmployeeBundleReview";
import { Dialog, DialogBackdrop, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogIconClose, DialogTitle } from "./ui/Dialog";

/**
 * The three ways to bring an employee in from outside: an agent definition
 * (Claude Code, Codex, Cursor, OpenClaw), a static package manifest, or a pasted
 * Shiba pack or bundle. Bundles always pass through the review step first.
 */
export function EmployeeImportDialog({ open, onOpenChange, workspaceId, onImported }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId?: string;
  /** Called after an employee was created, so the roster can reload. */
  onImported: () => void;
}): JSX.Element {
  const [importText, setImportText] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [bundleRecipe, setBundleRecipe] = useState<EmployeeBundle | null>(null);
  const [notice, setNotice] = useState<AgentPackageTranslationNotice | AgentDefinitionTranslationNotice | null>(null);

  const review = (recipe: EmployeeBundle, translation: AgentPackageTranslationNotice | AgentDefinitionTranslationNotice | null, text: string) => {
    setBundleRecipe(recipe);
    setNotice(translation);
    setMessage(text);
  };

  const importPack = async () => {
    try {
      const [jsonBlock, markdown] = importText.split("\n\n--- INSTRUCTIONS.md ---\n", 2);
      const parsed = JSON.parse(jsonBlock ?? "") as { template?: unknown; instructions?: unknown };
      if ("format" in parsed) {
        review(validateEmployeeBundle(parsed), null, "Review the bundle before importing. Nothing has been created yet.");
        return;
      }
      const instructions = markdown?.trim().replace(/^# [^\n]+\n\n/, "") ?? parsed.instructions;
      const metadata = validateAgentTemplate({ ...(parsed.template as object), instructions });
      setBusy(true);
      const response = await fetch("/api/custom-agents", { method: "POST", headers: { "Content-Type": "application/json", ...teamWorkspaceHeaders(workspaceId) }, body: JSON.stringify({ slug: metadata.id.slice(0, 48), config: { name: metadata.name, instructions: metadata.instructions, harness: metadata.harness ?? "opencode", ...(metadata.roleTemplateId ? { roleTemplateId: metadata.roleTemplateId } : {}), ...(metadata.expectedDeliverables ? { expectedDeliverables: metadata.expectedDeliverables } : {}), ...(metadata.appearance ? { emoji: metadata.appearance } : {}) } }) });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? `Import failed (${response.status}).`);
      setMessage(`${metadata.name} imported as an employee.`);
      setImportText("");
      onImported();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Paste a valid Shiba template pack."); }
    finally { setBusy(false); }
  };

  return <Dialog open={open} onOpenChange={onOpenChange} closeOnOutsidePress={false}>
    <DialogBackdrop />
    <DialogContent className="max-w-2xl">
      <DialogHeader>
        <div className="min-w-0">
          <DialogTitle className="text-base">Import an employee</DialogTitle>
          <DialogDescription className="mt-1">Nothing is created or connected until you review it.</DialogDescription>
        </div>
        <DialogIconClose />
      </DialogHeader>
      <DialogBody className="overscroll-contain pt-1 [&>details:first-of-type]:mt-0 [&>details:first-of-type]:border-t-0">
        {/* Each option is its own disclosure; the first needs no divider under the header. */}
        {message ? <p role="status" className="mt-3 text-xs text-(--muted-foreground-2)">{message}</p> : null}
        {bundleRecipe ? <EmployeeBundleReview key={`${workspaceId ?? "personal"}:${JSON.stringify(bundleRecipe)}`} workspaceId={workspaceId} recipe={bundleRecipe} translationNotice={notice}
          onClose={() => { setBundleRecipe(null); setNotice(null); }}
          onImported={(result) => { setMessage(`${bundleRecipe.profile.name} imported as an archived employee with ${result.skillIds.length} draft skills. Restore it from Archived to use it; configure recommendations separately.`); setBundleRecipe(null); setNotice(null); setImportText(""); onImported(); }} /> : null}
        <AgentDefinitionImport workspaceId={workspaceId} onTranslated={(recipe, translation) => review(recipe, translation, "Review the parsed agent definition before importing. Every tool grant remains approval-required; nothing has been created or connected yet.")} />
        <AgentPackageManifestImport workspaceId={workspaceId} onTranslated={(recipe, translation) => review(recipe, translation, "Review the translated bundle before importing. Nothing has been created or connected yet.")} />
        <details className="mt-4 border-t border-(--border-1) pt-3">
          <summary className="min-h-11 cursor-pointer py-3 text-xs font-semibold">Paste import</summary>
          <p className="my-2 text-xs text-(--muted-foreground-2)">Paste a Shiba template pack or complete employee bundle. Complete bundles require an instruction and skill review before creating an archived employee. Legacy packs create employee configuration only; their skill and plugin names are recommendations.</p>
          <textarea aria-label="Template pack JSON" value={importText} onChange={(event) => setImportText(event.target.value)} rows={5} className="w-full rounded-(--radius-control) border border-(--border-1) bg-(--bg) p-2 font-mono text-xs" placeholder="Paste template pack or employee bundle JSON" />
          <button type="button" disabled={busy || !importText.trim()} onClick={() => void importPack()} className="mt-2 min-h-11 rounded-full border border-(--accent-border) px-4 py-1.5 text-xs disabled:opacity-50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)">{busy ? "Importing…" : "Create employee from pack"}</button>
        </details>
      </DialogBody>
    </DialogContent>
  </Dialog>;
}
