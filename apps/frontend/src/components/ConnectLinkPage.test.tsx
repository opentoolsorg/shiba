// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectLinkPage } from "./ConnectLinkPage";

const linkId = `ccl_${"a".repeat(24)}`;
const token = (secret: string) => `${linkId}.${secret.padEnd(43, "x")}`;
const redeemBody = { ok: true, linkId, providerKey: "github", appLabel: "GitHub", hasPausedCall: true, expiresAt: 1 };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("connect link page", () => {
  it("asks a signed-out person to sign in and keeps the link unspent", async () => {
    const fetcher = vi.fn(async () => Response.json({ error: "unauthorized" }, { status: 401 }));
    vi.stubGlobal("fetch", fetcher);
    render(<ConnectLinkPage token={token("signedout")} />);
    expect(await screen.findByRole("link", { name: "Sign in" })).toBeTruthy();
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("explains a used or expired link without offering to connect", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: false, error: "used_link" }, { status: 410 })));
    render(<ConnectLinkPage token={token("used")} />);
    expect((await screen.findByRole("alert")).textContent).toContain("already used or has expired");
    expect(screen.queryByRole("button", { name: "Connect GitHub" })).toBeNull();
  });

  it("finishes only after a fresh account read and reports the approval the request now needs", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/connect-links/redeem") return Response.json(redeemBody);
      if (url.startsWith("/api/integrations/provider/connections")) return Response.json({ ok: true, provider: "openconnector", configured: true,
        connections: [{ id: "connection-github", provider: "openconnector", providerKey: "github", executionReady: true }] });
      return Response.json({ ok: true, providerKey: "github", resume: "awaiting_approval", notified: true });
    });
    vi.stubGlobal("fetch", fetcher);
    render(<ConnectLinkPage token={token("finish")} />);
    const finish = await screen.findByRole("button", { name: "Finish and tell the chat" });
    await waitFor(() => expect((finish as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(finish);
    expect((await screen.findByRole("status")).textContent).toContain("waiting for approval again");
    const calls = fetcher.mock.calls as unknown as [RequestInfo | URL, RequestInit | undefined][];
    expect(calls.filter((call) => String(call[0]) === "/api/connect-links/redeem")).toHaveLength(1);
    expect(calls.some((call) => String(call[0]) === `/api/connect-links/${linkId}/complete`)).toBe(true);
  });
});
