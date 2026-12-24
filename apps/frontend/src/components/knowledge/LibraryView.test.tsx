// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { LibraryItem, LibraryResponse } from "@shiba/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LibraryView } from "./LibraryView";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); });

/** The page has no layout in this DOM, so a test says when a card comes on the screen. */
function screenObserver() {
  const watched = new Set<() => void>();
  vi.stubGlobal("IntersectionObserver", class {
    private readonly show: () => void;
    constructor(callback: IntersectionObserverCallback) { this.show = () => callback([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver); }
    observe() { watched.add(this.show); }
    disconnect() { watched.delete(this.show); }
  });
  return () => act(() => { for (const show of [...watched]) show(); });
}

const NOW = 1_730_000_000_000;
function item(id: string, title: string, over: Partial<LibraryItem> = {}): LibraryItem {
  return {
    id, title, type: "documents", mime: "text/markdown", createdAt: NOW, updatedAt: NOW, description: `About ${title}`,
    downloadPath: `/api/files/${id}/download`, source: { kind: "knowledge-file", label: "Knowledge file" }, ...over,
  };
}
const items: LibraryItem[] = [
  item("md", "release-notes-v4.md", { source: { kind: "knowledge-file", label: "File", agentId: "atlas", agentName: "Atlas" } }),
  item("pdf", "pricing-sources.pdf", { mime: "application/pdf", folderId: "f1" }),
  item("xlsx", "competitor-prices.xlsx", { type: "spreadsheets", mime: "application/vnd.ms-excel", source: { kind: "run-deliverable", label: "Run", workflowId: "w1", workflowName: "Social media" } }),
  item("m4a", "interview-anna.m4a", { type: "audio-video", mime: "audio/mp4" }),
  item("ts", "agent-keys.ts", { type: "code", mime: "text/typescript" }),
  item("img", "hero.png", { type: "images", mime: "image/png", previewPath: "/api/files/img/preview", downloadPath: "/api/files/img/download" }),
  item("zip", "workspace.zip", { type: "other", mime: "application/zip", downloadPath: "/api/workspace-archives/run-1", source: { kind: "workspace-archive", label: "Workspace archive" } }),
];
const orphan = item("orphan", "orphan-report.md", { source: { kind: "run-deliverable", label: "Run", agentId: "gone-agent", agentName: "Gone", agentDeleted: true } });
const deleted = [item("gone", "old-brief.md", { deletedAt: NOW, downloadPath: undefined, previewPath: undefined })];
const response: LibraryResponse = {
  generatedAt: NOW,
  counts: { all: items.length + 1, recent: items.length + 1, notInFolder: 7, deleted: 1, deletedAgents: 1, types: { images: 1, documents: 2, code: 1, spreadsheets: 1, "audio-video": 1, notes: 0, pages: 0, results: 0, other: 1 } },
  agents: [{ id: "atlas", name: "Atlas", count: 1 }],
  workflows: [{ id: "w1", name: "Social media", count: 1 }],
  items: [...items, orphan], deletedItems: deleted, truncated: false, incomplete: false,
};

function api(body: LibraryResponse = response) {
  const mock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/library") return Response.json(body);
    if (url.startsWith("/api/files/img/preview")) return new Response(new Blob(["png"], { type: "image/png" }));
    return new Response("", { status: 404, headers: init?.headers });
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}
const sidebar = () => within(screen.getByRole("complementary", { name: "Library sections" }));

describe("Library view", () => {
  it("renders sidebar and tab counts from the response", async () => {
    api();
    render(<LibraryView />);
    expect(await sidebar().findByRole("button", { name: /Everything/ })).toBeTruthy();
    expect(sidebar().getByRole("button", { name: "Everything 8" })).toBeTruthy();
    expect(sidebar().getByRole("button", { name: "Atlas" })).toBeTruthy();
    expect(sidebar().queryByRole("button", { name: "Atlas 1" })).toBeNull();
    expect(sidebar().getByRole("button", { name: "Social media 1" })).toBeTruthy();
    expect(sidebar().getByRole("button", { name: "Deleted AI employees 1" })).toBeTruthy();
    expect(sidebar().getByRole("button", { name: "Deleted files 1" })).toBeTruthy();
    const tabs = within(screen.getByRole("navigation", { name: "File types" }));
    expect(tabs.getByRole("button", { name: "All 8" })).toBeTruthy();
    expect(tabs.getByRole("button", { name: "Images 1" })).toBeTruthy();
    expect(tabs.getByRole("button", { name: "Audio and video 1" })).toBeTruthy();
  });

  it("filters by type tab", async () => {
    api();
    render(<LibraryView />);
    await screen.findByText("release-notes-v4.md");
    fireEvent.click(screen.getByRole("button", { name: "Code 1" }));
    expect(screen.getByText("agent-keys.ts")).toBeTruthy();
    expect(screen.queryByText("release-notes-v4.md")).toBeNull();
    expect(screen.getByRole("button", { name: "Code 1" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("switches between agent, workflow, and deleted sections", async () => {
    api();
    render(<LibraryView />);
    await screen.findByText("release-notes-v4.md");
    fireEvent.click(sidebar().getByRole("button", { name: "Atlas" }));
    expect(screen.getByText("release-notes-v4.md")).toBeTruthy();
    expect(screen.queryByText("pricing-sources.pdf")).toBeNull();
    fireEvent.click(sidebar().getByRole("button", { name: "Social media 1" }));
    expect(screen.getByText("competitor-prices.xlsx")).toBeTruthy();
    expect(screen.queryByText("release-notes-v4.md")).toBeNull();
    fireEvent.click(sidebar().getByRole("button", { name: "Deleted files 1" }));
    expect(screen.getByText("old-brief.md")).toBeTruthy();
    expect(screen.queryByText("competitor-prices.xlsx")).toBeNull();
  });

  it("derives badge label and tint from the file name", async () => {
    api();
    const { container } = render(<LibraryView />);
    await screen.findByText("release-notes-v4.md");
    const badge = (label: string) => Array.from(container.querySelectorAll("[data-badge-tone]")).find((node) => node.textContent === label);
    expect(badge("MD")?.getAttribute("data-badge-tone")).toBe("accent");
    expect(badge("TS")?.getAttribute("data-badge-tone")).toBe("accent");
    expect(badge("PDF")?.getAttribute("data-badge-tone")).toBe("danger");
    expect(badge("XLSX")?.getAttribute("data-badge-tone")).toBe("success");
    expect(badge("M4A")?.getAttribute("data-badge-tone")).toBe("spot");
    expect(badge("ZIP")?.getAttribute("data-badge-tone")).toBe("neutral");
  });

  it("opens workspace archives as plain links, not downloads", async () => {
    api();
    render(<LibraryView />);
    await screen.findByText("workspace.zip");
    const link = screen.getByRole("link", { name: "Open workspace.zip" });
    expect(link.getAttribute("href")).toBe("/api/workspace-archives/run-1");
    expect(link.hasAttribute("download")).toBe(false);
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(screen.getByRole("link", { name: "Download pricing-sources.pdf" }).hasAttribute("download")).toBe(true);
  });

  it("uses bare preview URLs in the personal workspace", async () => {
    const mock = api();
    render(<LibraryView />);
    const img = await screen.findByRole("img", { name: "hero.png" });
    expect(img.getAttribute("src")).toBe("/api/files/img/preview?inline=1");
    expect(mock.mock.calls.some(([url]) => String(url).includes("/preview"))).toBe(false);
  });

  it("fetches team previews with the workspace header and serves an object URL", async () => {
    const created = vi.fn(() => "blob:preview-1");
    const revoked = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: created, revokeObjectURL: revoked }));
    const mock = api();
    const showAll = screenObserver();
    const { unmount } = render(<LibraryView workspaceId="team-1" />);
    await screen.findByText("release-notes-v4.md");
    expect(mock.mock.calls.some(([url]) => String(url).startsWith("/api/files/img/preview"))).toBe(false);
    showAll();
    const img = await screen.findByRole("img", { name: "hero.png" });
    await waitFor(() => expect(img.getAttribute("src")).toBe("blob:preview-1"));
    const call = mock.mock.calls.find(([url]) => String(url).startsWith("/api/files/img/preview"));
    expect((call?.[1]?.headers as Record<string, string> | undefined)?.["X-Shiba-Workspace"]).toBe("team-1");
    expect(screen.getByRole("button", { name: "Download pricing-sources.pdf" })).toBeTruthy();
    unmount();
    expect(revoked).toHaveBeenCalledWith("blob:preview-1");
  });

  it("shows loading skeletons and then the empty state", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => undefined)));
    const { container, unmount } = render(<LibraryView />);
    const loading = screen.getByRole("status", { name: "Loading files" });
    expect(loading.getAttribute("aria-busy")).toBe("true");
    expect(loading.children).toHaveLength(5);
    expect(screen.queryByRole("navigation", { name: "File types" })).toBeNull();
    expect(container.querySelectorAll("[class*='animate-pulse']").length).toBeGreaterThan(0);
    unmount();
    api({ ...response, counts: { ...response.counts, all: 0, recent: 0, notInFolder: 0, deleted: 0, deletedAgents: 0 }, agents: [], workflows: [], items: [], deletedItems: [] });
    render(<LibraryView />);
    expect(await screen.findByText("Nothing here yet")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "File types" })).toBeNull();
    expect(sidebar().queryByRole("button", { name: /Deleted files/ })).toBeNull();
    expect(sidebar().queryByRole("button", { name: /Deleted AI employees/ })).toBeNull();
  });

  it("shows notes and job results beside files, and opens each one on its own page", async () => {
    const note = item("note:n1", "Launch plan. Draft v2.0", { type: "notes", description: "Your note", downloadPath: undefined, source: { kind: "note", label: "Note" }, open: { view: "notes", id: "n1", scope: "personal" } });
    api({ ...response, items: [...items, note] });
    const onOpen = vi.fn(), onAddFiles = vi.fn();
    render(<LibraryView onOpen={onOpen} onAddFiles={onAddFiles} />);
    fireEvent.click(await screen.findByRole("button", { name: "Notes 1" }));
    expect(screen.queryByText("agent-keys.ts")).toBeNull();
    expect(screen.getByText("NOTE")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open Launch plan. Draft v2.0" }));
    expect(onOpen).toHaveBeenCalledWith({ view: "notes", id: "n1", scope: "personal" });
    fireEvent.click(screen.getByRole("button", { name: "Add files" }));
    expect(onAddFiles).toHaveBeenCalledOnce();
    // Choosing files to download covers the button that opens a note.
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    expect(screen.queryByRole("button", { name: /^Open Launch/ })).toBeNull();
  });

  it("filters what employees and tools made, together with the type, and says who made it", async () => {
    const run = { kind: "run-deliverable" as const, label: "Run deliverable" };
    api({ ...response, items: [...items,
      item("gen", "Generated image.png", { type: "images", mime: "image/png", previewPath: "/api/files/gen/download", generated: true, prompt: "A town at sunrise" }),
      item("brief", "brief.md", { generated: true, source: { ...run, agentId: "atlas", agentName: "Atlas" } }),
      item("kept", "kept.md", { description: "plans/kept.md", generated: true, source: { kind: "saved-file", label: "Saved by Atlas", agentId: "atlas", agentName: "Atlas" } }),
    ] });
    render(<LibraryView />);
    expect((await screen.findByRole("img", { name: "A town at sunrise" })).getAttribute("src")).toBe("/api/files/gen/download?inline=1");
    expect(screen.getByText("Generated · A town at sunrise")).toBeTruthy();
    expect(screen.getByText("Made by Atlas · About brief.md")).toBeTruthy();
    expect(screen.getByText("Saved by Atlas · plans/kept.md")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Generated 3" }));
    expect(screen.queryByText("pricing-sources.pdf")).toBeNull();
    expect(screen.getByText("kept.md")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Images 1" }));
    expect(screen.queryByText("brief.md")).toBeNull();
    expect(screen.getByRole("button", { name: "Generated 1" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(sidebar().getByRole("button", { name: "Deleted files 1" }));
    expect(screen.getByText("Nothing generated here")).toBeTruthy();
  });

  it("has no Generated filter when nothing was generated", async () => {
    api();
    render(<LibraryView />);
    await screen.findByText("release-notes-v4.md");
    expect(screen.queryByRole("button", { name: /^Generated/ })).toBeNull();
  });

  it("loads a video only when its card is on the screen", async () => {
    api({ ...response, items: [item("clip", "Generated video.mp4", { type: "audio-video", mime: "video/mp4", previewPath: "/api/files/clip/download", generated: true, prompt: "Waves" })] });
    const showAll = screenObserver();
    const { container } = render(<LibraryView />);
    await screen.findByText("Generated · Waves");
    expect(container.querySelector("video")).toBeNull();
    showAll();
    const video = container.querySelector("video")!;
    expect([video.getAttribute("src"), video.getAttribute("preload"), video.getAttribute("aria-label")]).toEqual(["/api/files/clip/download?inline=1#t=0.1", "metadata", "Waves"]);
  });

  it("explains an empty search", async () => {
    api();
    render(<LibraryView />);
    await screen.findByText("release-notes-v4.md");
    fireEvent.change(sidebar().getByRole("searchbox", { name: "Search library" }), { target: { value: "zzz-nothing" } });
    expect(screen.getByText("Nothing matches")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "File types" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByText("release-notes-v4.md")).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "File types" })).toBeTruthy();
  });

  it("keeps the tab row when a type filter has no files so it can be changed back", async () => {
    api();
    render(<LibraryView />);
    await screen.findByText("release-notes-v4.md");
    fireEvent.click(screen.getByRole("button", { name: "Code 1" }));
    fireEvent.click(sidebar().getByRole("button", { name: "Deleted files 1" }));
    // A type without files goes away, except the one that is chosen.
    expect(screen.getByRole("button", { name: "Code 0" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("button", { name: "Images 0" })).toBeNull();
    expect(screen.getByText("No deleted files")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "All 1" }));
    expect(screen.getByText("old-brief.md")).toBeTruthy();
  });

  it("exposes every section in the narrow-width selector", async () => {
    api();
    render(<LibraryView />);
    await screen.findByText("release-notes-v4.md");
    const select = screen.getByRole("combobox", { name: "Library section" }) as HTMLSelectElement;
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual([
      "Everything (8)", "Recent (8)", "Files not in a folder (7)", "Atlas", "Social media (1)", "Deleted AI employees (1)", "Deleted files (1)",
    ]);
    fireEvent.change(select, { target: { value: "deleted" } });
    expect(screen.getByText("old-brief.md")).toBeTruthy();
    expect(screen.queryByText("agent-keys.ts")).toBeNull();
  });

  it("titles the top bar after the section and walks the section history", async () => {
    api();
    render(<LibraryView />);
    await screen.findByText("release-notes-v4.md");
    const back = screen.getByRole("button", { name: "Back" }) as HTMLButtonElement;
    const forward = screen.getByRole("button", { name: "Forward" }) as HTMLButtonElement;
    expect(screen.getByRole("heading", { name: "Library" })).toBeTruthy();
    expect(back.disabled).toBe(true);
    expect(forward.disabled).toBe(true);
    fireEvent.click(sidebar().getByRole("button", { name: "Recent 8" }));
    fireEvent.click(sidebar().getByRole("button", { name: "Atlas" }));
    expect(screen.getByRole("heading", { name: "Atlas" })).toBeTruthy();
    fireEvent.click(back);
    expect(screen.getByRole("heading", { name: "Recent" })).toBeTruthy();
    expect(forward.disabled).toBe(false);
    fireEvent.click(back);
    expect(screen.getByRole("heading", { name: "Library" })).toBeTruthy();
    expect(back.disabled).toBe(true);
    fireEvent.click(forward);
    fireEvent.click(forward);
    expect(screen.getByRole("heading", { name: "Atlas" })).toBeTruthy();
    expect(forward.disabled).toBe(true);
    fireEvent.click(sidebar().getByRole("button", { name: "Deleted AI employees 1" }));
    expect(screen.getByRole("heading", { name: "Deleted AI employees" })).toBeTruthy();
  });

  it("switches the view and remembers it", async () => {
    api();
    const { container, unmount } = render(<LibraryView />);
    await screen.findByText("release-notes-v4.md");
    const list = () => container.querySelector("section[aria-label='Library items'] ul")!;
    expect(screen.getByRole("button", { name: "Masonry view" }).getAttribute("aria-pressed")).toBe("true");
    expect(list().className).toContain("columns-");
    fireEvent.click(screen.getByRole("button", { name: "Grid view" }));
    expect(list().className).toContain("minmax(168px,1fr)");
    expect(localStorage.getItem("shiba.library.view")).toBe("grid");
    unmount();
    const second = render(<LibraryView />);
    await screen.findByText("release-notes-v4.md");
    expect(screen.getByRole("button", { name: "Grid view" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "List view" }));
    expect(second.container.querySelector("section[aria-label='Library items'] ul")!.className).toContain("flex-col");
    expect(localStorage.getItem("shiba.library.view")).toBe("list");
  });

  it("selects tiles and downloads only the byte-backed ones", async () => {
    api();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    render(<LibraryView />);
    await screen.findByText("release-notes-v4.md");
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    expect(screen.queryByRole("link", { name: "Download pricing-sources.pdf" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Select release-notes-v4.md" }));
    fireEvent.click(screen.getByRole("button", { name: "Select pricing-sources.pdf" }));
    fireEvent.click(screen.getByRole("button", { name: "Select workspace.zip" }));
    expect(screen.getByText("3 selected")).toBeTruthy();
    expect(screen.getByText(/Only stored files can be downloaded/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Download 2" }));
    await waitFor(() => expect(click).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByText("3 selected")).toBeNull();
  });

  it("pins agents with the shared favorites key", async () => {
    api();
    const onNewThread = vi.fn();
    render(<LibraryView onNewThread={onNewThread} />);
    await screen.findByText("release-notes-v4.md");
    const star = sidebar().getByRole("button", { name: "Favorite Atlas" });
    expect(star.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(star);
    expect(star.getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem("shiba.agents.pinned")).toBe(JSON.stringify(["atlas"]));
    fireEvent.click(star);
    expect(star.getAttribute("aria-pressed")).toBe("false");
    expect(localStorage.getItem("shiba.agents.pinned")).toBe("[]");
    fireEvent.click(sidebar().getByRole("button", { name: "New chat with Atlas" }));
    expect(onNewThread).toHaveBeenCalledWith("atlas");
  });

  it("omits the new-thread action when the app cannot start one", async () => {
    api();
    render(<LibraryView />);
    await screen.findByText("release-notes-v4.md");
    expect(sidebar().queryByRole("button", { name: /New chat with/ })).toBeNull();
  });

  it("lists files from deleted agents and shows deleted files as metadata only", async () => {
    api();
    render(<LibraryView />);
    await screen.findByText("release-notes-v4.md");
    expect(screen.getByText("orphan-report.md")).toBeTruthy();
    fireEvent.click(sidebar().getByRole("button", { name: "Deleted AI employees 1" }));
    expect(screen.getByText("orphan-report.md")).toBeTruthy();
    expect(screen.queryByText("release-notes-v4.md")).toBeNull();
    fireEvent.click(sidebar().getByRole("button", { name: "Deleted files 1" }));
    expect(screen.getByText("old-brief.md")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /old-brief/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /old-brief/ })).toBeNull();
  });

  it("shows the load error with retry", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Library unavailable." }, { status: 500 })));
    render(<LibraryView />);
    expect(await screen.findByText("Library unavailable.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });
});
