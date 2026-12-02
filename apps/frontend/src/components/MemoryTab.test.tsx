// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MemoryFact, MemorySession } from "../types";
import { MemoryTab } from "./MemoryTab";

const json = (value: unknown) => Response.json(value);

const mockFacts: MemoryFact[] = [
  {
    id: "f_1",
    fact: "User prefers pnpm and TypeScript for all frontend apps.",
    source: "run",
    agent: "architect",
    created_at: Date.now() - 60_000,
  },
  {
    id: "f_2",
    fact: "Primary production mailbox is ops@shiba.local.",
    source: "email",
    agent: "assistant",
    created_at: Date.now() - 120_000,
  },
];

const mockSessions: MemorySession[] = [
  {
    id: "sess_1",
    agent: "architect",
    summary: "Reviewed durable memory architecture and schema design.",
    started_at: Date.now() - 300_000,
  },
];

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => json({ facts: [], sessions: [], sources: [], projects: [] })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("MemoryTab", () => {
  it("keeps controlled section navigation available when its sidebar is collapsed", async () => {
    const onSelectView = vi.fn();
    render(
      <MemoryTab
        activeView="facts"
        onSelectView={onSelectView}
        sidebarCollapsed
        initialFacts={[]}
        initialSessions={[]}
      />,
    );
    const sections = screen.getByRole("navigation", { name: "Memory sections" });
    expect(sections.className).not.toContain("lg:hidden");
    fireEvent.click(screen.getByRole("button", { name: "Workspace Memory" }));
    expect(onSelectView).toHaveBeenCalledWith("sources");
    expect(fetch).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("renders breadcrumb header and banked facts list", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/memory/facts") return json({ facts: mockFacts });
      if (path === "/api/memory/sessions") return json({ sessions: mockSessions });
      return json({});
    });
    vi.stubGlobal("fetch", fetcher);

    render(<MemoryTab scope="workspace" activeView="facts" />);

    expect(screen.getByText("Workspace")).toBeDefined();
    expect(screen.getByText("Memory")).toBeDefined();
    expect(screen.getAllByText("Banked Facts").length).toBeGreaterThan(0);

    await waitFor(() => {
      expect(screen.getByText(/User prefers pnpm and TypeScript/)).toBeDefined();
      expect(screen.getByText(/Primary production mailbox/)).toBeDefined();
    });
  });

  it("handles view switching between facts, sessions, and sources", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/memory/facts") return json({ facts: mockFacts });
      if (path === "/api/memory/sessions") return json({ sessions: mockSessions });
      if (path.startsWith("/api/memory/sources")) return json({ sources: [] });
      if (path.startsWith("/api/memory/projects")) return json({ projects: [] });
      return json({});
    });
    vi.stubGlobal("fetch", fetcher);

    const onSelectView = vi.fn();
    const { rerender } = render(<MemoryTab activeView="facts" onSelectView={onSelectView} />);

    await waitFor(() => {
      expect(screen.getByText(/User prefers pnpm and TypeScript/)).toBeDefined();
    });

    rerender(<MemoryTab activeView="sessions" onSelectView={onSelectView} />);
    await waitFor(() => {
      expect(screen.getByText(/Session sess_1/)).toBeDefined();
    });
    fireEvent.click(screen.getByText(/Session sess_1/));
    expect(screen.getByText(/Reviewed durable memory architecture/)).toBeDefined();

    rerender(<MemoryTab activeView="sources" onSelectView={onSelectView} />);
    await waitFor(() => {
      expect(screen.getByLabelText("Workspace memory sources")).toBeDefined();
    });
  });

  it("renders the wiki as a read-only memory section", async () => {
    const wikiIndex = {
      generatedAt: Date.now(),
      subjects: [],
      days: [],
      audit: {
        filePath: "MEMORY.md",
        format: "unified-diff",
        baseline: "empty-projection",
        diff: "--- /dev/null\n+++ b/MEMORY.md\n@@ -0,0 +1,1 @@\n+# Memory wiki",
        limitations: ["Generated at read time."],
      },
      totals: { claims: 0, subjects: 0, runs: 0, days: 0 },
    };
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method && init.method !== "GET") return Response.json({ error: "write attempted" }, { status: 500 });
      if (String(input) === "/api/memory/wiki") return json(wikiIndex);
      return json({});
    });
    vi.stubGlobal("fetch", fetcher);

    render(<MemoryTab activeView="wiki" initialFacts={[]} initialSessions={[]} />);

    expect(await screen.findByText("Memory wiki")).toBeDefined();
    expect(screen.getByText("Read-only projection")).toBeDefined();
    expect(screen.getByLabelText("MEMORY.md diff")).toBeDefined();
    expect(screen.queryByLabelText("New memory fact")).toBeNull();
    expect(fetcher).toHaveBeenCalledWith("/api/memory/wiki", expect.objectContaining({ cache: "no-store" }));
    expect(fetcher.mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
  });

  it("performs semantic recall query", async () => {
    const recallResult: MemoryFact = {
      id: "f_recall",
      fact: "Stack convention: Tailwind CSS v4 and React 18.",
      source: "run",
      agent: "architect",
      score: 0.94,
      created_at: Date.now(),
    };

    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.startsWith("/api/memory/facts?q=tailwind")) {
        return json({ facts: [recallResult] });
      }
      if (path === "/api/memory/facts") return json({ facts: mockFacts });
      if (path === "/api/memory/sessions") return json({ sessions: mockSessions });
      return json({});
    });
    vi.stubGlobal("fetch", fetcher);

    render(<MemoryTab initialFacts={mockFacts} initialSessions={mockSessions} />);

    const input = screen.getByPlaceholderText(/Recall a fact/);
    fireEvent.change(input, { target: { value: "tailwind" } });
    fireEvent.click(screen.getByRole("button", { name: "Recall" }));

    await waitFor(() => {
      expect(screen.getByText(/Stack convention: Tailwind CSS/)).toBeDefined();
      expect(screen.getByText(/Score 0.94/)).toBeDefined();
    });
  });

  it("creates a manual memory fact with POST", async () => {
    let posted: unknown = null;
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/memory/facts" && init?.method === "POST") {
        posted = JSON.parse(String(init.body));
        return json({
          fact: {
            id: "f_new",
            fact: "Use Hugeicons.",
            source: "manual",
            agent: "alice@example.test",
            created_at: Date.now(),
          },
        });
      }
      return json({});
    });
    vi.stubGlobal("fetch", fetcher);
    render(<MemoryTab initialFacts={mockFacts} initialSessions={mockSessions} />);
    fireEvent.change(screen.getByLabelText("New memory fact"), {
      target: { value: "Use Hugeicons." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save memory" }));
    await waitFor(() => expect(posted).toEqual({ fact: "Use Hugeicons.", source: "manual" }));
    expect(await screen.findByText("Use Hugeicons.")).toBeDefined();
  });

  it("edits a memory fact with PATCH", async () => {
    let patched: unknown = null;
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/memory/facts/f_1" && init?.method === "PATCH") {
        patched = JSON.parse(String(init.body));
        return json({ fact: { ...mockFacts[0], fact: "User prefers pnpm everywhere." } });
      }
      return json({});
    });
    vi.stubGlobal("fetch", fetcher);
    render(<MemoryTab initialFacts={mockFacts} initialSessions={mockSessions} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit fact f_1" }));
    fireEvent.change(screen.getByLabelText("Edit fact f_1"), {
      target: { value: "User prefers pnpm everywhere." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patched).toEqual({ fact: "User prefers pnpm everywhere." }));
    expect(await screen.findByText("User prefers pnpm everywhere.")).toBeDefined();
  });

  it("handles two-step confirm forget fact with DELETE request", async () => {
    let deletedId: string | null = null;
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path.startsWith("/api/memory/facts/f_1") && init?.method === "DELETE") {
        deletedId = "f_1";
        return json({ ok: true });
      }
      return json({});
    });
    vi.stubGlobal("fetch", fetcher);

    const onForgetFact = vi.fn();
    render(
      <MemoryTab
        initialFacts={mockFacts}
        initialSessions={mockSessions}
        onForgetFact={onForgetFact}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Forget fact f_1" }));
    expect(screen.getByText(/Permanently forget this fact/)).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Confirm forget" }));

    await waitFor(() => {
      expect(deletedId).toBe("f_1");
      expect(onForgetFact).toHaveBeenCalledWith("f_1");
    });
  });

  it("reports the remaining total fact count after forgetting", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ ok: true })),
    );
    const onCountsChange = vi.fn();
    render(
      <MemoryTab
        initialFacts={mockFacts}
        initialSessions={mockSessions}
        onCountsChange={onCountsChange}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Forget fact f_1" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm forget" }));
    await waitFor(() => expect(onCountsChange).toHaveBeenCalledWith({ facts: 1 }));
  });

  it("filters facts by source chip", async () => {
    render(<MemoryTab initialFacts={mockFacts} initialSessions={mockSessions} />);

    expect(screen.getByText(/User prefers pnpm/)).toBeDefined();
    expect(screen.getByText(/Primary production mailbox/)).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "EMAIL" }));
    expect(screen.queryByText(/User prefers pnpm/)).toBeNull();
    expect(screen.getByText(/Primary production mailbox/)).toBeDefined();
    expect(screen.getByRole("button", { name: "EMAIL" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("filters visible facts client-side by text or source and exposes an accessible clear", () => {
    render(<MemoryTab initialFacts={mockFacts} initialSessions={mockSessions} />);

    const filter = screen.getByLabelText("Filter visible facts");
    fireEvent.change(filter, { target: { value: "typescript" } });
    expect(screen.getByText(/User prefers pnpm/)).toBeDefined();
    expect(screen.queryByText(/Primary production mailbox/)).toBeNull();

    fireEvent.change(filter, { target: { value: "email" } });
    expect(screen.queryByText(/User prefers pnpm/)).toBeNull();
    expect(screen.getByText(/Primary production mailbox/)).toBeDefined();
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Clear fact filter" }));
    expect(screen.getByText(/User prefers pnpm/)).toBeDefined();
    expect(screen.getByText(/Primary production mailbox/)).toBeDefined();
  });

  it("shows an accessible filtered empty state that can clear local filters", () => {
    render(<MemoryTab initialFacts={mockFacts} initialSessions={mockSessions} />);

    fireEvent.change(screen.getByLabelText("Filter visible facts"), {
      target: { value: "not-a-memory" },
    });
    expect(screen.getByRole("status").textContent).toContain("No facts match your filters");

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByText(/User prefers pnpm/)).toBeDefined();
    expect(screen.getByText(/Primary production mailbox/)).toBeDefined();
  });

  it("offers source chips for manual facts in addition to run and email facts", () => {
    const manualFact: MemoryFact = {
      id: "f_manual",
      fact: "Remember to use Hugeicons in the dashboard.",
      source: "manual",
      agent: "architect",
      created_at: Date.now(),
    };
    render(<MemoryTab initialFacts={[...mockFacts, manualFact]} initialSessions={mockSessions} />);

    fireEvent.click(screen.getByRole("button", { name: "MANUAL" }));
    expect(screen.getByText(/Remember to use Hugeicons/)).toBeDefined();
    expect(screen.queryByText(/User prefers pnpm/)).toBeNull();
    expect(screen.queryByText(/Primary production mailbox/)).toBeNull();
  });

  it("shows empty state when facts list is empty", async () => {
    render(<MemoryTab initialFacts={[]} initialSessions={[]} />);

    expect(screen.getByText("No memories yet")).toBeDefined();
  });
  it("shows the memory skeleton while loading and replaces it with rows", async () => {
    let resolve!: (response: Response) => void;
    const pending = new Promise<Response>((done) => {
      resolve = done;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).endsWith("/facts") ? pending : json({ sessions: [] }),
      ),
    );
    render(<MemoryTab />);
    expect(screen.getByRole("status", { name: "Loading memories" })).toBeDefined();
    resolve(json({ facts: mockFacts }));
    await screen.findByText(/User prefers pnpm/);
    expect(screen.queryByTestId("memories-loading")).toBeNull();
    expect(screen.getAllByTestId("memory-row")).toHaveLength(2);
  });

  it("opens private sources from the empty facts state", () => {
    const onSelectView = vi.fn();
    render(<MemoryTab initialFacts={[]} initialSessions={[]} onSelectView={onSelectView} />);

    fireEvent.click(screen.getByRole("button", { name: "Manage private sources" }));
    expect(onSelectView).toHaveBeenCalledWith("sources");
  });

  it("filters recorded sessions by agent from the sessions tab", () => {
    const sessions: MemorySession[] = [
      ...mockSessions,
      {
        id: "sess_2",
        agent: "assistant",
        summary: "Triaged the shared mailbox.",
        started_at: Date.now() - 400_000,
      },
    ];
    render(
      <MemoryTab initialViewMode="sessions" initialFacts={mockFacts} initialSessions={sessions} />,
    );

    fireEvent.change(screen.getByRole("combobox"), { target: { value: "assistant" } });
    expect(screen.getByText(/Session sess_2/)).toBeDefined();
    expect(screen.queryByText(/Session sess_1/)).toBeNull();
  });

  it("offers a conversations link from the empty sessions state only when navigation is wired", () => {
    const onNavigate = vi.fn();
    const { rerender } = render(
      <MemoryTab initialViewMode="sessions" initialFacts={[]} initialSessions={[]} />,
    );
    expect(screen.queryByRole("button", { name: "Open conversations" })).toBeNull();

    rerender(
      <MemoryTab
        initialViewMode="sessions"
        initialFacts={[]}
        initialSessions={[]}
        onNavigate={onNavigate}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Open conversations" }));
    expect(onNavigate).toHaveBeenCalledWith("threads");
  });
});
