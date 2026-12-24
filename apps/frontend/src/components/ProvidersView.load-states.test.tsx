// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { AcpProviderCard, AcpProvidersSnapshot } from "@shiba/shared";
import { ProvidersView } from "./ProvidersView";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function card(message: string | null): AcpProviderCard {
  return {
    id: "codex",
    label: "Codex",
    blurb: "Codex via sign-in.",
    adapter: "codex-acp",
    packageName: "codex-acp",
    license: "Apache-2.0",
    harness: "codex-acp",
    protocol: "acp",
    spawn: ["codex"],
    defaultModel: "openai/gpt-5.3-codex",
    docsUrl: "https://example.com",
    capabilities: { streamsText: true, toolCalls: true, permissions: true, setModel: true, oauth: true, apiKey: true, acp: true },
    credentialEnv: [],
    isDefault: false,
    connection: {
      phase: "connected",
      authMode: "oauth",
      message,
      userCode: null,
      verificationUri: null,
      expiresAt: null,
      testedAt: null,
      testOk: null,
    },
  };
}

function serve(providers: Response | AcpProvidersSnapshot): void {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url === "/api/providers"
    ? (providers instanceof Response ? providers : Response.json(providers))
    : Response.json({ connections: [], connectionOrder: [], purposes: [], endpoints: [] })));
}

describe("ProvidersView load states", () => {
  it("tells a signed-out person to sign in instead of showing the HTTP status", async () => {
    serve(new Response("{}", { status: 401 }));
    render(<ProvidersView />);
    expect(await screen.findByText("Your session has expired. Sign in again to see your providers.")).toBeTruthy();
    expect(screen.queryByText(/request failed/)).toBeNull();
  });

  it("clamps a long provider message and lets the person expand it", async () => {
    serve({ org: "self-hosted", defaultProviderId: null, providers: [card("Long status. ".repeat(40))] });
    render(<ProvidersView />);
    const message = await screen.findByTestId("provider-signin-message-codex");
    expect(message.classList.contains("line-clamp-3")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Show full message" }));
    expect(message.classList.contains("line-clamp-3")).toBe(false);
    expect(screen.getByRole("button", { name: "Show less" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("hides the default label when the default provider is not in the list", async () => {
    serve({ org: "self-hosted", defaultProviderId: "gemini", providers: [card(null)] });
    render(<ProvidersView />);
    await screen.findByTestId("provider-card-codex");
    expect(screen.queryByTestId("providers-org-default")).toBeNull();
  });

  it("has one page title on its own page, and none inside another page", async () => {
    serve({ org: "self-hosted", defaultProviderId: null, providers: [card(null)] });
    const page = render(<ProvidersView />);
    await screen.findByTestId("provider-card-codex");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Providers");
    page.unmount();
    render(<ProvidersView embedded />);
    await screen.findByTestId("provider-card-codex");
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
  });
});
