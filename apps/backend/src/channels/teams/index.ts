/**
 * Microsoft Teams channel: Bot Framework Connector adapter and transport.
 *
 * Inbound activities carry `Authorization: Bearer <JWT>` signed by the Bot
 * Connector. The token is checked against the published Bot Framework keys
 * (RS256, issuer api.botframework.com, audience TEAMS_APP_ID, the activity's
 * serviceUrl and the key's channel endorsement). The JWT binds the
 * serviceUrl, not the body bytes.
 *
 * Outbound calls use a client-credentials token for TEAMS_APP_ID. Bots
 * cannot add reactions (Bot Framework has no such call, and Graph's
 * setReaction takes delegated user permission only), and the Connector has
 * no name lookups by id alone, so those stay unsupported.
 *
 * Optional depth, each behind its own flag:
 * - upload (SHIBA_TEAMS_FILE_UPLOAD): a file consent card in personal
 *   chats (see ./files.ts), a link card to the output in Shiba elsewhere.
 * - history / recent (SHIBA_TEAMS_GRAPH_HISTORY): Microsoft Graph reads with
 *   the same app's client-credentials Graph token teams-sync uses, for group
 *   chats and for channels whose team teams-sync has linked. Personal chats
 *   have no Graph id the bot can derive and stay unsupported.
 */
import { buildChatThreadName } from "@shiba/shared";
import { flag } from "../../config/flags.js";
import type { Env } from "../../env.js";
import {
  ChannelUnsupportedError,
  dedupeIds,
  type ChannelAdapter,
  type ChannelHistoryMessage,
  type ChannelAdapterOptions,
  type ChannelCapability,
  type ChannelDefinition,
  type ChannelTransport,
  type ChannelVerification,
  type InboundEvent,
} from "../../ports/channel/index.js";
import { asString, channelFetch, readFile, readJsonObject } from "../http.js";
import {
  isTeamsPersonalConversation,
  storePendingTeamsFile,
  teamsFileConsentCard,
  teamsFileLinkCard,
  teamsLinkFromComment,
} from "./files.js";

export const TEAMS_DEFAULT_SERVICE_URL = "https://smba.trafficmanager.net/teams/";
export const TEAMS_OPENID_CONFIG = "https://login.botframework.com/v1/.well-known/openidconfiguration";
const TEAMS_ISSUER = "https://api.botframework.com";
const TEAMS_JWKS_URI = "https://login.botframework.com/v1/.well-known/keys";
const TEAMS_SCOPE = "https://api.botframework.com/.default";
const GRAPH_SCOPE = "https://graph.microsoft.com/.default";
const GRAPH_BASE = "https://graph.microsoft.com/v1.0/";
const GRAPH_PAGE_LIMIT = 50;
const TENANT_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const GROUP_CHAT_ID = /^19:[A-Za-z0-9_.-]+@thread\.v2$/;
const CHANNEL_CONVERSATION_ID = /^(19:[A-Za-z0-9_.-]+@thread\.(?:tacv2|skype))(?:;messageid=(\d{1,32}))?$/;
const CLOCK_SKEW_S = 300;
const KEYS_TTL_MS = 24 * 60 * 60 * 1000;
const KEYS_REFRESH_COOLDOWN_MS = 60_000;
/** A 429 was not processed, so repeating it cannot post twice. */
const RATE_LIMIT_RETRIES = 2;
const RATE_LIMIT_MAX_WAIT_MS = 8_000;
/** All waits of one adapter, which serves one delivery. Kept inside the 30s waitUntil budget. */
const RATE_LIMIT_TOTAL_WAIT_MS = 16_000;

/** How long to wait before the next try, or null when Microsoft asks for longer than this delivery can wait. */
function rateLimitWait(response: Response, attempt: number): number | null {
  const header = response.headers.get("Retry-After")?.trim();
  const wait = header && /^\d+$/.test(header) ? Number(header) * 1000 : 1000 * 2 ** attempt + Math.random() * 250;
  return wait <= RATE_LIMIT_MAX_WAIT_MS ? wait : null;
}

const BASE_CAPABILITIES: readonly ChannelCapability[] = ["post", "edit", "download"];

