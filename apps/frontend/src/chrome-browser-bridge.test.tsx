// @vitest-environment happy-dom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChromeBrowserBridge } from "./chrome-browser-bridge";

afterEach(cleanup);

beforeEach(() => {
  vi.stubGlobal("chrome", { runtime: { sendMessage: (_id: string, _message: unknown, callback: (value: unknown) => void) => callback({ ok: true }) } });
});

it("mediates the selected private session rather than always the default thread", async () => {
  const fetched: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    fetched.push(String(input));
    return Response.json({ version: 1, state: "running", commands: [] });
  }));
  render(<ChromeBrowserBridge sessionId="thread abc" />);
  await waitFor(() => expect(fetched).toContain("/api/chrome-browser/pending?session=thread%20abc"));
});

it("keeps the default thread queryless", async () => {
  const fetched: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    fetched.push(String(input));
    return Response.json({ version: 1, state: "running", commands: [] });
  }));
  render(<ChromeBrowserBridge sessionId="default" />);
  await waitFor(() => expect(fetched).toContain("/api/chrome-browser/pending"));
});

it("leaves the commands for another browser until this page's extension answers", async () => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal("chrome", undefined);
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => Response.json({ state: "idle", commands: [] }));
    vi.stubGlobal("fetch", fetchMock);
    render(<ChromeBrowserBridge />);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchMock).not.toHaveBeenCalled();
    vi.stubGlobal("chrome", { runtime: { sendMessage: (_id: string, _message: unknown, callback: (value: unknown) => void) => callback({ ok: true }) } });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fetchMock).toHaveBeenCalledWith("/api/chrome-browser/pending", { cache: "no-store" });
  } finally {
    vi.useRealTimers();
  }
});

it("stops the reads when the extension no longer answers", async () => {
  vi.useFakeTimers();
  try {
    let reply: unknown = { ok: true };
    vi.stubGlobal("chrome", { runtime: { sendMessage: (_id: string, _message: unknown, callback: (value: unknown) => void) => callback(reply) } });
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => Response.json({ state: "idle", commands: [] }));
    vi.stubGlobal("fetch", fetchMock);
    render(<ChromeBrowserBridge />);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    reply = undefined;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});
