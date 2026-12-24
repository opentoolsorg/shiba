// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IntegrationProviderCatalogItem, WorkspaceAppRequest } from "@shiba/shared";
import { MarketplaceApps, type MarketplaceAppsProps } from "../MarketplaceApps";

type Item = Partial<IntegrationProviderCatalogItem> & { providerKey: string; name: string };
const item = (over: Item): IntegrationProviderCatalogItem => ({ id: over.providerKey, description: "", isConnected: false, connectable: true, source: "composio", ...over });
const slack = item({ providerKey: "slack", name: "Slack", categories: [{ id: "chat", name: "Chat" }] });
const canva = item({ providerKey: "canva", name: "Canva", categories: [{ id: "design", name: "Design" }] });
const requestRow = (over: Partial<WorkspaceAppRequest> = {}): WorkspaceAppRequest => ({
  id: `war_${"a".repeat(32)}`, version: 1, providerKey: "canva", name: "Canva", reason: "Posters for the shop", status: "open", voteCount: 1,
  requestedByMe: false, requesters: null, note: null, createdAt: 1, updatedAt: 1, ...over,
});

interface Call { url: URL; method: string; body: unknown; workspace: string | null }
let calls: Call[];
let items: IntegrationProviderCatalogItem[];
/** In the catalog, but only a search for it returns it. */
let unlisted: IntegrationProviderCatalogItem[];
let connections: unknown[];
let requests: Record<string, WorkspaceAppRequest[]>;
let catalogExtra: Record<string, unknown>;
let onRequests: ((call: Call) => Response | null) | null;
/** Answers any call before the defaults below. */
let override: ((call: Call) => Response | Promise<Response> | null) | null;

const posts = (suffix: string) => calls.filter((call) => call.method === "POST" && call.url.pathname.endsWith(suffix));

