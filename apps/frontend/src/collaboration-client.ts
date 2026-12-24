import type { AgentAvatarChoice, AgentMascotLook, CollabRoomKind, CollaborationHandoffBudgetState, CustomAgentMascotPreset, CustomAgentRoleTemplateId } from "@shiba/shared";
import type { MessageReaction } from "./components/collab/MessageReactions";

export interface Room {
  roomId: string;
  title: string;
  visibility: "private" | "shared";
  memberCount?: number;
  kind?: CollabRoomKind;
  unreadCount?: number;
  lastMessageSeq?: number;
  archivedAt?: number | null;
}

export interface SavedMessageRef {
  roomId: string;
  messageId: string;
  savedAt: number;
}

export interface Member {
  roomId: string;
  userId: string;
  displayName: string;
  actorId: string;
  actorKind: "human" | "agent";
  role: "owner" | "member" | "agent";
  status: "active" | "removed";
}

export interface Message {
  messageId: string;
  senderUserId: string;
  senderActorId: string;
  senderKind: "human" | "agent";
  body: string;
  createdAt: number;
  threadRootId?: string | null;
  messageKind?: string;
  payloadJson?: string | null;
  editedAt?: number;
  deletedAt?: number;
  reactions?: MessageReaction[];
  mirroredFrom?: "slack" | "teams";
  senderName?: string;
  sourceRunId?: string;
  sourceHandoffId?: string;
  sourceArtifactRefs?: Array<{
    index: number;
    path: string;
    bytes?: number;
    artifactId?: string;
    version?: number;
    sha256?: string;
  }>;
  sourceSlackEventId?: string;
  sourceSlackTeamId?: string;
  sourceSlackChannelId?: string;
  sourceSlackThreadTs?: string;
  sourceSlackUserId?: string;
  attachments?: Array<{
    attachmentId: string;
    direction: "inbound" | "outbound";
    fileName: string;
    mime: string;
    sizeBytes: number;
    status: string;
    error?: string | null;
    downloadUrl?: string | null;
  }>;
}

interface SlackSource {
  teamId: string;
  channelId: string;
  threadTs: string;
  lastSeenAt: number;
  lastUserId: string;
  mappedRoomId?: string;
}

export interface SlackLink {
  linkId: string;
  roomId: string;
  teamId: string;
  channelId: string;
  threadTs: string;
  status: "active" | "revoked";
  outboundConfigured?: boolean;
}

interface SlackDeliveryIntent {
  intentId: string;
  messageId: string;
  channelId: string;
  threadTs: string;
  content: string;
  status: "pending" | "blocked";
  deliveryStatus:
    | "awaiting_approval"
    | "approved"
    | "sending"
    | "sent"
    | "blocked"
    | "failed"
    | "unknown";
  approvedByUserId?: string | null;
  receiptTs?: string | null;
  outcomeDetail?: string | null;
}

export interface Handoff extends CollaborationHandoffBudgetState {
  handoffId: string;
  taskId: string;
  senderActorId: string;
  senderUserId: string;
  recipientActorId: string;
  parentHandoffId: string | null;
  depth: number;
  status: "active" | "cancelled";
  grantedCapabilities: string[];
  createdAt: number;
  approvalId?: string;
  runId?: string;
  humanRequest?: { instructions: string; task: string; digest: string; requestedByUserId: string; messageCount: number; noteCount: number };
  execution?: {
    approvalStatus?: string;
    runStatus?: string;
    summary?: string;
    error?: string;
    pullUrl?: string;
    unavailable?: boolean;
  };
}

export interface EmployeeProfile {
  id: string;
  version: number;
  slug: string;
  access?: "none" | "view" | "chat" | "manage";
  config: { name: string; emoji?: string; defaultRepoUrl?: string; roleTemplateId?: CustomAgentRoleTemplateId; mascotPreset?: CustomAgentMascotPreset; look?: AgentMascotLook; avatar?: AgentAvatarChoice | null };
}

interface CollaborationMemoryNote {
  id: string;
  version: 1;
  sha256: string;
  title: string;
  content: string;
  createdByUserId: string;
  createdAt: number;
  revokedAt: number | null;
}

export interface RoomDetail {
  room: Room;
  currentUserId: string;
  members: Member[];
  messages: Message[];
  olderCursor?: string | null;
  /** The newest message number this read covers. The list can already know a newer one. */
  lastMessageSeq?: number;
  /** False for most people. An admin also manages a room that lost its last owner. */
  canManageMembers?: boolean;
  handoffs: Handoff[];
  slackLinks?: SlackLink[];
  slackSources?: SlackSource[];
  slackDeliveryIntents?: SlackDeliveryIntent[];
  canApproveSlackOutbox?: boolean;
  slackOutboxEnabled?: boolean;
  memory?: CollaborationMemoryNote[];
}

export interface PairedComputer {
  machineId: string;
  hostname: string;
  status: string;
}

export type CollaborationExecutionHandoff = Handoff & { roomId: string };

/** The API with the workspace of the view already in each request. */
export type CollaborationApi = <T>(path: string, init?: RequestInit) => Promise<T>;
/** Runs a change in the open room, then reads the room again. */
export type MutateRoom = (operation: () => Promise<unknown>) => Promise<void>;

/** A browser's own network error ("Failed to fetch") does not tell a person what to do. */
export async function reachServer(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(path, init);
  } catch (cause) {
    throw new Error("Could not reach Shiba. Check your connection and try again.", { cause });
  }
}

export async function collaborationApi<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await reachServer(path, {
    ...init,
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const payload = (await response.json().catch(() => ({}))) as T & { error?: string; code?: string };
  if (!response.ok)
    throw new CollaborationApiError(
      response.status,
      payload.error ?? `Request failed (${response.status})`,
      payload.code,
    );
  return payload;
}

export class CollaborationApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = "CollaborationApiError";
  }
}

export function isMembershipLost(error: unknown): boolean {
  return error instanceof CollaborationApiError && [401, 403, 404].includes(error.status);
}

export function request(method: string, body?: unknown): RequestInit {
  return { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) };
}

export async function loadRoomsForTab<T extends { rooms: Room[] }>(
  api: <R>(path: string, init?: RequestInit) => Promise<R>,
  tab: CollabRoomKind,
): Promise<Room[]> {
  try {
    const listed = await api<T>(`/api/collaboration/rooms?kind=${encodeURIComponent(tab)}&includeArchived=1`);
    if (Array.isArray(listed.rooms)) return listed.rooms;
  } catch {
    // Older deployments and test mocks may omit the kind query route.
  }
  const listed = await api<T>("/api/collaboration/rooms");
  return (listed.rooms ?? []).filter((room) => (room.kind ?? "room") === tab);
}
