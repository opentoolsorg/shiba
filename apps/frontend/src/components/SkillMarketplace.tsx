import { useCallback, useEffect, useMemo, useState, type JSX } from "react";
import type { SkillBundle, SkillBundleDetail, SkillBundleSource, SkillBundleSummary, SkillCatalogResponse } from "@shiba/shared";
import { Search } from "lucide-react";
import {
  downloadSkillBundle,
  fetchSkillBundle,
  fetchSkillCatalog,
  installSkillBundle,
  previewSkillArchive,
  previewSkillMarkdown,
  uninstallSkillBundle,
} from "../skill-marketplace-client";
import { LoadErrorState } from "./LoadErrorState";

type Target = "team" | "personal";
type SourceFilter = "all" | SkillBundleSource;
interface Selected { detail: SkillBundleDetail; upload?: { bundle: SkillBundle; ignoredFiles: string[] } }

const button = "inline-flex min-h-11 items-center justify-center rounded-button border border-(--border-1) px-3 text-sm font-medium text-(--fg) hover:bg-(--surface-subtle) disabled:opacity-50";
const primary = "inline-flex min-h-11 items-center justify-center rounded-button border border-(--accent-border) bg-(--primary) px-3 text-sm font-semibold text-(--primary-text) disabled:opacity-50";
const field = "min-h-11 rounded-button border border-(--border-1) bg-(--card) px-3 text-sm outline-hidden focus:border-(--accent)";
const SOURCE_LABEL: Record<SkillBundleSource, string> = { local: "Built in", remote: "Remote catalog", upload: "Uploaded" };

function stateLabel(bundle: Pick<SkillBundleSummary, "installed" | "updateAvailable">): string | null {
  const skills = bundle.installed?.skills.filter((skill) => skill.status !== "disabled") ?? [];
  if (skills.length === 0) return null;
  if (bundle.updateAvailable) return "Update available";
  const waiting = skills.filter((skill) => skill.status !== "active" || skill.activeVersion !== skill.version).length;
  return waiting === 0 ? "Active" : `Installed · ${waiting} awaiting activation`;
}

