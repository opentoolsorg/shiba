/**
 * Microsoft Teams file delivery.
 *
 * A bot can put a file into a Teams personal chat only through the file
 * consent flow: the bot posts a consent card, the user presses Allow, Teams
 * sends a `fileConsent/invoke` activity carrying a pre-authorized OneDrive
 * upload URL, the bot PUTs the bytes there and posts a file info card.
 * Group chats and channels have no bot file API, so those get a link card
 * that opens the output in Shiba behind the dashboard sign-in.
 *
 * The bytes wait in R2 between the card and the invoke. The card's context
 * is a pointer, not a capability: the invoke must come from the same
 * conversation within the expiry, and the pending object is deleted before
 * the upload so one consent uploads at most once.
 */
import type { ChannelAdapter } from "../../ports/channel/index.js";
import { asString, channelFetch } from "../http.js";

export const TEAMS_FILE_CONSENT_INVOKE = "fileConsent/invoke";
export const TEAMS_FILE_CONSENT_PREFIX = "teams-file-consent/";
export const TEAMS_FILE_CONSENT_TTL_MS = 24 * 60 * 60 * 1000;

const PENDING_ID = /^[0-9a-f]{32}$/;
const UPLOAD_HOSTS = [".sharepoint.com", ".sharepoint.us"];

/** Teams personal (bot one-to-one) conversation ids start with `a:`; group chats and channels start with `19:`. */
export function isTeamsPersonalConversation(conversationId: string): boolean {
  return /^a:[A-Za-z0-9_-]/.test(conversationId);
}

/** OneDrive / SharePoint upload and content URLs Teams hands back on consent. */
export function isTeamsFileHostUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port &&
      UPLOAD_HOSTS.some((suffix) => url.hostname.endsWith(suffix) && url.hostname.length > suffix.length);
  } catch {
    return false;
  }
}

function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface PendingTeamsFile {
  conversationId: string;
  filename: string;
  contentType: string;
  expiresAt: number;
}

/** Hold the bytes until the user answers the consent card; returns the card's pointer id. */
export async function storePendingTeamsFile(
  bucket: R2Bucket,
  input: { conversationId: string; filename: string; contentType: string; data: Uint8Array; now: number },
): Promise<string> {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  await bucket.put(`${TEAMS_FILE_CONSENT_PREFIX}${id}`, input.data, {
    httpMetadata: { contentType: input.contentType },
    customMetadata: {
      conversationId: input.conversationId,
      filename: input.filename,
      contentType: input.contentType,
      expiresAt: String(input.now + TEAMS_FILE_CONSENT_TTL_MS),
    },
  });
  return id;
}

export function teamsFileConsentCard(filename: string, bytes: number, pendingId: string): Record<string, unknown> {
  const context = { shibaFile: pendingId };
  return {
    contentType: "application/vnd.microsoft.teams.card.file.consent",
    name: filename,
    content: {
      description: `Shiba output ${filename} (${sizeLabel(bytes)}). Allow to save it to your OneDrive and open it here.`,
      sizeInBytes: bytes,
      acceptContext: context,
      declineContext: context,
    },
  };
}

