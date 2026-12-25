// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RoomComputerPanel, RunComputerPanel } from "./RunComputerPanel";

const frame = "iVBORw0KGgo=";
const runId = "web:owner/a";
const sessionId = "session & one";
const url = "/api/runs/web%3Aowner%2Fa/screen?session=session+%26+one";
const actionRequest = (body: object) => expect.objectContaining({ method: "POST", body: JSON.stringify(body) });
const screenResponse = (control: "agent" | "you" | "other" = "agent") =>
  Response.json({ ok: true, control, screenshotBase64: frame });
const flush = () => act(() => vi.advanceTimersByTimeAsync(0));
class FakeEventSource {
  static instances: FakeEventSource[] = [];
  listeners = new Map<string, Array<(event: unknown) => void>>();
  closed = false;
  readyState = 0;
  constructor(readonly url: string) { FakeEventSource.instances.push(this); }
  addEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  close() { this.closed = true; }
  emit(type: string, data: unknown) {
    for (const listener of this.listeners.get(type) ?? []) listener({ data: JSON.stringify(data) });
  }
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("RunComputerPanel", () => {
  it("watches, takes control, maps displayed points to desktop pixels, sends input and releases", async () => {
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (body.action?.type === "shot") return screenResponse();
      return Response.json({ ok: true, control: body.control === "done" ? "agent" : "you" });
    });
    vi.stubGlobal("fetch", fetcher);
    render(<RunComputerPanel runId={runId} sessionId={sessionId} status="running" />);
    await flush();
    const image = screen.getByRole<HTMLImageElement>("img", { name: "Live view of the run desktop" });
    expect(image.getAttribute("src")).toBe(`data:image/png;base64,${frame}`);
    expect(fetcher).toHaveBeenCalledWith(url, actionRequest({ action: { type: "shot" } }));
    const viewport = screen.getByRole<HTMLButtonElement>("button", { name: "Cloud computer screen" });
    expect(viewport.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Take control" }));
    await flush();
    expect(screen.getByText("You have control")).toBeTruthy();
    expect(fetcher).toHaveBeenCalledWith(url, actionRequest({ control: "take", reason: "other" }));
    expect(viewport.disabled).toBe(false);
    Object.defineProperties(image, { naturalWidth: { value: 1280 }, naturalHeight: { value: 800 } });
    vi.spyOn(image, "getBoundingClientRect").mockReturnValue(new DOMRect(80, 20, 640, 400));
    fireEvent.click(viewport, { clientX: 400, clientY: 120, detail: 1 });
    fireEvent.contextMenu(viewport, { clientX: 719, clientY: 419 });
    fireEvent.keyDown(viewport, { key: "ArrowDown", ctrlKey: true });
    fireEvent.keyDown(viewport, { key: "Tab" });
    fireEvent.wheel(viewport, { deltaX: -120, deltaY: 240 });
    const text = screen.getByRole("textbox", { name: "Text to send to the cloud computer" });
    fireEvent.change(text, { target: { value: "Hello, world" } });
    fireEvent.click(screen.getByRole("button", { name: "Send text" }));
    await flush();
    expect(fetcher.mock.calls.map(([, init]) => JSON.parse(String(init.body))).slice(2)).toEqual([
      { action: { type: "click", x: 640, y: 200, button: "left" } },
      { action: { type: "click", x: 1278, y: 798, button: "right" } },
      { action: { type: "key", keys: "ctrl+Down" } },
      { action: { type: "scroll", dx: -120, dy: 240 } },
      { action: { type: "type", text: "Hello, world" } },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Done — return to agent" }));
    await flush();
    expect(screen.getByText("Agent has control")).toBeTruthy();
    expect(fetcher).toHaveBeenLastCalledWith(url, actionRequest({ control: "done", reason: "other" }));
    expect(viewport.disabled).toBe(true);
  });

  it("renders low-latency JPEG stream frames and control state without screenshot polling", async () => {
    FakeEventSource.instances = [];
    vi.stubGlobal("EventSource", FakeEventSource);
    const fetcher = vi.fn(async () => screenResponse());
    vi.stubGlobal("fetch", fetcher);
    render(<RunComputerPanel runId={runId} sessionId={sessionId} status="running" />);
    const source = FakeEventSource.instances[0]!;
    expect(source.url).toBe("/api/runs/web%3Aowner%2Fa/screen/stream?session=session+%26+one");
    act(() => {
      source.emit("ready", { type: "ready" });
      source.emit("frame", { type: "frame", jpegBase64: "/9j/4AAQSkZJRg==" });
      source.emit("control", { control: "you" });
    });
    await flush();
    const image = screen.getByRole<HTMLImageElement>("img", { name: "Live view of the run desktop" });
    expect(image.getAttribute("src")).toBe("data:image/jpeg;base64,/9j/4AAQSkZJRg==");
    expect(screen.getByText("You have control")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Cloud computer screen" }).disabled).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("sends the selected sign-in reason with takeover and Done", async () => {
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (body.action?.type === "shot") return screenResponse();
      return Response.json({ ok: true, control: body.control === "done" ? "agent" : "you", takeoverReason: "sign_in" });
    });
    vi.stubGlobal("fetch", fetcher);
    render(<RunComputerPanel runId={runId} sessionId={sessionId} status="running" />);
    await flush();
    fireEvent.change(screen.getByRole("combobox", { name: "Manual step reason" }), { target: { value: "sign_in" } });
    fireEvent.click(screen.getByRole("button", { name: "Take control" }));
    await flush();
    expect(fetcher).toHaveBeenCalledWith(url, actionRequest({ control: "take", reason: "sign_in" }));
    fireEvent.click(screen.getByRole("button", { name: "Done — return to agent" }));
    await flush();
    expect(fetcher).toHaveBeenLastCalledWith(url, actionRequest({ control: "done", reason: "sign_in" }));
  });

  it("zooms the screen viewer and resets without disturbing remote input", async () => {
    const fetcher = vi.fn(async () => screenResponse("agent"));
    vi.stubGlobal("fetch", fetcher);
    render(<RunComputerPanel runId={runId} status="running" />);
    await flush();
    const remote = screen.getByRole("button", { name: "Cloud computer screen" });
    const world = remote.parentElement as HTMLElement;
    const viewer = screen.getByLabelText("Cloud computer screen viewer");
    fireEvent.click(screen.getByRole("button", { name: "Zoom in on the computer screen" }));
    await flush();
    const zoomed = world.getAttribute("style") ?? "";
    expect(zoomed).toContain("transform");
    // happy-dom's WheelEvent ignores ctrlKey in its init dict, so patch it on.
    const pinch = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -100 });
    Object.defineProperty(pinch, "ctrlKey", { value: true });
    fireEvent(viewer, pinch);
    await flush();
    expect(world.getAttribute("style") ?? "").not.toBe(zoomed);
    fireEvent.click(screen.getByRole("button", { name: "Zoom out of the computer screen" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset the computer screen zoom" }));
    await flush();
    expect(fetcher).not.toHaveBeenCalledWith(url, actionRequest({ action: { type: "scroll", dx: 0, dy: -100 } }));
  });

  it("disables input and offers takeover again when polled control expires", async () => {
    let control: "you" | "agent" = "you";
    const fetcher = vi.fn(async () => Response.json({ ok: true, control, screenshotBase64: frame }));
    vi.stubGlobal("fetch", fetcher);
    render(<RunComputerPanel runId={runId} sessionId={sessionId} status="running" />);
    await flush();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Cloud computer screen" }).disabled).toBe(false);
    expect(screen.getByRole("textbox", { name: "Text to send to the cloud computer" })).toBeTruthy();
    control = "agent";
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(screen.getByText("Agent has control")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Cloud computer screen" }).disabled).toBe(true);
    expect(screen.queryByRole("textbox", { name: "Text to send to the cloud computer" })).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Take control" }).disabled).toBe(false);
  });

  it("keeps the picture of a room computer when a person may no longer control it", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) =>
      JSON.parse(String(init.body)).action?.type === "shot" ? screenResponse("you") : Response.json({ error: "Not allowed." }, { status: 403 })));
    const panel = (canControl: boolean) => <RoomComputerPanel roomId="room" handoffId="task" status="running" canControl={canControl} />;
    const { rerender } = render(panel(true));
    await flush();
    const viewport = () => screen.getByRole<HTMLButtonElement>("button", { name: "Cloud computer screen" });
    fireEvent.keyDown(viewport(), { key: "ArrowDown" });
    await flush();
    expect(screen.getByText("You can watch this computer, but you can’t control it.")).toBeTruthy();
    expect(viewport().disabled).toBe(true);
    rerender(panel(false));
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(screen.getByText("You have control")).toBeTruthy();
    expect(viewport().disabled).toBe(true);
    expect(screen.getByRole("img", { name: "Live view of the run desktop" })).toBeTruthy();
  });

