import { Bell, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type JSX } from "react";
import type { WorkspaceNotification } from "@shiba/shared";
import { createCompletionDrivenPoll, documentVisibilityPause, POLL_REQUEST_TIMEOUT_MS, readErrorText } from "../../polling";
import { useLiveRead, useWorkspaceEvents } from "../../state/workspace-events";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "../ui/Dialog";

async function notificationsFetch<T>(
  path: string,
  workspaceId: string | undefined,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...(workspaceId ? { "X-Shiba-Workspace": workspaceId } : {}),
      ...init?.headers,
    },
  });
  const payload = (await response.json().catch(() => ({}))) as T & { error?: string };
  // A time limit that ends the body gives an empty answer, which must not empty the list.
  init?.signal?.throwIfAborted();
  if (!response.ok) throw new Error(payload.error ?? `Request failed (${response.status})`);
  return payload;
}

export interface NotificationsPanelProps {
  workspaceId?: string;
  className?: string;
  onOpenSource?: (item: WorkspaceNotification) => void;
  onOpenPreferences?: () => void;
}

export function NotificationsPanel({ workspaceId, className = "", onOpenSource, onOpenPreferences }: NotificationsPanelProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<WorkspaceNotification[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [needsYouOnly, setNeedsYouOnly] = useState(false);

  const unreadCount = useMemo(() => items.filter((item) => item.readAt == null).length, [items]);

  const reload = useCallback(() => {
    setLoading(true);
    setError("");
    return notificationsFetch<{ notifications: WorkspaceNotification[] }>(
      "/api/workspace-notifications",
      workspaceId,
      { signal: AbortSignal.timeout(POLL_REQUEST_TIMEOUT_MS) },
    )
      .then((body) => setItems(body.notifications ?? []))
      .catch((cause) => setError(readErrorText(cause, "Could not load notifications.")))
      .finally(() => setLoading(false));
  }, [workspaceId]);

  useEffect(() => {
    if (!open) return;
    const poll = createCompletionDrivenPoll({ intervalMs: 15_000, load: reload, pause: documentVisibilityPause() });
    return () => poll.stop();
  }, [open, reload]);

  useEffect(() => {
    let cancelled = false;
    void notificationsFetch<{ notifications: WorkspaceNotification[] }>(
      "/api/workspace-notifications",
      workspaceId,
    )
      .then((body) => {
        if (!cancelled) setItems(body.notifications ?? []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  // The bell is closed most of the time: a room message may have mentioned this person.
  const reloadQuietly = () => {
    void notificationsFetch<{ notifications: WorkspaceNotification[] }>("/api/workspace-notifications", workspaceId)
      .then((body) => setItems(body.notifications ?? []))
      .catch(() => {});
  };
  const reloadLive = useLiveRead(reloadQuietly);
  useWorkspaceEvents({
    workspaceId: workspaceId ?? null,
    enabled: Boolean(workspaceId),
    onReconnect: reloadQuietly,
    onEvent: (event) => { if (event.kind === "message.created" || event.kind === "room.message") reloadLive(); },
  });

  const markRead = async (notificationId: string) => {
    try {
      await notificationsFetch<{ read: boolean }>(
        `/api/workspace-notifications/${encodeURIComponent(notificationId)}/read`,
        workspaceId,
        { method: "POST" },
      );
      setItems((current) =>
        current.map((item) =>
          item.notificationId === notificationId ? { ...item, readAt: Date.now() } : item,
        ),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen} modal={false} closeOnOutsidePress>
    <div className={`relative ${className}`.trim()}>
      <DialogTrigger
        aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : "Notifications"}
        className="relative flex min-h-11 min-w-11 items-center justify-center rounded-lg text-(--muted-foreground-1) hover:bg-(--secondary) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)"
      >
        <Bell className="size-4" strokeWidth={1.75} aria-hidden="true" />
        {unreadCount > 0 ? (
          <span
            aria-hidden="true"
            className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-(--primary) px-1 text-[11px] font-semibold tabular-nums text-(--primary-text)"
          >
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        ) : null}
      </DialogTrigger>

      {open ? (
        <DialogContent
          inline
          position="none"
          aria-label="Workspace notifications"
          className="absolute right-0 z-50 mt-2 block max-h-none w-[min(22rem,calc(100vw-2rem))] max-w-none overflow-visible rounded-xl border-(--border-1) bg-(--popover) text-(--fg) shadow-overlay"
        >
          <header className="flex items-center justify-between gap-2 border-b border-(--line) px-3 py-2">
            <p className="font-mono text-[12px] text-(--ink-2)">Notifications</p>
            <DialogClose
              aria-label="Close notifications"
              className="min-h-11 min-w-11 flex items-center justify-center text-(--ink-2) hover:text-(--ink)"
            >
              <X className="size-4" aria-hidden="true" />
            </DialogClose>
          </header>
          {error ? (
            <p role="alert" className="px-3 py-2 text-xs text-(--danger-fg)">
              {error}
            </p>
          ) : null}
          <div className="flex items-center justify-between gap-2 border-b border-(--line) px-3 py-2">
            <div className="flex gap-1" role="group" aria-label="Filter notifications">
              {[false, true].map((needsOnly) => (
                <button key={String(needsOnly)} type="button" aria-pressed={needsYouOnly === needsOnly} onClick={() => setNeedsYouOnly(needsOnly)} className={`min-h-11 px-2 text-[12px] font-semibold uppercase ${needsYouOnly === needsOnly ? "text-(--ink)" : "text-(--ink-2)"}`}>
                  {needsOnly ? "Needs you" : "All"}
                </button>
              ))}
            </div>
            {onOpenPreferences ? <button type="button" onClick={onOpenPreferences} className="min-h-11 px-2 text-xs underline">Notification preferences</button> : null}
          </div>
          <ul className="max-h-80 overflow-y-auto">
            {loading && items.length === 0 ? (
              <li className="px-3 py-4 text-xs text-(--ink-2)">Loading…</li>
            ) : error && items.length === 0 ? null : items.filter((item) => !needsYouOnly || item.kind === "needs_you" || item.kind === "approval" || item.kind === "ask_user").length === 0 ? (
              <li className="px-3 py-4 text-xs text-(--ink-2)">No notifications yet.</li>
            ) : (
              items.filter((item) => !needsYouOnly || item.kind === "needs_you" || item.kind === "approval" || item.kind === "ask_user").map((item) => (
                <li key={item.notificationId} className="border-b border-(--line) last:border-b-0">
                  <div className="px-3 py-3">
                    <button type="button" onClick={() => void markRead(item.notificationId)} className={`w-full text-left hover:bg-(--panel-2) ${item.readAt == null ? "bg-[color-mix(in_oklch,var(--panel-2)_60%,transparent)]" : ""}`}>

                    <div className="flex items-start gap-2">
                      {item.readAt == null ? (
                        <span aria-hidden="true" className="mt-1 size-1.5 shrink-0 rounded-full bg-(--navy)" />
                      ) : (
                        <span aria-hidden="true" className="mt-1 size-1.5 shrink-0" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-(--ink)">{item.title}</p>
                        {item.body ? (
                          <p className="mt-0.5 line-clamp-2 text-xs text-(--ink-2)">{item.body}</p>
                        ) : null}
                        <p className="mt-1 font-mono text-[12px] text-(--ink-2)">
                          {new Date(item.createdAt).toLocaleString()}
                        </p>
                      </div>
                    </div>
                    </button>
                    {onOpenSource && item.roomId && item.messageId ? <button type="button" className="mt-1 min-h-11 text-xs underline" onClick={() => { setOpen(false); if (item.readAt == null) void markRead(item.notificationId); onOpenSource(item); }}>Open source</button> : null}
                  </div>
                </li>
              ))
            )}
          </ul>
        </DialogContent>
      ) : null}
    </div>
    </Dialog>
  );
}