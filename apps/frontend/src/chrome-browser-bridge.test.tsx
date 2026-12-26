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

/** A server with waiting commands, and an extension that works on each one until `finish`. */
function runningCommands(ids: string[]) {
  const sent: Array<{ type: string; commandId?: string; command?: { id: string } }> = [];
  const reads: string[] = [];
  const statuses: Record<string, string | undefined> = {};
  const answers = new Map<string, (value: unknown) => void>();
  const now = Date.now();
  let waiting = ids.map((id) => ({ version: 1, id, createdAt: now, expiresAt: now + 120_000, session: "default", input: { action: "read" } }));
  vi.stubGlobal("chrome", { runtime: { sendMessage: (_id: string, message: (typeof sent)[number], callback: (value: unknown) => void) => {
    sent.push(message);
    if (message.command) answers.set(message.command.id, callback);
    else callback(message.type === "shiba.cancel" ? { ok: false, error: "Unknown extension message." } : { ok: true });
  } } });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("/api/chrome-browser/command")) {
      reads.push(url);
      const status = statuses[url.split("id=")[1] ?? ""];
      if (!status) throw new Error("offline");
      return Response.json({ status });
    }
    const commands = waiting;
    waiting = [];
    return Response.json({ state: "active", commands });
  }));
  const finish = (id: string) => answers.get(id)?.({ ok: true, commandId: id, result: { ok: true, action: "read" } });
  const ofType = (type: string) => sent.filter((message) => message.type === type);
  return { reads, statuses, finish, ofType };
}
const FIRST = "a".repeat(32);
const SECOND = "b".repeat(32);

it("tells the extension once when a chat stop cancels the running action", async () => {
  vi.useFakeTimers();
  try {
    const { reads, statuses, finish, ofType } = runningCommands([FIRST]);
    render(<ChromeBrowserBridge sessionId="thread abc" />);
    // The first read fails, and the action goes on.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(reads).toEqual([`/api/chrome-browser/command?session=thread%20abc&id=${FIRST}`]);
    statuses[FIRST] = "claimed";
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ofType("shiba.cancel")).toEqual([]);
    statuses[FIRST] = "cancelled";
    await vi.advanceTimersByTimeAsync(5_000);
    expect(ofType("shiba.cancel")).toEqual([{ version: 1, type: "shiba.cancel", commandId: FIRST }]);
    expect(reads).toHaveLength(3);
    finish(FIRST);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(reads).toHaveLength(3);
  } finally {
    vi.useRealTimers();
  }
});

it("does not start a later action that a chat stop already cancelled", async () => {
  vi.useFakeTimers();
  try {
    const { statuses, finish, ofType } = runningCommands([FIRST, SECOND]);
    render(<ChromeBrowserBridge />);
    await vi.advanceTimersByTimeAsync(0);
    statuses[SECOND] = "cancelled";
    finish(FIRST);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(ofType("shiba.command").map((message) => message.command?.id)).toEqual([FIRST]);
  } finally {
    vi.useRealTimers();
  }
});

it("still tells the extension about a stop after another chat was opened, and then reads nothing more", async () => {
  vi.useFakeTimers();
  try {
    const { reads, statuses, finish, ofType } = runningCommands([FIRST]);
    statuses[FIRST] = "claimed";
    const { rerender } = render(<ChromeBrowserBridge sessionId="first" />);
    await vi.advanceTimersByTimeAsync(1_000);
    rerender(<ChromeBrowserBridge sessionId="second" />);
    statuses[FIRST] = "cancelled";
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ofType("shiba.cancel")).toEqual([{ version: 1, type: "shiba.cancel", commandId: FIRST }]);
    expect(reads.at(-1)).toContain("session=first");
    finish(FIRST);
    const { length } = reads;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(reads).toHaveLength(length);
  } finally {
    vi.useRealTimers();
  }
});
