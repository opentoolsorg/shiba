// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { queueLibraryTarget } from "./library-open-intent";
import { PagesView, pageUploadPath } from "./PagesView";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const DIGEST = "a".repeat(64);
const request = {
  requestId: "pgreq_0123456789abcdef01234567", pageId: "page_0123456789abcdef01234567", version: 1, manifestSha256: DIGEST,
  requestedBy: "member@example.test", requestedAt: 1, expiresAt: 2, status: "pending", decidedBy: null, decidedAt: null,
};
const page = {
  pageId: "page_0123456789abcdef01234567", title: "Revenue", createdBy: "member@example.test", createdAt: 1, updatedAt: 1,
  latestVersion: 1, previewVersion: 1, publishedVersion: null, publishedAt: null, publishedBy: null, publicUrl: null,
  pendingRequest: request, canApprove: true, canManage: true,
};
const detail = {
  ...page,
  versions: [{
    version: 1, fileCount: 1, totalBytes: 10, manifestSha256: DIGEST, source: "employee", employeeId: "emp", createdBy: "member@example.test", createdAt: 1,
    files: [{ path: "index.html", contentType: "text/html; charset=utf-8", size: 10, sha256: "b".repeat(64) }],
  }],
  requests: [request],
};

describe("PagesView", () => {
  it("drops the picked folder's own name from upload paths", () => {
    expect(pageUploadPath({ name: "site.css", webkitRelativePath: "report/css/site.css" })).toBe("css/site.css");
    expect(pageUploadPath({ name: "index.html", webkitRelativePath: "" })).toBe("index.html");
  });

  it("approves a public link only after the reviewer confirms, sending the reviewed digest", async () => {
    const calls: Array<{ url: string; body?: string }> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, ...(typeof init?.body === "string" ? { body: init.body } : {}) });
      if (url === "/api/pages") return Response.json({ pages: [page], canApprove: true, publicLinksAllowed: true });
      return Response.json({ page: detail });
    }));
    render(<PagesView workspaceId="ws_0123456789abcdef01234567" />);

    const approve = await screen.findByRole("button", { name: "Approve public link" });
    expect(screen.getByText("index.html")).toBeTruthy();
    expect((approve as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTitle("Preview of Revenue").getAttribute("sandbox")).toBe("allow-scripts");

    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(approve);
    await waitFor(() => expect(calls.some((call) => call.url.endsWith(`/publish-requests/${request.requestId}`))).toBe(true));
    const decision = calls.find((call) => call.url.endsWith(`/publish-requests/${request.requestId}`));
    expect(JSON.parse(String(decision?.body))).toEqual({ approved: true, reviewed: true, expectedManifestSha256: DIGEST });
  });

  it("has one page title while it loads, and in each state after that", async () => {
    const title = () => screen.getByRole("heading", { level: 1 }).textContent;
    let answer = (_response: Response) => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; })));
    render(<PagesView />);
    expect(screen.getByText("Loading pages…")).toBeTruthy();
    expect(title()).toBe("Pages");
    answer(Response.json({ pages: [], canApprove: false, publicLinksAllowed: false }));
    await waitFor(() => expect(screen.queryByText("Loading pages…")).toBeNull());
    expect(title()).toBe("Pages");
  });

  it("shows the chosen page only, also when the answer for another page comes later", async () => {
    const other = { ...detail, pageId: "page_other", title: "Hiring", pendingRequest: null, requests: [] };
    let answerFirst = (_response: Response) => {};
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      if (url === "/api/pages") return Promise.resolve(Response.json({ pages: [page, other], canApprove: true, publicLinksAllowed: true }));
      if (url.endsWith("/page_other")) return Promise.resolve(Response.json({ page: other }));
      return new Promise<Response>((resolve) => { answerFirst = resolve; });
    }));
    render(<PagesView />);
    fireEvent.click(await screen.findByRole("button", { name: /^Hiring/ }));
    expect(await screen.findByRole("heading", { level: 2, name: "Hiring" })).toBeTruthy();
    await act(async () => answerFirst(Response.json({ page: detail })));
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Hiring");

    // Files for a new version belong to the page that they were chosen for.
    fireEvent.change(screen.getByLabelText("New version files"), { target: { files: [new File(["x"], "index.html")] } });
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Upload new version" }).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /^Revenue/ }));
    expect(screen.getByText("Loading page…")).toBeTruthy();
    await act(async () => answerFirst(Response.json({ page: detail })));
    expect((await screen.findByRole<HTMLButtonElement>("button", { name: "Upload new version" })).disabled).toBe(true);
  });

  it("asks for a new review when another request comes while the person looks at the page", async () => {
    let current = detail;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url === "/api/pages"
      ? { pages: [page], canApprove: true, publicLinksAllowed: true }
      : { page: current })));
    render(<PagesView />);
    fireEvent.click(await screen.findByRole("checkbox"));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Approve public link" }).disabled).toBe(false);

    const newer = { ...request, requestId: "pgreq_newer", requestedBy: "other@example.test" };
    current = { ...detail, pendingRequest: newer, requests: [newer] };
    // The person returns to the browser tab.
    act(() => { window.dispatchEvent(new Event("visibilitychange")); });
    expect(await screen.findByText(/Requested by other@example.test/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Approve public link" }).disabled).toBe(true);
  });

  describe("when the Library opens a page that the last list does not have yet", () => {
    const added = { ...detail, pageId: "page_added", title: "Hiring", pendingRequest: null, requests: [] };
    const listOf = (...pages: unknown[]) => Response.json({ pages, canApprove: true, publicLinksAllowed: true });

    /** Shows Pages once with the old list. The next visit opens the added page and reads `nextList`. */
    async function openAdded(nextList: () => Promise<Response>) {
      let readList = async () => listOf(page);
      vi.stubGlobal("fetch", vi.fn((url: string) => url === "/api/pages"
        ? readList()
        : Promise.resolve(Response.json({ page: url.endsWith("/page_added") ? added : detail }))));
      const { unmount } = render(<PagesView />);
      await screen.findByRole("heading", { level: 2, name: "Revenue" });
      unmount();
      readList = nextList;
      queueLibraryTarget({ view: "pages", id: "page_added" });
      render(<PagesView />);
      expect(await screen.findByRole("heading", { level: 2, name: "Hiring" })).toBeTruthy();
    }

    it("keeps it while the new list loads", async () => {
      let answerList = (_response: Response) => {};
      await openAdded(() => new Promise((resolve) => { answerList = resolve; }));
      await act(async () => answerList(listOf(page, added)));
      expect((await screen.findByRole("button", { name: /^Hiring/ })).getAttribute("aria-current")).toBe("page");
    });

    it("keeps it when the new list cannot be read", async () => {
      await openAdded(async () => Response.json({ error: "Try again soon." }, { status: 503 }));
      // The client reads one more time after a second.
      expect(await screen.findByText("Try again soon.", {}, { timeout: 4000 })).toBeTruthy();
      expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Hiring");
    });
  });

  it("shows the new version from the answer when the next read fails, and empties the file field", async () => {
    const [first] = detail.versions;
    let uploaded = false;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/pages") return Response.json({ pages: [page], canApprove: true, publicLinksAllowed: true });
      if (url.endsWith("/versions")) {
        uploaded = true;
        return Response.json({ page: { ...detail, latestVersion: 2, versions: [{ ...first, version: 2 }, first] } });
      }
      return uploaded ? Response.json({ error: "Broken." }, { status: 503 }) : Response.json({ page: detail });
    }));
    render(<PagesView />);
    const field = () => screen.getByLabelText<HTMLInputElement>("New version files");
    await screen.findByText("v1");
    fireEvent.change(field(), { target: { files: [new File(["x"], "index.html")] } });
    fireEvent.click(screen.getByRole("button", { name: "Upload new version" }));
    expect(await screen.findByText("v2")).toBeTruthy();
    expect(field().files).toHaveLength(0);
  });
});
