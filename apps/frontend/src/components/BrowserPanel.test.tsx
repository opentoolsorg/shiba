// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrowserPanel, EmployeeBrowserPanel } from "./BrowserPanel";

const live = {
  state: "live", url: "https://portal.example.test/sign-in",
  image: "ZGVtby1mcmFtZQ==", width: 1000, height: 700,
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("BrowserPanel", () => {
  it("watches read-only until takeover, then sends scaled viewport input and supports handback and stop", async () => {
    const sent: unknown[] = [];
    const fetchMock = vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method !== "POST") return Response.json(live);
      const action = JSON.parse(String(init.body));
      sent.push(action);
      if (action.action === "stop") return Response.json({ state: "closed" });
      if (action.action === "handback") return Response.json({ state: "live" });
      return Response.json({ state: "paused", controlling: true });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<BrowserPanel sessionId="default" />);
    expect(await screen.findByText(live.url)).toBeTruthy();
    const image = screen.getByRole("img", { name: "Browser viewport" });
    fireEvent.click(image, { clientX: 150, clientY: 105 });
    expect(sent).toEqual([]);
    expect(fetchMock).toHaveBeenCalledWith("/api/sessions/browser", expect.objectContaining({ cache: "no-store", credentials: "same-origin" }));

    fireEvent.click(screen.getByRole("button", { name: "Take over" }));
    expect(await screen.findByText(/You’re in control/)).toBeTruthy();
    const viewport = screen.getByRole("img", { name: "Browser viewport" });
    vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 70, 500, 350));
    await act(async () => fireEvent.click(viewport, { detail: 1, clientX: 150, clientY: 105 }));
    const wheel = new WheelEvent("wheel", { deltaX: 15, deltaY: 100, cancelable: true });
    Object.defineProperties(wheel, { clientX: { value: 150 }, clientY: { value: 105 } });
    await act(async () => fireEvent(viewport, wheel));
    expect(wheel.defaultPrevented).toBe(true);

    const text = screen.getByLabelText<HTMLInputElement>("Text to send");
    fireEvent.change(text, { target: { value: "fixture text" } });
    await act(async () => fireEvent.submit(text.form!));
    expect(text.value).toBe("");
    fireEvent.change(screen.getByLabelText("Key to press"), { target: { value: "PageDown" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Send key" })));
    expect(sent).toEqual([
      { action: "takeover" },
      { action: "input", input: { kind: "click", x: 100, y: 70 } },
      { action: "input", input: { kind: "scroll", x: 100, y: 70, deltaX: 30, deltaY: 200 } },
      { action: "input", input: { kind: "text", text: "fixture text" } },
      { action: "input", input: { kind: "key", key: "PageDown" } },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Hide browser preview" }));
    expect(screen.queryByRole("img", { name: "Browser viewport" })).toBeNull();
    expect(screen.queryByLabelText("Text to send")).toBeNull();
    expect(screen.getByRole("button", { name: "Hand back" })).toBeTruthy();
    expect(screen.getByText(live.url)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show browser preview" }));
    expect(screen.getByRole("img", { name: "Browser viewport" })).toBeTruthy();
    expect(sent).toHaveLength(5);

    fireEvent.click(screen.getByRole("button", { name: "Hand back" }));
    await screen.findByRole("button", { name: "Take over" });
    expect(screen.queryByLabelText("Text to send")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop browser" }));
    expect(await screen.findByText("Closed")).toBeTruthy();
    expect(screen.queryByRole("img", { name: "Browser viewport" })).toBeNull();
    expect(sent.slice(-2)).toEqual([{ action: "handback" }, { action: "stop" }]);
  });

  it("refreshes every 1.75 seconds, scopes a named session, and never controls someone else’s pause", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (_path: string) => Response.json({ state: "none" }));
    fetchMock.mockResolvedValueOnce(Response.json({ state: "none" }));
    fetchMock.mockResolvedValueOnce(Response.json({ ...live, state: "paused", controlling: false }));
    vi.stubGlobal("fetch", fetchMock);
    const view = render(<BrowserPanel sessionId="thread-1" />);
    await act(async () => {});
    expect(screen.getByText("No session")).toBeTruthy();
    await act(async () => vi.advanceTimersByTimeAsync(1749));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
      "/api/sessions/browser?session=thread-1", "/api/sessions/browser?session=thread-1",
    ]);
    expect(screen.getByText("Paused")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Take over" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Hand back" })).toBeNull();
    expect(screen.queryByLabelText("Text to send")).toBeNull();

    view.rerender(<BrowserPanel sessionId="thread 2" />);
    expect(screen.queryByText(live.url)).toBeNull();
    await act(async () => {});
    expect(fetchMock.mock.calls.at(-1)?.[0]).toBe("/api/sessions/browser?session=thread%202");
    view.unmount();
    await act(async () => vi.advanceTimersByTimeAsync(1750));
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("checks a closed browser less often in a quiet chat, and closely again once a response runs", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (_path: string) => Response.json({ state: "none" }));
    vi.stubGlobal("fetch", fetchMock);
    const view = render(<BrowserPanel sessionId="default" quiet />);
    await act(async () => vi.advanceTimersByTimeAsync(9_000));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(1_750));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    view.rerender(<BrowserPanel sessionId="default" quiet={false} />);
    await act(async () => vi.advanceTimersByTimeAsync(1_750));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    fetchMock.mockImplementation(async () => Response.json(live));
    view.rerender(<BrowserPanel sessionId="default" quiet />);
    await act(async () => vi.advanceTimersByTimeAsync(1_750));
    expect(screen.getByText("Live")).toBeTruthy();
    await act(async () => vi.advanceTimersByTimeAsync(17_500));
    expect(fetchMock).toHaveBeenCalledTimes(14);
  });

  it("asks for no frame in a hidden tab and asks at once on return", async () => {
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    try {
      const fetchMock = vi.fn(async (_path: string) => Response.json(live));
      vi.stubGlobal("fetch", fetchMock);
      render(<BrowserPanel sessionId="default" />);
      await act(async () => {});
      visibility.mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      await act(async () => vi.advanceTimersByTimeAsync(20_000));
      expect(fetchMock).toHaveBeenCalledTimes(1);
      visibility.mockReturnValue("visible");
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      visibility.mockRestore();
    }
  });

  it("does not let a poll begun before takeover override the action result", async () => {
    vi.useFakeTimers();
    let stale!: (response: Response) => void;
    const fetchMock = vi.fn(async (_path: string, init?: RequestInit) =>
      init?.method === "POST" ? Response.json({ state: "paused", controlling: true }) : Response.json(live),
    );
    fetchMock.mockResolvedValueOnce(Response.json(live));
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => { stale = resolve; }));
    vi.stubGlobal("fetch", fetchMock);
    render(<BrowserPanel sessionId="default" />);
    await act(async () => vi.advanceTimersByTimeAsync(1750));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Take over" })));
    await act(async () => stale(Response.json(live)));
    expect(screen.getByRole("button", { name: "Hand back" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Take over" })).toBeNull();
  });

  it("keeps Hand back and Stop when a read fails while the browser is open", async () => {
    vi.useFakeTimers();
    const sent: string[] = [];
    let reads = 0;
    vi.stubGlobal("fetch", vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        sent.push(JSON.parse(String(init.body)).action);
        return Response.json({ state: "closed" });
      }
      return ++reads === 1 ? Response.json({ ...live, state: "paused", controlling: true }) : Response.json({ error: "x" }, { status: 409 });
    }));
    render(<BrowserPanel sessionId="default" />);
    await act(async () => vi.advanceTimersByTimeAsync(1750));
    expect(screen.getByRole("alert").textContent).toContain("couldn’t be reached");
    expect(screen.getByRole("button", { name: "Hand back" })).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Stop browser" })));
    expect(sent).toEqual(["stop"]);
    expect(screen.queryByRole("button", { name: "Stop browser" })).toBeNull();
  });

  it("says when a page has no address to show", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...live, url: "" })));
    render(<BrowserPanel sessionId="default" />);
    expect(await screen.findByText(/This page did not load/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Take over" })).toBeTruthy();
  });

  it("stops at once while another action waits", async () => {
    const sent: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method !== "POST") return Response.json({ ...live, state: "paused", controlling: true });
      const { action } = JSON.parse(String(init.body));
      sent.push(action);
      return action === "stop" ? Response.json({ state: "closed" }) : new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    }));
    render(<EmployeeBrowserPanel employeeId="cag-1" name="Ledger" />);
    fireEvent.click(await screen.findByRole("button", { name: "Send key" }));
    fireEvent.click(screen.getByRole("button", { name: "Stop browser" }));
    expect(await screen.findByText("Closed")).toBeTruthy();
    expect(sent).toEqual(["input", "stop"]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("moves the focus to the control that replaces the pressed one", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method !== "POST") return Response.json(live);
      return JSON.parse(String(init.body)).action === "takeover" ? Response.json({ state: "paused", controlling: true }) : Response.json({ state: "live" });
    }));
    render(<BrowserPanel sessionId="default" />);
    for (const [pressed, next] of [["Take over", "Hand back"], ["Hand back", "Take over"]] as const) {
      const button = await screen.findByRole("button", { name: pressed });
      button.focus();
      fireEvent.click(button);
      const follower = await screen.findByRole("button", { name: next });
      expect(document.activeElement).toBe(follower);
    }
  });

  it("tells a person on the employee page that the browser is closed, and stays out of the way in a chat", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ state: "closed" })));
    render(<EmployeeBrowserPanel employeeId="cag-1" name="Ledger" />);
    expect(screen.getByRole("region", { name: "Browser" }).textContent).toContain("Checking…");
    expect(await screen.findByText("Ask Ledger to open a site to start a new session.")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Browser" }).textContent).toContain("Closed");
    cleanup();
    render(<BrowserPanel sessionId="default" />);
    await act(async () => {});
    expect(screen.queryByRole("region", { name: "Browser" })).toBeNull();
  });

  it("does not send a person on the employee page to Chat when no browser was open", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ state: "none" })));
    render(<EmployeeBrowserPanel employeeId="cag-1" name="Ledger" />);
    expect(await screen.findByText("Ask Ledger to open a site.")).toBeTruthy();
  });
});
