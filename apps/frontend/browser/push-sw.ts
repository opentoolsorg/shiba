/* Shiba dashboard Web Push service worker. The browser decrypts RFC 8291
   payloads before this event; this file never handles subscription secrets. */
const sw = self as unknown as ServiceWorkerGlobalScope;
const FALLBACK_TARGET = "/app/";
const ICON = "/app/icon-192.png";

function bounded(value: any, fallback: any, max: any) {
  return typeof value === "string" && value.trim() ? value.slice(0, max) : fallback;
}

function workTarget(taskKind: any, id: any, tab: any) {
  return `/work/?view=board&task=${encodeURIComponent(id)}&taskKind=${taskKind}&tab=${tab}`;
}

function targetForDeepLink(value: any) {
  if (typeof value !== "string") return FALLBACK_TARGET;
  const match = value.match(/^shiba:\/\/(approvals|threads|computers|runs|usage)\/([^/?#]+)$/);
  if (!match) return FALLBACK_TARGET;
  let id = "";
  try {
    id = decodeURIComponent(match[2] ?? "");
  } catch {
    return FALLBACK_TARGET;
  }
  if (!/^[A-Za-z0-9._~:-]{1,191}$/.test(id)) return FALLBACK_TARGET;
  if (match[1] === "threads") {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)
      ? `/threads/?session=${encodeURIComponent(id)}`
      : "/threads/";
  }
  if (match[1] === "approvals") return workTarget("approval", id, "approval");
  if (match[1] === "runs") return workTarget("run", id, "steps");
  if (match[1] === "usage") return "/settings/?tab=analytics";
  return "/remote/";
}

sw.addEventListener("install", (event) => {
  event.waitUntil(sw.skipWaiting());
});

sw.addEventListener("activate", (event) => {
  event.waitUntil(sw.clients.claim());
});

sw.addEventListener("push", (event) => {
  event.waitUntil((async () => {
    let payload: Record<string, any> = {};
    try {
      payload = event.data ? event.data.json() : {};
    } catch {
      payload = {};
    }
    const title = bounded(payload.title, "Shiba needs your attention", 160);
    const body = bounded(
      payload.body,
      payload.notificationId ? "Open Shiba to review the update." : "Open Shiba for details.",
      1000,
    );
    const target = targetForDeepLink(payload.deepLink);
    await sw.registration.showNotification(title, {
      body,
      icon: ICON,
      badge: ICON,
      tag: bounded(payload.notificationId, "shiba-notification", 191),
      renotify: true,
      data: {
        target,
        notificationId: bounded(payload.notificationId, "", 191),
        kind: bounded(payload.kind, "", 80),
      },
    } as NotificationOptions & { renotify: boolean });
  })());
});

sw.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = typeof event.notification.data?.target === "string" ? event.notification.data.target : FALLBACK_TARGET;
  const absolute = new URL(target, sw.location.origin).toString();
  event.waitUntil((async () => {
    const windows = await sw.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find((client) => client.url.startsWith(sw.location.origin));
    if (existing) {
      await existing.focus();
      if (existing.url !== absolute && "navigate" in existing) await existing.navigate(absolute);
      return;
    }
    await sw.clients.openWindow(absolute);
  })());
});
