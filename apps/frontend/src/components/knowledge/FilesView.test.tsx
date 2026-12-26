// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetAnswers } from "../../last-answers";
import { ConfirmHost } from "../ui/ConfirmDialog";
import { injectTailwindUtilities, pointerClick, removeInjectedStyles } from "../ui/pointer-test-utils";
import { FilesView } from "./FilesView";

afterEach(() => { cleanup(); forgetAnswers(); removeInjectedStyles(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const nextPoll = () => act(async () => { await vi.advanceTimersByTimeAsync(3_000); });

function mockApi(failFirst = false) {
  const uploaded: Array<{ id: string; name: string; mime: string; size: number; version: number; folderId?: string | null; ingestion: { state: string } }> = [];
  let name = "";
  let mime = "";
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, "http://localhost");
    if (url.pathname === "/api/files/folders" && init?.method !== "POST") return Response.json({ folders: [{ id: "folder-1", name: "Documents" }] });
    if (url.pathname === "/api/files/folders" && init?.method === "POST") {
      const folder = JSON.parse(String(init.body));
      const id = `created-${folder.name}`;
      return Response.json({ folder: { id, name: folder.name } }, { status: 201 });
    }
    if (url.pathname === "/api/files" && init?.method === "POST") {
      const create = JSON.parse(String(init.body)) as { name: string; folderId?: string | null };
      const extension = create.name.split(".").pop()?.toLowerCase();
      const created = {
        id: `file-${create.name}`,
        name: create.name,
        mime: extension === "md" ? "text/markdown" : extension === "json" ? "application/json" : "text/plain",
        size: 0,
        version: 1,
        folderId: create.folderId ?? null,
        ingestion: { state: "done" },
      };
      uploaded.push(created);
      return Response.json({ file: created, jobId: "ingest-test" }, { status: 201 });
    }
    if (url.pathname === "/api/files") return Response.json({ files: [...uploaded] });
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    if (body?.action === "begin") {
      name = body.name;
      mime = body.mime;
      if (failFirst && name === "bad.md") return Response.json({ error: "Upload rate limit exceeded." }, { status: 429 });
      return Response.json({ session: { sessionId: "session-1", partSize: 5 * 1024 * 1024 } });
    }
    if (body?.action === "complete") {
      uploaded.push({ id: name, name, mime, size: 17, version: 1, ingestion: { state: "done" } });
      return Response.json({ file: uploaded.at(-1) }, { status: 201 });
    }
    return Response.json({ part: { partNumber: 1, etag: "real-etag" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("FilesView", () => {
  it("opens the picker, uploads a chosen file, and refreshes the list", async () => {
    const api = mockApi();
    render(<FilesView />);
    await screen.findByRole("option", { name: "Documents" });
    const input = screen.getByLabelText("Upload files") as HTMLInputElement;
    expect(input.type).toBe("file");
    expect(input.multiple).toBe(true);
    const click = vi.spyOn(input, "click");
    fireEvent.click(screen.getByRole("button", { name: "Upload" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Upload File/ }));
    expect(click).toHaveBeenCalledOnce();
    fireEvent.change(input, { target: { files: [new File(["A real document.\n"], "notes.md", { type: "text/markdown" })] } });
    await screen.findByText("notes.md", { selector: "span" });
    expect(screen.getByText("17 bytes")).toBeTruthy();
    expect(screen.getByText("done", { selector: "span" })).toBeTruthy();
    expect(screen.getByText(/notes.md: Uploaded · 1 \/ 1 parts/)).toBeTruthy();
    expect(api.mock.calls.filter(([url]) => url.startsWith("/api/files?"))).toHaveLength(2);
  });

  it("uploads dropped files into the selected workspace folder and continues after a per-file error", async () => {
    const api = mockApi(true);
    render(<FilesView />);
    await screen.findByRole("option", { name: "Documents" });
    fireEvent.change(screen.getByLabelText("Scope"), { target: { value: "workspace" } });
    await screen.findByRole("option", { name: "Documents" });
    fireEvent.change(screen.getByLabelText("Folder", { exact: true }), { target: { value: "folder-1" } });
    fireEvent.drop(screen.getByRole("region", { name: "File list" }), {
      dataTransfer: { files: [new File(["bad"], "bad.md", { type: "text/markdown" }), new File(["good"], "good.pdf", { type: "application/pdf" })] },
    });
    await screen.findByText("good.pdf", { selector: "span" });
    expect(screen.getByRole("alert").textContent).toContain("Upload rate limit exceeded.");
    const begin = api.mock.calls.find(([, init]) => typeof init?.body === "string" && init.body.includes('"name":"good.pdf"'));
    if (!begin?.[1]) throw new Error("Expected PDF begin request.");
    expect(begin[0]).toContain("scope=workspace");
    expect(JSON.parse(begin[1].body as string)).toMatchObject({ scope: "workspace", folderId: "folder-1" });
    await waitFor(() => expect((screen.getByRole("button", { name: "Upload" }) as HTMLButtonElement).disabled).toBe(false));
    expect(api.mock.calls.some(([url]) => url.includes("folderId=folder-1"))).toBe(true);
  });

  it("refreshes ingestion state while a listed file is pending", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let lists = 0;
    // Microtask-only responses: real Response.json() bodies resolve through
    // stream IO the test cannot flush inside act(), so the done-state render
    // depended on wall-clock timing in serial CI lanes. With json() resolving
    // in microtasks, the poll below is the sole clock the test needs.
    const jsonResponse = (data: unknown) => ({ ok: true, status: 200, json: async () => data }) as Response;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.includes("/folders")
      ? jsonResponse({ folders: [] })
      : jsonResponse({ files: [{ id: "file-1", name: "pending.md", size: 12, ingestion: { state: ++lists === 1 ? "pending" : "done" } }] })));
    render(<FilesView />);
    await screen.findByText("pending", { selector: "span" });
    await nextPoll();
    await waitFor(() => expect(screen.getByText("done", { selector: "span" })).toBeTruthy());
    expect(lists).toBe(2);
  }, 15000);

  it("waits for a slow ingestion read and shows its answer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const jsonResponse = (data: unknown) => ({ ok: true, status: 200, json: async () => data }) as Response;
    const list = (state: string) => jsonResponse({ files: [{ id: "file-1", name: "pending.md", size: 12, ingestion: { state } }] });
    let lists = 0;
    let answer!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("/folders")) return jsonResponse({ folders: [] });
      return ++lists === 1 ? list("pending") : new Promise<Response>((resolve) => { answer = resolve; });
    }));
    render(<FilesView />);
    await screen.findByText("pending", { selector: "span" });
    await nextPoll();
    await nextPoll();
    expect(lists).toBe(2);
    await act(async () => { answer(list("done")); });
    expect(screen.getByText("done", { selector: "span" })).toBeTruthy();
  });

  it("keeps the list when an ingestion read never answers, and reads again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const timeout = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal);
    const jsonResponse = (data: unknown) => ({ ok: true, status: 200, json: async () => data }) as Response;
    const list = (state: string) => jsonResponse({ files: [{ id: "file-1", name: "pending.md", size: 12, ingestion: { state } }] });
    let lists = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("/folders")) return jsonResponse({ folders: [] });
      if (++lists !== 2) return list(lists === 1 ? "pending" : "done");
      return new Promise<Response>((_resolve, reject) => { init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)); });
    }));
    render(<FilesView />);
    await screen.findByText("pending", { selector: "span" });
    await nextPoll();
    await act(async () => { timeout.abort(); });
    expect(screen.getByText("pending", { selector: "span" })).toBeTruthy();
    await nextPoll();
    expect(screen.getByText("done", { selector: "span" })).toBeTruthy();
  });


  it("filters the file list by name as you type and shows an empty state", async () => {
    const file = (id: string, name: string) => ({ id, name, size: 5, mime: "text/markdown", updatedAt: 1, ingestion: { state: "done" } });
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname === "/api/files/folders") return Response.json({ folders: [] });
      if (url.pathname === "/api/files") return Response.json({ files: [file("f1", "launch-brief.md"), file("f2", "pricing.md")] });
      return Response.json({}, { status: 404 });
    }));
    render(<FilesView />);
    await screen.findByText("launch-brief.md");
    fireEvent.click(screen.getByRole("button", { name: "Search files" }));
    const box = screen.getByLabelText("Search files and notes");
    fireEvent.change(box, { target: { value: "BRIEF" } });
    expect(screen.getByText("launch-brief.md")).toBeTruthy();
    expect(screen.queryByText("pricing.md")).toBeNull();
    fireEvent.change(box, { target: { value: "zzznomatch" } });
    expect(screen.queryByText("launch-brief.md")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("No files match “zzznomatch”");
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByText("launch-brief.md")).toBeTruthy();
    expect(screen.getByText("pricing.md")).toBeTruthy();
  });

  it("dismisses search results when the search control is closed", async () => {
    const api = vi.fn(async (input: string) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname === "/api/files/folders") return Response.json({ folders: [] });
      if (url.pathname === "/api/files") return Response.json({ files: [] });
      if (url.pathname === "/api/knowledge/search") return Response.json({
        hits: [{ chunkId: "chunk-1", sourceKind: "file", sourceId: "file-1", sourceName: "notes.md", scope: "personal", ordinal: 0, text: "needle passage", score: 1, rank: 1, matchedBy: ["vector", "keyword"], vectorScore: 0.83 }],
      });
      return Response.json({}, { status: 404 });
    });
    vi.stubGlobal("fetch", api);
    render(<FilesView />);
    fireEvent.click(screen.getByRole("button", { name: "Search files" }));
    fireEvent.change(screen.getByLabelText("Search files and notes"), { target: { value: "needle" } });
    fireEvent.submit(screen.getByRole("search", { name: "Search knowledge" }));
    await waitFor(() => expect(api.mock.calls.some(([url]) => String(url).includes("/api/knowledge/search"))).toBe(true));
    await screen.findByText("notes.md");
    expect(screen.getByText("Semantic + keyword")).toBeTruthy();
    expect(screen.getByTitle(/Raw vector similarity: 0\.830/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close search files" }));
    await waitFor(() => expect(screen.queryByText("notes.md")).toBeNull());
    expect(screen.queryByRole("search", { name: "Search knowledge" })).toBeNull();
  });

  it("preserves folder upload paths through created nested folders", async () => {
    const api = mockApi();
    render(<FilesView />);
    await screen.findByRole("option", { name: "Documents" });
    const file = new File(["nested"], "inner.md", { type: "text/markdown" });
    Object.defineProperty(file, "webkitRelativePath", { value: "root/sub/inner.md" });
    fireEvent.change(screen.getByLabelText("Upload folder"), { target: { files: [file] } });
    await screen.findByText("inner.md", { selector: "span" });
    const folderPosts = api.mock.calls.filter(([url, init]) => String(url).startsWith("/api/files/folders") && init?.method === "POST");
    expect(folderPosts.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
      { name: "root", scope: "personal", parentId: null },
      { name: "sub", scope: "personal", parentId: "created-root" },
    ]);
    const begin = api.mock.calls.find(([, init]) => typeof init?.body === "string" && init.body.includes('"name":"inner.md"'));
    expect(JSON.parse(String(begin?.[1]?.body))).toMatchObject({ folderId: "created-sub" });
  });

  it("navigates folders through child rows, cards, and breadcrumbs", async () => {
    const rootFile = { id: "root-file", name: "root.md", mime: "text/markdown", size: 4, updatedAt: 1, folderId: null, ingestion: { state: "done" } };
    const childFile = { id: "child-file", name: "child.md", mime: "text/markdown", size: 5, updatedAt: 1, folderId: "folder-1", ingestion: { state: "done" } };
    const nestedFile = { id: "nested-file", name: "nested.md", mime: "text/markdown", size: 6, updatedAt: 1, folderId: "folder-2", ingestion: { state: "done" } };
    const api = vi.fn(async (input: string) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname === "/api/files/folders") {
        return Response.json({ folders: [
          { id: "folder-1", name: "Documents", parent_id: null },
          { id: "folder-2", name: "Archive", parent_id: "folder-1" },
        ] });
      }
      if (url.pathname === "/api/files") {
        const folderId = url.searchParams.get("folderId");
        return Response.json({ files: folderId === "folder-1" ? [childFile] : folderId === "folder-2" ? [nestedFile] : [rootFile] });
      }
      return Response.json({ error: "unexpected" }, { status: 404 });
    });
    vi.stubGlobal("fetch", api);
    render(<FilesView />);

    fireEvent.click(await screen.findByRole("button", { name: "Open folder Documents" }));
    await screen.findByText("child.md", { selector: "span" });
    expect(screen.queryByText("root.md", { selector: "span" })).toBeNull();
    expect(api.mock.calls.some(([url]) => String(url).includes("folderId=folder-1"))).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Cards layout" }));
    fireEvent.click(await screen.findByRole("button", { name: "Open folder Archive" }));
    await screen.findByText("nested.md", { selector: "span" });
    const breadcrumb = screen.getByRole("navigation", { name: "Folder breadcrumb" });
    expect(within(breadcrumb).getByText("All files")).toBeTruthy();
    expect(within(breadcrumb).getByText("Archive")).toBeTruthy();

    fireEvent.click(within(breadcrumb).getByRole("button", { name: "Documents" }));
    await screen.findByText("child.md", { selector: "span" });
    expect(screen.queryByText("nested.md", { selector: "span" })).toBeNull();
  });

  it("creates a truly empty named markdown file through the direct create route and opens it", async () => {
    const api = mockApi();
    render(<FilesView />);
    await screen.findByRole("option", { name: "Documents" });
    fireEvent.click(screen.getByRole("button", { name: "Create folder" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /New File/ }));
    fireEvent.change(screen.getByLabelText("New file name"), { target: { value: "draft.md" } });
    fireEvent.click(screen.getByRole("button", { name: "Create named file" }));
    await waitFor(() => expect(api.mock.calls.some(([url, init]) => String(url).startsWith("/api/files?") && init?.method === "POST")).toBe(true));
    const create = api.mock.calls.find(([url, init]) => String(url).startsWith("/api/files?") && init?.method === "POST");
    expect(JSON.parse(String(create?.[1]?.body))).toEqual({ name: "draft.md", folderId: null });
    expect(api.mock.calls.some(([, init]) => typeof init?.body === "string" && init.body.includes('"action":"complete"'))).toBe(false);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("file")).toBe("file-draft.md"));
  });

  it("links to memory sources only where that page opens", async () => {
    mockApi();
    const { rerender } = render(<FilesView onNavigate={vi.fn()} />);
    expect(await screen.findByRole("button", { name: "Review memory sources" })).toBeTruthy();
    rerender(<FilesView onNavigate={vi.fn()} memoryAvailable={false} />);
    expect(screen.queryByRole("button", { name: "Review memory sources" })).toBeNull();
  });

  it("queues note creation when New Note navigates to Notes", async () => {
    mockApi();
    const onNavigate = vi.fn();
    render(<FilesView onNavigate={onNavigate} />);
    await screen.findByRole("option", { name: "Documents" });
    fireEvent.click(screen.getByRole("button", { name: "Create folder" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /New Note/ }));
    expect(onNavigate).toHaveBeenCalledWith("notes");
    expect(window.sessionStorage.getItem("shiba:notes:create-after-navigation")).toBe("personal");

    window.sessionStorage.clear();
    fireEvent.change(screen.getByLabelText("Scope"), { target: { value: "workspace" } });
    fireEvent.click(screen.getByRole("button", { name: "Create folder" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /New Note/ }));
    expect(window.sessionStorage.getItem("shiba:notes:create-after-navigation")).toBe("workspace");
  });



  it("moves a file into a folder from its row action", async () => {
    const record = { id: "file-1", name: "notes.md", mime: "text/markdown", size: 17, updatedAt: 1, folderId: null, ingestion: { state: "done" } };
    const api = vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname === "/api/files/folders") return Response.json({ folders: [{ id: "folder-1", name: "Documents" }] });
      if (url.pathname === "/api/files") return Response.json({ files: [record] });
      if (url.pathname === "/api/files/file-1" && init?.method === "PATCH") return Response.json({ file: { ...record, folderId: "folder-1" } });
      return Response.json({ error: "unexpected" }, { status: 404 });
    });
    vi.stubGlobal("fetch", api);
    render(<FilesView />);
    await screen.findByText("notes.md", { selector: "span" });
    fireEvent.click(screen.getByRole("button", { name: "Move notes.md" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Documents" }));
    await waitFor(() => expect(api.mock.calls.some(([url, init]) => String(url).includes("/api/files/file-1") && init?.method === "PATCH")).toBe(true));
    const patch = api.mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(JSON.parse(String(patch?.[1]?.body))).toEqual({ folderId: "folder-1" });
  });

  describe("copy to workspace", () => {
    const record = { id: "file-1", name: "notes.md", mime: "text/markdown", size: 17, updatedAt: 1, folderId: null, scope: "personal", ingestion: { state: "done" } };
    function stubCopyApi(copyResponse: () => Response = () => Response.json({ file: { ...record, id: "file-2", scope: "workspace" }, jobId: "job" }, { status: 201 })) {
      const api = vi.fn(async (input: string, init?: RequestInit) => {
        const url = new URL(input, "http://localhost");
        if (url.pathname === "/api/files/folders") return Response.json({ folders: [] });
        if (url.pathname === "/api/files") return Response.json({ files: [record] });
        if (url.pathname === "/api/files/file-1/copy-to-workspace" && init?.method === "POST") return copyResponse();
        return Response.json({ error: "unexpected" }, { status: 404 });
      });
      vi.stubGlobal("fetch", api);
      return api;
    }
    const copyCalls = (api: ReturnType<typeof stubCopyApi>) => api.mock.calls.filter(([url]) => String(url).endsWith("/copy-to-workspace"));

    it("asks for confirmation from the row menu, then posts the copy and keeps the original listed", async () => {
      const api = stubCopyApi();
      render(<><FilesView workspaceId="ws_aaaaaaaaaaaaaaaaaaaaaaaa" /><ConfirmHost /></>);
      await screen.findByText("notes.md", { selector: "span" });
      fireEvent.click(screen.getByRole("button", { name: "More actions for notes.md" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Copy to workspace" }));
      const dialog = await screen.findByRole("alertdialog");
      expect(within(dialog).getByText("Copy notes.md to the workspace?")).toBeTruthy();
      expect(copyCalls(api)).toHaveLength(0);
      fireEvent.click(within(dialog).getByRole("button", { name: "Copy to workspace" }));
      await waitFor(() => expect(copyCalls(api)).toHaveLength(1));
      expect(copyCalls(api)[0]![1]).toMatchObject({ method: "POST", headers: { "X-Shiba-Workspace": "ws_aaaaaaaaaaaaaaaaaaaaaaaa" } });
      expect(api.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
      expect(screen.getByText("notes.md", { selector: "span" })).toBeTruthy();
    });

    it("opens the confirmation from a real pointer sequence on the row menu", async () => {
      const api = stubCopyApi();
      render(<><FilesView /><ConfirmHost /></>);
      await screen.findByText("notes.md", { selector: "span" });
      await act(async () => { pointerClick(screen.getByRole("button", { name: "More actions for notes.md" })); });
      const menu = await screen.findByRole("menu");
      await injectTailwindUtilities(document.body.innerHTML);
      expect(getComputedStyle(menu).pointerEvents).toBe("auto");
      await act(async () => { pointerClick(screen.getByRole("menuitem", { name: "Copy to workspace" })); });
      expect(await screen.findByRole("alertdialog")).toBeTruthy();
      expect(copyCalls(api)).toHaveLength(0);
    });

    it("sends nothing when the confirmation is cancelled", async () => {
      const api = stubCopyApi();
      render(<><FilesView /><ConfirmHost /></>);
      await screen.findByText("notes.md", { selector: "span" });
      fireEvent.click(screen.getByRole("button", { name: "More actions for notes.md" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Copy to workspace" }));
      const dialog = await screen.findByRole("alertdialog");
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
      expect(copyCalls(api)).toHaveLength(0);
    });

    it("shows the server refusal", async () => {
      stubCopyApi(() => Response.json({ error: "Only workspace members can copy items into the workspace." }, { status: 403 }));
      render(<><FilesView /><ConfirmHost /></>);
      await screen.findByText("notes.md", { selector: "span" });
      fireEvent.click(screen.getByRole("button", { name: "More actions for notes.md" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Copy to workspace" }));
      fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Copy to workspace" }));
      await screen.findByText("Only workspace members can copy items into the workspace.");
    });

    it("offers no copy action for workspace files or archived files", async () => {
      const shared = { ...record, scope: "workspace" };
      vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
        const url = new URL(input, "http://localhost");
        if (url.pathname === "/api/files/folders") return Response.json({ folders: [] });
        if (url.pathname === "/api/files") return Response.json({ files: [shared] });
        void init;
        return Response.json({ error: "unexpected" }, { status: 404 });
      }));
      render(<FilesView />);
      await screen.findByText("notes.md", { selector: "span" });
      expect(screen.queryByRole("button", { name: "More actions for notes.md" })).toBeNull();
    });

    it("keeps the row menu trigger a 44px touch target", async () => {
      stubCopyApi();
      render(<FilesView />);
      await screen.findByText("notes.md", { selector: "span" });
      expect(screen.getByRole("button", { name: "More actions for notes.md" }).className).toContain("size-11");
    });
  });

  it("confirms an individual file deletion before archiving it", async () => {
    const file = { id: "file-1", name: "notes.md", mime: "text/markdown", size: 17, updatedAt: 1, folderId: null, ingestion: { state: "done" } };
    const remove = vi.fn();
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
      const { pathname } = new URL(input, "http://localhost");
      if (pathname === "/api/files/folders") return Response.json({ folders: [] });
      if (pathname === "/api/files") return Response.json({ files: remove.mock.calls.length ? [] : [file] });
      if (pathname === "/api/files/file-1" && init?.method === "DELETE") {
        remove();
        return Response.json({ file: { ...file, archivedAt: 2 } });
      }
      return new Response(null, { status: 404 });
    }));
    render(<><FilesView /><ConfirmHost /></>);
    const trigger = await screen.findByRole("button", { name: "Delete notes.md" });
    fireEvent.click(trigger);
    expect(remove).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("alertdialog", { name: "Delete notes.md?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(remove).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Delete notes.md" })).toBeTruthy();
    fireEvent.click(trigger);
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(remove).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByRole("button", { name: "Delete notes.md" })).toBeNull());
  });

  it("shows archived files and restores one through the restore action", async () => {
    const record = { id: "file-1", name: "notes.md", mime: "text/markdown", size: 17, updatedAt: 1, folderId: null, ingestion: { state: "done" }, archivedAt: 2 };
    let restored = false;
    const api = vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname === "/api/files/folders") return Response.json({ folders: [] });
      if (url.pathname === "/api/files/file-1/restore" && init?.method === "POST") {
        restored = true;
        return Response.json({ file: { ...record, archivedAt: null } });
      }
      if (url.pathname === "/api/files") {
        if (url.searchParams.get("archived") === "1") return Response.json({ files: restored ? [] : [record] });
        return Response.json({ files: restored ? [{ ...record, archivedAt: null }] : [] });
      }
      return Response.json({ error: "unexpected" }, { status: 404 });
    });
    vi.stubGlobal("fetch", api);
    render(<FilesView />);
    await screen.findByText("No files yet");
    fireEvent.click(screen.getByRole("button", { name: /Archived/ }));
    await screen.findByText("notes.md", { selector: "span" });
    expect((screen.getByRole("button", { name: "Archived notes.md" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Open notes.md" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Restore notes.md" }));
    await waitFor(() => expect(api.mock.calls.some(([url, init]) => String(url).includes("/api/files/file-1/restore") && init?.method === "POST")).toBe(true));
    await screen.findByText("No archived files");
    fireEvent.click(screen.getByRole("button", { name: /Archived/ }));
    await screen.findByText("notes.md", { selector: "span" });
  });

  it("loads older archived files with the list cursor", async () => {
    const first = { id: "file-new", name: "newest.md", mime: "text/markdown", size: 17, updatedAt: 2, folderId: null, ingestion: { state: "done" }, archivedAt: 2 };
    const second = { id: "file-old", name: "oldest.md", mime: "text/markdown", size: 17, updatedAt: 1, folderId: null, ingestion: { state: "done" }, archivedAt: 1 };
    const api = vi.fn(async (input: string) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname === "/api/files/folders") return Response.json({ folders: [] });
      if (url.pathname === "/api/files" && url.searchParams.get("archived") === "1") {
        if (url.searchParams.get("cursor") === "cursor-1") return Response.json({ files: [second], hasMore: false, nextCursor: null });
        return Response.json({ files: [first], hasMore: true, nextCursor: "cursor-1" });
      }
      if (url.pathname === "/api/files") return Response.json({ files: [], hasMore: false, nextCursor: null });
      return Response.json({ error: "unexpected" }, { status: 404 });
    });
    vi.stubGlobal("fetch", api);
    render(<FilesView />);

    fireEvent.click(screen.getByRole("button", { name: /Archived/ }));
    await screen.findByText("newest.md", { selector: "span" });
    expect(screen.queryByText("oldest.md")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Load more files" }));

    await screen.findByText("oldest.md", { selector: "span" });
    expect(api.mock.calls.some(([url]) => String(url).includes("cursor=cursor-1"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Load more files" })).toBeNull();
  });

  it("selects and restores archived files in bulk", async () => {
    const first = { id: "file-1", name: "notes.md", mime: "text/markdown", size: 17, updatedAt: 1, folderId: null, ingestion: { state: "done" }, archivedAt: 2 };
    const second = { id: "file-2", name: "release.md", mime: "text/markdown", size: 21, updatedAt: 1, folderId: null, ingestion: { state: "done" }, archivedAt: 2 };
    const archived = [first, second];
    const restored = new Set<string>();
    const api = vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname === "/api/files/folders") return Response.json({ folders: [] });
      const restoreMatch = url.pathname.match(/^\/api\/files\/([^/]+)\/restore$/);
      if (restoreMatch && init?.method === "POST") {
        restored.add(decodeURIComponent(restoreMatch[1] ?? ""));
        return Response.json({ ok: true });
      }
      if (url.pathname === "/api/files") {
        if (url.searchParams.get("archived") === "1") return Response.json({ files: archived.filter((file) => !restored.has(file.id)) });
        return Response.json({ files: archived.filter((file) => restored.has(file.id)).map((file) => ({ ...file, archivedAt: null })) });
      }
      return Response.json({ error: "unexpected" }, { status: 404 });
    });
    vi.stubGlobal("fetch", api);
    render(<FilesView />);
    await screen.findByText("No files yet");
    fireEvent.click(screen.getByRole("button", { name: "Archived" }));
    await screen.findByText("notes.md", { selector: "span" });
    await screen.findByText("release.md", { selector: "span" });
    expect((screen.getByRole("button", { name: "Select items" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Select items" }));
    expect(screen.queryByRole("button", { name: /Delete \(/ })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select notes.md" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select release.md" }));
    fireEvent.click(screen.getByRole("button", { name: "Restore (2)" }));
    await waitFor(() => {
      const restoreCalls = api.mock.calls.filter(([url, init]) => String(url).includes("/restore") && init?.method === "POST");
      expect(new Set(restoreCalls.map(([url]) => String(url)))).toEqual(new Set(["/api/files/file-1/restore", "/api/files/file-2/restore"]));
    });
    await screen.findByText("No archived files");
    expect(screen.getByRole("button", { name: "Select items" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Archived" }));
    await screen.findByText("notes.md", { selector: "span" });
    await screen.findByText("release.md", { selector: "span" });
  });

  it("keeps failed bulk restores selected and reports the remaining count", async () => {
    const readonlyFile = { id: "file-readonly", name: "readonly.md", mime: "text/markdown", size: 9, updatedAt: 1, folderId: null, ingestion: { state: "done" }, archivedAt: 2 };
    const ownedFile = { id: "file-owned", name: "owned.md", mime: "text/markdown", size: 8, updatedAt: 1, folderId: null, ingestion: { state: "done" }, archivedAt: 2 };
    const archived = [readonlyFile, ownedFile];
    const restored = new Set<string>();
    const api = vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname === "/api/files/folders") return Response.json({ folders: [] });
      if (url.pathname === "/api/files/file-readonly/restore" && init?.method === "POST") return Response.json({ error: "You do not have permission to edit this resource." }, { status: 403 });
      if (url.pathname === "/api/files/file-owned/restore" && init?.method === "POST") {
        restored.add("file-owned");
        return Response.json({ file: { ...ownedFile, archivedAt: null } });
      }
      if (url.pathname === "/api/files") {
        if (url.searchParams.get("archived") === "1") return Response.json({ files: archived.filter((file) => !restored.has(file.id)) });
        return Response.json({ files: [] });
      }
      return Response.json({ error: "unexpected" }, { status: 404 });
    });
    vi.stubGlobal("fetch", api);
    render(<FilesView />);
    await screen.findByText("No files yet");
    fireEvent.click(screen.getByRole("button", { name: "Archived" }));
    await screen.findByText("readonly.md", { selector: "span" });
    fireEvent.click(screen.getByRole("button", { name: "Select items" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select readonly.md" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select owned.md" }));
    fireEvent.click(screen.getByRole("button", { name: "Restore (2)" }));
    await screen.findByText("1 selected file could not be restored.");
    expect(screen.getByRole("button", { name: "Restore (1)" })).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: "Select readonly.md" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole("checkbox", { name: "Select owned.md" })).toBeNull();
  });

  it("keeps archived cards restore-only and non-openable", async () => {
    const record = { id: "file-1", name: "notes.md", mime: "text/markdown", size: 17, updatedAt: 1, folderId: "folder-1", ingestion: { state: "done" }, archivedAt: 2 };
    let restored = false;
    const api = vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname === "/api/files/folders") return Response.json({ folders: [{ id: "folder-1", name: "Documents" }] });
      if (url.pathname === "/api/files/file-1/restore" && init?.method === "POST") {
        restored = true;
        return Response.json({ file: { ...record, archivedAt: null } });
      }
      if (url.pathname === "/api/files") {
        if (url.searchParams.get("archived") === "1") return Response.json({ files: restored ? [] : [record] });
        return Response.json({ files: [] });
      }
      return Response.json({ error: "unexpected" }, { status: 404 });
    });
    vi.stubGlobal("fetch", api);
    render(<FilesView />);
    await screen.findByRole("button", { name: "Open folder Documents" });
    fireEvent.click(screen.getByRole("button", { name: "Cards layout" }));
    fireEvent.click(screen.getByRole("button", { name: /Archived/ }));
    await screen.findByText("notes.md", { selector: "span" });

    expect((screen.getByRole("button", { name: "Archived notes.md" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Open notes.md" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Move notes.md" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete notes.md" })).toBeNull();
    expect(screen.getByText("Documents", { selector: "p" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Restore notes.md" }));
    await waitFor(() => expect(api.mock.calls.some(([url, init]) => String(url).includes("/api/files/file-1/restore") && init?.method === "POST")).toBe(true));
    await screen.findByText("No archived files");
  });

  it("selects and deletes files in bulk", async () => {
    const record = { id: "file-1", name: "notes.md", mime: "text/markdown", size: 17, updatedAt: 1, folderId: null, ingestion: { state: "done" } };
    let archived = false;
    const api = vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname === "/api/files/folders") return Response.json({ folders: [] });
      if (url.pathname === "/api/files") return Response.json({ files: archived ? [] : [record] });
      if (url.pathname === "/api/files/file-1" && init?.method === "DELETE") {
        archived = true;
        return Response.json({ file: { ...record, archivedAt: 2 } });
      }
      return Response.json({ error: "unexpected" }, { status: 404 });
    });
    vi.stubGlobal("fetch", api);
    render(<FilesView />);
    await screen.findByText("notes.md", { selector: "span" });
    fireEvent.click(screen.getByRole("button", { name: "Select items" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select notes.md" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete (1)" }));
    await waitFor(() => expect(api.mock.calls.some(([url, init]) => String(url).includes("/api/files/file-1") && init?.method === "DELETE")).toBe(true));
    await waitFor(() => expect(screen.queryByText("notes.md", { selector: "span" })).toBeNull());
    expect(screen.getByRole("button", { name: "Select items" })).toBeTruthy();
  });


  it("keeps failed bulk deletions selected and reports the remaining count", async () => {
    const readonlyFile = { id: "file-readonly", name: "readonly.md", mime: "text/markdown", size: 9, updatedAt: 1, folderId: null, ingestion: { state: "done" } };
    const ownedFile = { id: "file-owned", name: "owned.md", mime: "text/markdown", size: 8, updatedAt: 1, folderId: null, ingestion: { state: "done" } };
    let ownedArchived = false;
    const api = vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname === "/api/files/folders") return Response.json({ folders: [] });
      if (url.pathname === "/api/files") return Response.json({ files: [readonlyFile, ...(ownedArchived ? [] : [ownedFile])] });
      if (url.pathname === "/api/files/file-readonly" && init?.method === "DELETE") return Response.json({ error: "You do not have permission to edit this resource." }, { status: 403 });
      if (url.pathname === "/api/files/file-owned" && init?.method === "DELETE") {
        ownedArchived = true;
        return Response.json({ file: { ...ownedFile, archivedAt: 2 } });
      }
      return Response.json({ error: "unexpected" }, { status: 404 });
    });
    vi.stubGlobal("fetch", api);
    render(<FilesView />);
    await screen.findByText("readonly.md", { selector: "span" });
    fireEvent.click(screen.getByRole("button", { name: "Select items" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select readonly.md" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select owned.md" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete (2)" }));
    await screen.findByText("1 selected file could not be deleted.");
    expect(screen.getByRole("button", { name: "Delete (1)" })).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: "Select readonly.md" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole("checkbox", { name: "Select owned.md" })).toBeNull();
  });


  it("opens a markdown file in the detail viewer and returns to the list", async () => {
    const record = { id: "file-1", name: "notes.md", mime: "text/markdown", size: 17, updatedAt: 1, folderId: null, ingestion: { state: "done" } };
    const api = vi.fn(async (input: string) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname === "/api/files/folders") return Response.json({ folders: [] });
      if (url.pathname === "/api/files") return Response.json({ files: [record] });
      if (url.pathname === "/api/files/file-1/download") return new Response("# Release checklist\n\nShip it.", { status: 200 });
      return Response.json({ error: "unexpected" }, { status: 404 });
    });
    vi.stubGlobal("fetch", api);
    render(<FilesView />);
    fireEvent.click(await screen.findByRole("button", { name: "Open notes.md" }));
    await screen.findByRole("region", { name: "notes.md viewer" });
    await screen.findByText("Release checklist");
    expect(screen.getByRole("link", { name: /Download/ })).toBeTruthy();
    expect(new URL(window.location.href).searchParams.get("file")).toBe("file-1");
    fireEvent.click(screen.getByRole("button", { name: /All files/ }));
    await screen.findByRole("region", { name: "File list" });
    expect(new URL(window.location.href).searchParams.get("file")).toBeNull();
  });

  it("opens the workspace file that the address names, and drops both from the address on close", async () => {
    window.history.replaceState(null, "", "/memory/?tab=files&file=file-1&scope=workspace");
    const record = { id: "file-1", name: "team.md", mime: "text/markdown", size: 17, updatedAt: 1, folderId: null, ingestion: { state: "done" } };
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname === "/api/files/folders") return Response.json({ folders: [] });
      if (url.pathname === "/api/files") return Response.json({ files: url.searchParams.get("scope") === "workspace" ? [record] : [] });
      if (url.pathname === "/api/files/file-1/download") return new Response("# Team plan", { status: 200 });
      return Response.json({ error: "unexpected" }, { status: 404 });
    }));
    render(<FilesView />);
    await screen.findByRole("region", { name: "team.md viewer" });
    expect(window.location.search).toBe("?tab=files&file=file-1&scope=workspace");
    fireEvent.click(screen.getByRole("button", { name: /All files/ }));
    await screen.findByRole("region", { name: "File list" });
    expect(window.location.search).toBe("?tab=files");
  });

  it("opens an addressed older file without loading further list pages", async () => {
    const old = { id: "old-file", name: "old.md", scope: "workspace", mime: "text/markdown", size: 12, version: 1, ingestion: { state: "done" } };
    const firstPage = [{ ...old, id: "new-file", name: "new.md" }];
    const api = vi.fn(async (input: string) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname === "/api/files/folders") return Response.json({ folders: [] });
      if (url.pathname === "/api/files") return Response.json({ files: firstPage, hasMore: true, nextCursor: "page-two" });
      if (url.pathname === "/api/files/old-file") return Response.json({ file: old });
      if (url.pathname === "/api/files/old-file/download") return new Response("# Older file");
      return Response.json({ error: "unexpected" }, { status: 404 });
    });
    vi.stubGlobal("fetch", api);
    window.history.replaceState(null, "", "/memory/?tab=files&file=old-file&scope=workspace");
    try {
      render(<FilesView />);
      await screen.findByRole("region", { name: "old.md viewer" });
      await screen.findByText("Older file");
      expect(api.mock.calls.some(([url]) => url === "/api/files/old-file")).toBe(true);
      expect(api.mock.calls.some(([url]) => url.includes("cursor="))).toBe(false);
      fireEvent.click(screen.getByRole("button", { name: /All files/ }));
      await screen.findByRole("region", { name: "File list" });
      expect(screen.queryByRole("button", { name: "Open old.md" })).toBeNull();
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("edits markdown source, saves it with the current version, and returns to preview", async () => {
    const record = {
      id: "file-1",
      name: "notes.md",
      mime: "text/markdown",
      size: 31,
      version: 1,
      updatedAt: 1,
      folderId: null,
      ingestion: { state: "done" },
    };
    const api = vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname === "/api/files/folders") return Response.json({ folders: [] });
      if (url.pathname === "/api/files") return Response.json({ files: [record] });
      if (url.pathname === "/api/files/file-1/download") return new Response("# Release checklist\n\nShip it.", { status: 200 });
      if (url.pathname === "/api/files/file-1" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as { content?: string };
        return Response.json({ file: { ...record, version: 2, size: body.content?.length ?? record.size, ingestion: { state: "pending" } } });
      }
      return Response.json({ error: "unexpected" }, { status: 404 });
    });
    vi.stubGlobal("fetch", api);
    render(<FilesView />);
    fireEvent.click(await screen.findByRole("button", { name: "Open notes.md" }));
    await screen.findByText("Release checklist");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const editor = screen.getByLabelText("File contents") as HTMLTextAreaElement;
    expect(editor.value).toBe("# Release checklist\n\nShip it.");
    fireEvent.change(editor, { target: { value: "# Release checklist\n\nShip it today." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.mock.calls.some(([url, init]) => String(url).includes("/api/files/file-1") && init?.method === "PATCH")).toBe(true));
    const patch = api.mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(JSON.parse(String(patch?.[1]?.body))).toEqual({ content: "# Release checklist\n\nShip it today.", expectedVersion: 1 });
    await screen.findByText("Release checklist");
    expect(screen.queryByLabelText("File contents")).toBeNull();
  });

  it("uses the sandboxed generated-page preview for generated HTML files", async () => {
    const record = { id: "file-html", name: "report.html", mime: "text/html", size: 40, updatedAt: 1, folderId: null, ingestion: { state: "done" } };
    const api = vi.fn(async (input: string) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname === "/api/files/folders") return Response.json({ folders: [] });
      if (url.pathname === "/api/files") return Response.json({ files: [record] });
      if (url.pathname === "/api/files/file-html/download") return new Response("<h1>Report</h1>", { status: 200 });
      if (url.pathname === "/api/files/file-html/preview") return new Response("<h1>Report</h1>", { status: 200 });
      return Response.json({ error: "unexpected" }, { status: 404 });
    });
    vi.stubGlobal("fetch", api);
    render(<FilesView />);
    fireEvent.click(await screen.findByRole("button", { name: "Open report.html" }));
    await screen.findByRole("region", { name: "report.html viewer" });
    await waitFor(() => expect(screen.getByTitle("report.html preview")).toBeTruthy());
    expect(screen.getByTitle("report.html preview").getAttribute("src")).toBe("/api/files/file-html/preview");
  });

  it("links media previews directly to the authenticated download route", async () => {
    const record = { id: "file-image", name: "image.png", mime: "image/png", size: 40, updatedAt: 1, folderId: null, ingestion: { state: "done" } };
    const api = vi.fn(async (input: string) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname === "/api/files/folders") return Response.json({ folders: [] });
      if (url.pathname === "/api/files") return Response.json({ files: [record] });
      return Response.json({ error: "unexpected" }, { status: 404 });
    });
    vi.stubGlobal("fetch", api);
    render(<FilesView />);
    fireEvent.click(await screen.findByRole("button", { name: "Open image.png" }));
    const image = await screen.findByRole("img", { name: "image.png" });
    expect(image.getAttribute("src")).toBe("/api/files/file-image/download");
  });

  it("disables editing for a binary file renamed to a text extension", async () => {
    const record = { id: "file-bin", name: "disguised.txt", mime: "text/plain", size: 10, version: 1, updatedAt: 1, folderId: null, ingestion: { state: "done" } };
    const binary = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const api = vi.fn(async (input: string) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname === "/api/files/folders") return Response.json({ folders: [] });
      if (url.pathname === "/api/files") return Response.json({ files: [record] });
      if (url.pathname === "/api/files/file-bin/download") return new Response(binary, { status: 200 });
      return Response.json({ error: "unexpected" }, { status: 404 });
    });
    vi.stubGlobal("fetch", api);
    render(<FilesView />);
    fireEvent.click(await screen.findByRole("button", { name: "Open disguised.txt" }));
    await screen.findByRole("region", { name: "disguised.txt viewer" });
    await screen.findByText("Not UTF-8 text", { exact: false });
    expect(screen.queryByLabelText("File contents")).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("treats a single-dot hidden name like .pdf as extensionless editable text", async () => {
    const record = { id: "file-hidden-pdf", name: ".pdf", mime: "text/plain", size: 10, version: 1, updatedAt: 1, folderId: null, ingestion: { state: "done" } };
    const api = vi.fn(async (input: string) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname === "/api/files/folders") return Response.json({ folders: [] });
      if (url.pathname === "/api/files") return Response.json({ files: [record] });
      if (url.pathname === "/api/files/file-hidden-pdf/download") return new Response("hidden text", { status: 200 });
      return Response.json({ error: "unexpected" }, { status: 404 });
    });
    vi.stubGlobal("fetch", api);
    render(<FilesView />);
    fireEvent.click(await screen.findByRole("button", { name: "Open .pdf" }));
    await screen.findByRole("region", { name: ".pdf viewer" });
    expect((await screen.findByLabelText("File contents") as HTMLTextAreaElement).value).toBe("hidden text");
    expect(screen.queryByTitle(".pdf preview")).toBeNull();
  });

  it("keeps a dirty draft on its base version after the file changes elsewhere and surfaces the conflict", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = { version: 1, ingestion: "pending", content: "# Release checklist\n\nShip it." };
    const record = () => ({
      id: "file-1", name: "notes.md", mime: "text/markdown", size: server.content.length,
      version: server.version, updatedAt: 1, folderId: null, ingestion: { state: server.ingestion },
    });
    const api = vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname === "/api/files/folders") return Response.json({ folders: [] });
      if (url.pathname === "/api/files") return Response.json({ files: [record()] });
      if (url.pathname === "/api/files/file-1/download") return new Response(server.content, { status: 200 });
      if (url.pathname === "/api/files/file-1" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as { content?: string; expectedVersion?: number };
        if (body.expectedVersion !== server.version) {
          return Response.json({ error: "The file changed elsewhere. Reload it before saving." }, { status: 409 });
        }
        server.version += 1;
        server.content = body.content ?? server.content;
        return Response.json({ file: record() });
      }
      return Response.json({ error: "unexpected" }, { status: 404 });
    });
    vi.stubGlobal("fetch", api);
    render(<FilesView />);
    fireEvent.click(await screen.findByRole("button", { name: "Open notes.md" }));
    await screen.findByText("Release checklist");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const editor = screen.getByLabelText("File contents") as HTMLTextAreaElement;
    fireEvent.change(editor, { target: { value: "# Release checklist\n\nMy local edits." } });
    // Someone else saves version 2 while our draft is open.
    server.version = 2;
    server.ingestion = "done";
    server.content = "# Release checklist\n\nShipped by someone else.";
    await nextPoll();
    // Flush the list refresh and the viewer refetch chains so the viewer is ready.
    await act(async () => { await new Promise((res) => setTimeout(res, 20)); });
    await waitFor(() => expect(api.mock.calls.filter(([url]) => String(url).startsWith("/api/files?")).length).toBeGreaterThan(1));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    // The save must use the draft's base version (1), not the refreshed list
    // version (2), so it conflicts instead of overwriting the newer content.
    await waitFor(() => expect(api.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(true));
    const patch = api.mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(JSON.parse(String(patch?.[1]?.body))).toEqual({ content: "# Release checklist\n\nMy local edits.", expectedVersion: 1 });
    await screen.findByText("The file changed elsewhere. Reload it before saving.");
    // The draft is preserved so the user does not lose work.
    expect((screen.getByLabelText("File contents") as HTMLTextAreaElement).value).toBe("# Release checklist\n\nMy local edits.");
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
    expect(server.content).toBe("# Release checklist\n\nShipped by someone else.");
  });

  it("keeps text that is not saved when a search result opens Files again", async () => {
    const record = { id: "file-1", name: "notes.txt", mime: "text/plain", size: 6, version: 1, updatedAt: 1, folderId: null, ingestion: { state: "done" } };
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname === "/api/files/folders") return Response.json({ folders: [] });
      if (url.pathname === "/api/files") return Response.json({ files: [record] });
      if (url.pathname === "/api/files/file-1/download") return new Response("before", { status: 200 });
      return Response.json({ error: "unexpected" }, { status: 404 });
    }));
    window.history.replaceState(null, "", "/memory/?tab=files&file=file-1");
    const view = render(<FilesView key="first" />);
    fireEvent.change(await screen.findByLabelText("File contents"), { target: { value: "my text" } });
    view.rerender(<FilesView key="second" />);
    expect((await screen.findByLabelText("File contents") as HTMLTextAreaElement).value).toBe("my text");
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
    window.history.replaceState(null, "", "/");
  });

  it("drops an undone draft so a newer revision becomes the clean editing base", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = { version: 1, ingestion: "pending", content: "before" };
    const record = () => ({
      id: "file-undo", name: "notes.md", mime: "text/markdown", size: server.content.length,
      version: server.version, updatedAt: 1, folderId: null, ingestion: { state: server.ingestion },
    });
    const api = vi.fn(async (input: string) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname === "/api/files/folders") return Response.json({ folders: [] });
      if (url.pathname === "/api/files") return Response.json({ files: [record()] });
      if (url.pathname === "/api/files/file-undo/download") return new Response(server.content, { status: 200 });
      return Response.json({ error: "unexpected" }, { status: 404 });
    });
    vi.stubGlobal("fetch", api);
    render(<FilesView />);
    fireEvent.click(await screen.findByRole("button", { name: "Open notes.md" }));
    await screen.findByText("before");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const editor = screen.getByLabelText("File contents") as HTMLTextAreaElement;
    fireEvent.change(editor, { target: { value: "local edit" } });
    fireEvent.change(editor, { target: { value: "before" } });
    expect(screen.queryByText("Unsaved changes")).toBeNull();

    server.version = 2;
    server.ingestion = "done";
    server.content = "changed elsewhere";
    await nextPoll();
    await act(async () => { await new Promise((res) => setTimeout(res, 20)); });
    await waitFor(() => expect((screen.getByLabelText("File contents") as HTMLTextAreaElement).value).toBe("changed elsewhere"));
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByText("Unsaved changes")).toBeNull();
  });

  it("links to memory sources only when navigation is wired, without saving anything", async () => {
    const api = mockApi();
    const onNavigate = vi.fn();
    const { unmount } = render(<FilesView />);
    await screen.findByRole("option", { name: "Documents" });
    expect(screen.queryByRole("button", { name: "Review memory sources" })).toBeNull();
    unmount();

    render(<FilesView onNavigate={onNavigate} />);
    await screen.findByRole("option", { name: "Documents" });
    const memory = screen.getByRole("button", { name: "Review memory sources" });
    expect(memory.className).not.toContain("sr-only");
    fireEvent.click(memory);
    expect(onNavigate).toHaveBeenCalledWith("memory");
    expect(api.mock.calls.every(([, init]) => !init?.method)).toBe(true);
  });
});
