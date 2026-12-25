// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AcpProviderCard, AcpProvidersSnapshot } from "@shiba/shared";
import { ProvidersView } from "./ProvidersView";
import { ConfirmHost } from "./ui/ConfirmDialog";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function card(overrides: Partial<AcpProviderCard["connection"]> = {}): AcpProviderCard {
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
    capabilities: {
      streamsText: true,
      toolCalls: true,
      permissions: true,
      setModel: true,
      oauth: true,
      apiKey: true,
      acp: true,
    },
    credentialEnv: ["AI_GATEWAY_TOKEN"],
    isDefault: false,
    connection: {
      phase: "waiting",
      authMode: "oauth",
      message: "Enter the code, then finish.",
      userCode: "UPYX-F4F7",
      verificationUri: "https://auth.openai.com/codex/device",
      expiresAt: Date.now() + 60_000,
      testedAt: null,
      testOk: null,
      ...overrides,
    },
  };
}

function snapshot(connection?: Partial<AcpProviderCard["connection"]>): AcpProvidersSnapshot {
  return { org: "self-hosted", defaultProviderId: null, providers: [card(connection)] };
}

describe("ProvidersView sign-in", () => {
  it("shows only plans in the subscriptions card, and offers no sign-in that the operator turned off", async () => {
    const off = { ...card({ phase: "disconnected", authMode: null, message: null, userCode: null, verificationUri: null }), id: "claude", label: "Claude Code", signInOff: true } satisfies AcpProviderCard;
    const keyOnly = { ...card({ phase: "disconnected" }), id: "groq", label: "Groq", capabilities: { ...card().capabilities, oauth: false } } satisfies AcpProviderCard;
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...snapshot({ phase: "connected" }), providers: [off, card({ phase: "connected" }), keyOnly] })));
    render(<ProvidersView subscriptionsOnly />);
    expect(await screen.findByRole("heading", { name: "Your subscriptions" })).toBeTruthy();
    // The plan that works here comes first.
    expect(screen.getAllByRole("listitem").map((row) => row.dataset.testid)).toEqual(["provider-card-codex", "provider-card-claude"]);
    expect(screen.queryByText("Groq")).toBeNull();
    expect(screen.getByTestId("provider-status-claude").textContent).toBe("Sign-in is off");
    fireEvent.click(screen.getByRole("button", { name: "Options Claude Code" }));
    expect(screen.getByText(/Anthropic allows a Claude login only in its own app/)).toBeTruthy();
    expect(screen.queryByTestId("provider-connect-oauth-claude")).toBeNull();
    expect(screen.queryByTestId("provider-connect-setup-token-claude")).toBeNull();
  });

  it("lets the breadcrumb and connection summary wrap independently", async () => {
    const provider = { ...card({ phase: "connected" }), label: "Gemini (Antigravity)", isDefault: true };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url === "/api/providers"
      ? { ...snapshot(), defaultProviderId: provider.id, providers: [provider] }
      : { connections: [], connectionOrder: [], purposes: [] })));
    render(<ProvidersView />);
    const label = await screen.findByText("My default · Gemini (Antigravity)");
    const header = label.closest("header");
    expect(header?.classList.contains("flex-wrap")).toBe(true);
    expect(label.parentElement?.classList.contains("flex-wrap")).toBe(true);
    expect(header?.textContent).toContain("1 of 1 configured");
  });

  it("keeps a rejected Claude token in the paste state and disables sign-in while checking", async () => {
    const claude = {
      ...card({ signInKind: "claude-setup-token", userCode: null, verificationUri: null, message: "Paste your setup token." }),
      id: "claude",
      label: "Claude Code",
      harness: "claude-acp",
    } satisfies AcpProviderCard;
    const rejected = "Anthropic rejected this token. Run claude setup-token again and paste the new token.";
    let finishCheck: () => void = () => {};
    const checking = new Promise<void>((resolve) => { finishCheck = resolve; });
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/providers/claude/verify") {
        expect(JSON.parse(String(init?.body))).toEqual({ credential: "test-setup-token" });
        await checking;
        return Response.json({ org: "self-hosted", defaultProviderId: null, providers: [{ ...claude, connection: { ...claude.connection, message: rejected } }] });
      }
      if (url === "/api/providers") {
        return Response.json({ org: "self-hosted", defaultProviderId: null, providers: [claude] });
      }
      return Response.json({ connections: [], connectionOrder: [], policy: { version: 1, models: {}, updatedAt: 0 }, purposes: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<ProvidersView />);
    const input = await screen.findByTestId("provider-setup-token-claude");
    fireEvent.change(input, { target: { value: "test-setup-token" } });
    fireEvent.click(screen.getByRole("button", { name: "Finish sign-in" }));
    expect((screen.getByRole("button", { name: "Checking…" }) as HTMLButtonElement).disabled).toBe(true);
    expect((input as HTMLInputElement).disabled).toBe(true);
    finishCheck();
    const message = await screen.findByText(rejected);
    expect(screen.getByTestId("provider-status-claude").textContent).toContain("Sign-in pending");
    expect(input.getAttribute("aria-describedby")).toBe(message.id);
    expect(input.compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect((screen.getByRole("button", { name: "Finish sign-in" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("tells its owner when a connection change landed so readiness is re-read", async () => {
    const onProviderStateChanged = vi.fn();
    const disconnected = { ...card({ signInKind: "claude-setup-token", phase: "waiting", userCode: null, verificationUri: null, message: null }), id: "claude", label: "Claude Code", harness: "claude-acp" } satisfies AcpProviderCard;
    const connected = { ...disconnected, connection: { ...disconnected.connection, phase: "connected", authMode: "setup-token" } };
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/providers/claude/verify") {
        expect(init?.method).toBe("POST");
        return { ok: true, json: async () => ({ org: "self-hosted", defaultProviderId: null, providers: [connected] }) };
      }
      return { ok: true, json: async () => (url === "/api/providers" ? { org: "self-hosted", defaultProviderId: null, providers: [disconnected] } : { connections: [], connectionOrder: [], policy: { version: 1, models: {}, updatedAt: 0 }, purposes: [] }) };
    }));
    render(<ProvidersView onProviderStateChanged={onProviderStateChanged} />);
    fireEvent.change(await screen.findByTestId("provider-setup-token-claude"), { target: { value: "test-setup-token" } });
    fireEvent.click(screen.getByRole("button", { name: "Finish sign-in" }));
    await waitFor(() => expect(onProviderStateChanged).toHaveBeenCalled());
  });

  it("shows a Default badge for an automatically selected provider", async () => {
    const provider = { ...card({ phase: "connected", userCode: null, verificationUri: null }), isDefault: true };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: true, json: async () => url === "/api/providers" ? { org: "self-hosted", defaultProviderId: "codex", providers: [provider] } : { connections: [], connectionOrder: [], policy: { version: 1, models: {}, updatedAt: 0 }, purposes: [] } })));
    render(<ProvidersView />);
    expect(await screen.findByText("Default")).toBeTruthy();
    expect(screen.getByText("1 of 1 configured")).toBeTruthy();
    expect(screen.queryByText(/connected$/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Set as my default" })).toBeNull();
  });

  it("shows a timed-out sign-in as muted text with a reconnect action", async () => {
    const message = "The last sign-in timed out. Connect again when you're ready.";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: true, json: async () => url === "/api/providers" ? snapshot({ phase: "disconnected", authMode: null, message, userCode: null, verificationUri: null, expiresAt: null }) : { connections: [], connectionOrder: [], policy: { version: 1, models: {}, updatedAt: 0 }, purposes: [] } })));
    render(<ProvidersView />);
    const notice = await screen.findByText(message);
    expect(notice.className).toContain("text-(--muted-foreground-2)");
    expect(notice.getAttribute("role")).not.toBe("alert");
    expect(screen.getByTestId("provider-connect-oauth-codex")).toBeTruthy();
    expect(screen.getByTestId("provider-status-codex").textContent).not.toContain("failed");
  });

  it("starts a browser provider sign-in from the row Connect button and opens the vendor page", async () => {
    const popup = {
      opener: null,
      location: { href: "about:blank" },
      close: vi.fn(),
      document: { title: "" },
    } as unknown as Window;
    const open = vi.fn(() => popup);
    vi.stubGlobal("open", open);
    const disconnected = snapshot({ phase: "disconnected", authMode: null, message: null, userCode: null, verificationUri: null, expiresAt: null });
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/providers" && !init?.method) return { ok: true, json: async () => disconnected };
      if (url === "/api/providers/codex/connect") {
        expect(JSON.parse(String(init?.body))).toEqual({ mode: "oauth" });
        return { ok: true, json: async () => snapshot() };
      }
      return { ok: true, json: async () => ({ connections: [], connectionOrder: [], policy: { version: 1, models: {}, updatedAt: 0 }, purposes: [] }) };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<ProvidersView />);
    fireEvent.click(await screen.findByRole("button", { name: /Connect\s+Codex/ }));
    expect(open).toHaveBeenCalledWith("", "_blank");
    await waitFor(() => expect(popup.location.href).toBe("https://auth.openai.com/codex/device"));
    expect((await screen.findByTestId("provider-status-codex")).textContent).toContain("Sign-in pending");
    expect(fetchMock.mock.calls.some(([url]) => url === "/api/providers/codex/connect")).toBe(true);
  });

  it("closes the provider popup when sign-in cannot start", async () => {
    const popup = {
      opener: null,
      location: { href: "about:blank" },
      close: vi.fn(),
      document: { title: "" },
    } as unknown as Window;
    vi.stubGlobal("open", vi.fn(() => popup));
    const disconnected = snapshot({ phase: "disconnected", authMode: null, message: null, userCode: null, verificationUri: null, expiresAt: null });
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/providers" && !init?.method) return { ok: true, json: async () => disconnected };
      if (url === "/api/providers/codex/connect") {
        return { ok: true, json: async () => snapshot({ phase: "failed", message: "Storage is not ready.", userCode: null, verificationUri: null }) };
      }
      return { ok: true, json: async () => ({ connections: [], connectionOrder: [], policy: { version: 1, models: {}, updatedAt: 0 }, purposes: [] }) };
    }));

    render(<ProvidersView />);
    fireEvent.click(await screen.findByRole("button", { name: /Connect\s+Codex/ }));
    await waitFor(() => expect(popup.close).toHaveBeenCalled());
    expect(popup.location.href).toBe("about:blank");
    expect((await screen.findByTestId("provider-status-codex")).textContent).toContain("Connection failed");
  });

  it("opens the vendor page and finishes at Configured · unchecked", async () => {
    const open = vi.fn(() => ({ closed: false }) as Window);
    vi.stubGlobal("open", open);
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/providers" && !init?.method) {
        return { ok: true, json: async () => snapshot() };
      }
      if (url === "/api/providers/codex/verify") {
        const body = JSON.parse(String(init?.body)) as { userCode?: string };
        expect(body.userCode).toBe("UPYX-F4F7");
        return {
          ok: true,
          json: async () => snapshot({ phase: "connected", userCode: null, verificationUri: null, message: "ChatGPT subscription is connected." }),
        };
      }
      return { ok: true, json: async () => ({ connections: [], connectionOrder: [], policy: { version: 1, models: {}, updatedAt: 0 }, purposes: [] }) };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<ProvidersView />);
    expect((await screen.findByTestId("provider-status-codex")).textContent).toContain("Sign-in pending");
    const link = screen.getByTestId("provider-open-codex");
    expect(link.getAttribute("href")).toBe("https://auth.openai.com/codex/device");
    fireEvent.click(link);
    expect(open).toHaveBeenCalledWith("https://auth.openai.com/codex/device", "_blank", "noopener,noreferrer");

    fireEvent.click(screen.getByRole("button", { name: "Finish sign-in" }));
    await waitFor(() => {
      expect(screen.getByTestId("provider-status-codex").textContent).toContain("Configured · unchecked");
    });
    expect(screen.getByTestId("provider-signin-message-codex").textContent).toMatch(/connected/i);
  });

  it("shows the ChatGPT task lane separately from registry ACP metadata and checks only on request", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/api/providers") return { ok: true, json: async () => snapshot({ phase: "connected", signInKind: "chatgpt-device", testOk: true, userCode: null, verificationUri: null, message: "Saved account is present." }) };
      return { ok: true, json: async () => ({ connections: [], connectionOrder: [], policy: { version: 1, models: {}, updatedAt: 0 }, purposes: [] }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<ProvidersView />);
    const route = await screen.findByTestId("provider-route-codex");
    expect(route.textContent).toContain("codex-subscription");
    expect(route.textContent).toContain("Signed-in user's ChatGPT plan");
    expect(screen.getByTestId("provider-status-codex").textContent).toContain("Configuration checked");
    expect(screen.getByRole("button", { name: "Check saved configuration" })).toBeTruthy();
    expect(screen.getByText(/Registry adapter/).parentElement?.textContent).toContain("codex-acp");
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/test") || String(url).endsWith("/default"))).toBe(false);
  });

  it.each(["Access expired. Sign in again.", "Provider quota exceeded.", "Selected computer is offline."])("preserves a failed check without promising inference or changing accounts: %s", async (message) => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/api/providers") return { ok: true, json: async () => snapshot({ phase: "connected", testOk: false, message, userCode: null, verificationUri: null }) };
      return { ok: true, json: async () => ({ connections: [], connectionOrder: [], policy: { version: 1, models: {}, updatedAt: 0 }, purposes: [] }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<ProvidersView />);
    expect((await screen.findByTestId("provider-status-codex")).textContent).toContain("Test failed");
    expect(screen.getByTestId("provider-signin-message-codex").textContent).toBe(message);
    expect(screen.queryByText("Ready")).toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => /\/(connect|verify|default|test)$/.test(String(url)))).toBe(false);
  });

  it("describes paired Claude account reuse for bounded artifacts separately from legacy tokens", async () => {
    const claude = { ...card({ phase: "connected", signInKind: "claude-daemon", testOk: true, userCode: null, verificationUri: null }), id: "claude", label: "Claude Code", harness: "claude-acp" } satisfies AcpProviderCard;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: true, json: async () => url === "/api/providers" ? { org: "self-hosted", defaultProviderId: null, providers: [claude] } : { connections: [], connectionOrder: [], policy: { version: 1, models: {}, updatedAt: 0 }, purposes: [] } })));
    render(<ProvidersView />);
    const route = await screen.findByTestId("provider-route-claude");
    expect(route.textContent).toContain("claude-code");
    expect(route.textContent).toContain("Paired local computer · repositories and bounded artifacts");
    expect(route.textContent).toContain("identity and billing are not reported");
    expect(screen.getByText(/Local artifacts require explicit complete output paths/)).toBeTruthy();
  });

  it("describes the saved Claude setup-token task route", async () => {
    const claude = { ...card({ phase: "connected", signInKind: "claude-setup-token", userCode: null, verificationUri: null }), id: "claude", label: "Claude Code", harness: "claude-acp" } satisfies AcpProviderCard;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: true, json: async () => url === "/api/providers" ? { org: "self-hosted", defaultProviderId: null, providers: [claude] } : { connections: [], connectionOrder: [], policy: { version: 1, models: {}, updatedAt: 0 }, purposes: [] } })));
    render(<ProvidersView />);
    expect((await screen.findByTestId("provider-route-claude")).textContent).toContain("claude-subscription");
    expect(screen.getByText(/set Claude as your default for tasks/)).toBeTruthy();
  });

  it("keeps a Codex API credential separate from ChatGPT billing", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: true, json: async () => url === "/api/providers" ? snapshot({ phase: "connected", authMode: "api-key", userCode: null, verificationUri: null }) : { connections: [], connectionOrder: [], policy: { version: 1, models: {}, updatedAt: 0 }, purposes: [] } })));
    render(<ProvidersView />);
    const route = await screen.findByTestId("provider-route-codex");
    expect(route.textContent).toContain("codex or codex-acp (sandbox)");
    expect(route.textContent).toContain("Configured API credential");
    expect(route.textContent).not.toContain("ChatGPT plan");
  });

  it("connects and disconnects a personal API key from the shared Settings panel", async () => {
    const provider = { ...card({ phase: "disconnected", authMode: null }), id: "openrouter", label: "OpenRouter", capabilities: { ...card().capabilities, oauth: false } } satisfies AcpProviderCard;
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/custom-endpoints") return Response.json({ endpoints: [] });
      if (url.endsWith("/connect")) {
        const body = JSON.parse(String(init?.body));
        expect(body.mode).toBe("api-key");
        expect(Boolean(body.credential)).toBe(true);
        provider.connection = { ...provider.connection, phase: "connected", authMode: "api-key" };
      } else if (url.endsWith("/default")) {
        provider.isDefault = true;
      } else if (url.endsWith("/disconnect")) {
        provider.connection = { ...provider.connection, phase: "disconnected", authMode: null };
      }
      return Response.json({ org: "self", defaultProviderId: provider.isDefault ? provider.id : null, providers: [provider] });
    });
    vi.stubGlobal("fetch", fetcher);
    render(<><ProvidersView embedded /><ConfirmHost /></>);
    fireEvent.click(await screen.findByRole("button", { name: "Connect OpenRouter" }));
    const keyInput = screen.getByLabelText("OpenRouter API key");
    fireEvent.change(keyInput, { target: { value: "test-credential" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect with API key" }));
    fireEvent.click(await screen.findByRole("button", { name: "More actions for OpenRouter" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Set as my default" }));
    expect(await screen.findByText("Default")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "More actions for OpenRouter" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Disconnect" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Disconnect OpenRouter?");
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith("/disconnect"))).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Disconnect OpenRouter" }));
    expect(await screen.findByLabelText("OpenRouter API key")).toBeTruthy();
    await waitFor(() => expect(fetcher.mock.calls.some(([url]) => String(url).endsWith("/disconnect"))).toBe(true));
    await waitFor(() => expect(screen.getByTestId("provider-status-openrouter").textContent).toContain("Not connected"));
    expect(
      fetcher.mock.calls.every(([url, init]) => {
        const path = String(url);
        if (path.startsWith("/api/custom-endpoints")) {
          return path === "/api/custom-endpoints" && (init?.method ?? "GET") === "GET";
        }
        return path.startsWith("/api/providers");
      }),
    ).toBe(true);
  });

  it("renders breadcrumbs in the header", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: true, json: async () => url === "/api/providers" ? snapshot() : { connections: [], connectionOrder: [], policy: { version: 1, models: {}, updatedAt: 0 }, purposes: [] } })));
    render(<ProvidersView scope="workspace" />);
    const nav = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(nav.textContent).toContain("Workspace");
    expect(nav.textContent).toContain("Settings");
    expect(nav.textContent).not.toContain("Apps");
    expect(nav.textContent).toContain("Providers");
  });

  it("shows the retry state instead of crashing when the provider body has no list", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: true, json: async () => url === "/api/providers" ? { org: "self-hosted" } : url === "/api/custom-endpoints" ? { endpoints: [] } : { connections: [], connectionOrder: [], policy: { version: 1, models: {}, updatedAt: 0 }, purposes: [] } })));
    render(<ProvidersView />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Provider status returned an invalid response.");
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("shows the retry state instead of crashing on a provider card with no connection", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: true, json: async () => url === "/api/providers" ? { org: "self-hosted", defaultProviderId: null, providers: [{}] } : url === "/api/custom-endpoints" ? { endpoints: [] } : { connections: [], connectionOrder: [], policy: { version: 1, models: {}, updatedAt: 0 }, purposes: [] } })));
    render(<ProvidersView />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Provider status returned an invalid response.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy());
  });

  it("explains connection stages and links to model routing only on the standalone page when wired", async () => {
    const fetcher = vi.fn(async (url: string) => ({ ok: true, json: async () => url === "/api/providers" ? snapshot() : { connections: [], connectionOrder: [], policy: { version: 1, models: {}, updatedAt: 0 }, purposes: [] } }));
    vi.stubGlobal("fetch", fetcher);
    const onOpenSettings = vi.fn();
    const { unmount } = render(<ProvidersView />);
    const stages = await screen.findByRole("region", { name: "Connection stages" });
    expect(stages.textContent).toContain("A configured badge means setup is recorded, not that it works.");
    expect(stages.textContent).toContain("It does not delete your agents.");
    expect(screen.queryByRole("button", { name: "Model routing" })).toBeNull();
    unmount();

    const embedded = render(<ProvidersView embedded onOpenSettings={onOpenSettings} />);
    await screen.findByText("Coding connections");
    expect(screen.queryByRole("region", { name: "Connection stages" })).toBeNull();
    expect(screen.getByText(/Configured means setup is recorded/)).toBeTruthy();
    expect(screen.getByText(/requires approval before a sandbox starts/)).toBeTruthy();
    embedded.unmount();

    render(<ProvidersView onOpenSettings={onOpenSettings} />);
    fireEvent.click(await screen.findByRole("button", { name: "Model routing" }));
    expect(onOpenSettings).toHaveBeenCalledWith("models");
  });
});
