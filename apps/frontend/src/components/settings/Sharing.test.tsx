// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmHost } from "../ui/ConfirmDialog";
import { SharingSettings } from "./Sharing";

const WS = `ws_${"a".repeat(24)}`;
const basePolicy = { workspaceId: WS, publicLinksAllowed: true, guestInvitesAllowed: true, membersCanShare: true, defaultResourceAccess: null, version: 3 };
const label = "Members can share skills, MCP servers and connectors";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SharingSettings", () => {
  it("invites a guest to one file, shows the link when no email went out, and removes the guest", async () => {
    const guest = { guestId: "wgst_1", email: "ana@example.test", itemName: "plan.pdf", formerInviter: null, expiresAt: 1, openedAt: null };
    const other = { ...guest, guestId: "wgst_2", email: "bo@example.test", formerInviter: "old@example.test" };
    let guests: Array<{ guestId: string }> = [other];
    const sent: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/policy")) return Response.json({ policy: basePolicy, canManage: true });
      if (url.startsWith("/api/files")) return Response.json({ files: [{ id: "file_1", name: "plan.pdf" }] });
      if (url.startsWith("/api/notes")) return Response.json({ notes: [{ id: "note_1", title: "Launch" }] });
      if (init?.method === "POST") {
        sent.push(JSON.parse(String(init.body)));
        guests = [guest, other];
        return Response.json({ guestId: "wgst_1", token: "f".repeat(64), emailed: false }, { status: 201 });
      }
      if (init?.method === "DELETE") {
        sent.push(url);
        guests = guests.filter((item) => !url.endsWith(item.guestId));
        return Response.json({ removed: true });
      }
      return Response.json({ guests });
    }));
    const copied = vi.fn(async (_text: string) => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: copied } });
    render(<><SharingSettings workspaceId={WS} /><ConfirmHost /></>);

    await screen.findByRole("option", { name: "plan.pdf" });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ana@example.test" } });
    fireEvent.change(screen.getByLabelText("File or note"), { target: { value: "file:file_1" } });
    fireEvent.click(screen.getByRole("button", { name: "Invite guest" }));
    expect(await screen.findByText(/no email was sent/)).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("Link for ana@example.test").value).toBe(`${window.location.origin}/guest/#${"f".repeat(64)}`);
    fireEvent.click(screen.getByRole("button", { name: "Copy the link for ana@example.test" }));
    await waitFor(() => expect(copied).toHaveBeenCalledWith(`${window.location.origin}/guest/#${"f".repeat(64)}`));

    expect(screen.getByText(/does not open, because old@example.test is no longer an owner or admin/)).toBeTruthy();
    const copyLink = () => screen.queryByRole("button", { name: /^(Copied|Copy the link for ana@example.test)$/ });
    const remove = async (email: string) => {
      fireEvent.click(await screen.findByRole("button", { name: `Remove ${email} from plan.pdf` }));
      fireEvent.click(await screen.findByRole("button", { name: "Remove guest" }));
      await screen.findByText(`${email} can no longer open plan.pdf.`);
    };
    // The link is shown only once, so the removal of another guest keeps it.
    await remove("bo@example.test");
    expect(copyLink()).toBeTruthy();
    await remove("ana@example.test");
    expect(copyLink()).toBeNull();
    expect(screen.getByText("No guests.")).toBeTruthy();
    expect(sent).toEqual([
      { email: "ana@example.test", resourceKind: "file", resourceId: "file_1" },
      `/api/governance/${WS}/guests/wgst_2`,
      `/api/governance/${WS}/guests/wgst_1`,
    ]);
  });

  it("does not say that there are no guests or files when a list did not load", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/policy")) return Response.json({ policy: basePolicy, canManage: true });
      if (url.startsWith("/api/files")) return Response.json({ files: [{ id: "file_1", name: "plan.pdf" }] });
      return Response.json({ error: "Database is busy." }, { status: 503 });
    }));
    render(<SharingSettings workspaceId={WS} />);
    expect(await screen.findByRole("option", { name: "plan.pdf" })).toBeTruthy();
    expect((await screen.findByRole("alert")).textContent).toBe("Database is busy.");
    expect(screen.queryByText("No guests.")).toBeNull();
  });

  it("keeps the new guest when the first list comes late", async () => {
    const answers: Array<(guests: unknown[]) => void> = [];
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") return Promise.resolve(Response.json({ guestId: "wgst_1", token: "f".repeat(64), emailed: true }, { status: 201 }));
      if (String(input).endsWith("/policy")) return Promise.resolve(Response.json({ policy: basePolicy, canManage: true }));
      if (String(input).endsWith("/guests")) return new Promise<Response>((done) => { answers.push((guests) => done(Response.json({ guests }))); });
      return Promise.resolve(Response.json({ files: [{ id: "file_1", name: "plan.pdf" }], notes: [] }));
    }));
    render(<SharingSettings workspaceId={WS} />);
    await screen.findByRole("option", { name: "plan.pdf" });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ana@example.test" } });
    fireEvent.change(screen.getByLabelText("File or note"), { target: { value: "file:file_1" } });
    fireEvent.click(screen.getByRole("button", { name: "Invite guest" }));
    await waitFor(() => expect(answers).toHaveLength(2));
    answers[1]!([{ guestId: "wgst_1", email: "ana@example.test", itemName: "plan.pdf", formerInviter: null, openedAt: null, expiresAt: 1 }]);
    const remove = await screen.findByRole("button", { name: "Remove ana@example.test from plan.pdf" });
    await act(async () => { answers[0]!([]); });
    expect(remove.isConnected).toBe(true);
  });

  it("keeps the new link on the page when a switch fails, and uses the new version for the next try", async () => {
    const versions: unknown[] = [];
    let version = 3;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") return Response.json({ guestId: "wgst_1", token: "f".repeat(64), emailed: false }, { status: 201 });
      if (init?.method === "PATCH") {
        versions.push((JSON.parse(String(init.body)) as { expectedVersion: number }).expectedVersion);
        version = 4;
        return Response.json({ error: "Sharing policy changed." }, { status: 409 });
      }
      if (String(input).endsWith("/policy")) return Response.json({ policy: { ...basePolicy, version }, canManage: true });
      return Response.json({ guests: [], files: [{ id: "file_1", name: "plan.pdf" }], notes: [] });
    }));
    render(<SharingSettings workspaceId={WS} />);
    await screen.findByRole("option", { name: "plan.pdf" });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ana@example.test" } });
    fireEvent.change(screen.getByLabelText("File or note"), { target: { value: "file:file_1" } });
    fireEvent.click(screen.getByRole("button", { name: "Invite guest" }));
    await screen.findByLabelText("Link for ana@example.test");
    for (const expected of [[3], [3, 4]]) {
      fireEvent.click(screen.getByRole("switch", { name: label }));
      expect(await screen.findByText("Sharing policy changed.")).toBeTruthy();
      expect(versions).toEqual(expected);
      expect(screen.getByLabelText("Link for ana@example.test")).toBeTruthy();
    }
  });

  it("lets an owner or admin turn member sharing off with the current version", async () => {
    const patches: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        patches.push(JSON.parse(String(init.body)));
        return Response.json({ policy: { ...basePolicy, membersCanShare: false, version: 4 }, canManage: true });
      }
      return Response.json({ policy: basePolicy, canManage: true, guests: [], files: [], notes: [] });
    }));
    render(<SharingSettings workspaceId={WS} />);
    const toggle = await screen.findByRole("switch", { name: label });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText(/Sharing never moves credentials/)).toBeTruthy();
    fireEvent.click(toggle);
    await waitFor(() => expect(screen.getByRole("switch", { name: label }).getAttribute("aria-checked")).toBe("false"));
    expect(patches).toEqual([{ expectedVersion: 3, membersCanShare: false }]);
  });

  it("shows a member the policy without any control to change it", async () => {
    const fetchMock = vi.fn(async () => Response.json({ policy: { ...basePolicy, membersCanShare: false }, canManage: false }));
    vi.stubGlobal("fetch", fetchMock);
    render(<SharingSettings workspaceId={WS} />);
    expect(await screen.findByText(label)).toBeTruthy();
    expect(screen.queryAllByRole("switch")).toEqual([]);
    expect(screen.queryAllByRole("button")).toEqual([]);
    expect(screen.getByText("Only workspace owners and admins can change sharing policy.")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