/** Browse, review, install, update, upload and export skill bundles. Installing never activates a skill. */
export function SkillMarketplace({ workspaceId, canManage, onOpenSkills }: { workspaceId?: string; canManage: boolean; onOpenSkills?: () => void }): JSX.Element {
  const [target, setTarget] = useState<Target>(workspaceId ? "team" : "personal");
  const scope = target === "team" ? workspaceId : undefined;
  const canInstall = target === "personal" || canManage;
  const [catalog, setCatalog] = useState<SkillCatalogResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<SourceFilter>("all");
  const [tag, setTag] = useState("");
  const [installedOnly, setInstalledOnly] = useState(false);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [pasted, setPasted] = useState("");

  const load = useCallback(async () => {
    setError(null);
    try { setCatalog(await fetchSkillCatalog(scope)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The skill catalog could not be loaded."); }
  }, [scope]);
  useEffect(() => { setCatalog(null); setSelected(null); void load(); }, [load]);

  const tags = useMemo(() => [...new Set(catalog?.bundles.flatMap((bundle) => bundle.tags) ?? [])].sort(), [catalog]);
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (catalog?.bundles ?? []).filter((bundle) =>
      (source === "all" || bundle.source === source) && (!tag || bundle.tags.includes(tag)) && (!installedOnly || stateLabel(bundle)) &&
      (!needle || `${bundle.name} ${bundle.summary} ${bundle.author} ${bundle.tags.join(" ")} ${bundle.skills.map((skill) => skill.name).join(" ")}`.toLowerCase().includes(needle)));
  }, [catalog, query, source, tag, installedOnly]);

  const run = async (task: () => Promise<void>) => {
    setBusy(true); setError(null); setNotice(null);
    try { await task(); } catch (cause) { setError(cause instanceof Error ? cause.message : "The request failed."); } finally { setBusy(false); }
  };
  const open = (bundle: Pick<SkillBundleSummary, "source" | "id">) => run(async () => setSelected({ detail: await fetchSkillBundle(bundle.source, bundle.id, scope) }));
  const install = (entry: Selected) => run(async () => {
    const result = await installSkillBundle(entry.detail.source, entry.detail.id, entry.detail.sha256, { workspaceId: scope, ...(entry.upload ? { bundle: entry.upload.bundle } : {}) });
    setSelected(null);
    setNotice(`${entry.detail.name} ${result.updated ? "update saved" : "installed"} for review. ${target === "team" ? "A workspace owner or admin" : "You"} must activate each skill in Skills before runs use it. No app access was granted.`);
    await load();
  });
  const uninstall = (bundle: Pick<SkillBundleSummary, "source" | "id" | "name">) => run(async () => {
    await uninstallSkillBundle(bundle.source, bundle.id, scope);
    setSelected(null);
    setNotice(`${bundle.name} removed. Its skills are disabled.`);
    await load();
  });
  const preview = (task: () => ReturnType<typeof previewSkillMarkdown>) => run(async () => {
    const result = await task();
    setSelected({ detail: result.detail, upload: { bundle: result.bundle, ignoredFiles: result.ignoredFiles } });
  });

  return <section className="flex min-w-0 flex-col gap-4" aria-labelledby="skill-marketplace-heading">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 id="skill-marketplace-heading" className="text-base font-semibold text-(--fg)">Skill bundles</h2>
        <p className="mt-1 max-w-2xl text-xs text-(--muted-foreground-2)">Read every instruction before you install. Installed skills wait for an owner or admin to activate them; nothing connects an app or starts work.</p>
      </div>
      {workspaceId ? <div role="group" aria-label="Install into" className="flex rounded-button border border-(--border-1) p-0.5 text-[12px]">
        {(["team", "personal"] as const).map((value) => <button key={value} type="button" aria-pressed={target === value} onClick={() => setTarget(value)} className={`min-h-11 rounded-button px-3 ${target === value ? "bg-(--secondary) text-(--fg)" : "text-(--muted-foreground-2)"}`}>{value === "team" ? "Team workspace" : "Personal"}</button>)}
      </div> : null}
    </div>
    {!canInstall ? <p className="text-xs text-(--muted-foreground-2)">Only workspace owners and admins can install team skills. You can still read every bundle.</p> : null}
    {error ? <LoadErrorState message={error} onRetry={() => void load()} /> : null}
    {notice ? <p role="status" className="rounded-button border border-(--border-1) bg-(--card) p-3 text-sm text-(--fg)">{notice}{onOpenSkills ? <> <button type="button" className="underline" onClick={onOpenSkills}>Open Skills</button></> : null}</p> : null}
    {catalog?.remote.enabled && catalog.remote.status === "error" ? <p className="text-xs text-(--warning-fg)">The remote catalog{catalog.remote.host ? ` at ${catalog.remote.host}` : ""} could not be read ({catalog.remote.error}). Built-in bundles are still available.</p> : null}
    {catalog && catalog.remote.rejected.length > 0 ? <p className="text-xs text-(--warning-fg)">{catalog.remote.rejected.length} remote bundle{catalog.remote.rejected.length === 1 ? " was" : "s were"} refused: {catalog.remote.rejected.map((entry) => `${entry.id ?? "unnamed"} (${entry.reason.replaceAll("_", " ")})`).join(", ")}.</p> : null}

    {selected ? <BundleDetailPanel selected={selected} busy={busy} canInstall={canInstall} onInstall={() => void install(selected)} onUninstall={() => void uninstall(selected.detail)} onExport={() => void run(() => downloadSkillBundle(selected.detail.source, selected.detail.id, scope))} onClose={() => setSelected(null)} /> : null}

    <div className="flex flex-wrap items-center gap-2">
      <label className="relative min-w-56 flex-1"><span className="sr-only">Search skill bundles</span><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-(--muted-foreground-2)" aria-hidden="true" /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search bundles and skills" className={`${field} w-full pl-9`} /></label>
      <label className="text-xs"><span className="sr-only">Source</span><select value={source} onChange={(event) => setSource(event.target.value as SourceFilter)} className={field}><option value="all">All sources</option><option value="local">Built in</option><option value="remote">Remote catalog</option></select></label>
      <label className="text-xs"><span className="sr-only">Tag</span><select value={tag} onChange={(event) => setTag(event.target.value)} className={field}><option value="">All tags</option>{tags.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
      <label className="flex min-h-11 items-center gap-2 text-xs text-(--fg)"><input type="checkbox" checked={installedOnly} onChange={(event) => setInstalledOnly(event.target.checked)} />Installed only</label>
    </div>

    {!catalog && !error ? <p role="status" className="text-xs text-(--muted-foreground-2)">Loading skill bundles…</p> : null}
    {catalog && visible.length === 0 ? <p className="rounded-card border border-dashed border-(--border-1) p-6 text-center text-sm text-(--muted-foreground-2)">No bundles match these filters.</p> : null}
    <ul className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2">
      {visible.map((bundle) => {
        const state = stateLabel(bundle);
        return <li key={`${bundle.source}:${bundle.id}`} className="flex min-w-0 flex-col gap-2 rounded-card border border-(--border-1) bg-(--card) p-4 shadow-card">
          <div className="flex min-w-0 items-start justify-between gap-2">
            <div className="min-w-0"><h3 className="wrap-break-word text-sm font-semibold text-(--fg)">{bundle.name}</h3><p className="text-[12px] text-(--muted-foreground-2)">v{bundle.version} · {bundle.author} · {SOURCE_LABEL[bundle.source]} · {bundle.skills.length} skill{bundle.skills.length === 1 ? "" : "s"}</p></div>
            {state ? <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[12px] ${bundle.updateAvailable ? "text-(--warning-fg)" : "text-(--text-link)"}`}>{state}</span> : null}
          </div>
          <p className="wrap-break-word text-[12px] leading-relaxed text-(--muted-foreground-2)">{bundle.summary}</p>
          {bundle.requiredIntegrations.length > 0 ? <p className="text-[12px] text-(--muted-foreground-2)">Expects: {bundle.requiredIntegrations.join(", ")}</p> : null}
          <div className="mt-auto flex flex-wrap gap-2"><button type="button" className={button} disabled={busy} onClick={() => void open(bundle)}>{bundle.updateAvailable ? "Review update" : "View contents"}</button></div>
        </li>;
      })}
    </ul>

    {catalog && catalog.installedOnly.length > 0 ? <section aria-labelledby="installed-elsewhere-heading" className="flex flex-col gap-2">
      <h3 id="installed-elsewhere-heading" className="text-sm font-semibold text-(--fg)">Uploaded and unlisted bundles</h3>
      <ul className="flex flex-col gap-2">{catalog.installedOnly.map((bundle) => <li key={`${bundle.source}:${bundle.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-button border border-(--border-1) bg-(--card) px-3 py-2 text-xs">
        <span className="wrap-break-word font-medium text-(--fg)">{bundle.name} <span className="font-normal text-(--muted-foreground-2)">v{bundle.version} · {SOURCE_LABEL[bundle.source]} · {stateLabel({ installed: bundle.installed, updateAvailable: false })}</span></span>
        <span className="flex gap-2"><button type="button" className={button} disabled={busy} onClick={() => void run(() => downloadSkillBundle(bundle.source, bundle.id, scope))}>Export zip</button>{canInstall ? <button type="button" className={button} disabled={busy} onClick={() => void uninstall(bundle)}>Remove</button> : null}</span>
      </li>)}</ul>
    </section> : null}

    {canInstall ? <section aria-labelledby="skill-upload-heading" className="flex flex-col gap-3 rounded-card border border-(--border-1) bg-(--card) p-4">
      <div><h3 id="skill-upload-heading" className="text-sm font-semibold text-(--fg)">Add your own skill</h3><p className="mt-1 text-xs text-(--muted-foreground-2)">Upload a folder as .zip (one folder per skill, each with a SKILL.md; an optional bundle.json) or paste a SKILL.md. Text files only. You review the parsed contents before anything is installed.</p></div>
      <label className="text-xs text-(--fg)">Skill folder (.zip)<input type="file" accept=".zip,application/zip" disabled={busy} className="mt-1 block text-xs" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void preview(() => previewSkillArchive(file, scope)); }} /></label>
      <label className="text-xs text-(--fg)">Or paste a SKILL.md<textarea value={pasted} onChange={(event) => setPasted(event.target.value)} maxLength={20_000} placeholder={"---\nname: Release notes\ndescription: Draft release notes for review\n---\n\nInstructions…"} className={`${field} mt-1 block min-h-28 w-full py-2 font-mono`} /></label>
      <div><button type="button" className={button} disabled={busy || !pasted.trim()} onClick={() => void preview(() => previewSkillMarkdown(pasted, scope))}>Preview pasted skill</button></div>
    </section> : null}
  </section>;
}

function BundleDetailPanel({ selected, busy, canInstall, onInstall, onUninstall, onExport, onClose }: {
  selected: Selected; busy: boolean; canInstall: boolean;
  onInstall: () => void; onUninstall: () => void; onExport: () => void; onClose: () => void;
}): JSX.Element {
  const { detail, upload } = selected;
  const [confirmed, setConfirmed] = useState(false);
  const installedLive = detail.installed?.skills.some((skill) => skill.status !== "disabled") ?? false;
  const needsInstall = !installedLive || detail.updateAvailable;
  return <section aria-label={`${detail.name} contents`} className="flex min-w-0 flex-col gap-3 rounded-card border border-(--accent-border) bg-(--card) p-4 shadow-card">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0"><h3 className="text-base font-semibold text-(--fg)">{detail.name}</h3><p className="text-[12px] text-(--muted-foreground-2)">v{detail.version} · {detail.author} · {SOURCE_LABEL[detail.source]} · checksum {detail.sha256.slice(0, 12)}…</p></div>
      <button type="button" className={button} onClick={onClose}>Close</button>
    </div>
    <p className="text-sm text-(--fg)">{detail.summary}</p>
    {detail.requiredIntegrations.length > 0 ? <p className="text-xs text-(--muted-foreground-2)">Expects these integrations: {detail.requiredIntegrations.join(", ")}. Installing does not connect them.</p> : null}
    {detail.riskNotes.length > 0 ? <ul className="list-disc pl-5 text-xs text-(--muted-foreground-2)">{detail.riskNotes.map((note) => <li key={note}>{note}</li>)}</ul> : null}
    {upload && upload.ignoredFiles.length > 0 ? <p className="text-xs text-(--warning-fg)">Not installed (only SKILL.md instructions are kept): {upload.ignoredFiles.join(", ")}</p> : null}
    {detail.changes ? <div className="flex flex-col gap-2"><h4 className="text-sm font-semibold text-(--fg)">Changes from your installed copy</h4>{detail.changes.map((change) => <div key={change.slug} className="rounded-button border border-(--border-1) p-2">
      <p className="text-xs font-medium text-(--fg)">{change.name} · {change.change}</p>
      {change.diff ? <figure aria-label={`${change.name} diff`} className="mt-1"><pre className="max-h-72 overflow-auto whitespace-pre-wrap wrap-break-word text-[12px] leading-relaxed">{change.diff.map((line, index) => <span key={index} className={line.op === "add" ? "block text-(--success-fg)" : line.op === "remove" ? "block text-(--danger-fg) line-through" : "block text-(--muted-foreground-2)"}>{line.op === "add" ? "+ " : line.op === "remove" ? "- " : "  "}{line.text}</span>)}</pre></figure> : null}
    </div>)}</div> : null}
    <div className="flex flex-col gap-2"><h4 className="text-sm font-semibold text-(--fg)">Full contents</h4>{detail.skills.map((skill) => <details key={skill.slug} open={detail.skills.length === 1} className="rounded-button border border-(--border-1) p-2">
      <summary className="cursor-pointer text-xs font-medium text-(--fg)">{skill.name}{skill.description ? ` — ${skill.description}` : ""}</summary>
      <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap wrap-break-word text-[12px] leading-relaxed text-(--muted-foreground-2)">{skill.skillMd}</pre>
    </details>)}</div>
    <div className="flex flex-wrap items-center gap-2">
      {canInstall && needsInstall ? <>
        <label className="flex min-h-11 items-center gap-2 text-xs text-(--fg)"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />I have read these instructions</label>
        <button type="button" className={primary} disabled={busy || !confirmed} onClick={onInstall}>{installedLive ? "Save update for review" : "Install for review"}</button>
      </> : null}
      {!upload ? <button type="button" className={button} disabled={busy} onClick={onExport}>Export zip</button> : null}
      {canInstall && installedLive && !upload ? <button type="button" className={button} disabled={busy} onClick={onUninstall}>Remove</button> : null}
    </div>
  </section>;
}
