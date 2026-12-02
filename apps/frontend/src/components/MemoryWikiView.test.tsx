// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryWikiView } from "./MemoryWikiView";

const createdAt = new Date("2026-01-02T10:01:00.000Z").getTime();
const startedAt = new Date("2026-01-02T10:00:00.000Z").getTime();

const indexBody = {
  generatedAt: new Date("2026-01-04T00:00:00.000Z").getTime(),
  subjects: [{ id: "typescript", title: "TypeScript", claimCount: 1, runCount: 1, firstSeenAt: createdAt, lastSeenAt: createdAt }],
  days: [{ date: "2026-01-02", entryCount: 1, runCount: 1, claimCount: 1 }],
  audit: {
    filePath: "MEMORY.md",
    format: "unified-diff",
    baseline: "empty-projection",
    diff: "--- /dev/null\n+++ b/MEMORY.md\n@@ -0,0 +1,3 @@\n+# Memory wiki\n+## TypeScript\n+- claim",
    limitations: ["Generated at read time; no snapshots are stored."],
  },
  totals: { claims: 1, subjects: 1, runs: 1, days: 1 },
};

const claim = {
  id: "distill_run-a_0",
  text: "TypeScript uses pnpm for verification.",
  factSource: "run",
  agent: "alice@example.test",
  createdAt,
  sourceRunId: "run-a",
  sourceSessionId: "run-a",
  subjectId: "typescript",
};

const subjectBody = {
  generatedAt: indexBody.generatedAt,
  subject: {
    ...indexBody.subjects[0],
    runIds: ["run-a"],
    claims: [claim],
  },
};

const dayBody = {
  generatedAt: indexBody.generatedAt,
  day: {
    ...indexBody.days[0],
    entries: [{ id: "run:run-a", kind: "run", at: startedAt, title: "Run run-a", summary: "Verified the frontend build.", sourceRunId: "run-a", claimIds: [claim.id] }],
    claims: [claim],
  },
};

function wikiFetch() {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (init?.method && init.method !== "GET") return Response.json({ error: "write attempted" }, { status: 500 });
    if (path === "/api/memory/wiki") return Response.json(indexBody);
    if (path === "/api/memory/wiki/subjects/typescript") return Response.json(subjectBody);
    if (path === "/api/memory/wiki/daily/2026-01-02") return Response.json(dayBody);
    return Response.json({ error: `unexpected ${path}` }, { status: 404 });
  });
}

beforeEach(() => {
  vi.stubGlobal("fetch", wikiFetch());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("MemoryWikiView", () => {
  it("loads the read-only index, subject claims with run provenance, and the audit diff", async () => {
    render(<MemoryWikiView />);

    expect(await screen.findByText("Memory wiki")).toBeDefined();
    expect(await screen.findByText("TypeScript uses pnpm for verification.")).toBeDefined();
    expect(screen.getByText("Source run run-a")).toBeDefined();
    expect(screen.getByText("2026-01-02T10:01:00.000Z")).toBeDefined();
    expect(screen.getByLabelText("MEMORY.md diff").textContent).toContain("+++ b/MEMORY.md");
    expect(screen.getByText("Read-only projection")).toBeDefined();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(vi.mocked(fetch).mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
  });

  it("switches to a daily log and renders run history with linked claims", async () => {
    render(<MemoryWikiView />);
    expect(await screen.findByText("TypeScript uses pnpm for verification.")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /2026-01-02/ }));

    expect(await screen.findByText("Verified the frontend build.")).toBeDefined();
    expect(screen.getByText("Daily log")).toBeDefined();
    expect(screen.getAllByText(/run-a/).length).toBeGreaterThan(0);
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).toContain("/api/memory/wiki/daily/2026-01-02");
  });

  it("surfaces index errors with a retry action", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Memory unavailable." }, { status: 503 })));
    render(<MemoryWikiView />);
    expect((await screen.findByRole("alert")).textContent).toContain("Memory unavailable.");
    expect(screen.getByRole("button", { name: /Retry/ })).toBeDefined();
  });
});
