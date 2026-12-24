import { ChevronDown, ChevronRight, Monitor, Square } from "lucide-react";
import { type FormEvent, type JSX, useCallback, useEffect, useId, useRef, useState } from "react";
import { teamWorkspaceHeaders } from "../team-workspaces-client";
import { createCompletionDrivenPoll, documentVisibilityPause } from "../polling";
import { ToneChip } from "./ToneChip";

type BrowserState = "none" | "live" | "paused" | "closed";
type BrowserFrame = {
  state: BrowserState;
  url?: string;
  image?: string;
  width?: number;
  height?: number;
  controlling?: boolean;
  recording?: boolean;
  skillId?: string;
  steps?: number;
};
type BrowserInput =
  | { kind: "click"; x: number; y: number }
  | { kind: "scroll"; x: number; y: number; deltaX: number; deltaY: number }
  | { kind: "text"; text: string }
  | { kind: "key"; key: string };
type BrowserAction =
  | { action: "takeover" | "handback" | "stop" | "record-start" | "record-stop" }
  | { action: "input"; input: BrowserInput };

const STATUS = {
  none: { label: "No session", tone: "neutral" },
  live: { label: "Live", tone: "ok" },
  paused: { label: "Paused", tone: "pending" },
  closed: { label: "Closed", tone: "neutral" },
} as const;
const BUTTON = "inline-flex min-h-9 touch:min-h-11 items-center justify-center rounded-full border border-transparent bg-transparent px-2.5 text-[12px] font-medium text-(--muted-foreground-1) [@media(hover:hover)]:hover:bg-(--secondary) [@media(hover:hover)]:hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) disabled:opacity-50";
const FIELD = "min-h-9 touch:min-h-11 min-w-0 rounded-(--radius-control) border border-(--input-border) bg-(--input) px-2 text-xs text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)";
const KEYS = ["Enter", "Tab", "Escape", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"] as const;
const POLL_MS = 1750;
const QUIET_POLL_MS = 10_000;

async function requestFrame(endpoint: string, workspaceId: string | undefined, signal: AbortSignal, action?: BrowserAction): Promise<BrowserFrame> {
  const response = await fetch(endpoint, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
    credentials: "same-origin",
    cache: "no-store",
    headers: { ...teamWorkspaceHeaders(workspaceId), ...(action ? { "Content-Type": "application/json" } : {}) },
    ...(action ? { method: "POST", body: JSON.stringify(action) } : {}),
  });
  if (!response.ok) throw new Error(String(response.status));
  const frame = await response.json() as BrowserFrame | null;
  if (!frame || !Object.hasOwn(STATUS, frame.state)) throw new Error("Invalid browser state");
  return frame;
}

