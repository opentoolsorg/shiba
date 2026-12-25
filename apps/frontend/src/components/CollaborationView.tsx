import { AtSign, Bot, MessagesSquare, UserPlus, Users, X } from "lucide-react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { optimisticMutation } from "../state/optimistic";
import { useLiveRead, useWorkspaceEvents } from "../state/workspace-events";
import { createCompletionDrivenPoll, POLL_REQUEST_TIMEOUT_MS, readErrorText } from "../polling";
import { forgetAnswers, keepAnswer, readAhead, recallAnswer } from "../last-answers";
import { reuseSame } from "../same-answer";
import { roomLinkUrl } from "../room-links";
import { desktopHasCapability, screenshotFile } from "../desktop-provider";
import {
  Fragment,
  type FormEvent,
  type JSX,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { DESKTOP_CAPTURE_FAILURE_MESSAGES, MAX_HANDOFF_DEPTH, type CollabRoomKind, type TeamWorkspaceDetail } from "@shiba/shared";
import {
  type Room,
  type SavedMessageRef,
  type Member,
  type Message,
  type RoomDetail,
  type CollaborationExecutionHandoff,
  loadRoomsForTab,
  reachServer,
  collaborationApi,
  CollaborationApiError,
  isMembershipLost,
  request,
} from "../collaboration-client";
import { useCollaborationRoomRealtime, type CollaborationRoomViewer } from "../collaboration-room-realtime";
import { NotificationsPanel } from "./notifications/NotificationsPanel";
import { chainSummary, describeHandoffChain, handoffsLeftLabel } from "./collab/handoff-chain";
import { isCardMessage } from "./collab/MessageCards";
import { decodeMentions, encodeMentions, type MentionDirectory, mentionDirectory, mentionTarget } from "./collab/mention-text";
import { DayDivider, EarlierMessages, MessageList, NewMessagesDivider } from "./collab/MessageList";
import { addRoomMessages, compareRoomOrder, foldRoomHistory, replaceRoomHistory } from "./collab/room-history";
import { readRoomDrafts, writeRoomDrafts } from "./collab/room-drafts";
import { continuesGroup, firstUnreadId, messageDayKey, type UnreadMark } from "./collab/message-groups";
import { AiEmployeeMark, PersonAvatar } from "./collab/PersonAvatar";
import { RoomComposer } from "./collab/RoomComposer";
import { AllConversationsButton, RoomHeader } from "./collab/RoomHeader";
import { OwnerChip } from "./collab/OwnerChip";
import { PresenceChip } from "./collab/PresenceChip";
import { PresenceStack, typingSummary, presenceChipsFor } from "./collab/PresenceStack";
import { RoomRail } from "./collab/RoomRail";
import { CoordinationAuditPanel } from "./collab/CoordinationAuditPanel";
import { ThreadPane } from "./collab/ThreadPane";
import { workTaskUrl } from "./collab/work-task-link";
import { isDirectMessage, directMessagePeer, memberLabel, messageSender } from "./collab/room-people";
import { taskNameFrom, plural, handoffSelectionSummary } from "./collab/room-text";
import { messagePayload, messageHandoffId, cardThreadId, handoffCardStatus } from "./collab/room-handoffs";
import { handoffElementId, messageElementId } from "./collab/element-ids";
import { EmployeeAvatar } from "./collab/EmployeeAvatar";
import { RoomMessage, ThreadMessage, useLatestHandlers } from "./collab/RoomMessage";
import { useMemberLastSeen, useRoomPresence } from "./collab/useRoomPresence";
import { useWorkspaceDirectory } from "./collab/useWorkspaceDirectory";
import { useInvitedTools } from "./collab/useInvitedTools";
import { SlackThreadsPanel } from "./collab/SlackThreadsPanel";
import { RoomNoteList, RoomNoteForm } from "./collab/RoomNotes";
import { RoomHandoffList } from "./collab/RoomHandoffList";
import { SharedExecutionPanel } from "./collab/SharedExecutionPanel";
import { RoomInviteForm } from "./collab/RoomInviteForm";
import { RoomCursors } from "./collab/RoomCursors";
import { confirmAction } from "./ui/ConfirmDialog";
import { EmptyState } from "./ui/EmptyState";
import { primaryButtonClass, viewButtonClass } from "./ui/button-classes";
import { Tabs, TabsList, TabsPanel, TabsTab } from "./ui/Tabs";
import { PersonalExecutionSetup } from "./PersonalExecutionSetup";
import { TeamModelSessions } from "./TeamModelSessions";
import { SharedComputerSessions } from "./SharedComputerSessions";
import { BootstrapVerificationPanel } from "./BootstrapVerificationPanel";
import type { PersonalExecutionGrant } from "../personal-execution-client";
import { teamWorkspaceHeaders } from "../team-workspaces-client";
import { employeeRole } from "../employee-roles";
import { INVITED_RUN_NOTICE } from "../run-access";
import { createTaskRequest } from "../work-mutations";

type RoomListTab = CollabRoomKind | "saved";

/** `fromLastVisit`: the server has not answered for this room yet. */
type ShownRoomDetail = RoomDetail & { fromLastVisit?: true };

const memoryKeyOf = (viewerUserId: string | undefined, workspaceId: string | undefined) => `chats:${viewerUserId ?? ""}:${workspaceId ?? "personal"}`;
const listKeyOf = (memoryKey: string) => `${memoryKey}:list:room`;
/** The room that opens when the address names none. */
const firstRoomId = (rooms: readonly Room[]) => rooms.find((room) => !room.archivedAt)?.roomId ?? "";

/** Reads the list and its first room before the person opens Chats. Unread and read marks do not change. */
export async function readChatsAhead(viewerUserId: string, workspaceId: string, signal: AbortSignal): Promise<void> {
  const memoryKey = memoryKeyOf(viewerUserId, workspaceId);
  const api = <T,>(path: string) => collaborationApi<T>(path, { signal, headers: teamWorkspaceHeaders(workspaceId) });
  await readAhead(listKeyOf(memoryKey), signal, () => loadRoomsForTab<{ rooms: Room[] }>(api, "room"));
  const roomId = signal.aborted ? "" : firstRoomId(recallAnswer<Room[]>(listKeyOf(memoryKey)) ?? []);
  if (roomId) await readAhead(`${memoryKey}:${roomId}`, signal, () => api<RoomDetail>(`/api/collaboration/rooms/${encodeURIComponent(roomId)}`));
}

const OLDER_MESSAGES_PAGE = 50;
/** A live change reads the earlier pages again, at most this many of the largest size. */
const OLDER_MESSAGES_RELOAD_PAGES = 5;
const OLDER_MESSAGES_RELOAD_PAGE = 100;
/** The server's limit for one message. */
const MAX_MESSAGE_LENGTH = 5_000;
const OLDER_MESSAGES_SCROLL_EDGE = 80;
/** This close to the end counts as reading the latest message. */
const LATEST_SCROLL_EDGE = 80;

export type IncomingTaskDraft = { id: string; workspaceId: string; actorId: string; text: string; source?: "slack" | "team-onboarding"; draftTaskId?: string; draftTaskVersion?: number; progressRevision?: number; expiresAt?: number };

export interface CollaborationViewProps {
  workspaceId?: string;
  initialRoomId?: string;
  initialHandoffId?: string;
  initialEmployeeId?: string;
  onRoomChange?: (roomId: string) => void;
  onOpenNotificationPreferences?: () => void;
  incomingTaskDraft?: IncomingTaskDraft | null;
  incomingMention?: { id: string; roomId: string; agentId: string };
  onMentionConsumed?: (id: string) => void;
  onTaskDraftConsumed?: (id: string) => void;
  renderExecution?: (handoff: CollaborationExecutionHandoff) => ReactNode;
  /** `refreshRoom` reads the room again once the approval is decided here or elsewhere. */
  renderApproval?: (handoff: CollaborationExecutionHandoff, refreshRoom: () => void) => ReactNode;
  /** Set by a host that can switch to or create a team workspace; shown instead of rooms when none is selected. */
  teamWorkspaceAction?: { label: string; onSelect: () => void };
  /** False for a person who joined by invitation: the server refuses their runs, also for a workspace admin. */
  canStartRuns?: boolean;
  /** The signed-in person, so that New chat does not offer a chat with yourself. */
  viewerUserId?: string;
  /** Opens the viewer's own chat with an AI employee; without it New chat lists no employees. */
  onChatWithEmployee?: (employeeId: string) => void;
  /** Opens a workspace task in Work. Without it the link in a message loads the page. */
  onOpenTask?: (taskId: string) => void;
}

type DetailTab = "members" | "context" | "work" | "coordination" | "slack" | "execution";
const DETAIL_TABS: Array<{ id: DetailTab; label: string }> = [
  { id: "members", label: "People" },
  { id: "context", label: "Context" },
  { id: "work", label: "Work" },
  { id: "coordination", label: "Coordination" },
  { id: "slack", label: "Slack" },
  { id: "execution", label: "Execution" },
];

/** A workspace switch remounts all drafts, reads, and sockets before old content can paint. */
export function CollaborationView(props: CollaborationViewProps = {}): JSX.Element {
  const workspaceId = props.workspaceId?.startsWith("ws_") ? props.workspaceId : undefined;
  // Team chat needs a team: with no team workspace selected, point at one instead of
  // loading rooms the personal workspace has no one to share with.
  if (!workspaceId && props.teamWorkspaceAction) {
    const action = props.teamWorkspaceAction;
    return (
      <section aria-label="Team chat" className="flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-y-auto bg-(--bg) p-4">
        <EmptyState
          icon={Users}
          headingLevel={2}
          title="Team chat lives in a team workspace"
          description="Group chats are shared with the people in a team workspace. Your personal workspace stays private to you."
          action={
            <button type="button" onClick={action.onSelect} className={primaryButtonClass}>
              {action.label}
            </button>
          }
        />
      </section>
    );
  }
  return (
    <ScopedCollaborationView key={workspaceId ?? "personal"} {...props} workspaceId={workspaceId} />
  );
}

function ScopedCollaborationView({
  workspaceId,
  initialRoomId,
  initialHandoffId,
  initialEmployeeId,
  onRoomChange,
  onOpenNotificationPreferences,
  incomingTaskDraft,
  incomingMention,
  onMentionConsumed,
  onTaskDraftConsumed,
  renderExecution,
  renderApproval,
  canStartRuns = true,
  viewerUserId,
  onChatWithEmployee,
  onOpenTask,
}: CollaborationViewProps): JSX.Element {
  const api = useCallback(
    <T,>(path: string, init?: RequestInit) =>
      collaborationApi<T>(path, {
        ...init,
        headers: { ...init?.headers, ...(workspaceId ? { "X-Shiba-Workspace": workspaceId } : {}) },
      }),
    [workspaceId],
  );
  const memoryKey = memoryKeyOf(viewerUserId, workspaceId);
  /** The room as it was last on screen. It is shown while the room is read again. */
  const keptRoom = useCallback((roomId: string): ShownRoomDetail | null => {
    const kept = roomId ? recallAnswer<RoomDetail>(`${memoryKey}:${roomId}`) : undefined;
    return kept ? { ...kept, fromLastVisit: true } : null;
  }, [memoryKey]);
  const [rooms, setRooms] = useState<Room[]>(() => recallAnswer<Room[]>(listKeyOf(memoryKey)) ?? []);
  const [roomListTab, setRoomListTab] = useState<RoomListTab>("room");
  const [tabUnread, setTabUnread] = useState<Record<CollabRoomKind, number>>({
    channel: 0,
    dm: 0,
    room: 0,
  });
  const [hasChannels, setHasChannels] = useState(false);
  const [savedItems, setSavedItems] = useState<SavedMessageRef[]>([]);
  const [activeRoomId, setActiveRoomId] = useState(() => initialRoomId ?? firstRoomId(rooms));
  const [detail, setDetail] = useState<ShownRoomDetail | null>(() => keptRoom(activeRoomId));
  const shownDetail = useRef(detail);
  shownDetail.current = detail;
  const [detailFailureRoomId, setDetailFailureRoomId] = useState<string | null>(null);
  const [messageSource, setMessageSource] = useState<{ roomId: string; messageId: string } | null>(null);
  const [pendingMessages, setPendingMessages] = useState<Array<Message & { roomId: string }>>([]);
  const [olderHistory, setOlderHistory] = useState<{ roomId: string; messages: Message[]; cursor: string | null } | null>(null);
  const [olderLoad, setOlderLoad] = useState<"idle" | "loading" | "failed">("idle");
  const olderLoading = useRef(false);
  const messageListRef = useRef<HTMLDivElement>(null);
  const messageListScrollTop = useRef(0);
  const olderScrollAnchor = useRef<number | null>(null);
  const positionedRoomId = useRef("");
  // While true, new messages keep the end in view. Scrolling up turns it off.
  const followLatest = useRef(true);
  /** The last message a reader saw before they scrolled up; null while they are at the end. */
  const [awayFrom, setAwayFrom] = useState<string | null>(null);
  const [unreadMark, setUnreadMark] = useState<UnreadMark | null>(null);
  const enteringRoom = useRef("");
  const [showRooms, setShowRooms] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [showCursors, setShowCursors] = useState(false);
  const detailsToggle = useRef<HTMLButtonElement>(null);
  const inviteField = useRef<HTMLSelectElement & HTMLInputElement>(null);
  const employeeField = useRef<HTMLSelectElement>(null);
  // Live patches cover only reads that started before them. Any later read already holds
  // the change, and may hold a newer edit, delete or removal, so it retires the patch.
  const patchClock = useRef(0);
  const roomPatches = useRef(new Map<string, { room: Room; at: number }>());
  const messagePatches = useRef(new Map<string, Map<string, { message: Message; at: number }>>());
  const patchMessage = useCallback((roomId: string, message: Message) => {
    const patches = messagePatches.current.get(roomId) ?? new Map<string, { message: Message; at: number }>();
    patches.set(message.messageId, { message, at: ++patchClock.current });
    messagePatches.current.set(roomId, patches);
    setDetail((current) => current?.room.roomId === roomId
      ? { ...current, messages: addRoomMessages(current.messages, [message]) } : current);
  }, []);
  const mergeRoomList = useCallback((loaded: Room[], current: Room[], startedAt: number) => {
    const rows = new Map(loaded.map((room) => [room.roomId, room]));
    for (const { room, at } of [...roomPatches.current.values()]) {
      if ((room.kind ?? "room") !== roomListTab) continue;
      if (at <= startedAt) roomPatches.current.delete(room.roomId);
      else rows.set(room.roomId, { ...rows.get(room.roomId), ...room });
    }
    for (const room of current) if (room.roomId.startsWith("pending_")) rows.set(room.roomId, room);
    return [...rows.values()];
  }, [roomListTab]);
  const mergeRoomDetail = useCallback((loaded: RoomDetail, startedAt: number) => {
    const patches = messagePatches.current.get(loaded.room.roomId);
    if (!patches) return loaded;
    for (const [messageId, { at }] of [...patches]) if (at <= startedAt) patches.delete(messageId);
    return { ...loaded, messages: addRoomMessages(loaded.messages, [...patches.values()].map(({ message }) => message)) };
  }, []);
  /** Messages that did not change keep their object, so only new ones are drawn. */
  const showRoomDetail = useCallback((next: RoomDetail) => setDetail((current) => reuseSame(current, next)), []);
  const [openThreadId, setOpenThreadId] = useState("");
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [actionsMenuId, setActionsMenuId] = useState<string | null>(null);
  const editBox = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (editingMessageId) editBox.current?.focus();
  }, [editingMessageId]);
  const [roomTitle, setRoomTitle] = useState("");
  const [roomVisibility, setRoomVisibility] = useState<"private" | "shared">("private");
  const [inviteUserId, setInviteUserId] = useState("");
  const [messageDrafts, setMessageDrafts] = useState(() => new Map<string, string>());
  const message = messageDrafts.get(openThreadId) ?? "";
  const messageDraftsRef = useRef(messageDrafts);
  /** The members the drafts name. Drafts show `@Name`; the server and the saved copy hold tokens. */
  const mentionsRef = useRef<MentionDirectory>(mentionDirectory([]));
  const showMessageDrafts = useCallback((drafts: Map<string, string>) => {
    messageDraftsRef.current = drafts;
    setMessageDrafts(drafts);
  }, []);
  const updateMessageDraft = useCallback((threadId: string, update: (current: string) => string) => {
    const current = messageDraftsRef.current.get(threadId) ?? "";
    const value = update(current);
    if (value === current) return;
    const next = new Map(messageDraftsRef.current);
    if (value) next.set(threadId, value);
    else next.delete(threadId);
    showMessageDrafts(next);
    const open = shownDetail.current;
    if (open) writeRoomDrafts({ workspaceId, roomId: open.room.roomId, userId: open.currentUserId },
      new Map([...next].map(([id, text]) => [id, encodeMentions(text, mentionsRef.current)])));
  }, [showMessageDrafts, workspaceId]);
  const draftRoomId = detail?.room.roomId;
  const draftUserId = detail?.currentUserId;
  // Runs before anything else can add to the drafts of a room that just opened.
  useEffect(() => {
    if (!draftRoomId || !draftUserId) return;
    const owner = { workspaceId, roomId: draftRoomId, userId: draftUserId };
    const saved = readRoomDrafts(owner);
    if (saved.size > 0) showMessageDrafts(new Map([
      ...[...saved].map(([id, text]) => [id, decodeMentions(text, mentionsRef.current)] as const),
      ...messageDraftsRef.current,
    ]));
    // A reload keeps the text. Leaving the chat drops it, here and in the saved copy.
    return () => writeRoomDrafts(owner, new Map());
  }, [workspaceId, draftRoomId, draftUserId, showMessageDrafts]);
  const messageInput = useRef<HTMLTextAreaElement>(null);
  const attachmentInput = useRef<HTMLInputElement>(null);
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const insertedMention = useRef<string | null>(null);
  useEffect(() => {
    if (!incomingMention || insertedMention.current === incomingMention.id ||
      incomingMention.roomId !== activeRoomId || detail?.room.roomId !== activeRoomId) return;
    insertedMention.current = incomingMention.id;
    updateMessageDraft(openThreadId, (current) => `${current}${current && !/\s$/.test(current) ? " " : ""}${decodeMentions(`@agent:${incomingMention.agentId}`, mentionsRef.current)} `);
    messageInput.current?.focus();
    onMentionConsumed?.(incomingMention.id);
  }, [incomingMention, activeRoomId, detail, onMentionConsumed, openThreadId, updateMessageDraft]);
  const [task, setTask] = useState("");
  const [draftReplacement, setDraftReplacement] = useState<{ id: string; roomId: string; previousTask: string; text: string; provenance: string } | null>(null);
  const [draftExpiryTick, setDraftExpiryTick] = useState(0);
  const surfacedTeamDrafts = useRef(new Set<string>());
  const [repoUrl, setRepoUrl] = useState("");
  const [workDestination, setWorkDestination] = useState<"repository" | "artifact-workspace">(
    "repository",
  );
  const [deliverablePath, setDeliverablePath] = useState("reports/employee-summary.md");
  const [recipientActorId, setRecipientActorId] = useState("");
  const [parentHandoffId, setParentHandoffId] = useState("");
  const [workspaceRoster, setWorkspaceRoster] = useState<TeamWorkspaceDetail["members"] | null>(null);
  const [workspaceRosterUnavailable, setWorkspaceRosterUnavailable] = useState(false);
  const [executionTarget, setExecutionTarget] = useState("sandbox");
  const [withComputer, setWithComputer] = useState(false);
  const [personalExecutionMode, setPersonalExecutionMode] = useState(false);
  const [showTeamModels, setShowTeamModels] = useState(false);
  const [showSharedComputer, setShowSharedComputer] = useState(false);
  const [showBootstrapVerification, setShowBootstrapVerification] = useState(false);
  const [personalGrant, setPersonalGrant] = useState<PersonalExecutionGrant | null>(null);
  const personalGrantIntent = useRef("");
  const [selectedProfileId, setSelectedProfileId] = useState(initialEmployeeId ?? "");
  const [addAgentRefused, setAddAgentRefused] = useState(false);
  const addAgentRefusalId = useId();
  const addAgentRefusalRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (addAgentRefused) addAgentRefusalRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [addAgentRefused]);
  const [detailTab, setDetailTab] = useState<DetailTab>("members");
  /** Shows the details panel, then moves focus into it, so it must be painted first. */
  const openDetails = (tab: DetailTab, target?: () => Pick<HTMLElement, "focus" | "scrollIntoView"> | null) => {
    flushSync(() => { setDetailTab(tab); setDetailsOpen(true); });
    const element = target?.();
    element?.focus({ preventScroll: true });
    element?.scrollIntoView?.({ block: "nearest" });
  };
  const consumedHandoffIntent = useRef<string | null>(null);
  const [selectedSlackSource, setSelectedSlackSource] = useState("");
  const [handoffRequestId, setHandoffRequestId] = useState("");
  const [memoryTitle, setMemoryTitle] = useState("");
  const [memoryContent, setMemoryContent] = useState("");
  const [selectedMemoryIds, setSelectedMemoryIds] = useState<string[]>([]);
  const [selectedMessageIds, setSelectedMessageIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retryableError, setRetryableError] = useState(false);
  const [copyLinkStatus, setCopyLinkStatus] = useState("");
  const activeRoomRef = useRef(activeRoomId);
  const roomReadEpoch = useRef(0);
  // Counted apart from room reads: a live refresh of the open room must not discard a list read.
  const roomListEpoch = useRef(0);
  const revokedRooms = useRef(new Set<string>());
  // Rooms whose contents this mount has shown. Losing one of them is news; a remembered,
  // linked or auto-picked room that never opened is only a stale selection.
  const openedRooms = useRef(new Set<string>());
  const [staleRoomNotice, setStaleRoomNotice] = useState("");
  // Unread marks and "you lost access" count only a room that the server showed on this visit.
  const openedRoomId = detail?.fromLastVisit ? undefined : detail?.room.roomId;
  useEffect(() => {
    if (detail && !detail.fromLastVisit) keepAnswer(`${memoryKey}:${detail.room.roomId}`, detail);
  }, [detail, memoryKey]);
  useEffect(() => {
    if (!openedRoomId) return;
    openedRooms.current.add(openedRoomId);
    setStaleRoomNotice("");
  }, [openedRoomId]);

  useEffect(() => {
    setDraftReplacement(null);
  }, [incomingTaskDraft?.id, incomingTaskDraft?.text, incomingTaskDraft?.actorId, incomingTaskDraft?.workspaceId, incomingTaskDraft?.source, incomingTaskDraft?.draftTaskId, incomingTaskDraft?.draftTaskVersion, incomingTaskDraft?.progressRevision, incomingTaskDraft?.expiresAt, activeRoomId, task]);
  useEffect(() => {
    if (incomingTaskDraft?.source !== "team-onboarding" || !Number.isFinite(incomingTaskDraft.expiresAt) || Number(incomingTaskDraft.expiresAt) <= Date.now()) return;
    const delay = Math.max(0, Math.min(2147483647, Number(incomingTaskDraft.expiresAt) - Date.now()));
    const timer = setTimeout(() => setDraftExpiryTick((value) => value + 1), delay);
    return () => clearTimeout(timer);
  }, [incomingTaskDraft?.id, incomingTaskDraft?.source, incomingTaskDraft?.expiresAt, draftExpiryTick]);

  const clearRoomDrafts = useCallback(() => {
    showMessageDrafts(new Map());
    setAttachmentFile(null);
    if (attachmentInput.current) attachmentInput.current.value = "";
    setOpenThreadId("");
    setCopyLinkStatus("");
    setTask("");
    setDraftReplacement(null);
    setRepoUrl("");
    setWorkDestination("repository");
    setDeliverablePath("reports/employee-summary.md");
    setWithComputer(false);
    setParentHandoffId("");
    setRecipientActorId("");
    setPersonalExecutionMode(false);
    setShowTeamModels(false);
    setShowSharedComputer(false);
    setShowBootstrapVerification(false);
    setPersonalGrant(null);
    personalGrantIntent.current = "";
    setHandoffRequestId("");
    setMemoryTitle("");
    setMemoryContent("");
    setSelectedMemoryIds([]);
    setSelectedMessageIds([]);
    setInviteUserId("");
    setSelectedSlackSource("");
    setAddAgentRefused(false);
  }, [showMessageDrafts]);

  const isCurrentRoomRead = useCallback(
    (epoch: number, roomId: string) =>
      roomReadEpoch.current === epoch &&
      activeRoomRef.current === roomId &&
      !revokedRooms.current.has(roomId),
    [],
  );

  const loseRoomAccess = useCallback(
    (roomId: string) => {
      // No room is selected (a list or workspace read was refused): there is nothing to clear.
      if (!roomId || activeRoomRef.current !== roomId) return;
      roomReadEpoch.current++;
      revokedRooms.current.add(roomId);
      roomPatches.current.delete(roomId);
      messagePatches.current.delete(roomId);
      forgetAnswers(`${memoryKey}:${roomId}`);
      forgetAnswers(listKeyOf(memoryKey));
      setPendingMessages((current) => current.filter((message) => message.roomId !== roomId));
      setOlderHistory(null);
      activeRoomRef.current = "";
      clearRoomDrafts();
      setMessageSource(null);
      setDetail(null);
      setDetailFailureRoomId(null);
      setActiveRoomId("");
      setRooms((current) => current.filter((room) => room.roomId !== roomId));
      setRetryableError(false);
      if (openedRooms.current.has(roomId)) {
        setError("Access to this room ended. Its contents are no longer available in this session.");
        return;
      }
      setError("");
      setStaleRoomNotice("That group chat isn't available to you.");
    },
    [clearRoomDrafts, memoryKey],
  );

  const realtime = useCollaborationRoomRealtime({
    roomId: activeRoomId,
    workspaceId,
    enabled: Boolean(activeRoomId),
    typingText: message,
    onAccessLost: loseRoomAccess,
    onRefresh: (roomId) => {
      if (activeRoomRef.current !== roomId || revokedRooms.current.has(roomId)) return;
      const epoch = ++roomReadEpoch.current;
      const startedAt = patchClock.current;
      setDetailFailureRoomId(null);
      void api<RoomDetail>(`/api/collaboration/rooms/${encodeURIComponent(roomId)}`)
        .then((loaded) => {
          if (!isCurrentRoomRead(epoch, roomId)) return;
          showRoomDetail(mergeRoomDetail(loaded, startedAt));
          setDetailFailureRoomId(null);
        })
        .catch((cause) => {
          if (!isCurrentRoomRead(epoch, roomId)) return;
          if (isMembershipLost(cause)) loseRoomAccess(roomId);
          else {
            setDetailFailureRoomId(roomId);
            setError(cause instanceof Error ? cause.message : String(cause));
            setRetryableError(true);
          }
        });
    },
  });

  const { presenceScope, memberLastSeen } = useMemberLastSeen({ workspaceId, activeRoomId, realtime });

  useLayoutEffect(() => {
    clearRoomDrafts();
  }, [activeRoomId, clearRoomDrafts]);

  useEffect(() => {
    const available = new Set(
      (detail?.memory ?? []).filter((note) => note.revokedAt === null).map((note) => note.id),
    );
    if (selectedMemoryIds.some((id) => !available.has(id))) {
      setSelectedMemoryIds((current) => current.filter((id) => available.has(id)));
      setHandoffRequestId("");
      setError(
        "A selected shared note is no longer available. Review the shared context before requesting work.",
      );
    }
  }, [detail?.memory, selectedMemoryIds]);

  const refresh = useCallback(
    async (roomId = activeRoomRef.current) => {
      const epoch = ++roomReadEpoch.current;
      const listEpoch = ++roomListEpoch.current;
      const startedAt = patchClock.current;
      const previousRoomId = activeRoomRef.current;
      let selected = previousRoomId;
      try {
        if (roomListTab === "saved") {
          const saved = await api<{ saved: SavedMessageRef[] }>("/api/collaboration/saved");
          if (!isCurrentRoomRead(epoch, previousRoomId)) return;
          setSavedItems(saved.saved ?? []);
          return;
        }
        const loadedRooms = await loadRoomsForTab<{ rooms: Room[] }>(api, roomListTab);
        if (roomListEpoch.current !== listEpoch) return;
        const availableRooms = loadedRooms.filter((room) => !revokedRooms.current.has(room.roomId));
        const activeRooms = availableRooms.filter((room) => !room.archivedAt);
        if (roomListTab === "room") keepAnswer(listKeyOf(memoryKey), availableRooms);
        setRooms((current) => reuseSame(current, mergeRoomList(availableRooms, current, startedAt)));
        setTabUnread((current) => ({
          ...current,
          [roomListTab]: activeRooms.reduce((sum, room) => sum + (room.unreadCount ?? 0), 0),
        }));
        if (!isCurrentRoomRead(epoch, previousRoomId)) return;
        selected = roomId || (revokedRooms.current.size ? "" : activeRooms[0]?.roomId) || "";
        if (revokedRooms.current.has(selected)) return;
        activeRoomRef.current = selected;
        setActiveRoomId(selected);
        if (selected !== previousRoomId || !selected) setDetail(keptRoom(selected));
        if (!selected) {
          setDetailFailureRoomId(null);
          return;
        }
        setDetailFailureRoomId(null);
        const loaded = await api<RoomDetail>(
          `/api/collaboration/rooms/${encodeURIComponent(selected)}`,
        );
        if (!isCurrentRoomRead(epoch, selected)) return;
        showRoomDetail(mergeRoomDetail(loaded, startedAt));
        setDetailFailureRoomId(null);
        setError("");
        setRetryableError(false);
      } catch (cause) {
        if (!isCurrentRoomRead(epoch, selected)) return;
        if (isMembershipLost(cause)) loseRoomAccess(selected);
        else {
          if (selected) setDetailFailureRoomId(selected);
          setError(cause instanceof Error ? cause.message : String(cause));
          setRetryableError(true);
        }
      }
    },
    [api, isCurrentRoomRead, loseRoomAccess, roomListTab, mergeRoomList, mergeRoomDetail, showRoomDetail, memoryKey, keptRoom],
  );

  const [pageVisible, setPageVisible] = useState(() => typeof document === "undefined" || document.visibilityState !== "hidden");
  useEffect(() => {
    const update = () => setPageVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  const readableRoomId = useRef("");
  // On a narrow screen the conversation list covers the chat, so nobody reads the open room then.
  const chatOnScreen = pageVisible && !showRooms;
  readableRoomId.current = chatOnScreen && openedRoomId === activeRoomId ? openedRoomId ?? "" : "";
  const unreadRead = useRef({ running: false, again: false, stopped: false });
  useEffect(() => {
    const read = unreadRead.current;
    read.stopped = false;
    return () => { read.stopped = true; };
  }, []);
  /** Reads unread counts for every tab, and marks the room on screen as read up to the last message shown. */
  const refreshUnread = useCallback(async () => {
    const read = unreadRead.current;
    read.again = true;
    if (read.running) return;
    read.running = true;
    while (read.again && !read.stopped) {
      read.again = false;
      const totals: Partial<Record<CollabRoomKind, number>> = {};
      const counts = new Map<string, Pick<Room, "unreadCount" | "lastMessageSeq">>();
      for (const kind of ["channel", "dm", "room"] as const) {
        if (read.stopped) break;
        try {
          const all = await loadRoomsForTab<{ rooms: Room[] }>(api, kind);
          if (kind === "channel" && !read.stopped) setHasChannels(all.length > 0);
          const listed = all.filter((room) => !room.archivedAt);
          for (const room of listed) {
            const { lastMessageSeq } = room;
            let unreadCount = room.unreadCount ?? 0;
            const entering = enteringRoom.current === room.roomId && readableRoomId.current === room.roomId;
            if (entering) {
              // Only what waited before the reader arrived is new to them; what lands while they watch is not.
              enteringRoom.current = "";
              const last = shownDetail.current?.room.roomId === room.roomId ? shownDetail.current.messages.at(-1) : undefined;
              if (unreadCount && last) setUnreadMark({ anchorId: last.messageId, count: unreadCount });
            }
            // Mark only what is on screen: the list can be ahead of a room that did not reload.
            const shownSeq = readableRoomId.current === room.roomId ? Math.min(lastMessageSeq ?? 0, shownDetail.current?.lastMessageSeq ?? 0) : 0;
            if (unreadCount && shownSeq) {
              await api("/api/collaboration/read-cursors", request("PUT", { roomId: room.roomId, lastReadSeq: shownSeq }))
                .then(() => { unreadCount = Math.min(unreadCount, (lastMessageSeq ?? 0) - shownSeq); }, () => {});
            }
            counts.set(room.roomId, { unreadCount, lastMessageSeq });
            totals[kind] = (totals[kind] ?? 0) + unreadCount;
          }
          totals[kind] ??= 0;
        } catch {
          // Unread totals are ancillary: a failed read keeps the last count.
        }
      }
      if (read.stopped) break;
      setTabUnread((current) => ({ ...current, ...totals }));
      setRooms((current) => current.map((room) => {
        const latest = counts.get(room.roomId);
        return latest && (latest.unreadCount !== (room.unreadCount ?? 0) || latest.lastMessageSeq !== room.lastMessageSeq) ? { ...room, ...latest } : room;
      }));
    }
    read.running = false;
  }, [api]);

  const refreshUnreadLive = useLiveRead(() => void refreshUnread());
  const refreshOlderRef = useRef<() => Promise<void>>(async () => {});
  const refreshOlderLive = useLiveRead(() => void refreshOlderRef.current());
  const workspaceLive = useWorkspaceEvents({
    workspaceId: workspaceId ?? null,
    enabled: Boolean(workspaceId),
    onReconnect: () => { roomPatches.current.clear(); messagePatches.current.clear(); void refresh(); refreshOlderLive(); },
    onEvent: (event) => {
      if (event.kind === "room.updated") {
        const room = event.payload?.room as Room | undefined;
        if (!room || room.roomId !== event.entityId || typeof room.title !== "string" ||
          !["private", "shared"].includes(room.visibility) || revokedRooms.current.has(room.roomId)) return;
        roomPatches.current.set(room.roomId, { room, at: ++patchClock.current });
        if ((room.kind ?? "room") === roomListTab) {
          setRooms((current) => [...current.filter((item) => item.roomId !== room.roomId), { ...current.find((item) => item.roomId === room.roomId), ...room }]);
        }
      } else if (event.kind === "message.created") {
        refreshUnreadLive();
        if (event.entityId !== activeRoomRef.current) return;
        const message = event.payload?.message as Message | undefined;
        if (!message || typeof message.messageId !== "string" || typeof message.body !== "string" ||
          message.senderKind !== "human" || typeof message.createdAt !== "number") return;
        patchMessage(event.entityId, message);
      } else if (event.kind === "collaboration.change" || event.kind === "room.message") {
        void refresh();
        // The event names the room, not the message, and an answer can replace a sign on an earlier page.
        if (event.entityId === activeRoomRef.current) refreshOlderLive();
        if (event.kind === "room.message") refreshUnreadLive();
      }
    },
  });

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const epoch = ++roomReadEpoch.current;
      const listEpoch = ++roomListEpoch.current;
      const startedAt = patchClock.current;
      const signal = AbortSignal.timeout(POLL_REQUEST_TIMEOUT_MS);
      const read = async <T,>(path: string) => {
        const body = await api<T>(path, { signal });
        // A time limit that ends the body gives an empty answer, which must not empty the page.
        signal.throwIfAborted();
        return body;
      };
      const readRoom = (roomId: string) => read<RoomDetail>(`/api/collaboration/rooms/${encodeURIComponent(roomId)}`);
      // Read the live selection, like refresh does: a poll that started before
      // activeRoomId was set must not clear the room this surface is showing.
      let selected = activeRoomRef.current;
      try {
        if (roomListTab === "saved") {
          const saved = await read<{ saved: SavedMessageRef[] }>("/api/collaboration/saved");
          if (!cancelled) setSavedItems(saved.saved ?? []);
          return;
        }
        // A room that is not on screen yet does not wait for the list, and a refusal takes its last contents away at once.
        // Another error is handled after the list, where the room is used.
        const shown = shownDetail.current;
        const early = selected && (shown?.room.roomId !== selected || shown.fromLastVisit) ? { roomId: selected, read: readRoom(selected) } : null;
        early?.read.then((loaded) => {
          if (cancelled || !isCurrentRoomRead(epoch, early.roomId)) return;
          showRoomDetail(mergeRoomDetail(loaded, startedAt));
        }, (cause) => {
          if (!cancelled && isCurrentRoomRead(epoch, early.roomId) && isMembershipLost(cause)) loseRoomAccess(early.roomId);
        }).catch(() => {});
        const loadedRooms = await loadRoomsForTab<{ rooms: Room[] }>(read, roomListTab);
        if (cancelled || roomListEpoch.current !== listEpoch) return;
        const availableRooms = loadedRooms.filter((room) => !revokedRooms.current.has(room.roomId));
        const activeRooms = availableRooms.filter((room) => !room.archivedAt);
        if (roomListTab === "room") keepAnswer(listKeyOf(memoryKey), availableRooms);
        setRooms((current) => reuseSame(current, mergeRoomList(availableRooms, current, startedAt)));
        setTabUnread((current) => ({
          ...current,
          [roomListTab]: activeRooms.reduce((sum, room) => sum + (room.unreadCount ?? 0), 0),
        }));
        if (!isCurrentRoomRead(epoch, activeRoomRef.current)) return;
        selected = activeRoomRef.current || (revokedRooms.current.size ? "" : activeRooms[0]?.roomId) || "";
        if (revokedRooms.current.has(selected)) return;
        activeRoomRef.current = selected;
        setActiveRoomId(selected);
        if (selected) {
            setDetailFailureRoomId(null);
          const loaded = await (early?.roomId === selected ? early.read : readRoom(selected));
          if (cancelled || !isCurrentRoomRead(epoch, selected)) return;
          showRoomDetail(mergeRoomDetail(loaded, startedAt));
          setDetailFailureRoomId(null);
          setError("");
          setRetryableError(false);
        } else if (!cancelled && isCurrentRoomRead(epoch, "")) {
          setDetail(null);
          setDetailFailureRoomId(null);
        }
      } catch (cause) {
        if (cancelled || !isCurrentRoomRead(epoch, selected)) return;
        if (isMembershipLost(cause)) {
          loseRoomAccess(selected);
        } else if (!cancelled) {
          if (selected) setDetailFailureRoomId(selected);
          setError(readErrorText(cause, "Could not reach Shiba. Check your connection and try again."));
          setRetryableError(true);
        }
      }
    };
    // Also in a hidden tab: the server saves an employee's finished result in the room when a member reads that room.
    const poll = workspaceLive ? undefined : createCompletionDrivenPoll({ intervalMs: 5_000, load });
    if (poll) poll.refresh();
    else void load();
    return () => {
      cancelled = true;
      roomReadEpoch.current++;
      poll?.stop();
    };
  }, [activeRoomId, api, isCurrentRoomRead, loseRoomAccess, roomListTab, workspaceId, workspaceLive, mergeRoomList, mergeRoomDetail, showRoomDetail, memoryKey]);

  const { presence, roomOwner } = useRoomPresence(api, activeRoomId);

  useEffect(() => { void refreshUnread(); }, [refreshUnread]);
  // Opening a room, returning to the page, or a poll can put unread messages on screen
  // without a live event. A room from another tab has no row here, so it asks once.
  const openRoom = rooms.find((room) => room.roomId === openedRoomId);
  const openRoomUnread = openedRoomId && chatOnScreen
    ? openRoom && !openRoom.unreadCount ? "" : `${openedRoomId}:${openRoom?.lastMessageSeq ?? 0}:${detail?.lastMessageSeq ?? 0}`
    : "";
  const openRoomIsUnread = useRef(false);
  openRoomIsUnread.current = Boolean(openRoomUnread);
  useEffect(() => { enteringRoom.current = openedRoomId && chatOnScreen && openRoomIsUnread.current ? openedRoomId : ""; }, [openedRoomId, chatOnScreen]);
  useEffect(() => { if (openRoomUnread) void refreshUnread(); }, [refreshUnread, openRoomUnread]);

  const { profiles, computers } = useWorkspaceDirectory(api, canStartRuns);

  useEffect(() => {
    if (!workspaceId) return;
    let cancelled = false;
    void api<{ workspace: TeamWorkspaceDetail }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}`,
    )
      .then((result) => {
        if (!cancelled) {
          setWorkspaceRoster(result.workspace.members);
          setWorkspaceRosterUnavailable(false);
        }
      })
      .catch((cause) => {
        if (cancelled) return;
        setWorkspaceRoster(null);
        setWorkspaceRosterUnavailable(true);
        if (isMembershipLost(cause)) loseRoomAccess(activeRoomRef.current);
      });
    return () => {
      cancelled = true;
    };
  }, [api, workspaceId, loseRoomAccess]);

  useEffect(() => {
    if (
      !initialRoomId ||
      initialRoomId === activeRoomRef.current ||
      revokedRooms.current.has(initialRoomId)
    )
      return;
    roomReadEpoch.current++;
    activeRoomRef.current = initialRoomId;
    clearRoomDrafts();
    setMessageSource(null);
    setDetail(keptRoom(initialRoomId));
    setActiveRoomId(initialRoomId);
  }, [initialRoomId, clearRoomDrafts, keptRoom]);

  const onRoomChangeRef = useRef(onRoomChange);
  useEffect(() => { onRoomChangeRef.current = onRoomChange; }, [onRoomChange]);
  useEffect(() => {
    if (activeRoomId && activeRoomRef.current === activeRoomId && detail?.room.roomId === activeRoomId) onRoomChangeRef.current?.(activeRoomId);
  }, [activeRoomId, detail?.room.roomId]);

  useEffect(() => {
    if (initialEmployeeId) setSelectedProfileId(initialEmployeeId);
  }, [initialEmployeeId]);

  useEffect(() => {
    if (!initialRoomId || !initialHandoffId) {
      consumedHandoffIntent.current = null;
      return;
    }
    const intent = JSON.stringify([initialRoomId, initialHandoffId]);
    if (consumedHandoffIntent.current === intent || activeRoomId !== initialRoomId ||
      activeRoomRef.current !== initialRoomId || revokedRooms.current.has(initialRoomId) ||
      detail?.room.roomId !== initialRoomId || !detail.handoffs.some((handoff) => handoff.handoffId === initialHandoffId)) return;
    if (detailTab !== "work" || !detailsOpen) {
      setDetailTab("work");
      setDetailsOpen(true);
      return;
    }
    const target = document.getElementById(handoffElementId(workspaceId, initialRoomId, initialHandoffId));
    if (!target) return;
    consumedHandoffIntent.current = intent;
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: "nearest" });
  }, [initialRoomId, initialHandoffId, activeRoomId, detail, detailTab, detailsOpen, workspaceId]);

  const roomHistory = detail && olderHistory?.roomId === detail.room.roomId ? olderHistory : null;
  const conversation = useMemo(
    () => detail ? (roomHistory ? foldRoomHistory(roomHistory.messages, detail.messages) : detail.messages) : [],
    [detail, roomHistory],
  );
  const olderCursor = roomHistory ? roomHistory.cursor : detail?.olderCursor ?? null;
  useEffect(() => {
    setOlderHistory(null);
    setOlderLoad("idle");
    messageListScrollTop.current = 0;
    followLatest.current = true;
    setAwayFrom(null);
    setUnreadMark(null);
    setShowRooms(false);
  }, [activeRoomId]);
  useEffect(() => {
    if (!detail) return;
    setOlderHistory((current) => current?.roomId === detail.room.roomId
      ? { ...current, messages: foldRoomHistory(current.messages, detail.messages) }
      : current);
  }, [detail]);
  useLayoutEffect(() => {
    const list = messageListRef.current;
    if (!list || !detail || positionedRoomId.current === detail.room.roomId) return;
    positionedRoomId.current = detail.room.roomId;
    if (messageSource?.roomId === detail.room.roomId) {
      followLatest.current = false;
      return;
    }
    list.scrollTop = list.scrollHeight;
    messageListScrollTop.current = list.scrollTop;
  }, [detail, messageSource]);
  const timeline = useMemo(
    () => [...conversation, ...pendingMessages.filter((item) => item.roomId === activeRoomId && !conversation.some((saved) => saved.messageId === item.messageId))],
    [conversation, pendingMessages, activeRoomId],
  );
  const lastMessageId = timeline.at(-1)?.messageId ?? "";
  /** Notes whether the list shows its end, so the next message knows to follow or to wait. */
  const noteScroll = (list: HTMLElement) => {
    messageListScrollTop.current = list.scrollTop;
    followLatest.current = list.scrollHeight - list.scrollTop - list.clientHeight <= LATEST_SCROLL_EDGE;
    setAwayFrom((current) => followLatest.current ? null : current ?? lastMessageId);
  };
  const scrollToLatest = useCallback(() => {
    const list = messageListRef.current;
    if (!list) return;
    list.scrollTop = list.scrollHeight;
    messageListScrollTop.current = list.scrollTop;
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: any change to the timeline can move its end.
  useLayoutEffect(() => {
    if (followLatest.current && olderScrollAnchor.current === null) scrollToLatest();
  }, [timeline, scrollToLatest]);
  // The composer, the thread and a phone keyboard shrink the list without a scroll event.
  const listShown = Boolean(detail);
  useEffect(() => {
    const list = messageListRef.current;
    if (!listShown || !list || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => { if (followLatest.current) scrollToLatest(); });
    observer.observe(list);
    return () => observer.disconnect();
  }, [listShown, scrollToLatest]);
  const currentUserId = detail?.currentUserId ?? "";
  const isOwnMessage = useCallback(
    (item: Pick<Message, "senderKind" | "senderUserId" | "sourceSlackUserId">) => item.senderKind === "human" && item.senderUserId === currentUserId && !item.sourceSlackUserId,
    [currentUserId],
  );
  const unseen = useMemo(() => {
    if (awayFrom === null) return [];
    const seen = conversation.findIndex((item) => item.messageId === awayFrom);
    return seen < 0 && awayFrom ? [] : conversation.slice(seen + 1).filter((item) => !isOwnMessage(item));
  }, [awayFrom, conversation, isOwnMessage]);
  const firstUnseenId = unseen[0]?.messageId;
  useEffect(() => { if (firstUnseenId) setUnreadMark({ anchorId: firstUnseenId, count: 1 }); }, [firstUnseenId]);
  const newFromId = useMemo(() => firstUnreadId(conversation, unreadMark, isOwnMessage), [conversation, unreadMark, isOwnMessage]);
  const replyCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of conversation) if (item.threadRootId) counts.set(item.threadRootId, (counts.get(item.threadRootId) ?? 0) + 1);
    return counts;
  }, [conversation]);
  useLayoutEffect(() => {
    const list = messageListRef.current;
    if (!list || olderScrollAnchor.current === null) return;
    list.scrollTop = list.scrollHeight - olderScrollAnchor.current;
    messageListScrollTop.current = list.scrollTop;
    olderScrollAnchor.current = null;
  }, [olderHistory]);
  const loadOlderMessages = async () => {
    if (!detail || !olderCursor || olderLoading.current) return;
    const roomId = detail.room.roomId;
    const latest = detail.messages;
    olderLoading.current = true;
    setOlderLoad("loading");
    try {
      const page = await api<{ messages: Message[]; olderCursor: string | null }>(
        `/api/collaboration/rooms/${encodeURIComponent(roomId)}/messages?before=${encodeURIComponent(olderCursor)}&limit=${OLDER_MESSAGES_PAGE}`,
      );
      if (activeRoomRef.current !== roomId) return;
      const list = messageListRef.current;
      if (list) olderScrollAnchor.current = list.scrollHeight - list.scrollTop;
      setOlderHistory((current) => ({
        roomId,
        cursor: page.olderCursor,
        messages: foldRoomHistory([...page.messages, ...(current?.roomId === roomId ? current.messages : [])], latest),
      }));
      setOlderLoad("idle");
    } catch (cause) {
      if (activeRoomRef.current !== roomId) return;
      if (isMembershipLost(cause)) loseRoomAccess(roomId);
      else setOlderLoad("failed");
    } finally {
      olderLoading.current = false;
    }
  };
  const olderReload = useRef(0);
  /** Reads the loaded earlier pages again, so an edit, a deletion or an answer there shows too. */
  refreshOlderRef.current = async () => {
    const roomId = activeRoomRef.current;
    const oldest = olderHistory?.roomId === roomId ? olderHistory.messages[0] : undefined;
    let cursor = shownDetail.current?.room.roomId === roomId ? shownDetail.current.olderCursor : null;
    if (!oldest || !cursor) return;
    const reload = ++olderReload.current;
    let fresh: Message[] = [];
    try {
      for (let page = 0; cursor && page < OLDER_MESSAGES_RELOAD_PAGES; page++) {
        const loaded: { messages: Message[]; olderCursor: string | null } = await api(
          `/api/collaboration/rooms/${encodeURIComponent(roomId)}/messages?before=${encodeURIComponent(cursor)}&limit=${OLDER_MESSAGES_RELOAD_PAGE}`,
        );
        fresh = [...loaded.messages, ...fresh];
        cursor = loaded.messages[0] && compareRoomOrder(loaded.messages[0], oldest) > 0 ? loaded.olderCursor : null;
      }
    } catch {
      // The pages on screen stay. The next change, or a refused room read, settles it.
      return;
    }
    if (activeRoomRef.current !== roomId || olderReload.current !== reload) return;
    // Pages above the first loaded message wait until the reader asks for them.
    const known = fresh.filter((item) => compareRoomOrder(item, oldest) >= 0);
    if (known.length > 0) setOlderHistory((current) => current?.roomId === roomId
      ? { ...current, messages: replaceRoomHistory(current.messages, known) } : current);
  };
  const patchOlderMessage = (messageId: string, patch: Partial<Message>) =>
    setOlderHistory((current) => current && current.roomId === activeRoomId
      ? { ...current, messages: current.messages.map((item) => item.messageId === messageId ? { ...item, ...patch } : item) }
      : current);

  const linkedMessage = messageSource && detail?.room.roomId === messageSource.roomId
    ? conversation.find((item) => item.messageId === messageSource.messageId)
    : undefined;
  useEffect(() => {
    if (!messageSource || !linkedMessage || activeRoomId !== messageSource.roomId ||
      activeRoomRef.current !== messageSource.roomId || revokedRooms.current.has(messageSource.roomId)) return;
    const threadRootId = linkedMessage.threadRootId ?? "";
    if (openThreadId !== threadRootId) {
      setOpenThreadId(threadRootId);
      return;
    }
    const target = document.getElementById(messageElementId(workspaceId, messageSource.roomId, linkedMessage.messageId, Boolean(threadRootId)));
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: "nearest" });
    const list = messageListRef.current;
    if (list) noteScroll(list);
    setMessageSource(null);
  }, [messageSource, linkedMessage, activeRoomId, openThreadId, workspaceId]);

  const members = useMemo(() => detail?.members ?? [], [detail]);
  const builtMentions = useMemo(() => mentionDirectory(members), [members]);
  // Every room read makes new member rows. The same names keep the same object, so messages do not draw again.
  const stableMentions = useRef(builtMentions);
  if (stableMentions.current.key !== builtMentions.key) stableMentions.current = builtMentions;
  const mentions = stableMentions.current;
  useLayoutEffect(() => {
    const before = mentionsRef.current;
    mentionsRef.current = mentions;
    if (before.key === mentions.key) return;
    // A name changed, or two people now share one: unsent text keeps naming the same members.
    const rename = (text: string) => decodeMentions(encodeMentions(text, before), mentions);
    if (messageDraftsRef.current.size > 0) showMessageDrafts(new Map([...messageDraftsRef.current].map(([id, text]) => [id, rename(text)])));
    setEditDraft(rename);
  }, [mentions, showMessageDrafts]);
  const personName = (label: string) => {
    const userId = label.replace(/^(human|agent):/, "");
    return mentionTarget(mentions, `@user:${userId}`)?.label ?? (userId.split("@")[0] || label);
  };
  const personLabel = (userId: string) => memberLabel(members.find((member) => member.actorKind === "human" && member.userId === userId), userId);
  const employeeProfile = (actorId: string) => profiles.find((profile) => `agent:${profile.id}` === actorId);
  // Fallback while server agent presence is flagged off: derive the working
  // indicator from active handoffs exactly as before SHIBA_AGENT_PRESENCE_V2.
  // Once the server emits agent viewers, typingSummary ignores this list.
  const legacyWorking = (detail?.handoffs ?? []).filter((handoff) => handoff.status === "active" && handoff.execution?.runStatus === "running")
    .map((handoff) => members.find((member) => member.actorId === handoff.recipientActorId)?.displayName ?? "Employee");
  const typingAddresses = [...new Set(realtime.viewers.filter((viewer) => viewer.actorKind === "human" && viewer.typing && viewer.label !== detail?.currentUserId).map((viewer) => viewer.label))].join(", ");
  const typing = typingSummary(realtime.viewers, realtime.viewerId, [...new Set(legacyWorking)], personName);
  // When the server emits no agent viewers (SHIBA_AGENT_PRESENCE_V2 off),
  // the pre-existing /presence agent chips render unchanged; once the flag
  // is on, realtime viewers replace them.
  const serverAgentPresence = realtime.viewers.some((viewer) => viewer.actorKind === "agent");
  const presenceChips = presenceChipsFor(presence, realtime.viewers);
  const stackViewers: CollaborationRoomViewer[] = serverAgentPresence ? realtime.viewers : [
    ...realtime.viewers,
    ...presence.filter((item) => item.actorId.startsWith("agent:")).map((item) => ({
      viewerId: item.actorId, label: item.label, typing: false, cursor: null, lastSeenAt: 0, actorKind: "agent" as const,
      status: item.state === "working" || item.state === "waiting-on-approval" ? item.state : "idle" as const,
    })),
  ];
  const onlineCount = new Set(realtime.viewers.filter((viewer) => viewer.actorKind === "human" && viewer.status === "online").map((viewer) => viewer.label)).size;
  const effectiveActorId =
    members.find(
      (member) => member.userId === detail?.currentUserId && member.actorKind === "human",
    )?.actorId || "";
  const reviewableSlackDraft = Boolean(incomingTaskDraft && (incomingTaskDraft.source !== "team-onboarding" || (Number.isSafeInteger(incomingTaskDraft.expiresAt) && Number(incomingTaskDraft.expiresAt) > Date.now())) && detail && workspaceId && incomingTaskDraft.workspaceId === workspaceId &&
    incomingTaskDraft.actorId === detail.currentUserId && activeRoomId && detail.room.roomId === activeRoomId &&
    activeRoomRef.current === activeRoomId && !revokedRooms.current.has(activeRoomId) &&
    members.some((member) => member.actorKind === "human" && member.userId === detail.currentUserId && member.status === "active"));
  const validSlackDraft = Boolean(incomingTaskDraft?.id && incomingTaskDraft.text.trim() && incomingTaskDraft.text.length <= 4000 && (incomingTaskDraft.source !== "team-onboarding" || (incomingTaskDraft.draftTaskId && Number.isSafeInteger(incomingTaskDraft.draftTaskVersion) && Number(incomingTaskDraft.draftTaskVersion) > 0 && Number.isSafeInteger(incomingTaskDraft.progressRevision) && Number(incomingTaskDraft.progressRevision) >= 0)));
  useEffect(() => {
    if (incomingTaskDraft?.source !== "team-onboarding" || !reviewableSlackDraft || !validSlackDraft || !detail || Number(incomingTaskDraft.expiresAt) <= Date.now()) return;
    const key = JSON.stringify([incomingTaskDraft.id, activeRoomId, detail.currentUserId]);
    if (surfacedTeamDrafts.current.has(key)) return;
    surfacedTeamDrafts.current.add(key);
    setDetailTab("work");
    setDetailsOpen(true);
  }, [incomingTaskDraft?.id, incomingTaskDraft?.source, activeRoomId, detail, reviewableSlackDraft, validSlackDraft]);
  const draftProvenance = JSON.stringify([incomingTaskDraft?.source, incomingTaskDraft?.draftTaskId, incomingTaskDraft?.draftTaskVersion, incomingTaskDraft?.progressRevision, incomingTaskDraft?.expiresAt]);
  const replaceReviewed = Boolean(incomingTaskDraft && draftReplacement && draftReplacement.id === incomingTaskDraft.id && draftReplacement.provenance === draftProvenance &&
    draftReplacement.roomId === activeRoomId && draftReplacement.previousTask === task && draftReplacement.text === incomingTaskDraft.text);
  const useSlackDraft = () => {
    if (!incomingTaskDraft || !reviewableSlackDraft || !validSlackDraft || (incomingTaskDraft.source === "team-onboarding" && Number(incomingTaskDraft.expiresAt) <= Date.now()) || (task && !replaceReviewed)) return;
    setTask(incomingTaskDraft.text);
    setSelectedMessageIds([]);
    setSelectedMemoryIds([]);
    setHandoffRequestId("");
    setDraftReplacement(null);
    onTaskDraftConsumed?.(incomingTaskDraft.id);
  };
  /** Without a run of their own, a person can only assign a task to another person. */
  const canAskEmployee = canStartRuns || personalExecutionMode;
  const recipient = members.find((member) => member.actorId === recipientActorId);
  /** In a team, work for a person is a saved task in Work. Only work for an AI employee is a handoff with an approval. */
  const assignsPerson = Boolean(workspaceId) && (recipient ? recipient.actorKind === "human" : !canAskEmployee);
  const asksEmployee = canAskEmployee && !assignsPerson;
  const recipients = members.filter((member) => member.actorId !== effectiveActorId && (canAskEmployee || member.actorKind === "human"));
  // Mirrors the request body sent below: grantedCapabilities is never set, so the
  // backend applies this default — a parent can only be continued when its own
  // grants cover it and both its lineage and shared root budget allow another handoff.
  const requestedCapabilities = ["room.read", "message.send", "handoff.create", "task.cancel"];
  const parentHandoffs = (detail?.handoffs ?? []).filter(
    (handoff) =>
      handoff.status === "active" &&
      handoff.remainingBudget > 0 &&
      handoff.currentRootBudget > 0 &&
      handoff.depth < MAX_HANDOFF_DEPTH &&
      requestedCapabilities.every((capability) =>
        (handoff.grantedCapabilities ?? []).includes(capability),
      ) &&
      (handoff.recipientActorId === effectiveActorId ||
        handoff.senderUserId === detail?.currentUserId),
  );
  const parentUnavailable = !!parentHandoffId && !parentHandoffs.some((handoff) => handoff.handoffId === parentHandoffId);
  const ownsRoom = members.some(
    (member) => member.role === "owner" && member.userId === detail?.currentUserId,
  );
  const canManageMembers = detail?.canManageMembers ?? ownsRoom;
  const workTabOpen = detailsOpen && detailTab === "work";
  const { canUseTextSessions, canUseSharedComputer } = useInvitedTools({ canStartRuns, workspaceId, workTabOpen, activeRoomId, currentUserId });
  /** The whole team, so that two people with one name also show their address. */
  const roster = useMemo(() => mentionDirectory((workspaceRoster ?? []).map(({ userId, displayName }) => ({ actorId: `human:${userId}`, actorKind: "human", displayName: displayName ?? "", userId }))), [workspaceRoster]);
  const peerName = (userId: string) => mentionTarget(roster, `@user:${userId}`)?.label ?? personName(userId);
  const peerUserId = detail ? directMessagePeer(detail.room, currentUserId, members) : undefined;
  const roomName = peerUserId ? peerName(peerUserId) : detail?.room.title ?? "";
  const listedRooms = rooms.map((room) => {
    const peer = directMessagePeer(room, viewerUserId ?? currentUserId);
    return peer ? { ...room, title: peerName(peer) } : room;
  });

  const addableProfiles = profiles.filter((profile) => profile.access === undefined || profile.access === "chat" || profile.access === "manage");

  const mutate = async (operation: () => Promise<unknown>, onFailure?: (cause: unknown) => boolean | string | null) => {
    const operationRoomId = activeRoomId;
    setBusy(true);
    setError("");
    try {
      await operation();
      if (activeRoomRef.current === operationRoomId) await refresh(operationRoomId);
    } catch (cause) {
      if (activeRoomRef.current !== operationRoomId) return;
      const refused = onFailure?.(cause) ?? false;
      // A returned message is shown as-is; `true` means the handler already reported it.
      if (typeof refused === "string") {
        setError(refused);
        setRetryableError(false);
      } else if (refused) {
        return;
      } else {
        const deniedAction = isMembershipLost(cause);
        // A refused action is not lost access: roles change and targets go away while the
        // room is open. Only a refused room read, which refresh makes, closes the room.
        if (deniedAction) await refresh(operationRoomId);
        if (activeRoomRef.current !== operationRoomId) return;
        setError(cause instanceof Error ? cause.message : String(cause));
        setRetryableError(!deniedAction);
      }
    } finally {
      setBusy(false);
    }
  };

  const createRoom = (event: FormEvent) => {
    event.preventDefault();
    if (!roomTitle.trim() || busy) return;
    const pending: Room = { roomId: `pending_${crypto.randomUUID()}`, title: roomTitle.trim(), visibility: roomVisibility, kind: "room" };
    setBusy(true);
    setError("");
    void optimisticMutation({
      apply: () => { setRooms((current) => [...current, pending]); setRoomTitle(""); },
      commit: () => api<{ room: Room }>("/api/collaboration/rooms", request("POST", {
        title: pending.title, visibility: pending.visibility,
      })),
      reconcile: (result) => {
        setRooms((current) => [...current.filter((room) => room.roomId !== pending.roomId && room.roomId !== result.room.roomId), result.room]);
        void refresh(result.room.roomId);
      },
      rollback: () => {
        setRooms((current) => current.filter((room) => room.roomId !== pending.roomId));
        setRoomTitle((current) => current || pending.title);
      },
      onError: (cause) => {
        const text = cause instanceof Error ? cause.message : String(cause);
        setError(text); toast.error(text);
      },
    }).finally(() => setBusy(false));
  };


  const changeRoomArchive = useCallback((room: Room, archived: boolean) => {
    if (room.roomId.startsWith("pending_") || busy) return;
    const previous = room.archivedAt ?? null;
    const optimistic = archived ? Date.now() : null;
    setBusy(true);
    setError("");
    setRooms((current) => current.map((item) => item.roomId === room.roomId ? { ...item, archivedAt: optimistic } : item));
    void api<{ archivedAt: number | null }>(
      `/api/collaboration/rooms/${encodeURIComponent(room.roomId)}/archive`,
      request(archived ? "POST" : "DELETE"),
    ).then((result) => {
      setRooms((current) => current.map((item) => item.roomId === room.roomId ? { ...item, archivedAt: result.archivedAt } : item));
    }).catch((cause) => {
      setRooms((current) => current.map((item) => item.roomId === room.roomId ? { ...item, archivedAt: previous } : item));
      const text = cause instanceof Error ? cause.message : String(cause);
      setError(text);
      toast.error(text);
    }).finally(() => setBusy(false));
  }, [api, busy]);

  const startDirectMessage = async (userId: string) => {
    const sourceRoomId = activeRoomRef.current;
    setBusy(true);
    setError("");
    try {
      const result = await api<{ dm: Room }>("/api/collaboration/dms", request("POST", { userId }));
      if (activeRoomRef.current !== sourceRoomId) return;
      setDetailsOpen(false);
      setShowRooms(false);
      if (result.dm.roomId === sourceRoomId && roomListTab === "dm") {
        await refresh(sourceRoomId);
        return;
      }
      roomReadEpoch.current++;
      activeRoomRef.current = result.dm.roomId;
      setDetail(null);
      setRoomListTab("dm");
      setActiveRoomId(result.dm.roomId);
    } catch (cause) {
      if (activeRoomRef.current === sourceRoomId) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const inviteMember = (event: FormEvent) => {
    event.preventDefault();
    if (!activeRoomId || !inviteUserId.trim()) return;
    if (workspaceId && !workspaceRoster?.some((member) => member.userId === inviteUserId)) {
      setError("Choose a current workspace member before adding them to this group chat.");
      return;
    }
    void mutate(async () => {
      await api(
        `/api/collaboration/rooms/${encodeURIComponent(activeRoomId)}/members`,
        request("POST", { userId: inviteUserId.trim() }),
      );
      setInviteUserId("");
    });
  };

  const addAgent = () => {
    if (!activeRoomId || !selectedProfileId) return;
    const profile = profiles.find((item) => item.id === selectedProfileId);
    if (!profile) return;
    setAddAgentRefused(false);
    void mutate(async () => {
      await api(
        `/api/collaboration/rooms/${encodeURIComponent(activeRoomId)}/agents`,
        request("POST", { profileId: profile.id, profileVersion: profile.version }),
      );
    }, (cause) => {
      if (!(cause instanceof CollaborationApiError) || (cause.status !== 403 && cause.status !== 404)) return false;
      setAddAgentRefused(true);
      return true;
    });
  };

  const queueSlackDeliveryIntent = (messageId: string, linkId: string) => {
    if (!activeRoomId) return;
    void mutate(async () => {
      await api(
        `/api/collaboration/rooms/${encodeURIComponent(activeRoomId)}/messages/${encodeURIComponent(messageId)}/slack-delivery`,
        request("POST", { linkId }),
      );
    });
  };

  const reactToMessage = (messageId: string) => {
    if (!activeRoomId) return;
    void mutate(async () => {
      await api("/api/collaboration/reactions", {
        method: "POST",
        body: JSON.stringify({ roomId: activeRoomId, messageId, emoji: "👍" }),
      });
    });
  };

  const pinMessage = (messageId: string) => {
    if (!activeRoomId) return;
    void mutate(async () => {
      await api("/api/collaboration/pins", {
        method: "POST",
        body: JSON.stringify({ roomId: activeRoomId, messageId }),
      });
    });
  };

  const saveMessage = (messageId: string) => {
    if (!activeRoomId) return;
    void mutate(async () => {
      await api("/api/collaboration/saved", {
        method: "POST",
        body: JSON.stringify({ roomId: activeRoomId, messageId }),
      });
    });
  };

  const messageChangeRefusal = (cause: unknown) =>
    cause instanceof CollaborationApiError && cause.code && ["mirrored", "not-editable", "not-author", "deleted"].includes(cause.code)
      ? cause.message
      : null;

  const startEditingMessage = (item: Message) => {
    setActionsMenuId(null);
    setEditingMessageId(item.messageId);
    setEditDraft(decodeMentions(item.body, mentionsRef.current));
  };

  const stopEditingMessage = () => {
    setEditingMessageId(null);
    setEditDraft("");
  };

  const saveEditedMessage = (messageId: string) => {
    if (!activeRoomId || !editDraft.trim()) return;
    const body = encodeMentions(editDraft, mentionsRef.current);
    if (body.length > MAX_MESSAGE_LENGTH) {
      toast.error("This message is too long. Make it shorter.");
      return;
    }
    void mutate(async () => {
      const saved = await api<{ message?: { body: string; editedAt: number | null } }>(`/api/collaboration/rooms/${encodeURIComponent(activeRoomId)}/messages/${encodeURIComponent(messageId)}`, {
        method: "PATCH",
        body: JSON.stringify({ body }),
      });
      if (saved.message) patchOlderMessage(messageId, { body: saved.message.body, ...(saved.message.editedAt ? { editedAt: saved.message.editedAt } : {}) });
      stopEditingMessage();
    }, messageChangeRefusal);
  };

  const deleteOwnMessage = async (messageId: string) => {
    setActionsMenuId(null);
    if (!activeRoomId) return;
    const confirmed = await confirmAction({
      title: "Delete this message?",
      description: "It stays in the conversation as a deleted message for everyone in the room. This can't be undone.",
      confirmLabel: "Delete message",
    });
    if (!confirmed) return;
    void mutate(async () => {
      await api(`/api/collaboration/rooms/${encodeURIComponent(activeRoomId)}/messages/${encodeURIComponent(messageId)}`, { method: "DELETE" });
      patchOlderMessage(messageId, { body: "", deletedAt: Date.now(), attachments: [] });
      if (editingMessageId === messageId) stopEditingMessage();
    }, messageChangeRefusal);
  };

  const ownsMessage = (item: Message) =>
    Boolean(detail) &&
    item.senderKind === "human" &&
    item.senderUserId === detail?.currentUserId &&
    !item.deletedAt &&
    !item.mirroredFrom &&
    !item.sourceSlackEventId &&
    !item.sourceRunId &&
    !item.sourceHandoffId &&
    !pendingMessages.some((pending) => pending.messageId === item.messageId);

  /** Withdrawing a message the author sent, attachment or not, stays with the author. */
  const canDeleteMessage = (item: Message) => ownsMessage(item);

  /** Rewriting visible text stays on plain text; cards and results are not editable. */
  const canEditMessage = (item: Message) => ownsMessage(item) && (!item.messageKind || item.messageKind === "text");

  const followMessageThread = (messageId: string) => {
    if (!activeRoomId) return;
    void mutate(async () => {
      await api("/api/collaboration/follows", {
        method: "POST",
        body: JSON.stringify({ roomId: activeRoomId, threadRootMessageId: messageId }),
      });
    });
  };

  const openRoomMessage = (roomId: string, messageId: string) => {
    if (revokedRooms.current.has(roomId)) return;
    setRoomListTab("room");
    setMessageSource({ roomId, messageId });
    setShowRooms(false);
    if (activeRoomRef.current === roomId) return;
    roomReadEpoch.current++;
    activeRoomRef.current = roomId;
    setDetail(keptRoom(roomId));
    setActiveRoomId(roomId);
  };

  const canCaptureScreen = desktopHasCapability(typeof window === "undefined" ? undefined : window.shibaDesktop, "captureScreen");
  const captureScreenshot = () => {
    void window.shibaDesktop?.captureScreen?.().then((result) => {
      if (result.ok) {
        if (attachmentInput.current) attachmentInput.current.value = "";
        setAttachmentFile(screenshotFile(result.screenshot));
      } else if (result.code !== "cancelled") {
        toast.error(DESKTOP_CAPTURE_FAILURE_MESSAGES[result.code]);
      }
    });
  };

  const unconfirmedSend = useRef<{ key: string; messageId: string } | null>(null);
  const sendMessage = (event: FormEvent) => {
    event.preventDefault();
    if (!activeRoomId || !message.trim() || !detail || busy) return;
    const roomId = activeRoomId;
    const typed = message;
    const text = encodeMentions(typed, mentionsRef.current);
    if (text.length > MAX_MESSAGE_LENGTH) {
      toast.error("This message is too long. Make it shorter.");
      return;
    }
    const selectedAttachment = attachmentFile;
    // One file belongs to one message: it leaves the composer with the text, and
    // comes back only when the send or the upload fails.
    const restoreAttachment = () => {
      if (selectedAttachment && activeRoomRef.current === roomId) setAttachmentFile((current) => current ?? selectedAttachment);
    };
    const threadRootId = openThreadId || null;
    // A lost answer or a server error does not say whether the message was saved. The same
    // text sent again keeps its id, so the server refuses a second copy.
    const sendKey = JSON.stringify([roomId, threadRootId, text.trim()]);
    const retriedId = unconfirmedSend.current?.key === sendKey ? unconfirmedSend.current.messageId : null;
    const optimistic: Message & { roomId: string } = {
      roomId, messageId: retriedId ?? `msg_${crypto.randomUUID().replaceAll("-", "")}`,
      senderUserId: detail.currentUserId, senderActorId: `human:${detail.currentUserId}`,
      senderKind: "human", body: text.trim(), createdAt: Date.now(), threadRootId,
    };
    setBusy(true);
    void optimisticMutation({
      apply: () => {
        followLatest.current = true; setAwayFrom(null); setUnreadMark(null);
        setPendingMessages((current) => [...current, optimistic]); updateMessageDraft(threadRootId ?? "", () => "");
        setAttachmentFile(null); if (attachmentInput.current) attachmentInput.current.value = ""; },
      commit: () => api<{ message: Message }>(
        `/api/collaboration/rooms/${encodeURIComponent(roomId)}/messages`,
        request("POST", { body: text, messageId: optimistic.messageId,
          ...(threadRootId ? { threadRootMessageId: threadRootId } : {}) }),
      ).catch((cause: unknown) => {
        const answered = cause instanceof CollaborationApiError;
        const alreadySaved = answered && cause.status < 500 ? Boolean(retriedId) && cause.status === 409
          : Boolean(shownDetail.current?.messages.some((item) => item.messageId === optimistic.messageId));
        if (alreadySaved) return { message: optimistic };
        if (!answered || cause.status >= 500) unconfirmedSend.current = { key: sendKey, messageId: optimistic.messageId };
        throw cause;
      }),
      reconcile: (result) => {
        unconfirmedSend.current = null;
        if (selectedAttachment) {
          const form = new FormData();
          form.set("file", selectedAttachment);
          void reachServer(`/api/collaboration/rooms/${encodeURIComponent(roomId)}/messages/${encodeURIComponent(result.message.messageId)}/attachments`, {
            method: "POST", credentials: "same-origin", body: form,
            headers: workspaceId ? { "X-Shiba-Workspace": workspaceId } : {},
          }).then(async (response) => {
            if (!response.ok) {
              const payload = await response.json().catch(() => ({})) as { error?: string };
              throw new Error(payload.error ?? "Attachment upload failed.");
            }
          }).catch((cause: unknown) => {
            restoreAttachment();
            toast.error(cause instanceof Error ? cause.message : "Attachment upload failed.");
          });
        }
        setPendingMessages((current) => current.filter((item) => item.messageId !== optimistic.messageId));
        patchMessage(roomId, { ...result.message, threadRootId });
      },
      rollback: () => {
        setPendingMessages((current) => current.filter((item) => item.messageId !== optimistic.messageId));
        if (activeRoomRef.current === roomId) updateMessageDraft(threadRootId ?? "", (current) => current || typed);
        restoreAttachment();
      },
      onError: (cause) => {
        toast.error(cause instanceof Error ? cause.message : "Message could not be sent.");
        if (activeRoomRef.current === roomId && isMembershipLost(cause)) void refresh(roomId);
      },
    }).finally(() => setBusy(false));
  };

  /** The same task as one from Work's own box, so its owner can work on it there. A message tells the chat. */
  const assignTask = (taskWorkspaceId: string, owner: Member) => {
    const title = taskNameFrom(task);
    const text = task.trim();
    const roomId = activeRoomId;
    void mutate(async () => {
      const saved = await createTaskRequest(taskWorkspaceId, title, { ownerId: owner.actorId, ...(text === title ? {} : { objective: text }) });
      setTask("");
      try {
        await api(`/api/collaboration/rooms/${encodeURIComponent(roomId)}/messages`, request("POST", {
          body: `@user:${owner.userId} has a new task: ${title}\n${workTaskUrl(taskWorkspaceId, saved.id, window.location.origin)}`,
        }));
        toast.success("Task assigned. It is in All tasks.");
      } catch {
        toast.error("The task is in All tasks, but the message to this chat was not sent.");
      }
    });
  };

  const createHandoff = (event: FormEvent) => {
    event.preventDefault();
    if (!activeRoomId || !task.trim() || !recipientActorId || busy) return;
    if (workspaceId && recipient?.actorKind === "human") {
      assignTask(workspaceId, recipient);
      return;
    }
    if (parentUnavailable) return;
    if (personalExecutionMode && (!personalGrant || personalGrant.snapshot.expiresAt <= Date.now())) {
      setError("Choose a current personal account grant before requesting this task. No deployment account will be substituted.");
      return;
    }
    const selectedNotes = selectedMemoryIds.map((id) =>
      (detail?.memory ?? []).find((note) => note.id === id && note.revokedAt === null),
    );
    if (selectedNotes.some((note) => !note)) {
      setError(
        "A selected shared note was revoked. Review the shared notes before requesting work.",
      );
      return;
    }
    const expectedDeliverables = deliverablePath
      .split("\n")
      .map((path) => path.trim())
      .filter(Boolean);
    if (workDestination === "artifact-workspace" && expectedDeliverables.length === 0) {
      setError("Add at least one requested deliverable path.");
      return;
    }
    const handoffId = handoffRequestId || `ho_${crypto.randomUUID()}`;
    if (!handoffRequestId) setHandoffRequestId(handoffId);
    void mutate(async () => {
      await api(
        `/api/collaboration/rooms/${encodeURIComponent(activeRoomId)}/handoffs`,
        request("POST", {
          handoffId,
          // A continued task keeps its name; a new one is named by the first line of its text.
          taskId: parentHandoffs.find((handoff) => handoff.handoffId === parentHandoffId)?.taskId ?? taskNameFrom(task),
          recipientActorId,
          task: task.trim(),
          ...(selectedMessageIds.length > 0 ? { contextMessageIds: selectedMessageIds } : {}),
          ...(selectedNotes.length > 0
            ? {
                memoryRefs: selectedNotes.map((note) => ({
                  id: note!.id,
                  version: note!.version,
                  sha256: note!.sha256,
                })),
              }
            : {}),
          ...(personalExecutionMode && personalGrant
            ? { personalExecution: { grantId: personalGrant.snapshot.grantId, expectedVersion: personalGrant.version } }
            : {}),
          ...(!personalExecutionMode && workDestination === "artifact-workspace"
            ? {
                executionTarget: {
                  kind: "artifact-workspace",
                  expectedDeliverables,
                },
              }
            : {}),
          ...(!personalExecutionMode && executionTarget === "sandbox"
            ? { runtime: "sandbox", ...(withComputer ? { computer: true } : {}) }
            : !personalExecutionMode ? { runtime: "local", targetMachineId: executionTarget.slice("local:".length) } : {}),
          ...(!personalExecutionMode && workDestination === "repository" && repoUrl.trim()
            ? { repoUrl: repoUrl.trim() }
            : {}),
          ...(parentHandoffId ? { parentHandoffId } : {}),
        }),
      );
      setTask("");
      setRepoUrl("");
      setWorkDestination("repository");
      setDeliverablePath("reports/employee-summary.md");
      setWithComputer(false);
      setParentHandoffId("");
      setHandoffRequestId("");
      setSelectedMemoryIds([]);
      setSelectedMessageIds([]);
    });
  };

  const reassignHandoff = (recipientActorId: string, item: Message) => {
    const source = detail?.messages.find((message) => message.messageId === item.threadRootId);
    if (busy || !activeRoomId || !source?.body.trim()) return;
    void mutate(async () => {
      await api(
        `/api/collaboration/rooms/${encodeURIComponent(activeRoomId)}/handoffs`,
        request("POST", {
          handoffId: `ho_${crypto.randomUUID()}`,
          taskId: `reassign_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`,
          recipientActorId,
          task: source.body,
          contextMessageIds: [source.messageId],
        }),
      );
    });
  };

  const roomShown = Boolean(activeRoomId) && !showRooms;
  const selectedForTask = selectedMessageIds.length + selectedMemoryIds.length;
  const threadRoot = openThreadId ? conversation.find((item) => item.messageId === openThreadId) : undefined;
  const threadReplies = openThreadId ? conversation.filter((item) => item.threadRootId === openThreadId) : [];
  const copyRoomLink = async () => {
    if (!workspaceId) return;
    const roomId = activeRoomId;
    let url: string;
    try {
      url = roomLinkUrl({ workspaceId, roomId }, window.location.origin);
    } catch {
      setCopyLinkStatus("This room has no shareable link.");
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      if (activeRoomRef.current === roomId) setCopyLinkStatus("Room link copied. Recipients still need workspace and room access.");
    } catch {
      if (activeRoomRef.current === roomId) setCopyLinkStatus("Could not copy room link. Check clipboard permission and try again.");
    }
  };
  const messageHandoff = (item: Message) => detail?.handoffs.find((row) => row.handoffId === messageHandoffId(item.payloadJson));
  const messageHandlers = useLatestHandlers({
    react: reactToMessage,
    pin: pinMessage,
    save: saveMessage,
    follow: followMessageThread,
    openThread: setOpenThreadId,
    menu: (messageId, open) => setActionsMenuId(open ? messageId : null),
    select: (messageId, selected) => {
      setSelectedMessageIds((current) => selected ? [...current, messageId] : current.filter((id) => id !== messageId));
      setHandoffRequestId("");
    },
    edit: startEditingMessage,
    draft: setEditDraft,
    saveEdit: saveEditedMessage,
    cancelEdit: stopEditingMessage,
    remove: (messageId) => void deleteOwnMessage(messageId),
    review: (item) => {
      const handoff = messageHandoff(item);
      if (handoff) openDetails("work", () => document.getElementById(handoffElementId(workspaceId, activeRoomId, handoff.handoffId)));
    },
    reassign: reassignHandoff,
    slackDelivery: queueSlackDeliveryIntent,
    openTask: (event, taskId) => {
      if (!onOpenTask || event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      onOpenTask(taskId);
    },
  });
  const canAddPeople = canManageMembers && Boolean(detail && !isDirectMessage(detail.room));
  const roomEmployees = mentions.targets.filter((target) => target.kind === "agent");
  const firstEmployee = roomEmployees[0];
  const onlyEmployee = mentions.targets.length === 2 && roomEmployees.length === 1 ? firstEmployee : undefined;
  const lastAnswer = threadReplies.filter((item) => item.senderKind === "agent" && !item.deletedAt && (!item.messageKind || item.messageKind === "text")).at(-1);
  const threadEmployee = lastAnswer ? mentionTarget(mentions, `@${lastAnswer.senderActorId}`) : undefined;
  /** Mirrors who the server asks for an answer in a team's chat. */
  const composerHint = !workspaceId ? "Visible to room members. Sending a message does not start an employee run."
    : roomEmployees.length === 0 ? `Everyone in this chat sees your message.${canAddPeople ? " Add an AI employee to get answers here." : ""}`
      : threadEmployee ? `${threadEmployee.label} answers in this thread. You do not need to mention it again.`
        : onlyEmployee ? `${onlyEmployee.label} answers here. You do not need to mention it.`
          : "Mention an AI employee and it answers here. Everyone in this chat sees it.";
  const startWithMention = (label: string) => {
    updateMessageDraft(openThreadId, (current) => `${current}${current && !/\s$/.test(current) ? " " : ""}@${label} `);
    messageInput.current?.focus();
  };
  const emptyRoomText = !workspaceId || (detail && isDirectMessage(detail.room))
    ? canAddPeople ? "Say hello below, or bring in the people and AI employees this work needs." : "Say hello below to start the conversation."
    : onlyEmployee ? `Ask ${onlyEmployee.label} for something. The answer appears here, and everyone in this chat sees it.`
    : firstEmployee ? `Mention @${firstEmployee.label} and ask for something. The answer appears here, and everyone in this chat sees it.`
      : canAddPeople ? "Add an AI employee, then mention it in a message. It answers here, and everyone in this chat sees the answer."
        : "Say hello below. The owner of this chat can add an AI employee that answers here.";
  const routerCandidates = useMemo(
    () => members.filter((member) => member.actorKind === "agent" && member.status === "active").map((member) => ({ actorId: member.actorId, name: member.displayName })),
    [members],
  );
  const activeSlackLinks = useMemo(() => (detail?.slackLinks ?? []).filter((link) => link.status === "active"), [detail?.slackLinks]);

  return (
    <section
      aria-label="Chats"
      className="@container/view relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-(--card) text-(--fg)"
    >
      <header className={`relative z-30 flex min-h-12 shrink-0 items-center gap-3 border-b border-(--border-1) bg-(--chrome) pl-4 pr-1 ${roomShown ? "@max-3xl/view:hidden" : ""}`}>
        <h1 className="shrink-0 text-sm font-semibold">Chats</h1>
        <p className="min-w-0 flex-1 truncate text-[13px] text-(--muted-foreground-2)">
          <span className="@max-3xl/view:hidden">{workspaceId ? "Chat with your team. Mention an AI employee and it answers here." : "Chat with your team. Request employee work separately for human approval."}</span>
        </p>
        <NotificationsPanel
          workspaceId={workspaceId}
          onOpenSource={(item) => { if (item.roomId && item.messageId) openRoomMessage(item.roomId, item.messageId); }}
          onOpenPreferences={onOpenNotificationPreferences}
        />
      </header>

      {staleRoomNotice && !error ? (
        <p role="status" className="mx-3 my-2 text-sm text-(--muted-foreground-1)">
          {staleRoomNotice}
        </p>
      ) : null}

      {error && (
        <p
          role="alert"
          className="mx-3 my-2 shrink-0 wrap-anywhere rounded-md border border-[color-mix(in_oklch,var(--destructive)_30%,transparent)] bg-(--destructive-soft) px-3 py-2 text-[13px] text-(--destructive-fg)"
        >
          {error}
          {retryableError && (
            <button
              type="button"
              className="ml-3 min-h-9 font-medium underline touch:min-h-11"
              onClick={() => void refresh(activeRoomId)}
            >
              Retry
            </button>
          )}
        </p>
      )}

      <div className="flex min-h-0 min-w-0 flex-1">
        <div className={`flex min-h-0 w-full min-w-0 shrink-0 flex-col border-(--border-1) @3xl/view:w-72 @3xl/view:border-r ${roomShown ? "@max-3xl/view:hidden" : ""}`}>
          <RoomRail
            roomListTab={roomListTab}
            hasChannels={hasChannels}
            tabUnread={tabUnread}
            rooms={listedRooms}
            activePresenceCount={onlineCount}
            savedItems={savedItems}
            activeRoomId={activeRoomId}
            roomTitle={roomTitle}
            roomVisibility={roomVisibility}
            busy={busy}
            onTab={(tab) => {
              setRoomListTab(tab);
              if (tab === "saved") {
                setMessageSource(null);
                setDetail(null);
                setDetailFailureRoomId(null);
                activeRoomRef.current = "";
                setActiveRoomId("");
              }
            }}
            onCreate={createRoom}
            onTitle={setRoomTitle}
            onVisibility={setRoomVisibility}
            onOpenSaved={openRoomMessage}
            onSetRoomArchived={changeRoomArchive}
            newChat={workspaceId ? {
              employees: onChatWithEmployee ? profiles.filter((profile) => profile.access !== "none" && profile.access !== "view").map(({ id, slug, config: { name, roleTemplateId, mascotPreset, look, avatar } }) => ({ id, name, role: employeeRole(slug, roleTemplateId), mascotPreset, look, avatar })) : [],
              people: (workspaceRoster ?? []).filter((member) => member.userId !== (viewerUserId ?? currentUserId)).map((member) => ({ userId: member.userId, label: member.displayName?.trim() || member.userId })),
              onEmployee: (id) => onChatWithEmployee?.(id),
              onPerson: (userId) => void startDirectMessage(userId),
            } : undefined}
            onSelectRoom={(roomId) => {
              setShowRooms(false);
              if (activeRoomRef.current === roomId) return;
              roomReadEpoch.current++;
              activeRoomRef.current = roomId;
              setMessageSource(null);
              setDetail(keptRoom(roomId));
              setDetailFailureRoomId(null);
              setActiveRoomId(roomId);
            }}
          />
        </div>

        <div className={`relative flex min-h-0 min-w-0 flex-1 bg-(--card) ${roomShown ? "" : "@max-3xl/view:hidden"}`}>
          {detail ? null : <AllConversationsButton className="absolute left-1 top-1.5" onClick={() => setShowRooms(true)} />}
          {detail ? (
            <>
              <div className="@container/room flex min-h-0 min-w-0 flex-1 flex-col">
                <RoomHeader
                  title={roomName}
                  visibility={detail.room.visibility}
                  memberCount={members.length}
                  onlineCount={onlineCount}
                  connected={realtime.status === "connected"}
                  presence={
                    <PresenceStack
                      viewers={stackViewers}
                      selfViewerId={realtime.viewerId}
                      nameOf={personName}
                      renderAgent={(viewer) => {
                        const member = members.find((item) => item.actorKind === "agent" && (item.displayName === viewer.label || item.actorId === viewer.label));
                        const actorId = member?.actorId ?? viewer.label;
                        return <EmployeeAvatar actorId={actorId} label={viewer.label} profile={employeeProfile(actorId)} size={28} />;
                      }}
                    />
                  }
                  detailsOpen={detailsOpen}
                  detailsRef={detailsToggle}
                  cursorsShown={showCursors}
                  onShowRooms={() => setShowRooms(true)}
                  onShowPeople={() => openDetails("members")}
                  workLabel={canStartRuns ? undefined : "Assign a task"}
                  onRequestWork={() => openDetails("work")}
                  onOpenNotes={() => openDetails("context")}
                  onOpenSlack={() => openDetails("slack")}
                  onCopyLink={workspaceId ? () => void copyRoomLink() : undefined}
                  onCursorsShownChange={setShowCursors}
                  onDetailsOpenChange={setDetailsOpen}
                />
                {copyLinkStatus ? <p role="status" className="shrink-0 px-4 pt-2 text-[12px] text-(--muted-foreground-1)">{copyLinkStatus}</p> : null}

                <div
                  data-testid="collaboration-chat-pane"
                  className="@container/chat relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
                  onPointerMove={(event) => {
                    const bounds = event.currentTarget.getBoundingClientRect();
                    if (bounds.width <= 0 || bounds.height <= 0) return;
                    realtime.publishCursor({ x: Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)), y: Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height)) });
                  }}
                  onPointerLeave={() => realtime.publishCursor(null)}
                  onPointerCancel={() => realtime.publishCursor(null)}
                >
                  {showCursors ? <RoomCursors realtime={realtime} currentUserId={detail.currentUserId} personName={personName} /> : null}
                  {messageSource?.roomId === detail.room.roomId && !linkedMessage ? (
                    <p role="status" className="shrink-0 px-4 py-2 text-sm text-(--muted-foreground-1)">This message isn't in the available conversation history.</p>
                  ) : null}
                  <div className="flex min-h-0 min-w-0 flex-1 flex-col @2xl/chat:flex-row">
                    <MessageList
                      ref={messageListRef}
                      busy={olderLoad === "loading"}
                      away={awayFrom !== null}
                      newCount={unseen.length}
                      onJumpToLatest={() => {
                        followLatest.current = true;
                        scrollToLatest();
                        setAwayFrom(null);
                        messageListRef.current?.focus({ preventScroll: true });
                      }}
                      onScroll={(event) => {
                        const top = event.currentTarget.scrollTop;
                        const movedUp = top < messageListScrollTop.current;
                        noteScroll(event.currentTarget);
                        if (movedUp && top <= OLDER_MESSAGES_SCROLL_EDGE && olderLoad !== "failed") void loadOlderMessages();
                      }}
                      onWheel={(event) => {
                        if (event.deltaY < 0 && event.currentTarget.scrollTop <= 0 && olderLoad !== "failed") void loadOlderMessages();
                      }}
                    >
                      {conversation.length > 0 && <EarlierMessages olderCursor={olderCursor} olderLoad={olderLoad} loadOlderMessages={loadOlderMessages} />}
                      {timeline.map((item, index) => {
                        const previous = timeline[index - 1];
                        const startsDay = !previous || messageDayKey(previous.createdAt) !== messageDayKey(item.createdAt);
                        const startsNew = item.messageId === newFromId;
                        const card = isCardMessage(item.messageKind);
                        const editing = editingMessageId === item.messageId;
                        const handoff = item.messageKind === "handoff" ? messageHandoff(item) : undefined;
                        return <Fragment key={item.messageId}>
                          {startsDay ? <DayDivider timestamp={item.createdAt} /> : null}
                          {startsNew ? <NewMessagesDivider /> : null}
                          <RoomMessage
                            item={item}
                            roomId={detail.room.roomId}
                            workspaceId={workspaceId}
                            sender={messageSender(item, members)}
                            profile={item.senderKind === "agent" ? employeeProfile(item.senderActorId) : undefined}
                            own={isOwnMessage(item)}
                            grouped={!startsDay && !startsNew && continuesGroup(previous, item)}
                            pending={pendingMessages.some((entry) => entry.messageId === item.messageId)}
                            editing={editing}
                            editDraft={editing ? editDraft : ""}
                            editBox={editBox}
                            menuOpen={actionsMenuId === item.messageId}
                            busy={busy}
                            selected={selectedMessageIds.includes(item.messageId)}
                            selectionFull={selectedMessageIds.length >= 12}
                            replies={replyCounts.get(item.messageId) ?? 0}
                            threadId={card ? cardThreadId(item, detail) : undefined}
                            toLabel={card ? memberLabel(members.find((member) => member.actorId === messagePayload(item.payloadJson).actorId), "") || undefined : undefined}
                            handoffStatus={item.messageKind === "handoff" ? handoffCardStatus(item, detail) : undefined}
                            routerCandidates={routerCandidates}
                            reviewLabel={handoff?.status === "active" ? (handoff.senderUserId === currentUserId ? "Review request" : "View request") : undefined}
                            canReassign={canStartRuns && item.messageKind === "handoff" && detail.messages.some((message) => message.messageId === item.threadRootId && Boolean(message.body.trim()))}
                            canEdit={canEditMessage(item)}
                            canDelete={canDeleteMessage(item)}
                            slackLinks={activeSlackLinks}
                            mentions={mentions}
                            selfUserId={currentUserId}
                            on={messageHandlers}
                          />
                        </Fragment>;
                      })}
                      {timeline.length === 0 && (
                        <EmptyState
                          className="m-auto"
                          icon={MessagesSquare}
                          title="No messages yet"
                          description={emptyRoomText}
                          action={workspaceId && firstEmployee ? (
                            <button type="button" className={`${viewButtonClass} max-w-full`} onClick={() => startWithMention(firstEmployee.label)}>
                              <AtSign aria-hidden="true" className="size-4 shrink-0" /><span className="truncate">Mention {firstEmployee.label}</span>
                            </button>
                          ) : canAddPeople ? (
                            <button type="button" className={viewButtonClass} onClick={() => openDetails("members", () => employeeField.current)}>
                              <Bot aria-hidden="true" className="size-4" />Add an AI employee
                            </button>
                          ) : undefined}
                          secondaryAction={canAddPeople ? (
                            <button type="button" className={viewButtonClass} onClick={() => openDetails("members", () => inviteField.current)}>
                              <UserPlus aria-hidden="true" className="size-4" />Invite people
                            </button>
                          ) : undefined}
                        />
                      )}
                    </MessageList>
                    {openThreadId ? (
                      <ThreadPane title="Thread" subtitle={threadReplies.length ? plural(threadReplies.length, "reply", "replies") : undefined} latest={`${openThreadId}:${threadReplies.at(-1)?.messageId}:${threadReplies.at(-1)?.body.length}`} onClose={() => setOpenThreadId("")}>
                        {threadRoot ? (
                          <div className="border-b border-(--border-1) pb-3">
                            <ThreadMessage message={threadRoot} sender={messageSender(threadRoot, members)} mentions={mentions} selfUserId={currentUserId} />
                          </div>
                        ) : null}
                        {threadReplies.map((item) => (
                          <ThreadMessage key={item.messageId} id={messageElementId(workspaceId, detail.room.roomId, item.messageId, true)} message={item} sender={messageSender(item, members)} mentions={mentions} selfUserId={currentUserId} />
                        ))}
                        {threadReplies.length === 0 ? (
                          <p className="text-[13px] text-(--muted-foreground-2)">No replies yet.</p>
                        ) : null}
                      </ThreadPane>
                    ) : null}
                  </div>
                  <div className="shrink-0">
                    <div className="mx-auto flex min-h-6 w-full max-w-3xl items-center px-5 @3xl:px-7">
                      {typing ? <p role="status" aria-label="Typing" title={typingAddresses || undefined} className="min-w-0 truncate text-[12px] text-(--muted-foreground-2)">{typing}</p> : null}
                    </div>
                    {selectedForTask > 0 ? (
                      <div className="mx-auto w-full max-w-3xl px-2 pb-2 @3xl:px-4">
                        <div className="flex flex-wrap items-center justify-between gap-x-3 rounded-xl bg-(--primary-soft) py-1 pl-4 pr-1 text-[13px] text-(--fg)">
                          <span>{plural(selectedForTask, "source", "sources")} ready for the next task</span>
                          <button type="button" onClick={() => openDetails("work")} className="min-h-11 rounded-full px-3 font-medium text-(--text-link) hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--ring)">Continue the request</button>
                        </div>
                      </div>
                    ) : null}
                    <RoomComposer
                      value={message}
                      onChange={(value) => updateMessageDraft(openThreadId, () => value)}
                      onSubmit={sendMessage}
                      members={members}
                      selfUserId={detail.currentUserId}
                      input={messageInput}
                      fileInput={attachmentInput}
                      file={attachmentFile}
                      onFile={setAttachmentFile}
                      onScreenshot={canCaptureScreen ? captureScreenshot : undefined}
                      replying={Boolean(openThreadId)}
                      onStopReplying={() => setOpenThreadId("")}
                      busy={busy}
                      hint={composerHint}
                      placeholder={peerUserId ? `Message ${roomName}…` : undefined}
                    />
                  </div>
                </div>
              </div>

              <aside
                aria-label="Conversation details"
                className={`absolute inset-y-0 right-0 z-20 w-full min-w-0 max-w-90 flex-col border-l border-(--border-1) bg-(--card) shadow-overlay @5xl/view:static @5xl/view:w-85 @5xl/view:shrink-0 @5xl/view:shadow-none ${detailsOpen ? "flex" : "hidden"}`}
              >
                <div className="flex shrink-0 items-center gap-2 py-1 pl-4 pr-1">
                  <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">Room details</h2>
                  <button type="button" aria-label="Close room details" title="Close room details" onClick={() => { setDetailsOpen(false); detailsToggle.current?.focus(); }} className="inline-flex size-11 items-center justify-center rounded-lg text-(--muted-foreground-1) hover:bg-(--secondary) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--ring)">
                    <X aria-hidden="true" className="size-4" />
                  </button>
                </div>
                <Tabs value={detailTab} onValueChange={(next) => { if (next) setDetailTab(next as DetailTab); }} className="flex min-h-0 flex-1 flex-col">
                  <TabsList aria-label="Conversation detail views" className="shrink-0 overflow-x-auto px-2">
                    {DETAIL_TABS.map((tab) => (
                      <TabsTab key={tab.id} value={tab.id} className="shrink-0 px-2 text-[13px] sm:min-h-11">
                        {tab.label}
                      </TabsTab>
                    ))}
                  </TabsList>
                  <div className="min-h-0 flex-1 overflow-y-auto">
                    <TabsPanel value="members" id="collaboration-panel-members" keepMounted className="p-3">
                      {roomOwner ? <p className="mb-3 min-w-0"><OwnerChip owner={memberLabel(members.find((member) => member.actorId === roomOwner), roomOwner)} /></p> : null}
                      <h3 className="mb-2 text-xs font-semibold">Members</h3>
                      <ul className="flex flex-col gap-1 text-[13px]">
                        {members.map((member) => (
                          <li
                            key={member.actorId}
                            className="flex min-h-11 items-center gap-2.5"
                          >
                            {member.actorKind === "agent" ? <EmployeeAvatar actorId={member.actorId} label={member.displayName} profile={employeeProfile(member.actorId)} size={32} /> : <PersonAvatar label={member.displayName.trim() || member.userId} />}
                            <span className="min-w-0 flex-1 wrap-anywhere">
                              <span className="font-medium">{member.displayName}</span>{" "}
                              {member.actorKind === "agent" ? <AiEmployeeMark /> : <span className="text-(--muted-foreground-2)">· {member.role}</span>}
                              {member.actorKind === "human" && member.userId !== member.displayName ? (
                                <span className="block break-all text-[12px] text-(--muted-foreground-2)">{member.userId}</span>
                              ) : null}
                              {member.actorKind === "human" && member.status !== "removed" && memberLastSeen.scope === presenceScope && memberLastSeen.seen[member.userId] ? (
                                <span className="block text-[12px] text-(--muted-foreground-2)">
                                  {realtime.viewers.some((viewer) => viewer.actorKind === "human" && viewer.label === member.userId && viewer.status === "online") ? "online" : realtime.viewers.some((viewer) => viewer.actorKind === "human" && viewer.label === member.userId) ? "away" : "offline"} · Last seen {new Date(memberLastSeen.seen[member.userId]!).toLocaleString()}
                                </span>
                              ) : null}
                            </span>
                            {member.actorKind === "human" && member.status !== "removed" && member.userId !== detail.currentUserId && (
                              <button type="button" disabled={busy} onClick={() => void startDirectMessage(member.userId)}
                                aria-label={`Message ${memberLabel(member, member.userId)}`} className="min-h-11 shrink-0 rounded-full px-2 font-medium text-(--text-link) hover:bg-(--secondary)">
                                Message
                              </button>
                            )}
                            {canManageMembers && member.role !== "owner" && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void mutate(() =>
                                    api(
                                      `/api/collaboration/rooms/${encodeURIComponent(activeRoomId)}/members/${encodeURIComponent(member.actorId)}`,
                                      { method: "DELETE" },
                                    ),
                                  )
                                }
                                className="min-h-11 px-2 text-(--danger-fg)"
                              >
                                Remove
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                      {presenceChips.length > 0 ? (
                        <ul aria-label="Room presence" className="mt-2 flex flex-wrap gap-x-3 border-t border-(--border-1) pt-2">
                          {presenceChips.map((person) => (
                            <li key={person.actorId} title={person.actorId.startsWith("human:") ? person.actorId.slice("human:".length) : undefined}>
                              <PresenceChip state={person.state} label={person.actorId.startsWith("human:") ? personName(person.actorId) : person.label} />
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {canManageMembers && (
                        <RoomInviteForm
                          workspaceId={workspaceId}
                          members={members}
                          workspaceRoster={workspaceRoster}
                          workspaceRosterUnavailable={workspaceRosterUnavailable}
                          inviteField={inviteField}
                          inviteUserId={inviteUserId}
                          setInviteUserId={setInviteUserId}
                          inviteMember={inviteMember}
                          busy={busy}
                        />
                      )}
                      {workspaceId && workspaceRosterUnavailable && (
                        <p className="mt-2 text-xs text-(--muted-foreground-2)">
                          Workspace members could not be loaded. Refresh to review membership before
                          inviting.
                        </p>
                      )}
                      {canManageMembers && (
                        <p className="mt-3 text-[12px] text-(--muted-foreground-2)">
                          Add an employee explicitly to this group. Their private conversations and
                          memory are not imported.
                        </p>
                      )}
                      {canManageMembers && (
                        <div className="mt-2 flex gap-2">
                          <select
                            ref={employeeField}
                            aria-label="Employee profile"
                            value={selectedProfileId}
                            onChange={(event) => {
                              setSelectedProfileId(event.target.value);
                              setAddAgentRefused(false);
                            }}
                            className="min-h-11 min-w-0 flex-1 rounded-md border border-(--input-border) bg-(--input) px-2 py-2 text-base sm:text-[13px]"
                          >
                            <option value="">Select employee</option>
                            {addableProfiles.map((profile) => (
                              <option key={profile.id} value={profile.id}>
                                {profile.config.emoji ? `${profile.config.emoji} ` : ""}
                                {profile.config.name} · v{profile.version}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            aria-describedby={addAgentRefused ? addAgentRefusalId : undefined}
                            disabled={busy || !selectedProfileId}
                            onClick={addAgent}
                            className="min-h-11 rounded-full border border-(--border-1) px-2 py-2 text-xs disabled:opacity-50"
                          >
                            Add
                          </button>
                        </div>
                      )}
                      {canManageMembers && (
                        <p ref={addAgentRefusalRef} id={addAgentRefusalId} role="alert" className="mt-2 text-xs text-(--danger-fg) empty:mt-0">
                          {addAgentRefused ? "You can't add this employee." : null}
                        </p>
                      )}
                    </TabsPanel>

                    <TabsPanel value="context" id="collaboration-panel-context" keepMounted className="p-3">
                      <RoomNoteList
                        detail={detail}
                        activeRoomId={activeRoomId}
                        ownsRoom={ownsRoom}
                        busy={busy}
                        personLabel={personLabel}
                        selectedMemoryIds={selectedMemoryIds}
                        setSelectedMemoryIds={setSelectedMemoryIds}
                        setHandoffRequestId={setHandoffRequestId}
                        api={api}
                        mutate={mutate}
                      />
                      <RoomNoteForm
                        activeRoomId={activeRoomId}
                        busy={busy}
                        memoryTitle={memoryTitle}
                        setMemoryTitle={setMemoryTitle}
                        memoryContent={memoryContent}
                        setMemoryContent={setMemoryContent}
                        api={api}
                        mutate={mutate}
                      />
                    </TabsPanel>

                    <TabsPanel value="coordination" id="collaboration-panel-coordination" className="p-3">
                      <CoordinationAuditPanel
                        key={`${workspaceId ?? "default"}:${activeRoomId}`}
                        roomId={activeRoomId}
                        workspaceId={workspaceId}
                        members={members}
                        onDelivered={() => void refresh()}
                      />
                    </TabsPanel>

                    <TabsPanel value="slack" id="collaboration-panel-slack" keepMounted className="p-3">
                      <SlackThreadsPanel
                        detail={detail}
                        activeRoomId={activeRoomId}
                        ownsRoom={ownsRoom}
                        busy={busy}
                        selectedSlackSource={selectedSlackSource}
                        setSelectedSlackSource={setSelectedSlackSource}
                        api={api}
                        mutate={mutate}
                      />
                    </TabsPanel>

                    <TabsPanel value="work" id="collaboration-panel-work" keepMounted className="p-3">
                      <h3 className="mb-1 text-xs font-semibold">Handoffs</h3>
                      <p className="mb-3 text-[12px] text-(--muted-foreground-2)">{assignsPerson
                        ? `Everyone in this workspace can see the task in All tasks.${selectedForTask > 0 ? " The selected messages and notes stay in this chat." : ""}`
                        : handoffSelectionSummary(selectedMessageIds.length, selectedMemoryIds.length)}</p>
                      {!canStartRuns && <div role="note" className="mb-3 space-y-2 rounded-md border border-(--border-1) p-3 text-xs">
                        <p>Assign a task to a person here. To ask an employee, mention it in the chat. It answers there with the company&apos;s AI key.</p>
                        <p className="text-(--muted-foreground-2)">{INVITED_RUN_NOTICE}</p>
                      </div>}
                      {workspaceId && <div className="mb-3">
                        <label className="block text-xs">Account for this room task<select
                          aria-label="Account for this room task" value={personalExecutionMode ? "personal" : "deployment"}
                          onChange={(event) => {
                            setPersonalExecutionMode(event.target.value === "personal"); setPersonalGrant(null); personalGrantIntent.current = ""; setHandoffRequestId("");
                            if (event.target.value === "personal") { setWorkDestination("repository"); setParentHandoffId(""); }
                            if (!canStartRuns) setRecipientActorId("");
                          }} className="mt-1 min-h-11 w-full min-w-0 rounded-md border border-(--border-1) bg-(--card) p-2 text-xs">
                          <option value="deployment">{canStartRuns ? "Existing deployment execution" : "No AI run, a person does it"}</option><option value="personal">My own Claude or Codex account</option>
                        </select></label>
                        {personalExecutionMode && detailTab === "work" && <div className="mt-2"><PersonalExecutionSetup key={`${workspaceId}:${activeRoomId}:${detail.currentUserId}`}
                          workspaceId={workspaceId} actorId={detail.currentUserId} selected={personalGrant}
                          onSelectionChange={(grant) => {
                            setPersonalGrant(grant);
                            if (grant) {
                              const intent = `${grant.snapshot.grantId}:${grant.version}`;
                              if (personalGrantIntent.current !== intent) { personalGrantIntent.current = intent; setHandoffRequestId(""); }
                            }
                          }} /></div>}
                      </div>}
                      {workspaceId && canStartRuns && <div className="mb-3 rounded-md border border-(--border-1) p-3"><button type="button" className="min-h-11 rounded-full border border-(--border-1) bg-(--card) px-3 text-xs" onClick={() => setShowBootstrapVerification((shown) => !shown)}>{showBootstrapVerification ? "Close account verification" : "Check my account verification"}</button>{showBootstrapVerification && detailTab === "work" && <BootstrapVerificationPanel identityKey={`${workspaceId}:${activeRoomId}:${detail.currentUserId}`} />}</div>}
                      {workspaceId && canUseTextSessions && <div className="mb-3 rounded-md border border-(--border-1) p-3"><button type="button" className="min-h-11 rounded-full border border-(--border-1) bg-(--card) px-3 text-xs" onClick={() => setShowTeamModels((shown) => !shown)}>{showTeamModels ? "Close funded text sessions" : "Open funded team text sessions"}</button>{showTeamModels && detailTab === "work" && <TeamModelSessions workspaceId={workspaceId} roomId={activeRoomId} actorId={detail.currentUserId}
                        messages={detail.messages.filter((item) => item.senderKind === "human" && !item.sourceSlackEventId && !item.sourceSlackTeamId && !item.sourceSlackChannelId && !item.sourceSlackThreadTs && !item.sourceSlackUserId && !item.sourceRunId && !item.sourceHandoffId && !item.sourceArtifactRefs?.length).map((item) => ({ id: item.messageId, author: item.senderUserId, body: item.body }))}
                        notes={(detail.memory ?? []).filter((note) => note.revokedAt === null).map((note) => ({ id: note.id, version: note.version, sha256: note.sha256, title: note.title, body: note.content }))} />}</div>}
                      {workspaceId && canUseSharedComputer && <div className="mb-3 rounded-md border border-(--border-1) p-3">
                        <button type="button" className="min-h-11 rounded-full border border-(--border-1) bg-(--card) px-3 text-xs" aria-expanded={showSharedComputer} onClick={() => setShowSharedComputer((shown) => !shown)}>
                          {showSharedComputer ? "Close shared computer" : "Open shared computer"}
                        </button>
                        {showSharedComputer && detailTab === "work" && <SharedComputerSessions key={`${workspaceId}:${activeRoomId}:${detail.currentUserId}`} workspaceId={workspaceId} roomId={activeRoomId} actorId={detail.currentUserId} />}
                      </div>}
                      {reviewableSlackDraft && incomingTaskDraft && <section aria-label={incomingTaskDraft.source === "team-onboarding" ? "Review saved team task" : "Review Slack draft"} className="mb-3 min-w-0 space-y-2 rounded-md border border-(--border-1) bg-(--card) p-3 text-xs">
                        {incomingTaskDraft.source === "team-onboarding" ? <><p className="font-semibold">Review saved team task</p><p>Saved draft version {incomingTaskDraft.draftTaskVersion} · progress revision {incomingTaskDraft.progressRevision}</p><p>Review before using in room {roomName}. This creates an editable copy; later setup edits do not update it, and the saved version may no longer be current. It grants no employee, source, or tool access. Submitting a room task can share its instructions with room participants and requires normal approval.</p></> : <><p className="font-semibold">Untrusted self-authored Slack statement</p><p>Review before using in room {roomName}. Submitting a room task can share its instructions with that room's participants. Copying here does not send a task or share room context; later Slack edits cannot retract the copied text.</p></>}
                        <blockquote className="whitespace-pre-wrap wrap-break-word">{incomingTaskDraft.text}</blockquote>
                        {!validSlackDraft && <p role="alert">This draft must contain 1–4,000 characters before it can be used. It has not been shortened.</p>}
                        {task && !replaceReviewed && <p>Your current unsent task will be preserved unless you explicitly confirm its replacement.</p>}
                        {task && !replaceReviewed ? <button type="button" className="min-h-11 rounded-full border border-(--border-1) bg-(--card) px-3 py-2 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) disabled:opacity-50" disabled={!validSlackDraft || busy} onClick={() => setDraftReplacement({ id: incomingTaskDraft.id, roomId: activeRoomId, previousTask: task, text: incomingTaskDraft.text, provenance: draftProvenance })}>Review replacing my unsent task</button>
                          : <button type="button" className="min-h-11 rounded-full border border-(--border-1) bg-(--card) px-3 py-2 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) disabled:opacity-50" disabled={!validSlackDraft || busy} onClick={useSlackDraft}>{task ? "Confirm replacing my unsent task" : incomingTaskDraft.source === "team-onboarding" ? "Use saved task in this room" : "Use Slack draft in this room task"}</button>}
                      </section>}
                      <form onSubmit={createHandoff} className="flex flex-col gap-2">
                        {!assignsPerson && <p className="text-[12px] text-(--muted-foreground-2)">
                          Task instructions, selected messages, notes and employee profile must fit
                          the 4,000-character approval limit. Oversized context is rejected; choose
                          short, relevant sources.
                        </p>}
                        <textarea
                          aria-label={asksEmployee ? "Employee task request" : "Task instructions"}
                          value={task}
                          onChange={(event) => {
                            setTask(event.target.value);
                            setHandoffRequestId("");
                          }}
                          maxLength={4000}
                          rows={3}
                          placeholder="Describe the work to request"
                          className="min-h-11 rounded-md border border-(--input-border) bg-(--input) px-2 py-2 text-base sm:text-[13px]"
                        />
                        {asksEmployee && <select
                          aria-label="Employee work destination"
                          value={workDestination}
                          disabled={personalExecutionMode}
                          onChange={(event) => {
                            const next = event.target.value as "repository" | "artifact-workspace";
                            setWorkDestination(next);
                            setHandoffRequestId("");
                          }}
                          className="min-h-11 rounded-md border border-(--input-border) bg-(--input) px-2 py-2 text-base sm:text-[13px]"
                        >
                          <option value="repository">Repository</option>
                          <option value="artifact-workspace">
                            Artifact workspace (no repository)
                          </option>
                        </select>}
                        {!asksEmployee ? null : personalExecutionMode ? <p className="wrap-break-word text-xs text-(--muted-foreground-2)">{personalGrant
                          ? `Pinned personal task: ${personalGrant.snapshot.repoUrl} · ${personalGrant.snapshot.codingModel}. The server resolves the selected account and machine from grant v${personalGrant.version}.`
                          : "Select a current personal grant above. Public repository tasks only; cloud and deployment-machine execution stay unavailable in this mode."}</p> : workDestination === "artifact-workspace" ? (
                          <>
                            <textarea
                              aria-label="Expected deliverable paths"
                              value={deliverablePath}
                              onChange={(event) => {
                                setDeliverablePath(event.target.value);
                                setHandoffRequestId("");
                              }}
                              rows={2}
                              placeholder="One safe .md, .txt, .json or .csv output path per line"
                              className="min-h-11 rounded-md border border-(--input-border) bg-(--input) px-2 py-2 text-base sm:text-[13px]"
                            />
                            <p className="text-[12px] text-(--muted-foreground-2)">
                              Repo-free work runs on the selected execution target and must produce
                              the listed files.
                            </p>
                          </>
                        ) : (
                          <>
                            <input
                              aria-label="Repository URL"
                              value={repoUrl}
                              onChange={(event) => {
                                setRepoUrl(event.target.value);
                                setHandoffRequestId("");
                              }}
                              maxLength={500}
                              placeholder="Repository URL (uses employee default when blank)"
                              className="min-h-11 rounded-md border border-(--input-border) bg-(--input) px-2 py-2 text-base sm:text-[13px]"
                            />
                          </>
                        )}
                        {canStartRuns && asksEmployee && !personalExecutionMode && (
                          <select
                            aria-label="Employee execution target"
                            value={executionTarget}
                            onChange={(event) => {
                              setExecutionTarget(event.target.value);
                              setHandoffRequestId("");
                            }}
                            className="min-h-11 rounded-md border border-(--input-border) bg-(--input) px-2 py-2 text-base sm:text-[13px]"
                          >
                            <option value="sandbox">Cloud sandbox</option>
                            {computers.map((computer) => (
                              <option
                                key={computer.machineId}
                                value={`local:${computer.machineId}`}
                              >
                                Local · {computer.hostname}
                                {computer.status === "busy" ? " (busy)" : ""}
                              </option>
                            ))}
                          </select>
                        )}
                        {canStartRuns && asksEmployee && !personalExecutionMode && executionTarget === "sandbox" && (
                          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-[13px]">
                            <input
                              type="checkbox"
                              checked={withComputer}
                              onChange={(event) => {
                                setWithComputer(event.target.checked);
                                setHandoffRequestId("");
                              }}
                              className="size-4 shrink-0 accent-(--primary)"
                            />
                            <span>
                              <span className="block font-medium">Cloud computer</span>
                              <span className="block text-[12px] text-(--muted-foreground-2)">
                                The employee gets a desktop with a browser. Everyone in this room can watch it and help.
                              </span>
                            </span>
                          </label>
                        )}
                        {asksEmployee && <p className="text-[12px] text-(--muted-foreground-2)">
                          Employee app-tool grants cover only supported Shiba Worker actions. Coding
                          harness shell and CLI access are separate and are not restricted by those
                          app-tool grants.
                        </p>}
                        {!assignsPerson && <select
                          aria-label="Parent handoff"
                          value={parentHandoffId}
                          disabled={personalExecutionMode}
                          onChange={(event) => {
                            setParentHandoffId(event.target.value);
                            setHandoffRequestId("");
                          }}
                          className="min-h-11 rounded-md border border-(--input-border) bg-(--input) px-2 py-2 text-base sm:text-[13px]"
                        >
                          <option value="">New task handoff</option>
                          {parentUnavailable && <option value={parentHandoffId} disabled>Selected handoff can no longer be continued</option>}
                          {parentHandoffs.map((handoff) => {
                            const chain = describeHandoffChain(detail?.handoffs ?? [], handoff.handoffId, members);
                            return (
                              <option key={handoff.handoffId} value={handoff.handoffId}>
                                Continue {handoff.taskId}: {chainSummary(chain)} · {handoffsLeftLabel(chain.left)}
                              </option>
                            );
                          })}
                        </select>}
                        <select
                          aria-label="Handoff recipient"
                          value={recipientActorId}
                          onChange={(event) => {
                            setRecipientActorId(event.target.value);
                            setHandoffRequestId("");
                          }}
                          className="min-h-11 rounded-md border border-(--input-border) bg-(--input) px-2 py-2 text-base sm:text-[13px]"
                        >
                          <option value="">{canAskEmployee || recipients.length > 0 ? "Select recipient" : "No other person is in this chat"}</option>
                          {recipients.map((member) => (
                            <option key={member.actorId} value={member.actorId}>
                              {memberLabel(member, member.userId)} ·{" "}
                              {member.role}
                            </option>
                          ))}
                        </select>
                        <button
                          type="submit"
                          disabled={busy || !recipientActorId || !task.trim() || (!assignsPerson && (parentUnavailable || (personalExecutionMode && !personalGrant)))}
                          className="min-h-11 rounded-full border border-(--border-1) px-2 py-2 text-xs disabled:opacity-50"
                        >
                          {asksEmployee ? "Request / create handoff" : "Assign task"}
                        </button>
                        {!task.trim() || !recipientActorId ? <p className="text-[12px] text-(--muted-foreground-2)">Write the task and choose who gets it.</p> : null}
                      </form>
                      <RoomHandoffList
                        detail={detail}
                        workspaceId={workspaceId}
                        activeRoomId={activeRoomId}
                        members={members}
                        personLabel={personLabel}
                        busy={busy}
                        renderApproval={renderApproval}
                        refresh={refresh}
                        api={api}
                        mutate={mutate}
                      />
                    </TabsPanel>
                    <TabsPanel value="execution" id="collaboration-panel-execution" keepMounted className="p-3">
                      <SharedExecutionPanel
                        detail={detail}
                        activeRoomId={activeRoomId}
                        shown={detailTab === "execution"}
                        canStartRuns={canStartRuns}
                        renderExecution={renderExecution}
                      />
                    </TabsPanel>
                  </div>
                </Tabs>
              </aside>
            </>
            ) : activeRoomId ? (
              detailFailureRoomId === activeRoomId ? (
                <div role="alert" className="m-auto p-8 text-center text-sm text-(--muted-foreground-2)">
                  Conversation could not load.
                </div>
              ) : (
                <div role="status" className="m-auto p-8 text-center text-sm text-(--muted-foreground-2)">
                  Loading conversation…
                </div>
              )
            ) : (
              <EmptyState className="m-auto" icon={MessagesSquare} description="Choose a chat, or start one with New chat." />
            )}
        </div>
      </div>
    </section>
  );
}
