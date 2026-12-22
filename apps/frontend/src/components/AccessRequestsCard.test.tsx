// @vitest-environment happy-dom
import type { AccessRequest } from "@shiba/shared";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccessRequestsCard } from "./AccessRequestsCard";
import { ConfirmHost } from "./ui/ConfirmDialog";

const ID = `acr_${"a".repeat(24)}`;
const ANA: AccessRequest = { id: ID, email: "ana@acme.test", name: "Ana", company: "Acme", note: "Weekly reports", createdAt: Date.now(), invitedAt: null };

/** A small server: it holds the list and answers each action from it. */
function open(requests: AccessRequest[] | null, invite: () => Response = () => Response.json({ workspaceName: "Acme", token: "f".repeat(64), emailed: true }, { status: 201 })) {
  let rows = requests ?? [];
  const fetcher = vi.fn(async (_path: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      const response = invite();
      if (response.ok) rows = rows.map((row) => ({ ...row, invitedAt: 5 }));
      return response;
    }
    if (init?.method === "DELETE") { rows = []; return Response.json({ deleted: true }); }
    return requests ? Response.json({ requests: rows, more: false }) : Response.json({ error: "no" }, { status: 403 });
  });
  vi.stubGlobal("fetch", fetcher);
  const view = render(<><AccessRequestsCard /><ConfirmHost /></>);
  return { fetcher, view };
}
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("requests for access on Home", () => {
  it("invites a person once and then offers a new link", async () => {
    const { fetcher } = open([ANA]);
    await screen.findByText("Weekly reports");
    screen.getByText(/1 person waits for an answer\./);
    press("Invite ana@acme.test");
    await screen.findByText('Invitation sent to ana@acme.test. The workspace "Acme" is ready.');
    expect(fetcher).toHaveBeenCalledWith(`/api/access-requests/${ID}/invite`, expect.objectContaining({ body: JSON.stringify({ expectedInvitedAt: null }) }));
    await screen.findByRole("button", { name: "Send a new link to ana@acme.test" });
    screen.getByText(/Nobody waits for an answer\./);
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Requests for access" }));
  });

  it("says when no mail went out and copies the link", async () => {
    const writeText = vi.fn(async () => {});
    vi.spyOn(navigator, "clipboard", "get").mockReturnValue({ writeText } as unknown as Clipboard);
    open([ANA], () => Response.json({ workspaceName: "Acme", token: "f".repeat(64), emailed: false }, { status: 201 }));
    await screen.findByText("Acme");
    press("Invite ana@acme.test");
    await screen.findByText(/no email was sent\. Copy the link/);
    press("Copy the link for ana@acme.test");
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining(`#invite=${"f".repeat(64)}`)));
  });

  it("shows why an invitation failed and keeps the request", async () => {
    open([ANA], () => Response.json({ error: "Workspace membership limit reached." }, { status: 409 }));
    await screen.findByText("Acme");
    press("Invite ana@acme.test");
    expect((await screen.findByRole("alert")).textContent).toBe("Workspace membership limit reached.");
    screen.getByRole("button", { name: "Invite ana@acme.test" });
  });

  it("deletes a request only after a yes", async () => {
    const { fetcher } = open([ANA]);
    await screen.findByText("Acme");
    press("Delete the request from ana@acme.test");
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull());
    expect(fetcher).toHaveBeenCalledTimes(1);
    press("Delete the request from ana@acme.test");
    fireEvent.click(await screen.findByRole("button", { name: "Delete request" }));
    await screen.findByText("The request from ana@acme.test is deleted.");
  });

  it.each([["nobody asked", []], ["the server refuses the list", null]])("shows nothing when %s", async (_name, requests) => {
    const { fetcher, view } = open(requests);
    await waitFor(() => expect(fetcher).toHaveBeenCalled());
    expect(view.container.querySelector("section")).toBeNull();
  });
});
