import {
  DESKTOP_CAPTURE_FAILURE_MESSAGES,
  type QuickPanelIntent,
  type ShibaQuickPanelBridge,
  type TeamWorkspaceSummary,
} from "@shiba/shared";
import { Camera, LoaderCircle, Mic, Paperclip, Square, X } from "lucide-react";
import { type FormEvent, type JSX, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { screenshotFile } from "../desktop-provider";
import { useVoiceInput } from "../hooks/useVoiceInput";
import { lastTeamWorkspace, teamWorkspaceHeaders, useTeamWorkspaceDirectory } from "../team-workspaces-client";
import { primaryButtonClass } from "./ui/button-classes";

interface PanelRoom {
  roomId: string;
  title: string;
  kind?: string;
}

type Identity = { state: "loading" } | { state: "signed-in"; actorId: string | null } | { state: "signed-out" } | { state: "error" };

const MAX_MESSAGE_CHARS = 5000;
const ROOM_KEY = (workspaceId: string) => `shiba:quick-panel-room:${encodeURIComponent(workspaceId)}`;
const EMAIL = /^[^\s@:]+@[^\s@:]+\.[^\s@:]+$/;

function panelBridge(): ShibaQuickPanelBridge | undefined {
  return typeof window === "undefined" ? undefined : window.shibaQuickPanel;
}

async function panelRequest<T>(path: string, workspaceId: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  for (const [name, value] of Object.entries(teamWorkspaceHeaders(workspaceId))) headers.set(name, value);
  if (typeof init.body === "string") headers.set("Content-Type", "application/json");
  const response = await fetch(path, { ...init, credentials: "same-origin", cache: "no-store", headers });
  const body = (await response.json().catch(() => ({}))) as T & { error?: unknown };
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : `Request failed (${response.status}).`);
  return body;
}

/**
 * The shell keeps this page loaded while the panel is hidden, and the person
 * signs in and out in the main window. So the account is read again each time
 * the panel comes back. `session` changes when a signed-in account goes away,
 * so nothing it typed or attached passes to the next account. `checking` holds
 * back a send until the account behind the page is known again.
 */
