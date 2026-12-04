import { useState, type JSX } from "react";
import { Download, ExternalLink } from "lucide-react";
import type { LibraryItem } from "@shiba/shared";
import { badgeLabel, badgeTone, imagePreview, type BadgeTone } from "./model";
import { downloadResource, useResourceUrl } from "../library-resource";

const TONE_CLASS: Record<BadgeTone, string> = {
  accent: "bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-[var(--accent)]",
  danger: "bg-[color-mix(in_srgb,var(--danger)_16%,transparent)] text-[var(--danger-fg)]",
  success: "bg-[color-mix(in_srgb,var(--success)_16%,transparent)] text-[var(--success-fg)]",
  spot: "bg-[color-mix(in_srgb,var(--spot)_16%,transparent)] text-[var(--spot)]",
  neutral: "bg-[var(--panel-2)] text-[var(--muted-foreground-2)]",
};

const actionClass = "inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-[var(--muted-foreground-2)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)] touch:size-11";

function ItemAction({ item, workspaceId, className = "" }: { item: LibraryItem; workspaceId?: string | null; className?: string }): JSX.Element | null {
  const [failed, setFailed] = useState(false);
  if (!item.downloadPath) return null;
  const classes = `${actionClass} ${className}`;
  if (item.source.kind === "workspace-archive") {
    return <a href={item.downloadPath} target="_blank" rel="noopener noreferrer" aria-label={`Open ${item.title}`} title="Open" className={classes}><ExternalLink aria-hidden="true" size={15} /></a>;
  }
  if (!workspaceId) {
    return <a href={item.downloadPath} download={item.title} aria-label={`Download ${item.title}`} title="Download" className={classes}><Download aria-hidden="true" size={15} /></a>;
  }
  const path = item.downloadPath;
  return <button type="button" aria-label={`Download ${item.title}`} title={failed ? "Download failed. Try again." : "Download"} onClick={() => { setFailed(false); downloadResource(path, item.title, workspaceId).catch(() => setFailed(true)); }} className={classes}><Download aria-hidden="true" size={15} /></button>;
}

function ImageCard({ item, src, workspaceId }: { item: LibraryItem; src: string; workspaceId?: string | null }): JSX.Element {
  const url = useResourceUrl(src, workspaceId);
  return <div className="group relative overflow-hidden rounded-xl bg-[var(--panel-2)]">
    {url ? <img src={url} alt={item.title} loading="lazy" className="block h-auto w-full" /> : <div aria-hidden="true" className="aspect-square w-full" />}
    <div className="absolute inset-x-0 bottom-0 flex items-center gap-2 bg-[var(--scrim)] px-3 py-1.5 text-[var(--scrim-foreground)] opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
      <p className="min-w-0 flex-1 truncate text-xs font-medium" title={item.title}>{item.title}</p>
      <ItemAction item={item} workspaceId={workspaceId} className="!text-[var(--scrim-foreground)] hover:!bg-white/15" />
    </div>
  </div>;
}

export function LibraryCard({ item, workspaceId }: { item: LibraryItem; workspaceId?: string | null }): JSX.Element {
  const preview = imagePreview(item);
  if (preview) return <ImageCard item={item} src={preview} workspaceId={workspaceId} />;
  return <div className="group rounded-xl border border-[var(--border-1)] bg-[var(--card)] p-3.5">
    <div className="flex items-center gap-3">
      <span aria-hidden="true" data-badge-tone={badgeTone(item)} className={`inline-flex size-10 shrink-0 items-center justify-center rounded-lg font-mono text-[11px] font-bold ${TONE_CLASS[badgeTone(item)]}`}>{badgeLabel(item)}</span>
      <p className="min-w-0 flex-1 truncate text-sm font-medium text-[var(--fg)]" title={item.title}>{item.title}</p>
      <ItemAction item={item} workspaceId={workspaceId} className="opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100" />
    </div>
    {item.description ? <p className="mt-3 truncate text-[13px] text-[var(--muted-foreground-2)]" title={item.description}>{item.description}</p> : null}
  </div>;
}

const SKELETON_HEIGHTS: Array<[string, string]> = [["a", "h-24"], ["b", "h-56"], ["c", "h-24"], ["d", "h-44"], ["e", "h-24"], ["f", "h-64"], ["g", "h-24"], ["h", "h-36"]];

export function LibraryCardsSkeleton(): JSX.Element {
  return <ul aria-hidden="true" className="columns-1 gap-[14px] sm:columns-2 xl:columns-3">
    {SKELETON_HEIGHTS.map(([key, height]) => <li key={key} className={`mb-[14px] break-inside-avoid rounded-xl bg-[var(--panel-2)] motion-safe:animate-pulse ${height}`} />)}
  </ul>;
}
