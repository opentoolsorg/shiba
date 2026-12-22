// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { UsageBreakdown } from "@shiba/shared";
import { UsageBreakdownCard } from "./UsageBreakdownCard";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function breakdown(overrides: Partial<UsageBreakdown> = {}): UsageBreakdown {
  const row = (key: string | null, label: string, costUsd: number) => ({ key, label, costUsd, runs: 1 });
  return {
    periodDays: 30, since: 0, generatedAt: 1, scope: "team", visibility: "everyone", source: "ledger", totalUsd: 4.5, runs: 2,
    byPerson: [row("a@example.test", "a@example.test", 3), row("b@example.test", "b@example.test", 1.5)],
    byEmployee: [row("emp_1", "Ada", 4.5)],
    byThread: [row("session:default", "Main conversation", 4.5)],
    byAutomation: [row(null, "Not from an automation", 4.5)],
    byModel: [row("m1", "m1", 4.5)],
    ...overrides,
  };
}

function stub(body: unknown) {
  const urls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    urls.push(String(input));
    // The server compares the header with the address, so both name the same team.
    expect(new Headers(init?.headers).get("X-Shiba-Workspace")).toBe(new URL(String(input), "https://x.test").searchParams.get("workspace"));
    return Response.json(body);
  }));
  return urls;
}

it("shows the total and each breakdown, and reloads for another period", async () => {
  const urls = stub({ breakdown: breakdown() });
  render(<UsageBreakdownCard sessionId="s" sessionApiAvailable={false} workspaceId="ws_0123456789abcdef01234567" />);
  expect(await screen.findByText("Ada")).toBeTruthy();
  expect(screen.getAllByText("$4.50").length).toBeGreaterThan(1);
  expect(screen.getByText("Main conversation")).toBeTruthy();
  expect(urls[0]).toBe("/api/usage/breakdown?workspace=ws_0123456789abcdef01234567&days=30");
  fireEvent.click(screen.getByRole("button", { name: "7 days" }));
  await vi.waitFor(() => expect(urls.at(-1)).toBe("/api/usage/breakdown?workspace=ws_0123456789abcdef01234567&days=7"));
});

it("tells a member they see only their own spend", async () => {
  stub({ breakdown: breakdown({ visibility: "self" }) });
  render(<UsageBreakdownCard sessionId="s" sessionApiAvailable={false} workspaceId="ws_0123456789abcdef01234567" />);
  expect(await screen.findByText(/Only your own spend is shown/)).toBeTruthy();
});

it("explains why a breakdown is unavailable", async () => {
  stub({ breakdown: null, reason: "Team spend is broken down from workspace credits, which are off on this deployment." });
  render(<UsageBreakdownCard sessionId="s" sessionApiAvailable={false} workspaceId="ws_0123456789abcdef01234567" />);
  expect(await screen.findByText(/workspace credits, which are off/)).toBeTruthy();
});

it("says in plain words that the spend did not load", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "no" }, { status: 403 })));
  render(<UsageBreakdownCard sessionId="s" sessionApiAvailable={false} workspaceId="ws_0123456789abcdef01234567" />);
  expect(await screen.findByText("The spend did not load.")).toBeTruthy();
  expect(screen.queryByText(/failed: 403/)).toBeNull();
});