export interface TeamsActivity {
  type?: string;
  /** Invoke activities name their operation (fileConsent/invoke). */
  name?: string;
  id?: string;
  timestamp?: string;
  serviceUrl?: string;
  action?: string;
  channelId?: string;
  from?: { id?: string; name?: string; aadObjectId?: string };
  conversation?: { id?: string; name?: string; conversationType?: string; tenantId?: string };
  recipient?: { id?: string; name?: string };
  text?: string;
  value?: unknown;
  replyToId?: string;
  entities?: Array<{ type?: string; text?: string; mentioned?: { id?: string; name?: string } }>;
  channelData?: { tenant?: { id?: string }; team?: { id?: string } };
}

export function isTeamsServiceUrl(serviceUrl: unknown): serviceUrl is string {
  return typeof serviceUrl === "string" && /^https:\/\/smba\.trafficmanager\.net(?:\/[a-z0-9-]{1,64}){1,3}\/?$/.test(serviceUrl);
}

function serviceBase(serviceUrl: string): string {
  if (!isTeamsServiceUrl(serviceUrl)) throw new Error("Invalid Teams Connector service URL.");
  return serviceUrl.endsWith("/") ? serviceUrl : `${serviceUrl}/`;
}

/** Teams marks mentions inline as <at>Name</at>; ids live only in entities. */
export function stripTeamsMentions(text: string): string {
  return text.replace(/<at>[^<]*<\/at>/gi, " ").replace(/\s+/g, " ").trim();
}

/**
 * Task text of a message to the bot: the bot's own mention goes, and a mention
 * of another person stays as that person's name, so "ask <at>Priya</at>" keeps its subject.
 */
export function teamsRequestText(activity: TeamsActivity, botId: string): string {
  const label = (value: unknown) => typeof value === "string" ? value.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim() : "";
  const people = new Set((Array.isArray(activity.entities) ? activity.entities : [])
    .filter((entity) => entity?.type === "mention" && typeof entity.mentioned?.id === "string" && entity.mentioned.id !== botId)
    .flatMap((entity) => [label(entity.text), label(entity.mentioned?.name)]).filter(Boolean));
  return stripTeamsMentions((activity.text ?? "").replace(/<at>([^<]*)<\/at>/gi, (mention, name: string) =>
    people.has(label(name)) ? ` ${label(name)} ` : mention));
}

/** Names inside <at>…</at>; the activity's entities carry the ids. */
export function teamsMentions(text: string): string[] {
  return dedupeIds([...text.matchAll(/<at>([^<]+)<\/at>/gi)].map((m) => (m[1] ?? "").trim()).filter(Boolean));
}

type TeamsCredentials = {
  appId: string;
  appPassword: string;
  tenantId?: string;
};

/** Microsoft Graph read access for history; absent = history and recent are unsupported. */
export interface TeamsGraphAccess {
  /** The Entra tenant the Graph token is minted in (Graph has no botframework.com tenant). */
  tenantId: string;
  /** The Graph team id of a teams-sync linked channel, or null when the channel is not linked. */
  teamIdForChannel?: (channelId: string) => Promise<string | null>;
}

interface GraphMessage {
  id?: string;
  replyToId?: string | null;
  messageType?: string;
  createdDateTime?: string;
  deletedDateTime?: string | null;
  body?: { contentType?: string; content?: string };
  from?: { user?: { id?: string } | null; application?: { id?: string } | null } | null;
}

function decodeEntities(text: string): string {
  return text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&#39;", "'")
    .replaceAll("&nbsp;", " ").replaceAll("&amp;", "&");
}

/** Plain text of a Graph message body; mentions keep their display names. */
function graphText(body: GraphMessage["body"]): string {
  const content = body?.content ?? "";
  if (body?.contentType !== "html") return content.trim();
  const text = content.replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>\s*<p[^>]*>/gi, "\n").replace(/<[^>]+>/g, "");
  return decodeEntities(text).replace(/[ \t]+\n/g, "\n").trim();
}

function historyMessage(message: GraphMessage): (ChannelHistoryMessage & { at: number }) | null {
  if (!message.id || message.deletedDateTime || (message.messageType && message.messageType !== "message")) return null;
  const user = message.from?.user?.id;
  const app = message.from?.application?.id;
  return {
    messageId: message.id,
    authorId: user ?? app ?? "",
    text: graphText(message.body),
    isBot: !user && Boolean(app),
    ...(message.replyToId ? { threadId: message.replyToId } : {}),
    at: Date.parse(message.createdDateTime ?? "") || 0,
  };
}

/** Oldest first, like the other adapters' history. */
function inOrder(messages: GraphMessage[], limit: number): ChannelHistoryMessage[] {
  return messages.map(historyMessage).filter((m): m is ChannelHistoryMessage & { at: number } => m !== null)
    .sort((a, b) => a.at - b.at).slice(-limit).map(({ at: _at, ...rest }) => rest);
}

