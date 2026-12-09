// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ProvidersView } from "./ProvidersView";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function serveProviders(status: number): void {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url === "/api/providers"
    ? new Response("{}", { status })
    : Response.json({ connections: [], connectionOrder: [], purposes: [], endpoints: [] })));
}

describe("ProvidersView sign in again", () => {
  it("offers sign in again on an expired session", async () => {
    serveProviders(401);
    const onSignIn = vi.fn();
    render(<ProvidersView onSignIn={onSignIn} />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign in again" }));
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });

  it("shows no sign-in button when the server cannot sign anyone in", async () => {
    serveProviders(401);
    render(<ProvidersView />);
    await screen.findByText("Your session has expired. Sign in again to see your providers.");
    expect(screen.queryByRole("button", { name: "Sign in again" })).toBeNull();
  });

  it("shows no sign-in button for a failure that is not a 401", async () => {
    serveProviders(500);
    render(<ProvidersView onSignIn={() => {}} />);
    await screen.findByText("Unable to load providers (error 500). Try again.");
    expect(screen.queryByRole("button", { name: "Sign in again" })).toBeNull();
  });
});