function useIdentity(): { identity: Identity; session: number; checking: boolean } {
  const [current, setCurrent] = useState<{ identity: Identity; session: number }>({ identity: { state: "loading" }, session: 0 });
  const [checking, setChecking] = useState(true);
  useEffect(() => {
    let controller = new AbortController();
    const settle = (next: Identity) => setCurrent((previous) => {
      const before = previous.identity;
      if (before.state !== "signed-in") return { ...previous, identity: next };
      // A failed check does not prove that the account changed.
      if (next.state === "error" || (next.state === "signed-in" && next.actorId === before.actorId)) return previous;
      return { identity: next, session: previous.session + 1 };
    });
    const check = () => {
      controller.abort();
      const request = new AbortController();
      controller = request;
      setChecking(true);
      const finish = (next: Identity) => {
        if (request.signal.aborted) return;
        settle(next);
        setChecking(false);
      };
      void fetch("/api/whoami", { redirect: "manual", cache: "no-store", signal: request.signal })
        .then(async (response) => {
          if (response.type === "opaqueredirect" || response.status === 401) return finish({ state: "signed-out" });
          const body = (await response.json().catch(() => null)) as { agent?: unknown } | null;
          if (!response.ok || typeof body?.agent !== "string") return finish({ state: "error" });
          const actor = body.agent.trim().toLowerCase();
          finish({ state: "signed-in", actorId: EMAIL.test(actor) ? actor : null });
        })
        .catch(() => finish({ state: "error" }));
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") check();
    };
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      controller.abort();
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
  return { ...current, checking };
}

function rememberedRoom(workspaceId: string): string {
  try {
    return localStorage.getItem(ROOM_KEY(workspaceId)) ?? "";
  } catch {
    return "";
  }
}

function rememberRoom(workspaceId: string, roomId: string): void {
  try {
    localStorage.setItem(ROOM_KEY(workspaceId), roomId);
  } catch {
    /* Storage is optional. */
  }
}

function initialWorkspace(workspaces: readonly TeamWorkspaceSummary[], selected: string, actorId: string): string {
  const ids = workspaces.map((item) => item.workspaceId);
  for (const candidate of [selected, lastTeamWorkspace(actorId)]) if (candidate && ids.includes(candidate)) return candidate;
  return ids[0] ?? "";
}

/**
 * The desktop quick panel: a compact composer for a team workspace's group
 * chat. It uses the same membership-checked room routes as the dashboard; the
 * desktop shell only opens the window and hands over dictation and screenshots
 * the person started.
 */
export function QuickPanel(): JSX.Element {
  const { identity, session, checking } = useIdentity();
  const heldScreenshot = useRef<File | null>(null);
  return <PanelForAccount key={session} identity={identity} checking={checking} heldScreenshot={heldScreenshot} />;
}

function PanelForAccount({ identity, checking, heldScreenshot }: {
  identity: Identity;
  checking: boolean;
  /** A screenshot that arrived during the account check. It outlives this component, so the checked account gets it. */
  heldScreenshot: RefObject<File | null>;
}): JSX.Element {
  const actorId = identity.state === "signed-in" ? identity.actorId : null;
  const directory = useTeamWorkspaceDirectory({ actorId, enabled: Boolean(actorId) });
  const [workspaceId, setWorkspaceId] = useState("");
  const [rooms, setRooms] = useState<PanelRoom[] | null>(null);
  const [roomId, setRoomId] = useState("");
  const [text, setText] = useState("");
  const [attachment, setAttachment] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const textarea = useRef<HTMLTextAreaElement | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const bridge = panelBridge();

  const voice = useVoiceInput({
    disabled: sending,
    onTranscript: (transcript) => {
      setText((current) => (current.trim() ? `${current.trim()} ${transcript}` : transcript).slice(0, MAX_MESSAGE_CHARS));
      textarea.current?.focus();
    },
  });
  const toggleVoice = useRef(voice.toggle);
  toggleVoice.current = voice.toggle;
  const stopVoice = useRef<(() => void) | null>(null);
  stopVoice.current = voice.recording ? voice.stop : null;

  const isChecking = useRef(checking);
  isChecking.current = checking;
  const attachScreenshot = useCallback((file: File) => {
    setAttachment(file);
    setNotice(null);
    textarea.current?.focus();
  }, []);

  const workspaces = directory.workspaces;
  useEffect(() => {
    if (!actorId || directory.loading || workspaceId) return;
    const next = initialWorkspace(workspaces, directory.selectedWorkspaceId, actorId);
    if (next) setWorkspaceId(next);
  }, [actorId, directory.loading, directory.selectedWorkspaceId, workspaceId, workspaces]);

  useEffect(() => {
    if (!workspaceId) return;
    const controller = new AbortController();
    setRooms(null);
    void panelRequest<{ rooms?: PanelRoom[] }>("/api/collaboration/rooms?kind=room", workspaceId, { signal: controller.signal })
      .then((body) => {
        const listed = (body.rooms ?? []).filter((room) => (room.kind ?? "room") === "room");
        setRooms(listed);
        const remembered = rememberedRoom(workspaceId);
        setRoomId(listed.some((room) => room.roomId === remembered) ? remembered : (listed[0]?.roomId ?? ""));
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setRooms([]);
        setNotice({ tone: "error", text: cause instanceof Error ? cause.message : "Could not load group chats." });
      });
    return () => controller.abort();
  }, [workspaceId]);

  useEffect(() => {
    if (!bridge) return;
    return bridge.onIntent((intent: QuickPanelIntent) => {
      if (intent.kind === "dictate") toggleVoice.current();
      else if (intent.kind === "attach") {
        const file = screenshotFile(intent.screenshot);
        if (isChecking.current) heldScreenshot.current = file;
        else attachScreenshot(file);
      }
    });
  }, [bridge, attachScreenshot, heldScreenshot]);

  useEffect(() => {
    if (checking) return;
    const file = heldScreenshot.current;
    heldScreenshot.current = null;
    // With nobody signed in, the next account can be another person's.
    if (file && identity.state !== "signed-out") attachScreenshot(file);
  }, [checking, identity.state, attachScreenshot, heldScreenshot]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (stopVoice.current) stopVoice.current();
      else if (bridge) void bridge.hide();
    };
    // A hidden panel never keeps the microphone open.
    const onVisibility = () => {
      if (document.visibilityState === "hidden") stopVoice.current?.();
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [bridge]);

  const takeScreenshot = useCallback(() => {
    if (!bridge) return;
    void bridge.captureScreen().then((result) => {
      if (result.ok) {
        setAttachment(screenshotFile(result.screenshot));
        setNotice(null);
      } else if (result.code !== "cancelled") {
        setNotice({ tone: "error", text: DESKTOP_CAPTURE_FAILURE_MESSAGES[result.code] });
      }
      textarea.current?.focus();
    });
  }, [bridge]);

  useEffect(() => {
    if (rooms) textarea.current?.focus();
  }, [rooms]);

  const room = rooms?.find((item) => item.roomId === roomId);
  const canSend = Boolean(room && text.trim() && !sending && !checking);

  const send = (event: FormEvent) => {
    event.preventDefault();
    if (!room || !canSend) return;
    const body = text;
    const file = attachment;
    const messageId = `msg_${crypto.randomUUID().replaceAll("-", "")}`;
    setSending(true);
    setNotice(null);
    void (async () => {
      try {
        const posted = await panelRequest<{ message: { messageId: string } }>(
          `/api/collaboration/rooms/${encodeURIComponent(room.roomId)}/messages`,
          workspaceId,
          { method: "POST", body: JSON.stringify({ body, messageId }) },
        );
        setText("");
        if (file) {
          const form = new FormData();
          form.set("file", file);
          try {
            await panelRequest(
              `/api/collaboration/rooms/${encodeURIComponent(room.roomId)}/messages/${encodeURIComponent(posted.message.messageId)}/attachments`,
              workspaceId,
              { method: "POST", body: form },
            );
            setAttachment(null);
          } catch (cause) {
            setNotice({ tone: "error", text: `Message sent, but the attachment failed: ${cause instanceof Error ? cause.message : "upload failed"}` });
            return;
          }
        }
        setNotice({ tone: "info", text: `Sent to ${room.title}.` });
      } catch (cause) {
        setNotice({ tone: "error", text: cause instanceof Error ? cause.message : "Message could not be sent." });
      } finally {
        setSending(false);
      }
    })();
  };

  const openApp = bridge ? () => void bridge.openApp() : () => window.location.assign("/app/");

  if (identity.state === "loading" || (actorId && directory.loading && workspaces.length === 0)) {
    return <PanelFrame><p className="text-sm text-[var(--ink-2)]">Loading…</p></PanelFrame>;
  }
  if (identity.state === "signed-out" || identity.state === "error") {
    return (
      <PanelFrame>
        <PanelEmpty
          title={identity.state === "signed-out" ? "Sign in to Shiba" : "Shiba is not reachable"}
          description={identity.state === "signed-out" ? "Sign in from the main Shiba window, then open the quick panel again." : "Check the connection and open the quick panel again."}
          action={{ label: "Open Shiba", onSelect: openApp }}
        />
      </PanelFrame>
    );
  }
  if (!actorId || workspaces.length === 0) {
    return (
      <PanelFrame>
        <PanelEmpty
          title="The quick panel sends to a team chat"
          description="Create or join a team workspace in Shiba. Messages from this panel go to one of its group chats."
          action={{ label: "Open Shiba", onSelect: openApp }}
        />
      </PanelFrame>
    );
  }

  const voiceLabel = voice.recording ? "Stop dictation" : "Dictate";
  return (
    <PanelFrame>
      <form onSubmit={send} className="flex min-h-0 flex-1 flex-col gap-3" aria-label="Quick message">
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="quick-panel-workspace">Workspace</label>
          <select
            id="quick-panel-workspace"
            value={workspaceId}
            onChange={(event) => setWorkspaceId(event.target.value)}
            className="min-h-11 min-w-0 flex-1 rounded-md border border-[var(--line)] bg-[var(--card)] px-2 text-[13px] text-[var(--fg)]"
          >
            {workspaces.map((item) => (
              <option key={item.workspaceId} value={item.workspaceId}>{item.name}</option>
            ))}
          </select>
          <label className="sr-only" htmlFor="quick-panel-room">Group chat</label>
          <select
            id="quick-panel-room"
            value={roomId}
            disabled={!rooms || rooms.length === 0}
            onChange={(event) => {
              setRoomId(event.target.value);
              rememberRoom(workspaceId, event.target.value);
            }}
            className="min-h-11 min-w-0 flex-1 rounded-md border border-[var(--line)] bg-[var(--card)] px-2 text-[13px] text-[var(--fg)] disabled:opacity-50"
          >
            {rooms === null ? <option value="">Loading group chats…</option> : null}
            {rooms?.length === 0 ? <option value="">No group chats in this workspace</option> : null}
            {rooms?.map((item) => (
              <option key={item.roomId} value={item.roomId}>{item.title}</option>
            ))}
          </select>
        </div>
        <label className="sr-only" htmlFor="quick-panel-message">Message</label>
        <textarea
          id="quick-panel-message"
          ref={textarea}
          value={text}
          maxLength={MAX_MESSAGE_CHARS}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          placeholder={room ? `Message ${room.title}…` : "Choose a group chat"}
          className="min-h-0 flex-1 resize-none rounded-md border border-[var(--line)] bg-[var(--card)] px-3 py-2 text-sm text-[var(--fg)]"
        />
        {attachment ? (
          <div className="flex items-center gap-2 rounded-md border border-[var(--line)] px-2 py-1 text-[12px] text-[var(--ink)]">
            <Paperclip aria-hidden className="size-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{attachment.name}</span>
            <button
              type="button"
              aria-label={`Remove ${attachment.name}`}
              onClick={() => {
                setAttachment(null);
                if (fileInput.current) fileInput.current.value = "";
              }}
              className="inline-flex size-11 items-center justify-center rounded-md hover:bg-[var(--card-hover)]"
            >
              <X aria-hidden className="size-3.5" />
            </button>
          </div>
        ) : null}
        <div className="flex items-center gap-2">
          <label className="inline-flex size-11 cursor-pointer items-center justify-center rounded-md border border-[var(--line)] text-[var(--ink)] hover:bg-[var(--card-hover)]" title="Attach file">
            <Paperclip aria-hidden className="size-4" />
            <span className="sr-only">Attach file</span>
            <input
              ref={fileInput}
              type="file"
              className="sr-only"
              onChange={(event) => setAttachment(event.currentTarget.files?.[0] ?? null)}
            />
          </label>
          {bridge ? (
            <button
              type="button"
              onClick={takeScreenshot}
              title="Screenshot"
              className="inline-flex size-11 items-center justify-center rounded-md border border-[var(--line)] text-[var(--ink)] hover:bg-[var(--card-hover)]"
            >
              <Camera aria-hidden className="size-4" />
              <span className="sr-only">Screenshot</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={voice.toggle}
            disabled={voice.busy || sending}
            aria-pressed={voice.recording}
            title={voiceLabel}
            className="inline-flex size-11 items-center justify-center rounded-md border border-[var(--line)] text-[var(--ink)] hover:bg-[var(--card-hover)] disabled:opacity-50 aria-pressed:border-[var(--destructive)] aria-pressed:text-[var(--destructive)]"
          >
            {voice.busy ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : voice.recording ? <Square aria-hidden className="size-4" /> : <Mic aria-hidden className="size-4" />}
            <span className="sr-only">{voiceLabel}</span>
          </button>
          <p role="status" className="min-w-0 flex-1 truncate text-[12px] text-[var(--ink-2)]">
            {voice.recording ? "Listening… press the dictation shortcut or Stop when you are done." : voice.busy ? "Transcribing…" : ""}
          </p>
          <button type="submit" disabled={!canSend} className={primaryButtonClass}>
            {sending ? "Sending…" : "Send"}
          </button>
        </div>
        {voice.error || notice ? (
          <p role={notice?.tone === "error" || voice.error ? "alert" : "status"} className={`text-[12px] ${notice?.tone === "info" && !voice.error ? "text-[var(--ink-2)]" : "text-[var(--destructive)]"}`}>
            {voice.error ?? notice?.text}
          </p>
        ) : null}
        {attachment && !text.trim() ? (
          <p className="text-[12px] text-[var(--ink-2)]">Write a message to send with the attachment.</p>
        ) : null}
      </form>
    </PanelFrame>
  );
}

function PanelFrame({ children }: { children: JSX.Element | JSX.Element[] }): JSX.Element {
  return (
    <main aria-label="Shiba quick panel" className="flex h-dvh flex-col bg-[var(--bg)] p-3 text-[var(--fg)]">
      {children}
    </main>
  );
}

function PanelEmpty({ title, description, action }: { title: string; description: string; action: { label: string; onSelect: () => void } }): JSX.Element {
  return (
    <section className="m-auto flex max-w-sm flex-col items-center gap-2 text-center">
      <h1 className="text-[15px] font-semibold">{title}</h1>
      <p className="text-[13px] text-[var(--ink-2)]">{description}</p>
      <button type="button" onClick={action.onSelect} className={`${primaryButtonClass} mt-2`}>{action.label}</button>
    </section>
  );
}
