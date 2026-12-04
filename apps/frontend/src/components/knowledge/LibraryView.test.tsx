// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { LibraryItem, LibraryResponse } from "@shiba/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LibraryView } from "./LibraryView";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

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
const deleted = [item("gone", "old-brief.md", { deletedAt: NOW })];
const response: LibraryResponse = {
  generatedAt: NOW,
  counts: { all: items.length, recent: items.length, notInFolder: 6, deleted: 1, types: { images: 1, documents: 2, code: 1, spreadsheets: 1, "audio-video": 1, other: 1 } },
  agents: [{ id: "atlas", name: "Atlas", count: 1 }],
  workflows: [{ id: "w1", name: "Social media", count: 1 }],
  items, deletedItems: deleted, truncated: false, incomplete: false,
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
    expect(await sidebar().findByRole("button", { name: /All files/ })).toBeTruthy();
    expect(sidebar().getByRole("button", { name: "All files 7" })).toBeTruthy();
    expect(sidebar().getByRole("button", { name: "Atlas 1" })).toBeTruthy();
    expect(sidebar().getByRole("button", { name: "Social media 1" })).toBeTruthy();
    expect(sidebar().getByRole("button", { name: "Deleted items 1" })).toBeTruthy();
    const tabs = within(screen.getByRole("navigation", { name: "File types" }));
    expect(tabs.getByRole("button", { name: "All 7" })).toBeTruthy();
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
    fireEvent.click(sidebar().getByRole("button", { name: "Atlas 1" }));
    expect(screen.getByText("release-notes-v4.md")).toBeTruthy();
    expect(screen.queryByText("pricing-sources.pdf")).toBeNull();
    fireEvent.click(sidebar().getByRole("button", { name: "Social media 1" }));
    expect(screen.getByText("competitor-prices.xlsx")).toBeTruthy();
    expect(screen.queryByText("release-notes-v4.md")).toBeNull();
    fireEvent.click(sidebar().getByRole("button", { name: "Deleted items 1" }));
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
    const { unmount } = render(<LibraryView workspaceId="team-1" />);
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
    api({ ...response, counts: { ...response.counts, all: 0, recent: 0, notInFolder: 0, deleted: 0 }, agents: [], workflows: [], items: [], deletedItems: [] });
    render(<LibraryView />);
    expect(await screen.findByText("No files here")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "File types" })).toBeNull();
    fireEvent.click(sidebar().getByRole("button", { name: "Deleted items 0" }));
    expect(screen.getByText("No deleted items")).toBeTruthy();
  });

  it("explains an empty search", async () => {
    api();
    render(<LibraryView />);
    await screen.findByText("release-notes-v4.md");
    fireEvent.change(sidebar().getByRole("searchbox", { name: "Search library" }), { target: { value: "zzz-nothing" } });
    expect(screen.getByText("No matching files")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "File types" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByText("release-notes-v4.md")).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "File types" })).toBeTruthy();
  });

  it("keeps the tab row when a type filter has no files so it can be changed back", async () => {
    api();
    render(<LibraryView />);
    await screen.findByText("release-notes-v4.md");
    fireEvent.click(sidebar().getByRole("button", { name: "Deleted items 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Code 0" }));
    expect(screen.getByText("No deleted items")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "All 1" }));
    expect(screen.getByText("old-brief.md")).toBeTruthy();
  });

  it("exposes every section in the narrow-width selector", async () => {
    api();
    render(<LibraryView />);
    await screen.findByText("release-notes-v4.md");
    const select = screen.getByRole("combobox", { name: "Library section" }) as HTMLSelectElement;
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual([
      "All files (7)", "Recent (7)", "Not in a folder (6)", "Atlas (1)", "Social media (1)", "Deleted items (1)",
    ]);
    fireEvent.change(select, { target: { value: "deleted" } });
    expect(screen.getByText("old-brief.md")).toBeTruthy();
    expect(screen.queryByText("agent-keys.ts")).toBeNull();
  });

  it("shows the load error with retry", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Library unavailable." }, { status: 500 })));
    render(<LibraryView />);
    expect(await screen.findByText("Library unavailable.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });
});