  it("respects another controller, including a conflict while taking control", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(screenResponse())
      .mockResolvedValueOnce(Response.json({ control: "other" }, { status: 409 }));
    vi.stubGlobal("fetch", fetcher);
    render(<RunComputerPanel runId={runId} status="running" />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Take control" }));
    await flush();
    expect(screen.getByText("Someone else has control")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Take control" }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Cloud computer screen" }).disabled).toBe(true);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("waits for each frame request, then stops polling and clears the frame when the run closes", async () => {
    let reply: (response: Response) => void = () => {};
    const fetcher = vi.fn()
      .mockReturnValueOnce(new Promise<Response>((resolve) => { reply = resolve; }))
      .mockResolvedValueOnce(Response.json({ error: "Only a running run has a live screen." }, { status: 409 }));
    vi.stubGlobal("fetch", fetcher);
    render(<RunComputerPanel runId={runId} status="running" />);
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(fetcher).toHaveBeenCalledTimes(1);
    await act(async () => { reply(screenResponse()); });
    expect(screen.getByRole("img")).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(screen.getByText("This cloud computer is closed.")).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("does not open a pending desktop and aborts the previous scope when the run changes", async () => {
    const fetcher = vi.fn((_url: string, _init: RequestInit) => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetcher);
    const { rerender } = render(<RunComputerPanel runId={runId} status="pending" />);
    expect(screen.getByText("The screen opens when the approved run starts.")).toBeTruthy();
    expect(fetcher).not.toHaveBeenCalled();
    rerender(<RunComputerPanel runId={runId} status="running" />);
    await flush();
    expect(fetcher).toHaveBeenCalledTimes(1);
    const signal = fetcher.mock.calls[0]?.[1].signal;
    rerender(<RunComputerPanel runId="next" status="running" />);
    expect(signal?.aborted).toBe(true);
    await flush();
    expect(fetcher).toHaveBeenLastCalledWith("/api/runs/next/screen", actionRequest({ action: { type: "shot" } }));
  });
});

describe("RunComputerPanel stream recovery", () => {
  let hidden = false;
  let shots = 0;
  const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const setHidden = async (value: boolean) => { hidden = value; await act(async () => { document.dispatchEvent(new Event("visibilitychange")); }); };
  const refreshes = async () => { const before = shots; await tick(10_000); return shots - before; };
  const stream = () => FakeEventSource.instances.at(-1)!;
  beforeEach(() => {
    hidden = false;
    shots = 0;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => hidden ? "hidden" : "visible");
  });
  afterEach(() => vi.restoreAllMocks());

  const start = (withStream: boolean) => {
    vi.stubGlobal("EventSource", withStream ? FakeEventSource : undefined);
    vi.stubGlobal("fetch", vi.fn(async () => { shots++; return Response.json({ ok: true, control: "agent", screenshotBase64: "iVBORw0KGgo=" }); }));
    render(<RunComputerPanel runId="r1" status="running" />);
  };
  it("refreshes after the tab hides twice", async () => {
    start(true); await tick(0);
    stream().emit("ready", {}); await tick(2_000);
    for (let i = 0; i < 2; i++) { await setHidden(true); await tick(3_000); await setHidden(false); await tick(0); }
    expect(await refreshes()).toBe(5);
  });
  it("refreshes after a refused reconnect", async () => {
    start(true); await tick(0);
    stream().emit("ready", {}); await tick(25_000);
    stream().readyState = 0; stream().emit("error", {}); await tick(0);
    expect(screen.getByText("Reconnecting the live screen…")).toBeTruthy();
    expect(shots).toBe(0);
    stream().readyState = 2; stream().emit("error", {}); await tick(0);
    expect(await refreshes()).toBe(5);
  });
  it("refreshes after a slow stream started, then was refused", async () => {
    start(true); await tick(4_000);
    stream().emit("ready", {}); await tick(5_000);
    stream().readyState = 2; stream().emit("error", {}); await tick(0);
    expect(await refreshes()).toBe(5);
  });
  it("refreshes without stream support after the tab hides", async () => {
    start(false); await tick(0); await setHidden(true); await tick(3_000); await setHidden(false); await tick(0);
    expect(await refreshes()).toBe(5);
  });
  it("refreshes when the panel opened in a hidden tab", async () => {
    hidden = true; start(true); await tick(5_000);
    expect(shots).toBe(0);
    await setHidden(false); await tick(0);
    expect(await refreshes()).toBe(5);
  });
});
