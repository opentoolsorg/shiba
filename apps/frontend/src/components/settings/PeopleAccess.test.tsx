// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmHost } from "../ui/ConfirmDialog";
import { PeopleAccess } from "./PeopleAccess";

const ENDPOINT = "/api/admin/people-access";
const phone = { id: "dev_1", userId: "left@example.test", name: "Work phone", detail: "ios", lastUsedAt: 1700000000000 };
const app = { id: "g1", userId: "left@example.test", name: "Inspector", detail: "full access", lastUsedAt: null };

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** A server that forgets what is revoked, and answers a revoke with `status`. */
function server(status = 200) {
  const state = { devices: [phone], apps: [app] };
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method !== "DELETE") return Response.json(state);
    if (status < 500) state.devices = [];
    return Response.json(status === 200 ? { revoked: true } : {}, { status });
  });
  vi.stubGlobal("fetch", fetcher);
  render(<><PeopleAccess /><ConfirmHost /></>);
  return fetcher;
}

async function revokePhone(answer: "Revoke" | "Cancel") {
  fireEvent.click(await screen.findByRole("button", { name: "Revoke Work phone of left@example.test" }));
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: answer }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
}

describe("PeopleAccess", () => {
  it("shows whose phone and app it is, and revokes only after a yes", async () => {
    const fetcher = server();
    expect(await screen.findByText(/left@example\.test · full access · Last used never/)).toBeTruthy();
    await revokePhone("Cancel");
    expect(fetcher).toHaveBeenCalledTimes(1);
    await revokePhone("Revoke");
    expect(await screen.findByText("No paired phones.")).toBeTruthy();
    expect(fetcher).toHaveBeenCalledWith(`${ENDPOINT}/devices/dev_1`, { method: "DELETE" });
    expect(screen.getByText("Inspector")).toBeTruthy();
  });

  it("reloads the list when somebody else revoked it first", async () => {
    server(404);
    await revokePhone("Revoke");
    expect(await screen.findByText("No paired phones.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("rejects malformed list data without offering revoke controls", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ devices: [phone], apps: null })));
    render(<PeopleAccess />);
    expect((await screen.findByRole("alert")).textContent).toContain("Invalid phones and connected apps response");
    expect(screen.queryByRole("button", { name: /Revoke Work phone/ })).toBeNull();
  });

  it("reports an unconfirmed revoke without repeating it", async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      Response.json(init?.method === "DELETE" ? { revoked: false } : { devices: [phone], apps: [app] }));
    vi.stubGlobal("fetch", fetcher);
    render(<><PeopleAccess /><ConfirmHost /></>);
    await revokePhone("Revoke");
    expect((await screen.findByRole("alert")).textContent).toContain("Could not confirm revocation");
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === "DELETE")).toHaveLength(1);
  });

  it("says when a revoke failed", async () => {
    server(500);
    await revokePhone("Revoke");
    expect((await screen.findByRole("alert")).textContent).toContain("Could not revoke Work phone (500)");
  });
});
