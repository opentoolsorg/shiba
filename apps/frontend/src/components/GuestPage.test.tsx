// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardContent } from "../routes/$";

const token = "a".repeat(64);
const shared = { invitedBy: "ana@example.test", workspaceName: "Acme", expiresAt: new Date(2030, 0, 5, 9, 30).getTime() };

// The page and the note reader load on demand, and the first load can be slow on a busy computer.
beforeAll(async () => { await Promise.all([import("./GuestPage"), import("./knowledge/NoteReader")]); }, 60_000);
beforeEach(() => { window.location.hash = token; });
afterEach(() => {
  cleanup();
  window.location.hash = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function answer(reply: (path: string) => Response) {
  const calls: unknown[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push([String(input), JSON.parse(String(init?.body))]);
    return reply(String(input));
  }));
  return calls;
}

describe("guest page", () => {
  it("shows a note without sign-in and sends the token only in the body", async () => {
    const calls = answer(() => Response.json({ ...shared, kind: "note", name: "Launch", markdown: "The **plan** is <u>final</u>.\n\n- [ ] Send it\n\n> Quoted\n" }));
    render(<DashboardContent pathname="/guest/" search="" />);
    expect(await screen.findByRole("heading", { name: "Launch" })).toBeTruthy();
    expect((await screen.findByText("plan")).tagName).toBe("STRONG");
    expect(screen.getByText("final").tagName).toBe("U");
    expect(screen.getByRole("checkbox")).toBeTruthy();
    expect(screen.getByText("Quoted").closest("blockquote")).toBeTruthy();
    expect(screen.getByRole("document").getAttribute("contenteditable")).toBe("false");
    expect(screen.getByText(/The link works until .*5.*9:30/)).toBeTruthy();
    expect(calls).toEqual([["/api/guest/open", { token }]]);
  });

  it("downloads a file under its own name", async () => {
    const calls = answer((path) => path.endsWith("/file") ? new Response("bytes") : Response.json({ ...shared, kind: "file", name: "plan.pdf", size: 2048 }));
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    render(<DashboardContent pathname="/guest" search="" />);
    fireEvent.click(await screen.findByRole("button", { name: "Download (2.0 KB)" }));
    await waitFor(() => expect(names).toEqual(["plan.pdf"]));
    expect(calls.at(-1)).toEqual(["/api/guest/file", { token }]);
  });

  it("tells the guest when the link ended", async () => {
    answer(() => Response.json({ error: "This link does not work any more." }, { status: 404 }));
    render(<DashboardContent pathname="/guest/" search="" />);
    expect((await screen.findByRole("alert")).textContent).toBe("This link does not work any more.");
  });

  it("asks the guest to try again when the network fails", async () => {
    answer(() => { throw new TypeError("Failed to fetch"); });
    render(<DashboardContent pathname="/guest/" search="" />);
    expect((await screen.findByRole("alert")).textContent).toBe("The link could not be opened. Check your connection and try again.");
  });

  it("opens a new link that the guest pastes in the same tab", async () => {
    const calls = answer(() => calls.length === 1
      ? Response.json({ error: "This link does not work any more." }, { status: 404 })
      : Response.json({ ...shared, kind: "note", name: "Launch", markdown: "" }));
    render(<DashboardContent pathname="/guest/" search="" />);
    await screen.findByRole("alert");
    window.location.hash = "b".repeat(64);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(await screen.findByRole("heading", { name: "Launch" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(calls.at(-1)).toEqual(["/api/guest/open", { token: "b".repeat(64) }]);
  });
});
