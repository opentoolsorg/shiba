import { useState, type JSX } from "react";
import { Download, ExternalLink } from "lucide-react";
import type { LibraryItem } from "@shiba/shared";
import { downloadResource, useResourceUrl } from "../library-resource";
import { badgeLabel, badgeTone, imagePreview, type BadgeTone } from "./model";

const TONE_CLASS: Record<BadgeTone, string> = {
  accent: "bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-[var(--accent)]",
  danger: "bg-[color-mix(in_srgb,var(--danger)_20%,transparent)] text-[var(--danger-fg)]",
  success: "bg-[color-mix(in_srgb,var(--success)_18%,transparent)] text-[var(--success-fg)]",
  spot: "bg-[color-mix(in_srgb,var(--spot)_18%,transparent)] text-[var(--spot)]",
  neutral: "bg-[var(--surface-subtle)] text-[var(--muted-foreground-2)]",
};

const frameClass = "group relative overflow-hidden rounded-[14px] border border-[var(--border-1)] bg-[var(--card)] hover:border-[var(--border-3)]";
const actionClass = "absolute right-2 top-2 inline-flex size-8 items-center justify-center rounded-lg text-[var(--muted-foreground-2)] opacity-0 outline-none transition-opacity hover:text-[var(--fg)] focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-[var(--border-3)] group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100 touch:size-11";

function ItemAction({ item, workspaceId, onImage = false }: { item: LibraryItem; workspaceId?: string | null; onImage?: boolean }): JSX.Element | null {
  const [failed, setFailed] = useState(false);
  if (!item.downloadPath) return null;
  const classes = `${actionClass} ${onImage ? "bg-[var(--overlay-media)] !text-[var(--overlay-fg)]" : ""}`;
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
  return <div className={frameClass}>
    {url ? <img src={url} alt={item.title} loading="lazy" className="block aspect-square w-full object-cover" /> : <div aria-hidden="true" className="aspect-square w-full" />}
    <ItemAction item={item} workspaceId={workspaceId} onImage />
  </div>;
}

export function LibraryCard({ item, workspaceId }: { item: LibraryItem; workspaceId?: string | null }): JSX.Element {
  const preview = imagePreview(item);
  if (preview) return <ImageCard item={item} src={preview} workspaceId={workspaceId} />;
  return <div className={`${frameClass} flex flex-col gap-2 p-3`}>
    <div className="flex items-center gap-2">
      <span aria-hidden="true" data-badge-tone={badgeTone(item)} className={`inline-flex size-9 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-semibold ${TONE_CLASS[badgeTone(item)]}`}>{badgeLabel(item)}</span>
      <p className="min-w-0 flex-1 truncate pr-10 text-[13px] font-medium text-[var(--fg)]" title={item.title}>{item.title}</p>
    </div>
    {item.description ? <p className="truncate text-xs text-[var(--muted-foreground-1)]" title={item.description}>{item.description}</p> : null}
    <ItemAction item={item} workspaceId={workspaceId} />
  </div>;
}

export function LibraryLoadingRows(): JSX.Element {
  return <div role="status" aria-busy="true" aria-label="Loading files" className="space-y-2">
    {["a", "b", "c", "d", "e"].map((key) => <div key={key} className="h-12 rounded-lg bg-[var(--surface-muted)] motion-safe:animate-pulse" />)}
  </div>;
}