export async function requestTeamsToken(input: TeamsCredentials & { scope?: string }, fetchImpl: typeof fetch = fetch) {
  const tenant = input.tenantId?.trim() || "botframework.com";
  if (tenant !== "botframework.com" && !/^[a-f0-9-]{36}$/i.test(tenant)) throw new Error("Invalid Teams tenant ID.");
  const response = await channelFetch(fetchImpl, "Teams token", `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: input.appId,
      client_secret: input.appPassword,
      scope: input.scope ?? TEAMS_SCOPE,
    }).toString(),
  });
  if (!response.ok) throw new Error(`Teams token request failed (${response.status}).`);
  const json = await readJsonObject(response);
  const token = typeof json.access_token === "string" ? json.access_token : "";
  if (!token) throw new Error("Teams token response had no access_token.");
  const expiresIn = Number(json.expires_in);
  return { token, expiresAt: Date.now() + (Number.isFinite(expiresIn) ? Math.max(0, expiresIn) : 0) * 1000 };
}

export function createTeamsAdapter(input: TeamsCredentials & {
  serviceUrl?: string;
  fetch?: typeof fetch;
  /** Deliver files: consent cards (needs `files`) in personal chats, link cards elsewhere. */
  uploads?: boolean;
  /** Holds consent-card bytes until the user answers; without it every upload is a link card. */
  files?: R2Bucket;
  graph?: TeamsGraphAccess;
  now?: () => number;
}): ChannelAdapter {
  const fetchImpl = input.fetch ?? fetch;
  const now = input.now ?? Date.now;
  const capabilities = new Set<ChannelCapability>([
    ...BASE_CAPABILITIES,
    ...(input.uploads ? ["upload" as const] : []),
    ...(input.graph ? ["history" as const, "recent" as const] : []),
  ]);
  const base = serviceBase(input.serviceUrl ?? TEAMS_DEFAULT_SERVICE_URL);
  const serviceOrigin = new URL(base).origin;
  let waitLeft = RATE_LIMIT_TOTAL_WAIT_MS;
  let cached: { token: string; expiresAt: number } | null = null;
  const token = async (): Promise<string> => {
    if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
    cached = await requestTeamsToken(input, fetchImpl);
    return cached.token;
  };
  const request = async (label: string, method: string, path: string, body: unknown): Promise<Record<string, unknown>> => {
    for (let attempt = 0; ; attempt += 1) {
      const response = await channelFetch(fetchImpl, `Teams ${label}`, `${base}${path}`, {
        method,
        redirect: "manual",
        headers: { Authorization: `Bearer ${await token()}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (response.ok) return readJsonObject(response).catch(() => ({}));
      const wait = response.status === 429 && attempt < RATE_LIMIT_RETRIES ? rateLimitWait(response, attempt) : null;
      if (wait === null || wait > waitLeft) throw new Error(`Teams ${label} failed (${response.status}).`);
      waitLeft -= wait;
      await response.body?.cancel().catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  };
  const conversationPath = (placeId: string) => `v3/conversations/${encodeURIComponent(placeId)}/activities`;
  const post: ChannelAdapter["post"] = async (message) => {
    const replyTo = message.replyToMessageId ?? message.threadId;
    const sent = await request(
      "post",
      "POST",
      replyTo ? `${conversationPath(message.placeId)}/${encodeURIComponent(replyTo)}` : conversationPath(message.placeId),
      {
        ...message.native,
        type: "message",
        textFormat: "plain",
        text: message.text,
        ...(replyTo ? { replyToId: replyTo } : {}),
      },
    );
    return { placeId: message.placeId, messageId: asString(sent.id), ...(message.threadId ? { threadId: message.threadId } : {}) };
  };
  let graphCached: { token: string; expiresAt: number } | null = null;
  const graphGet = async (graph: TeamsGraphAccess, path: string): Promise<Record<string, unknown>> => {
    if (!graphCached || graphCached.expiresAt <= Date.now() + 60_000) {
      graphCached = await requestTeamsToken({ ...input, tenantId: graph.tenantId, scope: GRAPH_SCOPE }, fetchImpl);
    }
    const response = await channelFetch(fetchImpl, "Teams Graph read", `${GRAPH_BASE}${path}`, {
      method: "GET",
      redirect: "manual",
      headers: { Authorization: `Bearer ${graphCached.token}` },
    });
    if (!response.ok) throw new Error(`Teams Graph read failed (${response.status}).`);
    return readJsonObject(response);
  };
  const graphList = async (graph: TeamsGraphAccess, path: string): Promise<GraphMessage[]> => {
    const page = await graphGet(graph, path);
    return Array.isArray(page.value) ? page.value as GraphMessage[] : [];
  };
  const channelPath = async (graph: TeamsGraphAccess, placeId: string) => {
    const match = CHANNEL_CONVERSATION_ID.exec(placeId);
    if (!match) return null;
    const channelId = match[1] ?? "";
    const teamId = await graph.teamIdForChannel?.(channelId) ?? null;
    if (!teamId) throw new Error("Teams channel history needs a teams-sync link for this channel.");
    return { base: `teams/${encodeURIComponent(teamId)}/channels/${encodeURIComponent(channelId)}/messages`, rootId: match[2] };
  };
  const top = (limit: number | undefined) => Math.min(GRAPH_PAGE_LIMIT, Math.max(1, Math.floor(limit ?? 20)));
  const recent: ChannelAdapter["recent"] = async (placeId, limit) => {
    const graph = input.graph;
    if (!graph) throw new ChannelUnsupportedError("teams", "recent");
    const n = top(limit);
    if (GROUP_CHAT_ID.test(placeId)) return inOrder(await graphList(graph, `chats/${encodeURIComponent(placeId)}/messages?$top=${n}`), n);
    const channel = await channelPath(graph, placeId);
    if (!channel) throw new ChannelUnsupportedError("teams", "recent");
    return inOrder(await graphList(graph, `${channel.base}?$top=${n}`), n);
  };
  return {
    channel: "teams",
    capabilities,
    post,
    async edit(edit) {
      await request("edit", "PUT", `${conversationPath(edit.ref.placeId)}/${encodeURIComponent(edit.ref.messageId)}`, {
        attachments: [],
        ...edit.native,
        type: "message",
        textFormat: "plain",
        id: edit.ref.messageId,
        text: edit.text,
      });
    },
    react() {
      return Promise.reject(new ChannelUnsupportedError("teams", "react"));
    },
    async upload(upload) {
      if (!input.uploads) throw new ChannelUnsupportedError("teams", "upload");
      const bytes = upload.data.byteLength;
      // OneDrive's upload session cannot take an empty body, so an empty file gets the link card too.
      const consent = input.files && bytes > 0 && isTeamsPersonalConversation(upload.placeId)
        ? teamsFileConsentCard(upload.filename, bytes, await storePendingTeamsFile(input.files, {
          conversationId: upload.placeId, filename: upload.filename, contentType: upload.contentType, data: upload.data, now: now(),
        }))
        : null;
      return post({
        placeId: upload.placeId,
        ...(upload.threadId ? { threadId: upload.threadId } : {}),
        text: "",
        native: {
          ...upload.native,
          attachments: [consent ?? teamsFileLinkCard(upload.filename, bytes, teamsLinkFromComment(upload.comment))],
        },
      });
    },
    async download(url) {
      const target = new URL(url);
      if (target.protocol !== "https:") throw new Error("Teams download only fetches https URLs.");
      // The bot token only goes to the Connector host that issued the attachment.
      const headers: Record<string, string> = target.origin === serviceOrigin ? { Authorization: `Bearer ${await token()}` } : {};
      return readFile(await channelFetch(fetchImpl, "Teams download", url, { method: "GET", headers, redirect: "manual" }), "Teams download");
    },
    async history(placeId, threadId, limit) {
      const graph = input.graph;
      if (!graph) throw new ChannelUnsupportedError("teams", "history");
      // Chats have no reply threads in Graph; their history is the chat itself.
      if (GROUP_CHAT_ID.test(placeId)) return recent(placeId, limit);
      const channel = await channelPath(graph, placeId);
      const rootId = threadId || channel?.rootId;
      if (!channel || !rootId || !/^\d{1,32}$/.test(rootId)) throw new ChannelUnsupportedError("teams", "history");
      const n = top(limit);
      const root = await graphGet(graph, `${channel.base}/${rootId}`) as GraphMessage;
      const replies = await graphList(graph, `${channel.base}/${rootId}/replies?$top=${n}`);
      return inOrder([root, ...replies], n + 1);
    },
    recent,
    authorName() {
      return Promise.reject(new ChannelUnsupportedError("teams", "authorName"));
    },
    placeName() {
      return Promise.reject(new ChannelUnsupportedError("teams", "placeName"));
    },
    mentions: teamsMentions,
  };
}

