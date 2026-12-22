// @vitest-environment happy-dom
import type { DesktopCaptureResult, QuickPanelIntent, ShibaQuickPanelBridge } from "@shiba/shared";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuickPanel } from "./QuickPanel";

const WORKSPACE = "ws_aaaaaaaaaaaaaaaaaaaaaaaa";
const OTHER_WORKSPACE = "ws_bbbbbbbbbbbbbbbbbbbbbbbb";
const ACTOR = "ana@example.com";

type Call = { url: string; method: string; headers: Headers; body: unknown };

function mockServer(options: { whoami?: number; actor?: string; workspaces?: unknown[] } = {}) {
  const calls: Call[] = [];
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, method: init.method ?? "GET", headers: new Headers(init.headers), body: init.body });
    if (url === "/api/whoami") return options.whoami === 401 ? json({ code: "better_auth" }, 401)
      : options.whoami ? json({ error: "unavailable" }, options.whoami) : json({ agent: options.actor ?? ACTOR });
    if (url === "/api/workspaces") {
      return json({
        workspaces: options.workspaces ?? [
          { workspaceId: WORKSPACE, name: "Alpha team", membership: { workspaceId: WORKSPACE, userId: ACTOR } },
          { workspaceId: OTHER_WORKSPACE, name: "Not mine", membership: { workspaceId: OTHER_WORKSPACE, userId: "eve@example.com" } },
        ],
      });
    }
    if (url === "/api/collaboration/rooms?kind=room") return json({ rooms: [{ roomId: "room_general", title: "General", kind: "room" }] });
    if (url.endsWith("/messages") && init.method === "POST") return json({ message: { messageId: "msg_server" } });
    if (url.endsWith("/attachments") && init.method === "POST") return json({ ok: true });
    if (url === "/api/voice/transcribe") return json({ ok: true, text: "ship the release notes" });
    return json({ error: "unexpected" }, 404);
  }));
  return calls;
}

function mockBridge(capture: DesktopCaptureResult = { ok: false, code: "cancelled" }) {
  let listener: ((intent: QuickPanelIntent) => void) | null = null;
  const bridge: ShibaQuickPanelBridge = {
    surface: "quick-panel",
    appVersion: "0.1.0",
    platform: "darwin",
    captureScreen: vi.fn(async () => capture),
    onIntent: vi.fn((next) => {
      listener = next;
      return () => { listener = null; };
    }),
    hide: vi.fn(async () => {}),
    openApp: vi.fn(async () => {}),
  };
  window.shibaQuickPanel = bridge;
  return { bridge, emit: (intent: QuickPanelIntent) => act(() => listener?.(intent)) };
}

const screenshot = { name: "screenshot-20261210-090507.png", type: "image/png" as const, bytes: new Uint8Array([137, 80, 78, 71]) };

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  delete window.shibaQuickPanel;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function ready() {
  await screen.findByRole("option", { name: "General" });
}

