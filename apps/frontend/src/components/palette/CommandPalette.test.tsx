// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { KEYBOARD_SHORTCUT_GROUPS } from "../ShortcutsDialog";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommandPalette } from "./CommandPalette";
import { jumpKeyLabel } from "./jump-keys";
import type { PaletteBot } from "./usePaletteBots";

const workspaceId = "ws_aaaaaaaaaaaaaaaaaaaaaaaa";
const bots: PaletteBot[] = [{
  agentId: "fixer", actorId: "agent:fixer", name: "Talia", avatar: null, pinnedSlot: 1,
  preview: "Opened PR 12", previewAt: 2, roomId: "room_1", threadRootId: null, state: "working", unread: 2,
}];
const settings = [{ id: "status", label: "Status" }, { id: "account", label: "Account" }];
let searches: Array<{ resolve: (body: unknown) => void }>;

beforeEach(() => {
  searches = [];
  localStorage.clear();
  vi.stubGlobal("WebSocket", class { close() {} send() {} addEventListener() {} removeEventListener() {} });
  vi.stubGlobal("fetch", (input: RequestInfo, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/api/palette/bots")) return Promise.resolve(Response.json({ bots }));
    if (url.includes("/api/needs-you")) return Promise.resolve(Response.json({ approvals: [], questions: [], mentions: [], handoffs: [], blocked: [] }));
    if (url.includes("/api/search")) {
      return new Promise((resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        searches.push({ resolve: (body) => resolve(Response.json(body)) });
      });
    }
    return Promise.resolve(new Response(null, { status: 404 }));
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

function renderPalette(onOpenBot = vi.fn()) {
  render(
    <CommandPalette
      open workspaceId={workspaceId} roomThreadOpen={false} needsYouCount={1} settings={settings}
      onClose={() => {}} onNewTask={() => {}} onOpenBot={onOpenBot}
      onOpenChat={() => {}} onOpenTask={() => {}} onOpenSettings={() => {}} onOpenNeedsYou={() => {}}
      onToggleTheme={() => {}} onOpenShortcuts={() => {}} onInsertAgentMention={() => {}}
      onSearchAll={() => {}} onMessageAbout={() => {}}
    />,
  );
  return onOpenBot;
}

describe("CommandPalette", () => {
  it("shows a page-name hint and collapsible shortcuts from the shared table", async () => {
    renderPalette();
    expect(await screen.findByText("Try a page name such as Providers or Memory")).toBeTruthy();
    const summary = screen.getAllByText("Keyboard shortcuts").find((element) => element.tagName === "SUMMARY")!;
    const details = summary.closest("details")!;
    expect(details.open).toBe(false);
    fireEvent.click(summary);
    expect(details.open).toBe(true);
    const globalShortcuts = KEYBOARD_SHORTCUT_GROUPS.find((group) => group.group === "Global")!.items;
    for (const item of globalShortcuts) expect(within(details).getByText(item.label)).toBeTruthy();
    expect(within(details).getByText(globalShortcuts.find((item) => item.id === "command")!.keys)).toBeTruthy();
  });
  it("renders groups in order and selects the first row", async () => {
    renderPalette();
    const first = await screen.findByRole("option", { name: "Talia, working, 2 unread, last message: Opened PR 12" });
    expect(first.getAttribute("aria-selected")).toBe("true");
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "ta" } });
    await vi.waitFor(() => expect(searches.length).toBe(1));
    searches[0]?.resolve({ chats: [{ roomId: "room_q", threadRootId: null, messageId: "m1", title: "qa", snippet: "target note", updatedAt: Date.now() }], tasks: [{ taskId: "task_1", title: "target task", snippet: "body", updatedAt: Date.now(), status: "in-progress" }] });
    expect(await screen.findByRole("heading", { name: "Tasks" })).toBeTruthy();
    expect(screen.getAllByRole("heading").map((node) => node.textContent)).toEqual(["Employees", "Chats & threads", "Tasks", "Settings", "Actions"]);
    expect(screen.getByRole("combobox")).toBeTruthy();
    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(screen.getByRole("group", { name: "Employees" })).toBeTruthy();
  });

  it("gives an employee the role and look that the other pages use", async () => {
    render(
      <CommandPalette
        open workspaceId={workspaceId} roomThreadOpen={false} settings={settings} employees={[{ id: "fixer", name: "Talia", role: "design" }]}
        onClose={() => {}} onNewTask={() => {}} onOpenBot={() => {}}
        onOpenChat={() => {}} onOpenTask={() => {}} onOpenSettings={() => {}} onOpenNeedsYou={() => {}}
        onToggleTheme={() => {}} onOpenShortcuts={() => {}} onInsertAgentMention={() => {}}
        onSearchAll={() => {}} onMessageAbout={() => {}}
      />,
    );
    const row = await screen.findByRole("option", { name: /^Talia/ });
    expect(row.querySelector("[data-employee-role]")?.getAttribute("data-employee-role")).toBe("design");
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "ta" } });
    await vi.waitFor(() => expect(searches.length).toBe(1));
    const task = { snippet: "", updatedAt: Date.now(), status: "todo" };
    searches[0]?.resolve({ chats: [], tasks: [{ ...task, taskId: "t1", title: "target one", ownerId: "agent:fixer" }, { ...task, taskId: "t2", title: "target two", ownerId: "human:sam@example.test" }] });
    expect((await screen.findByRole("option", { name: /target one/ })).querySelector("[data-employee-role]")?.getAttribute("data-employee-role")).toBe("design");
    // A person never gets the face of an employee.
    expect(screen.getByRole("option", { name: /target two/ }).querySelector("[data-employee-role]")).toBeNull();
  });

  it("lists extra navigation actions before the user types a query", async () => {
    render(
      <CommandPalette
        open
        workspaceId={workspaceId}
        roomThreadOpen={false}
        needsYouCount={1}
        settings={settings}
        extraActions={[{ id: "nav-collaboration", label: "Go to Collaboration", run: () => {} }]}
        onClose={() => {}}
        onNewTask={() => {}}
       
        onOpenBot={() => {}}
        onOpenChat={() => {}}
        onOpenTask={() => {}}
        onOpenSettings={() => {}}
        onOpenNeedsYou={() => {}}
        onToggleTheme={() => {}}
        onOpenShortcuts={() => {}}
        onInsertAgentMention={() => {}}
        onSearchAll={() => {}}
        onMessageAbout={() => {}}
      />,
    );
    await screen.findByRole("option", { name: /Talia/ });
    expect(screen.getByText("Go to Collaboration")).toBeTruthy();
  });

  it("filters static items while keeping server rows", async () => {
    renderPalette();
    await screen.findByRole("option", { name: /Talia/ });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "short" } });
    await vi.waitFor(() => expect(searches.length).toBe(1));
    searches[0]?.resolve({ chats: [{ roomId: "room_q", threadRootId: null, messageId: null, title: "Quarterly", snippet: "plan", updatedAt: Date.now() }], tasks: [] });
    expect(await screen.findByText(/Quarterly/)).toBeTruthy();
    expect(screen.getByText("Keyboard shortcuts")).toBeTruthy();
    expect(screen.queryByText("New task…")).toBeNull();
  });

  it("drops a stale search response", async () => {
    renderPalette();
    await screen.findByRole("option", { name: /Talia/ });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "ab" } });
    await vi.waitFor(() => expect(searches.length).toBe(1));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "abc" } });
    await vi.waitFor(() => expect(searches.length).toBe(2));
    searches[1]?.resolve({ chats: [{ roomId: "room_2", threadRootId: null, messageId: "m2", title: "Second", snippet: "later", updatedAt: Date.now() }], tasks: [] });
    searches[0]?.resolve({ chats: [{ roomId: "room_1", threadRootId: null, messageId: "m1", title: "First", snippet: "early", updatedAt: Date.now() }], tasks: [] });
    expect(await screen.findByText(/Second/)).toBeTruthy();
    expect(screen.queryByText(/First/)).toBeNull();
  });

  it("shows skeleton rows only after 150ms", async () => {
    vi.useFakeTimers();
    renderPalette();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "zz" } });
    await act(async () => { await vi.advanceTimersByTimeAsync(120); });
    expect(screen.queryByTestId("palette-skeleton")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(149); });
    expect(screen.queryByTestId("palette-skeleton")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(screen.getByTestId("palette-skeleton")).toBeTruthy();
  });

  it("labels jump keys per platform", () => {
    expect(jumpKeyLabel(1, "mac", true)).toBe("⌘1");
    expect(jumpKeyLabel(2, "other", true)).toBe("Ctrl+2");
    expect(jumpKeyLabel(3, "mac", false)).toBe("⌃3");
    expect(jumpKeyLabel(4, "other", false)).toBe("Alt+Shift+4");
  });

  it("opens on enter and focuses the composer on meta enter", async () => {
    const onOpenBot = renderPalette();
    const option = await screen.findByRole("option", { name: /Talia/ });
    fireEvent.keyDown(option, { key: "Enter", metaKey: true });
    fireEvent.click(option);
    expect(onOpenBot).toHaveBeenCalledWith(expect.objectContaining({ agentId: "fixer" }), true);
    fireEvent.click(option);
    expect(onOpenBot).toHaveBeenLastCalledWith(expect.objectContaining({ agentId: "fixer" }), false);
  });

  it("stores recent ids only", async () => {
    const onOpenBot = renderPalette();
    fireEvent.click(await screen.findByRole("option", { name: /Talia/ }));
    const stored = localStorage.getItem(`shiba:palette:recents:${workspaceId}`);
    expect(stored).toBe(JSON.stringify(["bot:fixer"]));
    expect(stored).not.toContain("Opened");
    expect(onOpenBot).toHaveBeenCalled();
  });
  it("names the recent employees, settings and actions, and opens them again", async () => {
    localStorage.setItem(`shiba:palette:recents:${workspaceId}`, JSON.stringify(["bot:fixer", "settings:account", "action:shortcuts", "task:task_1", "bot:gone"]));
    const opened: string[] = [];
    render(
      <CommandPalette
        open workspaceId={workspaceId} roomThreadOpen={false} settings={[{ id: "account", label: "Account" }]}
        onClose={() => {}} onNewTask={() => {}} onOpenBot={(bot) => opened.push(bot.name)}
        onOpenChat={() => {}} onOpenTask={() => {}} onOpenSettings={(id) => opened.push(id)} onOpenNeedsYou={() => {}}
        onToggleTheme={() => {}} onOpenShortcuts={() => opened.push("shortcuts")} onInsertAgentMention={() => {}}
        onSearchAll={() => {}} onMessageAbout={() => {}}
      />,
    );
    await screen.findByRole("group", { name: "Employees" });
    const rows = within(await screen.findByRole("group", { name: "Recent" })).getAllByRole("option");
    expect(rows.map((row) => row.textContent)).toEqual(["Talia", "Account", "Keyboard shortcuts"]);
    for (const row of rows) fireEvent.click(row);
    expect(opened).toEqual(["Talia", "account", "shortcuts"]);
  });
  it("lists matching files and notes and opens Files on select", async () => {
    const onOpenKnowledge = vi.fn();
    render(
      <CommandPalette
        open workspaceId={workspaceId} roomThreadOpen={false} needsYouCount={0} settings={settings}
        onClose={() => {}} onNewTask={() => {}} onOpenBot={() => {}}
        onOpenChat={() => {}} onOpenTask={() => {}} onOpenKnowledge={onOpenKnowledge} onOpenSettings={() => {}} onOpenNeedsYou={() => {}}
        onToggleTheme={() => {}} onOpenShortcuts={() => {}} onInsertAgentMention={() => {}}
        onSearchAll={() => {}} onMessageAbout={() => {}}
      />,
    );
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "falcon" } });
    await vi.waitFor(() => expect(searches.length).toBe(1));
    searches[0]?.resolve({ chats: [], tasks: [], knowledge: [{ chunkId: "c1", sourceKind: "file", sourceId: "file_1", sourceName: "launch-plan.md", scope: "workspace", snippet: "Falcon launch checklist" }] });
    expect(await screen.findByRole("heading", { name: "Files & notes" })).toBeTruthy();
    fireEvent.click(screen.getByText("launch-plan.md"));
    expect(onOpenKnowledge).toHaveBeenCalledWith(expect.objectContaining({ sourceId: "file_1" }));
  });

  it("shows the employees of the open team only, also when the answer for the last team comes later", async () => {
    let answerFirst = (_response: Response) => {};
    const answerNow = globalThis.fetch;
    vi.stubGlobal("fetch", (input: RequestInfo, init?: RequestInit) => {
      if (!String(input).includes("/api/palette/bots")) return answerNow(input, init);
      if (new Headers(init?.headers).get("X-Shiba-Workspace") === "ws_first") return new Promise<Response>((resolve) => { answerFirst = resolve; });
      return Promise.resolve(Response.json({ bots: [{ ...bots[0], agentId: "second", name: "Noor" }] }));
    });
    const palette = (id: string) => (
      <CommandPalette
        open workspaceId={id} roomThreadOpen={false} settings={settings}
        onClose={() => {}} onNewTask={() => {}} onOpenBot={() => {}}
        onOpenChat={() => {}} onOpenTask={() => {}} onOpenSettings={() => {}} onOpenNeedsYou={() => {}}
        onToggleTheme={() => {}} onOpenShortcuts={() => {}} onInsertAgentMention={() => {}}
        onSearchAll={() => {}} onMessageAbout={() => {}}
      />
    );
    const view = render(palette("ws_first"));
    view.rerender(palette("ws_second"));
    expect(await screen.findByRole("option", { name: /^Noor/ })).toBeTruthy();
    await act(async () => answerFirst(Response.json({ bots })));
    expect(screen.getByRole("option", { name: /^Noor/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /^Talia/ })).toBeNull();
  });
});
