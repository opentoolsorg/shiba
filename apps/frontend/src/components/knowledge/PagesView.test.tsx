// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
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
});