describe("QuickPanel", () => {
  it("sends to a group chat in the person's own team workspace, with that workspace named on the request", async () => {
    const calls = mockServer();
    mockBridge();
    render(<QuickPanel />);
    await ready();
    expect(screen.queryByRole("option", { name: "Not mine" })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Release is green" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Sent to General.")).toBeTruthy();
    const post = calls.find((call) => call.method === "POST");
    expect(post?.url).toBe("/api/collaboration/rooms/room_general/messages");
    expect(post?.headers.get("X-Shiba-Workspace")).toBe(WORKSPACE);
    expect(JSON.parse(String(post?.body))).toMatchObject({ body: "Release is green" });
    expect((screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).value).toBe("");
  });

  it("attaches a screenshot the shell hands over and uploads it after the message", async () => {
    const calls = mockServer();
    const { emit } = mockBridge();
    render(<QuickPanel />);
    await ready();
    emit({ kind: "attach", screenshot });
    expect(screen.getByText(screenshot.name)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "This dialog is clipped" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText("Sent to General.");
    const upload = calls.find((call) => call.url.endsWith("/attachments"));
    if (!upload) throw new Error("no attachment upload");
    expect(upload.url).toBe("/api/collaboration/rooms/room_general/messages/msg_server/attachments");
    expect(upload.headers.get("X-Shiba-Workspace")).toBe(WORKSPACE);
    expect(upload.body).toBeInstanceOf(FormData);
    const file = (upload.body as FormData).get("file") as File;
    expect(file.name).toBe(screenshot.name);
    expect(file.type).toBe("image/png");
    expect(screen.queryByText(screenshot.name)).toBeNull();
  });

  it("takes a screenshot only through the shell and explains a refusal", async () => {
    mockServer();
    const { bridge } = mockBridge({ ok: false, code: "permission_denied" });
    render(<QuickPanel />);
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Screenshot" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("screen recording permission"));
    expect(bridge.captureScreen).toHaveBeenCalledOnce();
  });

  it("toggles dictation when the shell says so and puts the transcript in the message", async () => {
    const calls = mockServer();
    const { emit } = mockBridge();
    const track = { stop: vi.fn() };
    vi.stubGlobal("navigator", { ...navigator, mediaDevices: { getUserMedia: vi.fn(async () => ({ getTracks: () => [track] })) } });
    class FakeRecorder {
      mimeType = "audio/webm";
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {}
      stop() {
        this.ondataavailable?.({ data: new Blob(["audio"]) });
        this.onstop?.();
      }
    }
    vi.stubGlobal("MediaRecorder", FakeRecorder);
    render(<QuickPanel />);
    await ready();
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Note:" } });
    emit({ kind: "dictate" });
    expect(await screen.findByText(/Listening/)).toBeTruthy();
    emit({ kind: "dictate" });
    await waitFor(() =>
      expect((screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).value).toBe("Note: ship the release notes"),
    );
    expect(track.stop).toHaveBeenCalled();
    expect(calls.some((call) => call.url === "/api/voice/transcribe" && call.method === "POST")).toBe(true);
  });

  it("stops recording instead of hiding on Escape, and stops when the panel is hidden", async () => {
    mockServer();
    const { bridge, emit } = mockBridge();
    const track = { stop: vi.fn() };
    vi.stubGlobal("navigator", { ...navigator, mediaDevices: { getUserMedia: vi.fn(async () => ({ getTracks: () => [track] })) } });
    vi.stubGlobal("MediaRecorder", class {
      mimeType = "audio/webm";
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {}
      stop() {
        this.onstop?.();
      }
    });
    render(<QuickPanel />);
    await ready();
    emit({ kind: "dictate" });
    await screen.findByText(/Listening/);
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(track.stop).toHaveBeenCalledOnce());
    expect(bridge.hide).not.toHaveBeenCalled();

    emit({ kind: "dictate" });
    await screen.findByText(/Listening/);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => expect(track.stop).toHaveBeenCalledTimes(2));
  });

  it("points a person without a team workspace back to Shiba", async () => {
    mockServer({ workspaces: [] });
    const { bridge } = mockBridge();
    render(<QuickPanel />);
    expect(await screen.findByText("The quick panel sends to a team chat")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open Shiba" }));
    expect(bridge.openApp).toHaveBeenCalledOnce();
  });

  it("asks a signed-out person to sign in from the main window", async () => {
    mockServer({ whoami: 401 });
    mockBridge();
    render(<QuickPanel />);
    expect(await screen.findByText("Sign in to Shiba")).toBeTruthy();
  });

  it("lets a person who signed in from the main window use the panel when it opens again", async () => {
    const server = { whoami: 401 as number | undefined };
    mockServer(server);
    mockBridge();
    render(<QuickPanel />);
    expect(await screen.findByText("Sign in to Shiba")).toBeTruthy();
    server.whoami = undefined;
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await ready();
  });

  it("drops the draft and attachment when another person signs in on the same computer", async () => {
    const server: { actor: string; workspaces?: unknown[] } = { actor: ACTOR };
    mockServer(server);
    const { emit } = mockBridge();
    render(<QuickPanel />);
    await ready();
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Ana's private draft" } });
    emit({ kind: "attach", screenshot });
    server.actor = "eve@example.com";
    act(() => { window.dispatchEvent(new Event("focus")); });
    await screen.findByRole("option", { name: "Not mine" });
    await ready();
    expect((screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).value).toBe("");
    expect(screen.queryByText(screenshot.name)).toBeNull();
    expect(screen.queryByRole("option", { name: "Alpha team" })).toBeNull();
  });

  it("gives a screenshot that arrives during the account check to the checked account only", async () => {
    const server: { actor: string; whoami?: number } = { actor: ACTOR };
    mockServer(server);
    const { emit } = mockBridge();
    render(<QuickPanel />);
    await ready();
    const reopen = () => {
      act(() => { window.dispatchEvent(new Event("focus")); });
      emit({ kind: "attach", screenshot });
    };
    server.actor = "eve@example.com";
    reopen();
    expect(screen.queryByText(screenshot.name)).toBeNull();
    await screen.findByRole("option", { name: "Not mine" });
    expect(await screen.findByText(screenshot.name)).toBeTruthy();
    server.whoami = 401;
    reopen();
    await screen.findByText("Sign in to Shiba");
    server.whoami = undefined;
    act(() => { window.dispatchEvent(new Event("focus")); });
    await ready();
    expect(screen.queryByText(screenshot.name)).toBeNull();
  });

  it("sends nothing while it still checks who is signed in", async () => {
    const calls = mockServer();
    mockBridge();
    render(<QuickPanel />);
    await ready();
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Ana's private draft" } });
    let answer: (response: Response) => void = () => {};
    vi.mocked(fetch).mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    act(() => { window.dispatchEvent(new Event("focus")); });
    const send = () => screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
    const form = send().form;
    if (!form) throw new Error("no form");
    fireEvent.submit(form);
    await act(async () => {});
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
    await act(async () => { answer(new Response(JSON.stringify({ agent: ACTOR }), { status: 200 })); });
    await waitFor(() => expect(send().disabled).toBe(false));
  });

  it("keeps the same person's draft when the panel opens again, even if the account check fails", async () => {
    const server: { whoami?: number } = {};
    const calls = mockServer(server);
    mockBridge();
    render(<QuickPanel />);
    await ready();
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Half a thought" } });
    for (const status of [undefined, 503]) {
      server.whoami = status;
      const checks = () => calls.filter((call) => call.url === "/api/whoami").length;
      const before = checks();
      act(() => { window.dispatchEvent(new Event("focus")); });
      await waitFor(() => expect(checks()).toBe(before + 1));
      await act(async () => {});
      expect((screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).value).toBe("Half a thought");
    }
  });

  it("hides on Escape", async () => {
    mockServer();
    const { bridge } = mockBridge();
    render(<QuickPanel />);
    await ready();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(bridge.hide).toHaveBeenCalledOnce();
  });
});