function viewportPoint(image: HTMLImageElement | null, frame: BrowserFrame, clientX: number, clientY: number) {
  const bounds = image?.getBoundingClientRect();
  const { width, height } = frame;
  if (!bounds?.width || !bounds.height || !width || !height ||
    !Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
  const scaleX = width / bounds.width;
  const scaleY = height / bounds.height;
  return {
    x: Math.min(width - 1, Math.max(0, Math.floor((clientX - bounds.left) * scaleX))),
    y: Math.min(height - 1, Math.max(0, Math.floor((clientY - bounds.top) * scaleY))),
    scaleX,
    scaleY,
  };
}

/** `quiet` says that no response runs in this chat, so a browser that is not open is checked less often. */
export function BrowserPanel({ sessionId, quiet = false }: { sessionId: string; quiet?: boolean }): JSX.Element {
  const endpoint = sessionId === "default" ? "/api/sessions/browser" : `/api/sessions/browser?session=${encodeURIComponent(sessionId)}`;
  return <LiveBrowserPanel key={endpoint} endpoint={endpoint} name="Shiba" inChat quiet={quiet} />;
}

/** The browser that one employee uses with its own saved sign-ins. */
export function EmployeeBrowserPanel({ employeeId, name, workspaceId }: { employeeId: string; name: string; workspaceId?: string }): JSX.Element {
  const endpoint = `/api/custom-agents/${encodeURIComponent(employeeId)}/browser`;
  return <LiveBrowserPanel key={`${workspaceId ?? ""}|${endpoint}`} endpoint={endpoint} workspaceId={workspaceId} name={name} quiet />;
}

function LiveBrowserPanel({ endpoint, workspaceId, name, inChat = false, quiet }: {
  endpoint: string;
  workspaceId?: string;
  /** Who uses this browser when no person controls it. */
  name: string;
  /** The chat page needs outer margins, and only its browser can save a demo as a skill. */
  inChat?: boolean;
  quiet: boolean;
}): JSX.Element {
  const titleId = useId();
  const previewId = useId();
  const [frame, setFrame] = useState<BrowserFrame | null>(null);
  const [offline, setOffline] = useState(false);
  const [actionError, setActionError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const lifecycle = useRef<AbortController | null>(null);
  const poll = useRef<AbortController | null>(null);
  const pending = useRef<AbortController | null>(null);
  /** Take over or Hand back, whichever shows. One replaces the other, so the focus must follow. */
  const controlButton = useRef<HTMLButtonElement>(null);
  const followControl = useRef(false);
  const viewport = useRef<HTMLImageElement>(null);
  const active = frame?.state === "live" || frame?.state === "paused";
  const idleAndQuiet = useRef(false);
  idleAndQuiet.current = quiet && !active && !offline;

  useEffect(() => {
    const current = new AbortController();
    lifecycle.current = current;
    let lastRead = 0;
    let closeUntil = 0;
    const refresh = async () => {
      if (pending.current || poll.current) return;
      lastRead = Date.now();
      const request = new AbortController();
      poll.current = request;
      try {
        const next = await requestFrame(endpoint, workspaceId, AbortSignal.any([current.signal, request.signal]));
        if (!request.signal.aborted && !current.signal.aborted) {
          setFrame(next);
          setOffline(false);
        }
      } catch {
        if (!request.signal.aborted && !current.signal.aborted) {
          // The browser can still be open, so the person keeps Stop and Hand back.
          setFrame((previous) => previous?.state === "live" || previous?.state === "paused" ? previous : null);
          setOffline(true);
        }
      } finally {
        if (poll.current === request) poll.current = null;
      }
    };
    void refresh();
    const reads = createCompletionDrivenPoll({
      intervalMs: POLL_MS,
      waitFirst: true,
      pause: documentVisibilityPause(),
      load: () => {
        const now = Date.now();
        // A response can end before its new browser shows here, so look closely for a while after it.
        if (!idleAndQuiet.current) closeUntil = now + QUIET_POLL_MS;
        if (now < closeUntil || now - lastRead >= QUIET_POLL_MS) return refresh();
      },
    });
    // In a quiet chat the poll can skip its turn, but a return to the tab always reads.
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      current.abort();
      poll.current = null;
      reads.stop();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [endpoint, workspaceId]);

  const send = useCallback(async (action: BrowserAction) => {
    const current = lifecycle.current;
    // A page can hold an action, so Stop does not wait for it.
    if (!current || current.signal.aborted || (pending.current && action.action !== "stop")) return;
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    followControl.current = action.action === "takeover" || action.action === "handback";
    poll.current?.abort();
    setBusy(true);
    setActionError(false);
    try {
      const next = await requestFrame(endpoint, workspaceId, AbortSignal.any([current.signal, request.signal]), action);
      if (!current.signal.aborted && !request.signal.aborted) {
        if (action.action === "takeover") setExpanded(true);
        setFrame((previous) => previous && (next.state === "live" || next.state === "paused") &&
          (!next.url || next.url === previous.url)
          ? { url: previous.url, image: previous.image, width: previous.width, height: previous.height, ...next }
          : next);
      }
    } catch {
      if (!current.signal.aborted && !request.signal.aborted) setActionError(true);
    } finally {
      if (pending.current === request) {
        pending.current = null;
        if (!current.signal.aborted) setBusy(false);
      }
    }
  }, [endpoint, workspaceId]);

  useEffect(() => {
    if (busy || !followControl.current) return;
    followControl.current = false;
    if (!document.activeElement || document.activeElement === document.body) controlButton.current?.focus();
  }, [busy]);

  const controlling = frame?.state === "paused" && frame.controlling === true;
  const hasImage = Boolean(frame?.image && frame.width && frame.height);
  useEffect(() => {
    const image = viewport.current;
    if (!expanded || !controlling || !image || !frame) return;
    const wheel = (event: WheelEvent) => {
      const point = viewportPoint(image, frame, event.clientX, event.clientY);
      if (!point) return;
      event.preventDefault();
      const multiplier = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? image.clientHeight : 1;
      const deltaX = Math.min(2000, Math.max(-2000, Math.round(event.deltaX * multiplier * point.scaleX)));
      const deltaY = Math.min(2000, Math.max(-2000, Math.round(event.deltaY * multiplier * point.scaleY)));
      if (deltaX || deltaY) void send({ action: "input", input: { kind: "scroll", x: point.x, y: point.y, deltaX, deltaY } });
    };
    image.addEventListener("wheel", wheel, { passive: false });
    return () => image.removeEventListener("wheel", wheel);
  }, [expanded, controlling, frame, send]);

  const sendText = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending.current || !controlling) return;
    const field = event.currentTarget.elements.namedItem("browser-text") as HTMLInputElement;
    const text = field.value;
    field.value = "";
    if (text) void send({ action: "input", input: { kind: "text", text } });
  };
  const image = hasImage && frame ? (
    <img
      ref={viewport}
      alt="Browser viewport"
      src={`data:image/png;base64,${frame.image}`}
      width={frame.width}
      height={frame.height}
      draggable={false}
      className="block max-h-[22dvh] w-auto max-w-full select-none object-contain sm:max-h-[26dvh]"
    />
  ) : null;

  // In a chat, an idle browser takes no space. On an employee's page a person can come from
  // a help link after the browser closed, so there the panel always says what it shows.
  const idle = inChat && !active && !offline && !actionError;
  const note = active ? "text-xs text-(--muted-foreground-1)" : inChat ? "min-w-0 flex-1 truncate text-[12px] text-(--muted-foreground-3)" : "min-w-0 basis-full text-[12px] text-(--muted-foreground-1)";

  return (
    <section aria-labelledby={titleId} hidden={idle} data-browser-expanded={active && expanded ? "" : undefined}
      className={active
        ? `${inChat ? "mx-3 mt-3 sm:mx-5 xl:mx-8" : ""} max-h-[35dvh] min-w-0 shrink-0 overflow-y-auto overscroll-contain rounded-lg border border-(--border-1) bg-(--card) sm:max-h-[44dvh]`
        : `${inChat ? "mx-3 mt-2 sm:mx-5 xl:mx-8" : ""} min-w-0 shrink-0 overflow-hidden`}>
      <div className={active
        ? "sticky top-0 z-10 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 bg-(--card) px-3 py-2"
        : "flex min-h-8 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-1 py-1"}>
        <div className={active ? "flex min-w-min flex-1 flex-wrap items-center gap-x-3 gap-y-1" : "flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1"}>
          <h2 id={titleId} className={active
            ? "inline-flex items-center gap-1.5 text-xs font-medium text-(--fg)"
            : "inline-flex items-center gap-1.5 text-[12px] font-medium text-(--muted-foreground-1)"}>
            <Monitor className={active ? "size-3.5 shrink-0" : "size-3 shrink-0"} aria-hidden="true" /> Browser
          </h2>
          <div role="status" className={active ? "" : "inline-flex items-center gap-1.5 text-[12px] text-(--muted-foreground-2)"}>
            {active ? (
              frame ? <ToneChip {...STATUS[frame.state]} /> : <ToneChip tone="neutral" label={offline ? "Unavailable" : "Checking…"} />
            ) : (
              <>
                <span className="size-1.5 rounded-full bg-(--muted-foreground-3)" aria-hidden="true" />
                <span>{frame ? STATUS[frame.state].label : offline ? "Unavailable" : "Checking…"}</span>
              </>
            )}
          </div>
          {frame?.state === "none" ? <p className={note}>{inChat ? "Turn on Browser in Chat and ask" : "Ask"} {name} to open a site.</p> : null}
          {frame?.state === "closed" ? <p className={note}>Ask {name} to open a site to start a new session.</p> : null}
        </div>
        {active ? <div className="flex flex-wrap gap-1">
          {controlling ? (
            <>
              <button ref={controlButton} type="button" className={BUTTON} disabled={busy} onClick={() => { void send({ action: "handback" }); }}>Hand back</button>
              {frame.recording ? (
                <button type="button" className={BUTTON} disabled={busy} onClick={() => { void send({ action: "record-stop" }); }}>Finish demo</button>
              ) : inChat ? (
                <button type="button" className={BUTTON} disabled={busy} onClick={() => { void send({ action: "record-start" }); }}>Record demo</button>
              ) : null}
            </>
          ) : frame.state === "live" ? (
            <button ref={controlButton} type="button" className={BUTTON} disabled={busy} onClick={() => { void send({ action: "takeover" }); }}>Take over</button>
          ) : null}
          <button type="button" className={`${BUTTON} inline-flex items-center gap-1.5`} aria-label="Stop browser" onClick={() => { void send({ action: "stop" }); }}>
            <Square className="size-3" aria-hidden="true" /> Stop
          </button>
          <button type="button" className={`${BUTTON} grid min-w-11 place-items-center p-0`} aria-label={expanded ? "Hide browser preview" : "Show browser preview"}
            title={expanded ? "Hide browser preview" : "Show browser preview"} aria-expanded={expanded} aria-controls={previewId} onClick={() => setExpanded((shown) => !shown)}>
            {expanded ? <ChevronDown className="size-4" aria-hidden="true" /> : <ChevronRight className="size-4" aria-hidden="true" />}
          </button>
        </div> : null}
      </div>
      {offline ? <p role="alert" className={active ? "px-3 pb-2 text-[12px] text-(--muted-foreground-1)" : "px-1 pb-1 text-[12px] text-(--muted-foreground-1)"}>The browser couldn’t be reached. This panel will retry automatically.</p> : null}
      {actionError ? <p role="alert" className={active ? "px-3 pb-2 text-[12px] text-(--destructive-fg)" : "px-1 pb-1 text-[12px] text-(--destructive-fg)"}>The browser didn’t accept that action. Check its current state and try again.</p> : null}
      {active ? (
        <div>
          <div className="flex min-w-0 flex-wrap justify-between gap-2 border-t border-(--border-1) px-3 py-2 text-[12px]">
            <div className="min-w-0 break-all text-(--muted-foreground-1)"><span className="sr-only">Current URL: </span>{frame.url || (frame.url === "" ? "This page did not load, or it has no public address." : "Waiting for browser address…")}</div>
            {frame.state === "paused" ? <p className="text-(--fg)">{controlling ? frame.recording ? "You’re recording a demonstration. Secrets you type are masked." : `You’re in control. ${name} is paused.` : `${name} is paused while a person controls the browser.`}</p> : null}
            {frame.skillId ? <p className="text-(--fg)">Demo drafted as a disabled skill ({frame.steps ?? 0} steps). Review it in Skills before enabling.</p> : null}
          </div>
          <div id={previewId} hidden={!expanded}>
          {expanded && image ? (
            <div className="grid justify-items-center border-t border-(--border-1) bg-(--surface-muted)">
              {controlling ? <button type="button" aria-label="Click the browser viewport; keyboard activation clicks the center" className="min-w-0 max-w-full cursor-crosshair focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--ring)"
                onClick={(event) => {
                  const bounds = viewport.current?.getBoundingClientRect();
                  const point = event.detail ? viewportPoint(viewport.current, frame, event.clientX, event.clientY)
                    : bounds && viewportPoint(viewport.current, frame, bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
                  if (point) void send({ action: "input", input: { kind: "click", x: point.x, y: point.y } });
                }}>{image}</button> : image}
            </div>
          ) : expanded ? <p className="border-t border-(--border-1) px-3 py-3 text-[12px] text-(--muted-foreground-1)">Waiting for a browser frame…</p> : null}
          {expanded && controlling ? (
            <div className="flex flex-wrap items-end gap-3 border-t border-(--border-1) p-3">
              <form className="flex min-w-0 flex-1 basis-64 items-end gap-2" onSubmit={sendText} autoComplete="off">
                <label className="grid min-w-0 flex-1 gap-1 text-[12px] text-(--muted-foreground-1)">Text to send
                  <input name="browser-text" type="password" className={FIELD} autoComplete="new-password" spellCheck={false} maxLength={2000} required />
                </label>
                <button type="submit" className={BUTTON} disabled={busy}>Send text</button>
              </form>
              <form className="flex items-end gap-2" onSubmit={(event) => {
                event.preventDefault();
                const key = new FormData(event.currentTarget).get("key");
                if (typeof key === "string") void send({ action: "input", input: { kind: "key", key } });
              }}>
                <label className="grid gap-1 text-[12px] text-(--muted-foreground-1)">Key to press
                  <select name="key" className={FIELD}>{KEYS.map((key) => <option key={key}>{key}</option>)}</select>
                </label>
                <button type="submit" className={BUTTON} disabled={busy}>Send key</button>
              </form>
            </div>
          ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