beforeEach(() => {
  calls = []; items = [slack, canva]; unlisted = []; connections = []; requests = {}; catalogExtra = {}; onRequests = null; override = null;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const workspace = new Headers(init?.headers).get("X-Shiba-Workspace");
    const call: Call = { url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined, workspace };
    calls.push(call);
    const path = url.pathname;
    const special = await override?.(call);
    if (special) return special;
    if (path.endsWith("/catalog")) {
      const query = url.searchParams.get("query")?.toLowerCase() ?? "", category = url.searchParams.get("category");
      const found = [...items, ...(query ? unlisted : [])].filter((entry) => `${entry.name} ${entry.providerKey}`.toLowerCase().includes(query) && (!category || entry.categories?.some(({ id }) => id === category)));
      return Response.json({ ok: true, provider: "composio", items: found, nextCursor: null, hasMore: false, ...catalogExtra });
    }
    if (path.includes("/api/workspace-integrations/requests")) {
      const custom = onRequests?.(call);
      if (custom) return custom;
      return Response.json({ ok: true, workspaceId: workspace, canManage: true, requests: requests[workspace ?? ""] ?? [] });
    }
    if (path === "/api/workspace-integrations/connect") {
      const fingerprint = "b".repeat(64);
      return Response.json({ ok: true, workspaceId: workspace, pendingId: "p1", authorizationFingerprint: fingerprint, redirectUrl: "https://signin.example.test/",
        connection: { id: "wci_1", scope: "workspace", workspaceId: workspace, providerKey: (call.body as { providerKey: string }).providerKey, version: 1, generation: 1, state: "pending", identityLabel: null, authorizationFingerprint: fingerprint, upstreamReady: false, health: "unknown", grantCount: 0 } });
    }
    if (path === "/api/workspace-integrations/connections") return Response.json({ ok: true, workspaceId: workspace, canManage: true, connections });
    return Response.json({ ok: true, provider: "composio", connections: [] });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const show = (props: Partial<MarketplaceAppsProps> = {}) => render(<MarketplaceApps actorId="alice" workspaceId="ws_1" workspaceName="Acme" workspaceRole="member" {...props} />);
const card = (key: string) => screen.findByTestId(`marketplace-app-${key}`);
const saved = (row: WorkspaceAppRequest, status = 200) => Response.json({ ok: true, workspaceId: "ws_1", request: row }, { status });
const account = (over: Record<string, unknown> = {}) => ({ id: "wci_1", scope: "workspace", workspaceId: "ws_1", providerKey: "slack", version: 2, generation: 1, state: "active", identityLabel: null, authorizationFingerprint: null, upstreamReady: true, health: "unknown", grantCount: 0, ...over });
const requestRowOnPage = () => screen.findByTestId(`app-request-war_${"a".repeat(32)}`);
const searchesFor = (key: string) => calls.filter((call) => call.url.pathname.endsWith("/catalog") && call.url.searchParams.get("query") === key);
/** A sign-in that ends at once. Every ended sign-in reads the page again. */
async function failedSignIn(name: string) {
  fireEvent.click(screen.getByRole("button", { name: `Connect ${name}` }));
  fireEvent.click(await screen.findByRole("button", { name: "Continue to sign in" }));
  expect((await screen.findByRole("alert")).textContent).toBe("The sign-in did not start. Try again.");
}
const signInFails = (call: Call) => call.url.pathname.endsWith("/connect") ? Response.json({ error: "workspace_consent_unconfirmed" }, { status: 503 }) : null;
function stubPopup() {
  const popup = { closed: false, close: vi.fn(), opener: null, location: { replace: vi.fn() } };
  const open = vi.fn(() => popup);
  vi.stubGlobal("open", open);
  return { popup, open };
}

describe("a member", () => {
  it("asks for an app from its card, and never sees Connect", async () => {
    onRequests = (call) => call.method === "POST" ? saved(requestRow({ requestedByMe: true }), 201) : null;
    show();
    const canvaCard = await card("canva");
    expect(screen.queryByRole("button", { name: /Connect|Resume|Mark as added/ })).toBeNull();
    fireEvent.click(within(canvaCard).getByRole("button", { name: "Ask for this app: Canva" }));
    const dialog = await screen.findByRole("dialog", { name: "Ask for Canva" });
    expect(within(dialog).queryByLabelText("App name")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByLabelText(/What would you use it for/)));
    fireEvent.change(within(dialog).getByLabelText(/What would you use it for/), { target: { value: "Posters" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send request" }));
    expect(await within(dialog).findByText("Your team owner will see this.")).toBeTruthy();
    expect(posts("/requests").map((call) => call.body)).toEqual([{ providerKey: "canva", name: "Canva", reason: "Posters" }]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(within(await card("canva")).getByText("You asked")).toBeTruthy();
  });

  it("asks for an app that search did not find", async () => {
    onRequests = (call) => call.method === "POST" ? saved(requestRow({ providerKey: null, name: "Foo", requestedByMe: true }), 201) : null;
    show();
    await card("canva");
    fireEvent.change(screen.getByLabelText("Search apps"), { target: { value: "foo" } });
    expect(await screen.findByText("No app called “foo”.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ask for it" }));
    const dialog = await screen.findByRole("dialog", { name: "Ask for an app" });
    expect((within(dialog).getByLabelText("App name") as HTMLInputElement).value).toBe("foo");
    fireEvent.click(within(dialog).getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(posts("/requests")[0]?.body).toEqual({ providerKey: null, name: "foo", reason: "" }));
  });

  it("is told plainly when they asked for too many apps", async () => {
    onRequests = (call) => call.method === "POST" ? Response.json({ error: "workspace_app_request_limit" }, { status: 429 }) : null;
    show();
    fireEvent.click(within(await card("canva")).getByRole("button", { name: /Ask for this app/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Send request" }));
    expect((await screen.findByRole("alert")).textContent).toBe("You asked for many apps already. Withdraw a request, or try again tomorrow.");
  });

  it("sees how many people asked, and can withdraw their own request", async () => {
    requests.ws_1 = [requestRow({ voteCount: 3, requestedByMe: true })];
    onRequests = (call) => call.url.pathname.endsWith("/withdraw") ? saved(requestRow({ voteCount: 2, requestedByMe: false })) : null;
    show();
    expect(await within(await card("canva")).findByText("3 people asked")).toBeTruthy();
    fireEvent.click(within(await card("canva")).getByRole("button", { name: /Withdraw/ }));
    expect(await within(await card("canva")).findByRole("button", { name: /Ask for this app/ })).toBeTruthy();
    expect(within(await card("canva")).getByText("2 people asked")).toBeTruthy();
  });

  it("sees the answer and the note", async () => {
    requests.ws_1 = [requestRow({ status: "declined", requestedByMe: true, note: "We use Figma" })];
    show();
    const mine = await screen.findByRole("region", { name: "Your requests" });
    expect(within(mine).getByText("Not now")).toBeTruthy();
    expect(within(mine).getByText("“We use Figma”")).toBeTruthy();
  });

  it("sees an app that the team already connected", async () => {
    items = [{ ...slack, isConnected: true }];
    show();
    expect(within(await card("slack")).getByText("Connected in your team")).toBeTruthy();
    expect(within(await card("slack")).queryByRole("button")).toBeNull();
  });
});

describe("a manager", () => {
  it("confirms the sharing before the sign-in window opens", async () => {
    const { popup, open } = stubPopup();
    show({ workspaceRole: "owner" });
    const connect = within(await card("slack")).getByRole("button", { name: "Connect Slack" });
    connect.focus();
    fireEvent.click(connect);
    const dialog = await screen.findByRole("dialog", { name: "Share Slack with Acme?" });
    expect(within(dialog).getByText("People and employees you allow in Acme can use this account. Every action still asks for approval.")).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
    expect(posts("/connect")).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Continue to sign in" }));
    expect(open).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith("https://signin.example.test/"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(connect);
  });

  it("connects an app from a request that no loaded page holds", async () => {
    const { open } = stubPopup();
    requests.ws_1 = [requestRow({ requesters: ["Priya", "Dev"], voteCount: 2 })];
    items = [slack];
    unlisted = [canva];
    show({ workspaceRole: "admin" });
    const row = await screen.findByTestId(`app-request-war_${"a".repeat(32)}`);
    expect(within(row).getByText("2 people asked: Priya, Dev")).toBeTruthy();
    expect(within(row).getByText("“Posters for the shop”")).toBeTruthy();
    fireEvent.click(await within(row).findByRole("button", { name: "Connect Canva" }));
    fireEvent.click(await screen.findByRole("button", { name: "Continue to sign in" }));
    expect(open).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(posts("/connect")[0]?.body).toMatchObject({ providerKey: "canva" }));
  });

  it("says not now with a note", async () => {
    requests.ws_1 = [requestRow()];
    onRequests = (call) => call.url.pathname.endsWith("/decision") ? saved(requestRow({ version: 2, status: "declined", note: "Next month" })) : null;
    show({ workspaceRole: "owner" });
    fireEvent.click(await screen.findByRole("button", { name: "Not now: Canva" }));
    const dialog = await screen.findByRole("dialog", { name: "Not now for Canva" });
    fireEvent.change(within(dialog).getByLabelText(/Short note/), { target: { value: "Next month" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(screen.queryByText("Requests from your team")).toBeNull());
    expect(posts("/decision")[0]?.body).toEqual({ expectedVersion: 1, status: "declined", note: "Next month" });
  });

  it("marks an app that is not in the list as added", async () => {
    requests.ws_1 = [requestRow({ providerKey: null, name: "Tally ERP" })];
    onRequests = (call) => call.url.pathname.endsWith("/decision") ? saved(requestRow({ providerKey: null, name: "Tally ERP", version: 2, status: "added" })) : null;
    show({ workspaceRole: "owner" });
    fireEvent.click(await screen.findByRole("button", { name: "Mark as added: Tally ERP" }));
    await waitFor(() => expect(screen.queryByText("Requests from your team")).toBeNull());
    expect(posts("/decision")[0]?.body).toEqual({ expectedVersion: 1, status: "added", note: "" });
  });

  it("reads the list again when someone else changed a request", async () => {
    requests.ws_1 = [requestRow({ providerKey: null, name: "Tally ERP" })];
    onRequests = (call) => call.method === "POST" ? Response.json({ error: "workspace_app_request_conflict" }, { status: 409 }) : null;
    show({ workspaceRole: "owner" });
    const button = await screen.findByRole("button", { name: "Mark as added: Tally ERP" });
    requests.ws_1 = [];
    fireEvent.click(button);
    expect((await screen.findByRole("alert")).textContent).toBe("Someone changed this request. The list is up to date now.");
    await waitFor(() => expect(screen.queryByText("Tally ERP")).toBeNull());
  });

  it("adds a missing app instead of asking themself", async () => {
    const onAddCustom = vi.fn();
    show({ workspaceRole: "owner", onAddCustom });
    await card("slack");
    expect(screen.queryByRole("button", { name: /Ask for/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add it as a custom app" }));
    expect(onAddCustom).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: /Composio's public board/ }).getAttribute("href")).toBe("https://request.composio.dev/boards/tool-requests");
  });

  it("learns what an app needs before it can connect", async () => {
    items = [item({ providerKey: "xero", name: "Xero", connectable: false, setupState: "needs_configuration" })];
    show({ workspaceRole: "owner" });
    expect(within(await card("xero")).getByText("Needs your own Xero sign-in app in Composio.")).toBeTruthy();
  });

  it("gets a calm sentence when an app is slow to end its sign-in", async () => {
    const { popup } = stubPopup();
    connections = [account({ state: "unknown", upstreamReady: false })];
    const base = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => String(input).endsWith("/disconnect")
      ? Response.json({ error: "workspace_disconnect_revocation_pending" }, { status: 503 }) : base(input, init)));
    show({ workspaceRole: "owner" });
    fireEvent.click(await screen.findByRole("button", { name: "Try again Slack" }));
    fireEvent.click(await screen.findByRole("button", { name: "Continue to sign in" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/^The account was removed\./);
    expect(popup.close).toHaveBeenCalled();
    expect(posts("/connect")).toHaveLength(0);
  });
});

describe("the list of apps", () => {
  it("still works when the requests cannot be read", async () => {
    onRequests = () => Response.json({ error: "down" }, { status: 503 });
    show();
    expect(await screen.findByText(/Team requests are not available right now/)).toBeTruthy();
    expect(await card("slack")).toBeTruthy();
  });

  it("hides requests on a backend that does not have them", async () => {
    onRequests = () => Response.json({ error: "not_found" }, { status: 404 });
    show();
    await card("slack");
    await waitFor(() => expect(screen.queryByRole("button", { name: /Ask for/ })).toBeNull());
    expect(screen.queryByText(/not available right now/)).toBeNull();
  });

  it("asks the server again for a category", async () => {
    show();
    await card("slack");
    fireEvent.click(screen.getByRole("button", { name: "Design" }));
    await waitFor(() => expect(screen.queryByTestId("marketplace-app-slack")).toBeNull());
    expect(await card("canva")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Design" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Chat" })).toBeTruthy();
    expect(calls.some((call) => call.url.searchParams.get("category") === "design")).toBe(true);
  });

  it("says where an API key is entered, and names Composio only for its own apps", async () => {
    items = [item({ providerKey: "stripe", name: "Stripe", connectMethod: "api_key" }), item({ providerKey: "acme", name: "Acme", connectMethod: "api_key", source: "openconnector" })];
    show({ workspaceId: undefined, workspaceRole: undefined });
    expect(within(await card("stripe")).getByText("Uses an API key. You enter it on Composio's page, not in Shiba.")).toBeTruthy();
    expect(within(await card("acme")).getByText("Uses an API key. You enter it on a separate page, not in Shiba.")).toBeTruthy();
    expect(calls.some((call) => call.url.pathname.includes("/requests"))).toBe(false);
  });

  it("explains missing setup to each role", async () => {
    catalogExtra = { configured: false };
    items = [item({ providerKey: "slack", name: "Slack", connectable: false, source: "static" })];
    show({ workspaceRole: "owner" });
    expect(await screen.findByText("App connections are not set up yet. The person who runs this Shiba must add a Composio key first.")).toBeTruthy();
    cleanup();
    show();
    expect(await screen.findByText("App connections are not set up yet. Ask your team owner.")).toBeTruthy();
  });

  it("drops one workspace's requests when the workspace changes", async () => {
    requests.ws_1 = [requestRow({ providerKey: null, name: "Tally ERP" })];
    const view = show({ workspaceRole: "owner" });
    expect(await screen.findByText("Tally ERP")).toBeTruthy();
    view.rerender(<MarketplaceApps actorId="alice" workspaceId="ws_2" workspaceName="Beta" workspaceRole="owner" />);
    expect(screen.queryByText("Tally ERP")).toBeNull();
    await card("slack");
    expect(screen.queryByText("Tally ERP")).toBeNull();
    expect(calls.filter((call) => call.url.pathname.endsWith("/requests")).map((call) => call.workspace)).toEqual(["ws_1", "ws_2"]);
  });

  it("offers a retry when the list cannot be read", async () => {
    const base = globalThis.fetch;
    let broken = true;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => broken && String(input).includes("/catalog") ? Response.json({}, { status: 503 }) : base(input, init)));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    broken = false;
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await card("slack")).toBeTruthy();
  });
});

describe("an account that is not ready", () => {
  it("never offers to replace an active account", async () => {
    connections = [account({ providerKey: "canva", upstreamReady: false })];
    requests.ws_1 = [requestRow()];
    show({ workspaceRole: "owner" });
    for (const place of [await card("canva"), await requestRowOnPage()]) {
      expect(within(place).getByText("Needs attention")).toBeTruthy();
      expect(within(place).getByRole("link", { name: "Manage Canva" })).toBeTruthy();
      expect(within(place).queryByRole("button", { name: /Try again|Resume|Connect|Mark as added/ })).toBeNull();
    }
  });

  it("shows an account that is disconnecting without a button", async () => {
    connections = [account({ providerKey: "canva", state: "revoking", upstreamReady: false })];
    requests.ws_1 = [requestRow()];
    show({ workspaceRole: "owner" });
    expect(within(await card("canva")).getByText("Disconnecting")).toBeTruthy();
    expect(within(await card("canva")).queryByRole("button")).toBeNull();
    expect(within(await card("canva")).queryByRole("link")).toBeNull();
    const row = await requestRowOnPage();
    expect(within(row).getByText("Disconnecting")).toBeTruthy();
    expect(within(row).getAllByRole("button").map((button) => button.textContent)).toEqual(["Not now"]);
  });

  it("names the app on the button in a request, and says that the old account goes first", async () => {
    connections = [account({ providerKey: "canva", state: "error", upstreamReady: false })];
    requests.ws_1 = [requestRow()];
    show({ workspaceRole: "owner" });
    fireEvent.click(within(await requestRowOnPage()).getByRole("button", { name: "Try again Canva" }));
    const dialog = await screen.findByRole("dialog", { name: "Share Canva with Acme?" });
    expect(within(dialog).getByText("The old unfinished account is removed first. After you sign in, choose again who can use it.")).toBeTruthy();
  });
});

describe("looking up requested apps", () => {
  it("looks for requested apps before connected ones", async () => {
    connections = Array.from({ length: 14 }, (_, index) => account({ id: `wci_${index}`, providerKey: `app-${index}` }));
    requests.ws_1 = [requestRow()];
    items = [slack]; unlisted = [canva];
    // The accounts are on screen first. The requests arrive later.
    let arrive = () => {};
    const waiting = new Promise<void>((resolve) => { arrive = resolve; });
    override = (call) => call.url.pathname.endsWith("/requests") ? waiting.then(() => Response.json({ ok: true, workspaceId: "ws_1", canManage: true, requests: requests.ws_1 })) : null;
    show({ workspaceRole: "owner" });
    await card("slack");
    arrive();
    expect(await within(await requestRowOnPage()).findByRole("button", { name: "Connect Canva" })).toBeTruthy();
    expect(calls.filter((call) => call.url.searchParams.get("query"))[0]?.url.searchParams.get("query")).toBe("canva");
  });

  it("offers a search when the app could not be read, and tries once more on the next refresh", async () => {
    stubPopup();
    requests.ws_1 = [requestRow({ name: "Canva Pro" })];
    items = [slack]; unlisted = [canva];
    let broken = true;
    override = (call) => signInFails(call) ?? (broken && call.url.searchParams.get("query") === "canva" ? Response.json({}, { status: 503 }) : null);
    show({ workspaceRole: "owner" });
    const find = await within(await requestRowOnPage()).findByRole("button", { name: "Find it: Canva Pro" });
    expect(screen.queryByRole("button", { name: /Mark as added/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Not now: Canva Pro" })).toBeTruthy();
    fireEvent.click(find);
    const box = screen.getByLabelText("Search apps") as HTMLInputElement;
    expect(box.value).toBe("Canva Pro");
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: "" } });
    await card("slack");
    broken = false;
    await failedSignIn("Slack");
    expect(await within(await requestRowOnPage()).findByRole("button", { name: "Connect Canva" })).toBeTruthy();
    expect(searchesFor("canva")).toHaveLength(2);
    // The catalog name replaces the name that the person typed.
    expect(within(await requestRowOnPage()).getByRole("heading", { name: "Canva" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Not now: Canva" })).toBeTruthy();
  });

  it("does not try a failing app more than twice", async () => {
    stubPopup();
    requests.ws_1 = [requestRow()];
    items = [slack];
    override = (call) => signInFails(call) ?? (call.url.searchParams.get("query") === "canva" ? Response.json({}, { status: 503 }) : null);
    show({ workspaceRole: "owner" });
    await screen.findByRole("button", { name: "Find it: Canva" });
    for (let round = 0; round < 3; round++) {
      await failedSignIn("Slack");
      await waitFor(() => expect(calls.filter((call) => call.url.pathname.endsWith("/connections"))).toHaveLength(round + 2));
      await screen.findByRole("button", { name: "Find it: Canva" });
    }
    expect(searchesFor("canva")).toHaveLength(2);
  });

  it("still offers Mark as added when the catalog does not have the app", async () => {
    requests.ws_1 = [requestRow({ providerKey: "gone", name: "Gone" })];
    show({ workspaceRole: "owner" });
    expect(await screen.findByRole("button", { name: "Mark as added: Gone" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Find it/ })).toBeNull();
  });
});

describe("a sign-in without a verified email", () => {
  const VERIFICATION = "/api/auth/bootstrap-verification", CATALOG = "/api/workspace-integrations/catalog";
  const refused = () => Response.json({ error: "workspace_native_session_required" }, { status: 403 });
  const firstAccount = (emailVerified: boolean) => ({ kind: "bootstrap", email: "alice@example.test", emailVerified, available: true, statusSnapshot: "a".repeat(64) });
  const readsOf = (path: string) => calls.filter((call) => call.method === "GET" && call.url.pathname === path);
  /** The server refuses every team app read while `blocked` is true. */
  const refuse = (blocked: () => boolean, verification: (call: Call) => Response) => {
    override = (call) => call.url.pathname === VERIFICATION ? verification(call)
      : blocked() && call.url.pathname.includes("/workspace-integrations/") ? refused() : null;
  };

  it("lets the first account verify its email, then loads the apps and the requests", async () => {
    let verified = false;
    requests.ws_1 = [requestRow()];
    refuse(() => !verified, (call) => Response.json(call.method === "POST" ? { sent: true } : firstAccount(verified)));
    show({ workspaceRole: "owner" });
    expect(await screen.findByText("alice@example.test · Not verified")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Team apps need a verified email" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Try again/ })).toBeNull();
    expect(screen.queryByText(/Team requests are not available/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Send verification email" }));
    expect(await screen.findByText(/^Check your email/)).toBeTruthy();
    verified = true;
    const check = screen.getByRole("button", { name: "Refresh verification status" });
    check.focus();
    fireEvent.click(check);
    expect(await card("slack")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Apps" }));
    expect(await screen.findByRole("heading", { name: "Requests from your team" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Team apps need a verified email" })).toBeNull();
  });

  it.each([401, 404])("tells a person who cannot verify here what to do (%i)", async (status) => {
    refuse(() => true, () => Response.json({ error: "no" }, { status }));
    show();
    expect(await screen.findByRole("heading", { name: "This sign-in cannot use team apps" })).toBeTruthy();
    expect(screen.getByText(/^Sign in with a Shiba account that has a verified email/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: /verification|Try again/ })).toBeNull();
  });

  it("does not leave a request loading when only the apps need a verified email", async () => {
    requests.ws_1 = [requestRow()];
    override = (call) => call.url.pathname === VERIFICATION ? Response.json(firstAccount(false))
      : /\/workspace-integrations\/(catalog|connections)$/.test(call.url.pathname) ? refused() : null;
    show({ workspaceRole: "owner" });
    expect(await screen.findByRole("heading", { name: "Team apps need a verified email" })).toBeTruthy();
    expect((await requestRowOnPage()).querySelector(".skeleton")).toBeNull();
  });

  it("keeps the email check on screen during a new read, so a refused verified email does not start a loop", async () => {
    let answer: (response: Response) => void = () => {};
    override = (call) => call.url.pathname === VERIFICATION ? Response.json(firstAccount(true))
      : call.url.pathname === CATALOG && readsOf(CATALOG).length === 2 ? new Promise((resolve) => { answer = resolve; })
      : call.url.pathname.includes("/workspace-integrations/") ? refused() : null;
    show({ workspaceRole: "owner" });
    await waitFor(() => expect(readsOf(CATALOG)).toHaveLength(2));
    expect(screen.getByText("alice@example.test · Verified")).toBeTruthy();
    answer(refused());
    fireEvent.change(screen.getByLabelText("Search apps"), { target: { value: "canva" } });
    await waitFor(() => expect(searchesFor("canva")).toHaveLength(1));
    expect(screen.getByText("alice@example.test · Verified")).toBeTruthy();
    expect(readsOf(CATALOG)).toHaveLength(3);
    expect(readsOf(VERIFICATION)).toHaveLength(1);
  });
});

describe("messages and focus", () => {
  it("clears the old problem while the old account is removed", async () => {
    stubPopup();
    override = (call) => {
      if (signInFails(call)) connections = [account({ state: "unknown", upstreamReady: false })];
      return signInFails(call);
    };
    show({ workspaceRole: "owner" });
    await card("slack");
    await failedSignIn("Slack");
    override = (call) => call.url.pathname.endsWith("/disconnect") ? new Promise(() => {}) : null;
    fireEvent.click(await screen.findByRole("button", { name: /^Try again/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Continue to sign in" }));
    expect(await screen.findByText(/^Finish connecting Slack/)).toBeTruthy();
    expect(screen.queryByText("The sign-in did not start. Try again.")).toBeNull();
  });

  it("keeps loaded pages, the place in the list and focus after a sign-in", async () => {
    stubPopup();
    const notion = item({ providerKey: "notion", name: "Notion" });
    let renamed = false;
    override = (call) => signInFails(call) ?? (!call.url.pathname.endsWith("/catalog") ? null
      : call.url.searchParams.get("cursor") ? Response.json({ provider: "composio", items: [notion], nextCursor: "page-3", hasMore: true })
      : Response.json({ provider: "composio", items: [renamed ? { ...slack, description: "New words" } : slack, canva], nextCursor: "page-2", hasMore: true }));
    show({ workspaceRole: "owner" });
    fireEvent.click(await screen.findByRole("button", { name: "Load more apps" }));
    const connect = within(await card("notion")).getByRole("button", { name: "Connect Notion" });
    connect.focus();
    renamed = true;
    await failedSignIn("Notion");
    expect(await screen.findByText("New words")).toBeTruthy();
    expect(screen.getByTestId("marketplace-app-notion")).toBeTruthy();
    expect(document.activeElement).toBe(connect);
    fireEvent.click(screen.getByRole("button", { name: "Load more apps" }));
    await waitFor(() => expect(calls.some((call) => call.url.searchParams.get("cursor") === "page-3")).toBe(true));
  });

  it("keeps the loaded apps when only the list cannot be read again", async () => {
    stubPopup();
    let broken = false;
    override = (call) => signInFails(call) ?? (broken && call.url.pathname.endsWith("/catalog") ? Response.json({}, { status: 503 }) : null);
    show({ workspaceRole: "owner" });
    await card("slack");
    broken = true; connections = [account({ providerKey: "canva" })];
    await failedSignIn("Slack");
    // Canva moves to "Your apps".
    expect(await within(await screen.findByRole("region", { name: "Your apps" })).findByText("Connected")).toBeTruthy();
    expect(screen.getByTestId("marketplace-app-slack")).toBeTruthy();
  });

  it("keeps a request that was sent while the list still loads", async () => {
    const asked = requestRow({ requestedByMe: true });
    let reads = 0;
    override = (call) => !call.url.pathname.endsWith("/requests") ? null
      : call.method === "POST" ? saved(asked, 201)
      : ++reads === 1 ? new Promise(() => {}) : Response.json({ ok: true, workspaceId: "ws_1", canManage: false, requests: [asked] });
    show();
    fireEvent.click(within(await card("canva")).getByRole("button", { name: /Ask for this app/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Send request" }));
    fireEvent.click(await screen.findByRole("button", { name: "Done" }));
    expect(await within(await card("canva")).findByText("You asked")).toBeTruthy();
  });

  it("stays open while it sends, so a problem is seen", async () => {
    let answer = (_: Response) => {};
    override = (call) => call.method === "POST" ? new Promise((resolve) => { answer = resolve; }) : null;
    show();
    fireEvent.click(within(await card("canva")).getByRole("button", { name: /Ask for this app/ }));
    const dialog = await screen.findByRole("dialog", { name: "Ask for Canva" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send request" }));
    await within(dialog).findByRole("button", { name: "Sending…" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    fireEvent.keyDown(dialog, { key: "Escape" });
    answer(Response.json({ error: "workspace_app_request_limit" }, { status: 429 }));
    expect((await within(screen.getByRole("dialog")).findByRole("alert")).textContent).toMatch(/^You asked for many apps/);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("moves focus to the section heading, then to the page title, when a request row goes away", async () => {
    const second = requestRow({ id: `war_${"b".repeat(32)}`, providerKey: null, name: "Zoho" });
    requests.ws_1 = [requestRow({ providerKey: null, name: "Tally ERP" }), second];
    onRequests = (call) => call.method !== "POST" ? null
      : saved({ ...(call.url.pathname.includes("bbbb") ? second : requestRow({ providerKey: null, name: "Tally ERP" })), version: 2, status: "added" });
    show({ workspaceRole: "owner" });
    const press = async (name: string) => {
      const button = await screen.findByRole("button", { name });
      button.focus();
      fireEvent.click(button);
      await waitFor(() => expect(button.isConnected).toBe(false));
    };
    await press("Mark as added: Tally ERP");
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Requests from your team" }));
    await press("Mark as added: Zoho");
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Apps" }));
  });

  it("moves focus after a member withdraws in Your requests", async () => {
    requests.ws_1 = [requestRow({ requestedByMe: true })];
    onRequests = (call) => call.url.pathname.endsWith("/withdraw") ? saved(requestRow({ status: "withdrawn" })) : null;
    show();
    const mine = await screen.findByRole("region", { name: "Your requests" });
    const withdraw = within(mine).getByRole("button", { name: /Withdraw/ });
    withdraw.focus();
    fireEvent.click(withdraw);
    await waitFor(() => expect(screen.queryByRole("region", { name: "Your requests" })).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Apps" }));
  });

  it("moves focus after a Not now answer", async () => {
    requests.ws_1 = [requestRow()];
    onRequests = (call) => call.url.pathname.endsWith("/decision") ? saved(requestRow({ version: 2, status: "declined" })) : null;
    show({ workspaceRole: "owner" });
    const button = await screen.findByRole("button", { name: "Not now: Canva" });
    button.focus();
    fireEvent.click(button);
    fireEvent.click(await screen.findByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Apps" })));
  });

  it("breaks long text in an empty result", async () => {
    show();
    await card("slack");
    fireEvent.change(screen.getByLabelText("Search apps"), { target: { value: "x".repeat(200) } });
    expect((await screen.findByRole("heading", { name: /^No app called/ })).className).toContain("wrap-anywhere");
  });
});
