import { useState, type JSX, type ReactNode } from "react";
import { Check, Download, ExternalLink } from "lucide-react";
import type { LibraryItem } from "@shiba/shared";
import { saveResource, useResourceUrl } from "../library-resource";
import { badgeLabel, badgeTone, imagePreview, type BadgeTone, type LibraryView } from "./model";

const TONE_CLASS: Record<BadgeTone, string> = {
  accent: "bg-(--accent-soft) text-(--text-link)",
  danger: "bg-[color-mix(in_srgb,var(--danger)_20%,transparent)] text-(--danger-fg)",
  success: "bg-[color-mix(in_srgb,var(--success)_18%,transparent)] text-(--success-fg)",
  spot: "bg-[color-mix(in_srgb,var(--spot)_18%,transparent)] text-(--spot)",
  neutral: "bg-(--surface-subtle) text-(--muted-foreground-2)",
};

const frameClass = "relative overflow-hidden rounded-lg border bg-(--card)";
const actionClass = "absolute inline-flex size-8 items-center justify-center rounded-lg text-(--muted-foreground-2) opacity-0 outline-hidden transition-opacity hover:text-(--fg) focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-(--ring) group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100 touch:size-11";

type TileProps = { item: LibraryItem; workspaceId?: string | null; view: LibraryView; selectMode: boolean; selected: boolean; onToggle: () => void; onOpen?: (item: LibraryItem) => void };

function ItemAction({ item, workspaceId, position, onImage = false }: { item: LibraryItem; workspaceId?: string | null; position: string; onImage?: boolean }): JSX.Element | null {
  const [failed, setFailed] = useState(false);
  if (!item.downloadPath) return null;
  const classes = `${actionClass} ${position} ${onImage ? "bg-(--overlay-media) text-(--overlay-fg)!" : ""}`;
  if (item.source.kind === "workspace-archive") {
    return <a href={item.downloadPath} target="_blank" rel="noopener noreferrer" aria-label={`Open ${item.title}`} title="Open" className={classes}><ExternalLink aria-hidden="true" size={15} /></a>;
  }
  if (!workspaceId) {
    return <a href={item.downloadPath} download={item.title} aria-label={`Download ${item.title}`} title="Download" className={classes}><Download aria-hidden="true" size={15} /></a>;
  }
  const path = item.downloadPath;
  return <button type="button" aria-label={`Download ${item.title}`} title={failed ? "Download failed. Try again." : "Download"} onClick={() => { setFailed(false); saveResource(path, item.title, workspaceId).catch(() => setFailed(true)); }} className={classes}><Download aria-hidden="true" size={15} /></button>;
}

function Chip({ item, size }: { item: LibraryItem; size: string }): JSX.Element {
  return <span aria-hidden="true" data-badge-tone={badgeTone(item)} className={`inline-flex shrink-0 items-center justify-center rounded-lg font-mono font-semibold ${size} ${TONE_CLASS[badgeTone(item)]}`}>{badgeLabel(item)}</span>;
}

function Picture({ item, src, workspaceId, className }: { item: LibraryItem; src: string; workspaceId?: string | null; className: string }): JSX.Element {
  const url = useResourceUrl(src, workspaceId);
  return url ? <img src={url} alt={item.title} loading="lazy" className={className} /> : <div aria-hidden="true" className={className} />;
}

function Shell({ item, selectMode, selected, onToggle, onOpen, className, children }: Pick<TileProps, "item" | "selectMode" | "selected" | "onToggle" | "onOpen"> & { className: string; children: ReactNode }): JSX.Element {
  return <div data-selected={selected || undefined} className={`group relative ${className}`}>
    {children}
    {!selectMode && item.open && onOpen ? <button type="button" aria-label={`Open ${item.title}`} onClick={() => onOpen(item)} className="absolute inset-0 z-10 rounded-lg outline-hidden focus-visible:ring-1 focus-visible:ring-(--ring)" /> : null}
    {selectMode ? <>
      <button type="button" aria-pressed={selected} aria-label={`Select ${item.title}`} onClick={onToggle} className="absolute inset-0 z-10 rounded-lg outline-hidden focus-visible:ring-1 focus-visible:ring-(--ring)" />
      <span aria-hidden="true" className={`pointer-events-none absolute right-2 top-2 z-20 inline-flex size-5 items-center justify-center rounded-full border ${selected ? "border-(--accent) bg-(--accent) text-(--accent-contrast)" : "border-(--border-3) bg-(--overlay-media)"}`}>{selected ? <Check size={12} /> : null}</span>
    </> : null}
  </div>;
}

export function LibraryCard({ item, workspaceId, view, selectMode, selected, onToggle, onOpen }: TileProps): JSX.Element {
  const preview = imagePreview(item);
  const border = selected ? "border-(--accent) outline-solid outline-1 outline-(--accent)" : "border-(--border-1) hover:border-(--border-3)";
  const action = (position: string, onImage = false) => selectMode ? null : <ItemAction item={item} workspaceId={workspaceId} position={position} onImage={onImage} />;
  const shell = { item, selectMode, selected, onToggle, onOpen };

  if (view === "grid") {
    return <Shell {...shell} className="min-w-0">
      <div className={`${frameClass} flex aspect-square items-center justify-center ${border}`}>
        {preview ? <Picture item={item} src={preview} workspaceId={workspaceId} className="size-full object-cover" /> : <Chip item={item} size="size-12 text-xs" />}
        {action("right-2 top-2", Boolean(preview))}
      </div>
      <p className="mt-2 truncate text-[13px] font-medium text-(--fg)" title={item.title}>{item.title}</p>
      {item.description ? <p className="truncate text-xs text-(--muted-foreground-1)" title={item.description}>{item.description}</p> : null}
    </Shell>;
  }

  if (view === "list") {
    return <Shell {...shell} className={`${frameClass} flex min-h-12 items-center gap-3 px-3 py-1.5 ${border}`}>
      {preview ? <Picture item={item} src={preview} workspaceId={workspaceId} className="size-9 shrink-0 rounded-lg object-cover" /> : <Chip item={item} size="size-9 text-xs" />}
      <p className="min-w-0 flex-1 truncate pr-10 text-[13px] font-medium text-(--fg)" title={item.title}>{item.title}</p>
      {item.description ? <p className="hidden min-w-0 flex-1 truncate pr-10 text-xs text-(--muted-foreground-1) md:block" title={item.description}>{item.description}</p> : null}
      {action("right-2 top-1/2 -translate-y-1/2")}
    </Shell>;
  }

  if (preview) {
    return <Shell {...shell} className={`${frameClass} ${border}`}>
      <Picture item={item} src={preview} workspaceId={workspaceId} className="block aspect-square w-full object-cover" />
      {action("right-2 top-2", true)}
    </Shell>;
  }
  return <Shell {...shell} className={`${frameClass} flex flex-col gap-2 p-3 ${border}`}>
    <div className="flex items-center gap-2">
      <Chip item={item} size="size-9 text-xs" />
      <p className="min-w-0 flex-1 truncate pr-10 text-[13px] font-medium text-(--fg)" title={item.title}>{item.title}</p>
    </div>
    {item.description ? <p className="truncate text-xs text-(--muted-foreground-1)" title={item.description}>{item.description}</p> : null}
    {action("right-2 top-2")}
  </Shell>;
}

export function LibraryLoadingRows(): JSX.Element {
  return <div role="status" aria-busy="true" aria-label="Loading files" className="space-y-2">
    {["a", "b", "c", "d", "e"].map((key) => <div key={key} className="h-12 rounded-lg bg-(--surface-muted) motion-safe:animate-pulse" />)}
  </div>;
}