/** Channels and group chats: no bot file API, so link to the output behind the Shiba sign-in. */
export function teamsFileLinkCard(filename: string, bytes: number, url: string | null): Record<string, unknown> {
  return {
    contentType: "application/vnd.microsoft.card.adaptive",
    content: {
      type: "AdaptiveCard",
      $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
      version: "1.4",
      body: [
        { type: "TextBlock", text: `Output: ${filename.replace(/([\\`*_~[\]])/g, "\\$1")}`, weight: "Bolder", wrap: true },
        { type: "TextBlock", text: `${sizeLabel(bytes)}. Teams cannot receive bot files in this conversation; open it in Shiba (sign-in required).`, wrap: true },
      ],
      ...(url ? { actions: [{ type: "Action.OpenUrl", title: "Open in Shiba", url }] } : {}),
    },
  };
}

/** The first https URL in an upload comment ("Open in Shiba: …"). */
export function teamsLinkFromComment(comment: string | undefined): string | null {
  const match = /https:\/\/[^\s<>"]+/.exec(comment ?? "");
  if (!match) return null;
  try {
    const url = new URL(match[0]);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

interface ConsentValue {
  action: "accept" | "decline";
  pendingId: string;
  uploadInfo?: { uploadUrl: string; contentUrl: string; name: string; uniqueId: string; fileType: string };
}

export function parseTeamsFileConsent(value: unknown): ConsentValue | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as { type?: unknown; action?: unknown; context?: { shibaFile?: unknown }; uploadInfo?: Record<string, unknown> };
  if (v.type !== "fileUpload" || (v.action !== "accept" && v.action !== "decline")) return null;
  const pendingId = asString(v.context?.shibaFile);
  if (!PENDING_ID.test(pendingId)) return null;
  if (v.action === "decline") return { action: "decline", pendingId };
  const info = v.uploadInfo ?? {};
  const uploadUrl = info.uploadUrl;
  const contentUrl = info.contentUrl;
  const name = asString(info.name);
  const uniqueId = asString(info.uniqueId);
  const fileType = asString(info.fileType);
  if (!isTeamsFileHostUrl(uploadUrl) || !isTeamsFileHostUrl(contentUrl) || !name || !uniqueId) return null;
  return { action: "accept", pendingId, uploadInfo: { uploadUrl, contentUrl, name, uniqueId, fileType } };
}

export type TeamsFileConsentOutcome = "uploaded" | "declined" | "expired" | "ignored" | "failed";

/**
 * Finish one consent answer. Only the conversation the card was posted in
 * can redeem its pointer, and the pending bytes are deleted before the PUT.
 */
export async function completeTeamsFileConsent(input: {
  bucket: R2Bucket;
  value: unknown;
  conversationId: string;
  /** The consent card's activity id; the file card replies under it. */
  replyToId?: string;
  adapter: Pick<ChannelAdapter, "post">;
  native: Record<string, unknown>;
  fetch?: typeof fetch;
  now: number;
}): Promise<TeamsFileConsentOutcome> {
  const consent = parseTeamsFileConsent(input.value);
  if (!consent) return "ignored";
  const key = `${TEAMS_FILE_CONSENT_PREFIX}${consent.pendingId}`;
  const object = await input.bucket.get(key);
  const meta = object?.customMetadata;
  if (!object || meta?.conversationId !== input.conversationId) return "ignored";
  await input.bucket.delete(key);
  if (!(Number(meta.expiresAt) > input.now)) return "expired";
  if (consent.action === "decline" || !consent.uploadInfo) return "declined";
  const data = await object.arrayBuffer();
  const say = (text: string, attachments?: unknown[]) => input.adapter.post({
    placeId: input.conversationId,
    ...(input.replyToId ? { replyToMessageId: input.replyToId } : {}),
    text,
    native: { ...input.native, ...(attachments ? { attachments } : {}) },
  });
  const response = await channelFetch(input.fetch ?? fetch, "Teams file upload", consent.uploadInfo.uploadUrl, {
    method: "PUT",
    redirect: "manual",
    headers: {
      "Content-Type": meta.contentType || "application/octet-stream",
      "Content-Range": `bytes 0-${data.byteLength - 1}/${data.byteLength}`,
    },
    body: data,
  }).catch(() => null);
  if (!response?.ok) {
    await say(`Shiba could not save ${meta.filename ?? "the file"} to OneDrive. Open it in Shiba instead.`).catch(() => undefined);
    return "failed";
  }
  await say("", [{
    contentType: "application/vnd.microsoft.teams.card.file.info",
    contentUrl: consent.uploadInfo.contentUrl,
    name: consent.uploadInfo.name,
    content: { uniqueId: consent.uploadInfo.uniqueId, fileType: consent.uploadInfo.fileType },
  }]);
  return "uploaded";
}
