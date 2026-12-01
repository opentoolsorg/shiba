const ENDPOINT_STORAGE_KEY = "shiba.webpush.endpointId";

export class WebPushError extends Error {
  constructor(
    readonly code: "unsupported" | "permission_denied" | "not_configured" | "request_failed",
    message: string,
  ) {
    super(message);
    this.name = "WebPushError";
  }
}

export function webPushSupported(): boolean {
  return typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window;
}

function bytesToBase64Url(bytes: ArrayBuffer | null): string {
  if (!bytes) return "";
  const view = new Uint8Array(bytes);
  let binary = "";
  for (const byte of view) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

async function fetchPublicKey(fetchImpl: typeof fetch): Promise<string> {
  const response = await fetchImpl("/api/v1/notifications/webpush-key", {
    credentials: "same-origin",
    cache: "no-store",
  });
  if (response.status === 503) throw new WebPushError("not_configured", "Web Push is not configured on this deployment.");
  if (!response.ok) throw new WebPushError("request_failed", `Web Push key request failed (${response.status}).`);
  const body = (await response.json()) as { publicKey?: unknown };
  if (typeof body.publicKey !== "string" || body.publicKey.length < 80) {
    throw new WebPushError("request_failed", "The deployment returned an invalid Web Push key.");
  }
  return body.publicKey;
}

function storedEndpointId(): string {
  try {
    return localStorage.getItem(ENDPOINT_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

function storeEndpointId(value: string): void {
  try {
    if (value) localStorage.setItem(ENDPOINT_STORAGE_KEY, value);
    else localStorage.removeItem(ENDPOINT_STORAGE_KEY);
  } catch {
    // Storage is an optimization; the subscription itself is browser-owned.
  }
}

async function revokeStoredEndpoint(fetchImpl: typeof fetch): Promise<void> {
  const endpointId = storedEndpointId();
  if (!endpointId) return;
  await fetchImpl(`/api/v1/notifications/endpoints/${encodeURIComponent(endpointId)}`, {
    method: "DELETE",
    credentials: "same-origin",
  }).catch(() => undefined);
  storeEndpointId("");
}

export async function subscribeToWebPush(fetchImpl: typeof fetch = fetch): Promise<{ endpointId: string }> {
  if (!webPushSupported()) throw new WebPushError("unsupported", "This browser does not support Web Push.");
  const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
  if (permission !== "granted") throw new WebPushError("permission_denied", "Browser notification permission was not granted.");
  const registration = await navigator.serviceWorker.register("/app/push-sw.js", { scope: "/app/" });
  const publicKey = await fetchPublicKey(fetchImpl);
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: base64UrlToBytes(publicKey),
  });
  const keys = {
    auth: bytesToBase64Url(subscription.getKey("auth")),
    p256dh: bytesToBase64Url(subscription.getKey("p256dh")),
  };
  if (!keys.auth || !keys.p256dh) {
    await subscription.unsubscribe().catch(() => false);
    throw new WebPushError("unsupported", "This browser did not provide encryption keys for Web Push.");
  }
  await revokeStoredEndpoint(fetchImpl);
  const response = await fetchImpl("/api/v1/notifications/endpoints", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ channel: "webpush", endpoint: subscription.endpoint, keys, metadata: { client: "dashboard" } }),
  });
  if (!response.ok) {
    await subscription.unsubscribe().catch(() => false);
    throw new WebPushError("request_failed", `Could not register notifications (${response.status}).`);
  }
  const body = (await response.json()) as { endpoint?: { endpointId?: unknown } };
  const endpointId = typeof body.endpoint?.endpointId === "string" ? body.endpoint.endpointId : "";
  if (!endpointId) throw new WebPushError("request_failed", "The deployment did not return a notification endpoint id.");
  storeEndpointId(endpointId);
  return { endpointId };
}

export async function unsubscribeFromWebPush(fetchImpl: typeof fetch = fetch): Promise<void> {
  if (!webPushSupported()) {
    await revokeStoredEndpoint(fetchImpl);
    return;
  }
  const registration = await navigator.serviceWorker.getRegistration("/app/");
  const subscription = await registration?.pushManager.getSubscription();
  await subscription?.unsubscribe().catch(() => false);
  await revokeStoredEndpoint(fetchImpl);
}

export async function currentWebPushSubscription(): Promise<PushSubscription | null> {
  if (!webPushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration("/app/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}
