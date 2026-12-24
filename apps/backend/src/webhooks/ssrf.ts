/**
 * Outbound webhook URL guard — https only, block loopback and private ranges.
 */
import { isForbiddenEndpointHost } from "../custom-endpoints.js";

const BLOCKED_HOST_SUFFIXES = [
  ".local",
  ".internal",
  ".workers.dev",
  ".cloudflare.com",
  "cloudflarestorage.com",
];

export function validateWebhookDestination(rawUrl: string): { ok: true; url: URL } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: "Invalid URL." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, reason: "Webhook URLs must use https." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: "Webhook URLs must not embed credentials." };
  }
  // `example.internal.` with the last dot reaches the same host.
  const host = parsed.hostname.replace(/\.+$/, "");
  for (const suffix of BLOCKED_HOST_SUFFIXES) {
    if (host === suffix.slice(1) || host.endsWith(suffix)) {
      return { ok: false, reason: "That host is not allowed for outbound webhooks." };
    }
  }
  if (isForbiddenEndpointHost(host)) {
    return { ok: false, reason: "Loopback and private addresses are not allowed." };
  }
  return { ok: true, url: parsed };
}