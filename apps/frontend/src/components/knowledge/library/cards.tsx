import { useCallback, useState, type JSX, type ReactNode, type RefCallback } from "react";
import { Check, Download, ExternalLink } from "lucide-react";
import type { LibraryItem } from "@shiba/shared";
import { saveResource, useResourceUrl } from "../library-resource";
import { badgeLabel, badgeTone, imagePreview, madeBy, videoPreview, type BadgeTone, type LibraryView } from "./model";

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

/** True after the element was on the screen once. */
function useSeen(): [RefCallback<Element>, boolean] {
  const [seen, setSeen] = useState(false);
  const ref = useCallback((node: Element | null) => {
    if (!node) return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setSeen(true);
      observer.disconnect();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, seen];
}

function Preview({ item, workspaceId, className, controls = true }: { item: LibraryItem; workspaceId?: string | null; className: string; controls?: boolean }): JSX.Element {
  const [ref, seen] = useSeen();
  const image = imagePreview(item);
  // The browser itself waits with a plain image. It does not wait with a video, or with a file that a team must fetch.
  const url = useResourceUrl(seen || (image && !workspaceId) ? image ?? videoPreview(item) : null, workspaceId);
  if (!url) return <div ref={ref} aria-hidden="true" className={className} />;
  const label = item.prompt ?? item.title;
  if (image) return <img src={url} alt={label} loading="lazy" className={`${className} ${item.mime === "image/svg+xml" ? "bg-white object-contain" : "object-cover"}`} />;
  // The first frame is often black, so the still picture is a later one.
  // biome-ignore lint/a11y/useMediaCaption: No source of these videos has a caption track.
  return <video src={`${url}#t=0.1`} aria-label={label} controls={controls} playsInline preload="metadata" className={`${className} bg-black object-contain`} />;
}

function About({ item, text: plain = item.description, className = "truncate" }: { item: LibraryItem; text?: string; className?: string }): JSX.Element | null {
  const parts = [madeBy(item), item.prompt ?? plain].filter(Boolean);
  if (!parts.length) return null;
  const text = parts.join(" · ");
  return <p className={`text-xs text-(--muted-foreground-1) ${className}`} title={text}>{text}</p>;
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
  const preview = Boolean(imagePreview(item) ?? videoPreview(item));
  const made = madeBy(item);
  const border = selected ? "border-(--accent) outline-solid outline-1 outline-(--accent)" : "border-(--border-1) hover:border-(--border-3)";
  const action = (position: string, onImage = false) => selectMode ? null : <ItemAction item={item} workspaceId={workspaceId} position={position} onImage={onImage} />;
  const shell = { item, selectMode, selected, onToggle, onOpen };

  if (view === "grid") {
    return <Shell {...shell} className="min-w-0">
      <div className={`${frameClass} flex aspect-square items-center justify-center ${border}`}>
        {preview ? <Preview item={item} workspaceId={workspaceId} className="size-full" /> : <Chip item={item} size="size-12 text-xs" />}
        {action("right-2 top-2", preview)}
      </div>
      <p className="mt-2 truncate text-[13px] font-medium text-(--fg)" title={item.title}>{item.title}</p>
      <About item={item} />
    </Shell>;
  }

  if (view === "list") {
    return <Shell {...shell} className={`${frameClass} flex min-h-12 items-center gap-3 px-3 py-1.5 ${border}`}>
      {preview ? <Preview item={item} workspaceId={workspaceId} controls={false} className="size-9 shrink-0 rounded-lg" /> : <Chip item={item} size="size-9 text-xs" />}
      <div className="min-w-0 flex-1 pr-10">
        <p className="truncate text-[13px] font-medium text-(--fg)" title={item.title}>{item.title}</p>
        {made ? <p className="truncate text-xs text-(--muted-foreground-1) md:hidden">{made}</p> : null}
      </div>
      <About item={item} className="hidden min-w-0 flex-1 truncate pr-10 md:block" />
      {action("right-2 top-1/2 -translate-y-1/2")}
    </Shell>;
  }

  if (preview) {
    return <Shell {...shell} className={`${frameClass} ${border}`}>
      <Preview item={item} workspaceId={workspaceId} className={`block w-full ${imagePreview(item) ? "aspect-square" : "aspect-video"}`} />
      {made ? <About item={item} text={item.title} className="m-2 line-clamp-2" /> : null}
      {action("right-2 top-2", true)}
    </Shell>;
  }
  return <Shell {...shell} className={`${frameClass} flex flex-col gap-2 p-3 ${border}`}>
    <div className="flex items-center gap-2">
      <Chip item={item} size="size-9 text-xs" />
      <p className="min-w-0 flex-1 truncate pr-10 text-[13px] font-medium text-(--fg)" title={item.title}>{item.title}</p>
    </div>
    <About item={item} />
    {action("right-2 top-2")}
  </Shell>;
}

export function LibraryLoadingRows(): JSX.Element {
  return <div role="status" aria-busy="true" aria-label="Loading files" className="space-y-2">
    {["a", "b", "c", "d", "e"].map((key) => <div key={key} className="h-12 rounded-lg bg-(--surface-muted) motion-safe:animate-pulse" />)}
  </div>;
}