interface Jwk { kid?: string; kty?: string; n?: string; e?: string; use?: string; endorsements?: string[] }

function base64UrlBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeJson(segment: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(base64UrlBytes(segment)));
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

export function parseTeamsActivity(rawBody: string): TeamsActivity | null {
  try {
    const value: unknown = JSON.parse(rawBody);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value as TeamsActivity : null;
  } catch {
    return null;
  }
}

function conversationKeyFor(placeId: string): string {
  try {
    return buildChatThreadName("teams", placeId);
  } catch {
    return "";
  }
}

const DENIED: ChannelVerification = { ok: false, status: 401, error: "Invalid Teams bearer token." };

export function createTeamsTransport(options: ChannelAdapterOptions = {}): ChannelTransport {
  let keys: { jwks: Jwk[]; fetchedAt: number } | null = null;
  const loadKeys = async (now: number, force: boolean): Promise<Jwk[]> => {
    if (keys && !force && now - keys.fetchedAt < KEYS_TTL_MS) return keys.jwks;
    const fetchImpl = options.fetch ?? fetch;
    const configResponse = await channelFetch(fetchImpl, "Teams OpenID config", TEAMS_OPENID_CONFIG, { method: "GET", redirect: "manual" });
    if (!configResponse.ok) throw new Error("Teams OpenID metadata unavailable.");
    const config = await readJsonObject(configResponse);
    const jwksUri = asString(config.jwks_uri);
    if (jwksUri !== TEAMS_JWKS_URI) throw new Error("Unexpected Teams OpenID signing keys URI.");
    const keysResponse = await channelFetch(fetchImpl, "Teams signing keys", jwksUri, { method: "GET", redirect: "manual" });
    if (!keysResponse.ok) throw new Error("Teams signing keys unavailable.");
    const set = await readJsonObject(keysResponse);
    if (!Array.isArray(set.keys) || set.keys.length === 0) throw new Error("Teams signing keys unavailable.");
    const jwks = set.keys.filter((key): key is Jwk => typeof key === "object" && key !== null);
    keys = { jwks, fetchedAt: now };
    return jwks;
  };
  return {
    channel: "teams",
    async verify(rawBody, headers, env, now = Date.now()) {
      const appId = env.TEAMS_APP_ID?.trim() ?? "";
      if (!appId || !env.TEAMS_APP_PASSWORD?.trim()) {
        return { ok: false, status: 503, error: "Teams is not configured: set TEAMS_APP_ID and TEAMS_APP_PASSWORD." };
      }
      const bearer = /^Bearer ([\w-]+)\.([\w-]+)\.([\w-]+)$/i.exec(headers.get("Authorization") ?? "");
      if (!bearer) return DENIED;
      const [, h, p, s] = bearer as unknown as [string, string, string, string];
      const header = decodeJson(h);
      const claims = decodeJson(p);
      const activity = parseTeamsActivity(rawBody);
      if (!header || !claims || !activity || header.alg !== "RS256" || typeof header.kid !== "string" ||
        activity.channelId !== "msteams" || !isTeamsServiceUrl(activity.serviceUrl)) return DENIED;
      const nowS = Math.floor(now / 1000);
      const audience = Array.isArray(claims.aud) && claims.aud.length === 1 ? claims.aud[0] : claims.aud;
      if (claims.iss !== TEAMS_ISSUER || audience !== appId) return DENIED;
      if (typeof claims.exp !== "number" || !Number.isFinite(claims.exp) || claims.exp + CLOCK_SKEW_S < nowS) return DENIED;
      if (claims.nbf !== undefined && (typeof claims.nbf !== "number" || !Number.isFinite(claims.nbf) || claims.nbf - CLOCK_SKEW_S > nowS)) return DENIED;
      const { serviceurl, serviceUrl } = claims;
      if ((serviceurl ?? serviceUrl) !== activity.serviceUrl ||
        (serviceurl !== undefined && serviceUrl !== undefined && serviceurl !== serviceUrl)) return DENIED;
      let jwk: Jwk | undefined;
      try {
        jwk = (await loadKeys(now, false)).find((k) => k.kid === header.kid);
        if (!jwk && keys && now - keys.fetchedAt >= KEYS_REFRESH_COOLDOWN_MS) {
          jwk = (await loadKeys(now, true)).find((k) => k.kid === header.kid);
        }
      } catch {
        return DENIED;
      }
      if (jwk?.kty !== "RSA" || !jwk.n || !jwk.e || (jwk.use !== undefined && jwk.use !== "sig")) return DENIED;
      if (!Array.isArray(jwk.endorsements) || !jwk.endorsements.includes("msteams")) return DENIED;
      let valid = false;
      try {
        const key = await crypto.subtle.importKey(
          "jwk",
          { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
          { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
          false,
          ["verify"],
        );
        valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, base64UrlBytes(s), new TextEncoder().encode(`${h}.${p}`));
      } catch {
        return DENIED;
      }
      if (!valid) return DENIED;
      return { ok: true };
    },
    parse(rawBody) {
      const activity = parseTeamsActivity(rawBody);
      if (activity?.type !== "message") return null;
      const placeId = typeof activity.conversation?.id === "string" ? activity.conversation.id : "";
      const workspaceId = activity.conversation?.tenantId ?? activity.channelData?.tenant?.id;
      const actorId = activity.from?.aadObjectId ?? activity.from?.id ?? "";
      const base = {
        channel: "teams" as const,
        deliveryId: activity.id ?? "",
        conversationKey: conversationKeyFor(placeId),
        placeId,
        ...(workspaceId ? { workspaceId } : {}),
        raw: activity,
      };
      const value = activity.value as { shiba?: unknown } | undefined;
      if (value && typeof value === "object" && typeof value.shiba === "string") {
        return {
          ...base,
          kind: "action",
          ...(activity.replyToId ? { messageId: activity.replyToId } : {}),
          actorId,
          ...(activity.from?.name ? { actorName: activity.from.name } : {}),
          actionId: value.shiba,
          value: value.shiba,
        };
      }
      if (typeof activity.text !== "string") return null;
      const mentioned = dedupeIds((Array.isArray(activity.entities) ? activity.entities : [])
        .map((e) => (e?.type === "mention" ? e.mentioned?.id : undefined))
        .filter((id): id is string => typeof id === "string"));
      return {
        ...base,
        kind: "message",
        messageId: activity.id ?? "",
        ...(activity.replyToId ? { threadId: activity.replyToId } : {}),
        authorId: actorId,
        ...(activity.from?.name ? { authorName: activity.from.name } : {}),
        text: activity.text,
        mentionedUserIds: mentioned,
        isDirect: activity.conversation?.conversationType === "personal",
        isBot: false,
      };
    },
    conversationKey: (event: InboundEvent) => conversationKeyFor(event.placeId),
  };
}

export const teamsTransport = createTeamsTransport();

export function teamsAdapterFromEnv(env: Env, options: ChannelAdapterOptions & { serviceUrl?: string } = {}): ChannelAdapter | null {
  const appId = env.TEAMS_APP_ID?.trim();
  const appPassword = env.TEAMS_APP_PASSWORD?.trim();
  if (!appId || !appPassword) return null;
  const tenantId = env.TEAMS_APP_TENANT_ID?.trim();
  const serviceUrl = options.serviceUrl;
  const uploads = flag(env, "SHIBA_TEAMS_FILE_UPLOAD") === "1";
  const audit = env.AGENT_AUDIT;
  const graph: TeamsGraphAccess | null = flag(env, "SHIBA_TEAMS_GRAPH_HISTORY") === "1" && tenantId && TENANT_UUID.test(tenantId)
    ? {
      tenantId,
      ...(audit
        ? {
          teamIdForChannel: async (channelId: string) => (await audit.prepare(
            "SELECT external_team_id FROM sync_channel_links WHERE provider='teams' AND external_channel_id=? AND active=1 AND external_team_id IS NOT NULL LIMIT 1",
          ).bind(channelId).first<{ external_team_id: string }>())?.external_team_id ?? null,
        }
        : {}),
    }
    : null;
  return createTeamsAdapter({
    appId,
    appPassword,
    ...(tenantId ? { tenantId } : {}),
    ...(serviceUrl ? { serviceUrl } : {}),
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(uploads ? { uploads, ...(env.ATTACHMENTS ? { files: env.ATTACHMENTS } : {}) } : {}),
    ...(graph ? { graph } : {}),
  });
}

export const teamsChannel: ChannelDefinition = {
  id: "teams",
  requiredSecrets: ["TEAMS_APP_ID", "TEAMS_APP_PASSWORD"],
  transport: teamsTransport,
  createAdapter: (env: Env, options: ChannelAdapterOptions = {}) => teamsAdapterFromEnv(env, options),
};
