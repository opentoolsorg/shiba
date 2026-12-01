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
