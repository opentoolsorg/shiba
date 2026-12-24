// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { Toaster } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEnrolledInvitation } from "./enrolled-invitation";

function Page({ actorId, onJoined }: { actorId: string | null; onJoined: (workspaceId: string) => void }) {
  useEnrolledInvitation(actorId, onJoined);
  return <Toaster />;
}
const answer = (body: unknown, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => Response.json(body, { status })));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the workspace that an account signed up for", () => {
  it("joins it, without a message", async () => {
    answer({ workspace: { workspaceId: "ws_1" } });
    const onJoined = vi.fn();
    render(<Page actorId="ana@acme.test" onJoined={onJoined} />);
    await waitFor(() => expect(onJoined).toHaveBeenCalledWith("ws_1"));
    expect(screen.queryByText("You are not in a workspace yet")).toBeNull();
  });

  it.each([["ended", { error: "Invitation unavailable." }, 404], ["was replaced", { workspace: null }, 200]])("tells the person what to do when the invitation %s, until they join", async (_how, body, status) => {
    answer(body, status);
    const onJoined = vi.fn(), page = render(<Page actorId="ana@acme.test" onJoined={onJoined} />);
    expect(await screen.findByText("You are not in a workspace yet")).toBeTruthy();
    expect(screen.getByText(/ask the person who invited you for a new link/)).toBeTruthy();
    page.rerender(<Page actorId={null} onJoined={onJoined} />);
    await waitFor(() => expect(screen.queryByText("You are not in a workspace yet")).toBeNull());
    expect(onJoined).not.toHaveBeenCalled();
  });

  it("does not blame the invitation for another problem", async () => {
    answer({ error: "Storage is unavailable." }, 503);
    render(<Page actorId="ana@acme.test" onJoined={vi.fn()} />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByText("You are not in a workspace yet")).toBeNull();
  });
});
