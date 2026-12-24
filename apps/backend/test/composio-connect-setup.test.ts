import { afterEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { createConnectorProvider } from "../src/ports/connector/registry.js";

const env = { CONNECTOR_PROVIDER: "composio", COMPOSIO_API_KEY: "fixture-composio", COMPOSIO_API_BASE_URL: "http://127.0.0.1" } as Env;
const CONNECT = { userId: "alice", callbackOrigin: "https://shiba.example.test" };

type Row = Record<string, unknown> & { slug: string };
interface Config { id: string; auth_scheme: string | null; is_composio_managed?: boolean | null; status?: string; toolkit: { slug: string } }
interface FakeOptions {
  toolkits?: unknown[];
  configs?: Config[];
  /** Overrides the unfiltered auth config read, by cursor ("" is the first page). */
  configPage?: (cursor: string) => Response;
  /** Overrides the auth config creation response. */
  createResponse?: () => Response;
}

function toolkit(slug: string, extra: Record<string, unknown> = {}): Row {
  return { slug, name: slug, auth_schemes: [], composio_managed_auth_schemes: [], ...extra };
}
function config(slug: string, id: string, auth_scheme: string, extra: Partial<Config> = {}): Config {
  return { id, auth_scheme, is_composio_managed: false, status: "ENABLED", toolkit: { slug }, ...extra };
}

/** A fake Composio that keeps the auth configs and accounts it is asked to create. */
function fakeComposio(options: FakeOptions = {}) {
  const configs = [...(options.configs ?? [])];
  const accounts: Record<string, unknown>[] = [];
  const calls: Array<{ path: string; params: URLSearchParams; method: string; body?: Record<string, any> }> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input)), path = url.pathname, method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path, params: url.searchParams, method, body });
    if (path === "/connected_accounts" && method === "GET") return Response.json({ items: accounts, next_cursor: null });
    if (path === "/toolkits") return Response.json({ items: options.toolkits ?? [], next_cursor: null });
    if (path.startsWith("/toolkits/")) {
      const row = (options.toolkits as Row[] | undefined)?.find((item) => item.slug === path.slice("/toolkits/".length));
      if (!row) return new Response("private upstream body", { status: 404 });
      // Detail rows have no auth_schemes; they list modes instead.
      const { auth_schemes: schemes, ...detail } = row;
      return Response.json({ ...detail, auth_config_details: (schemes as string[]).map((mode) => ({ mode })) });
    }
    if (path === "/auth_configs" && method === "GET") {
      const slug = url.searchParams.get("toolkit_slug");
      if (!slug && options.configPage) return options.configPage(url.searchParams.get("cursor") ?? "");
      // Composio leaves disabled configs out unless asked.
      return Response.json({ items: configs.filter((item) => (!slug || item.toolkit.slug === slug) && (url.searchParams.get("show_disabled") === "true" || item.status !== "DISABLED")), next_cursor: null });
    }
    if (path === "/auth_configs" && method === "POST") {
      if (options.createResponse) return options.createResponse();
      const managed = body.auth_config.type === "use_composio_managed_auth";
      const created = config(body.toolkit.slug, `ac_new_${configs.length}`, managed ? "OAUTH2" : body.auth_config.auth_scheme, { is_composio_managed: managed });
      configs.push(created);
      return Response.json({ toolkit: created.toolkit, auth_config: { id: created.id, auth_scheme: created.auth_scheme, is_composio_managed: managed } }, { status: 201 });
    }
    if (path === "/connected_accounts/link" && method === "POST") {
      const used = configs.find((item) => item.id === body.auth_config_id);
      if (!used) return new Response("private upstream body", { status: 400 });
      const id = `ca_${accounts.length}`;
      accounts.push({ id, toolkit: used.toolkit, auth_config: { id: used.id, auth_scheme: used.auth_scheme }, status: "ACTIVE" });
      return Response.json({ redirect_url: "https://connect.example.test/link", link_token: "t", expires_at: "2026-12-31T23:59:59Z", connected_account_id: id });
    }
    throw new Error(`Unexpected fake Composio request: ${method} ${path}${url.search}`);
  };
  const of = (path: string, method: string) => calls.filter((call) => call.path === path && call.method === method);
  return {
    provider: createConnectorProvider(env, { fetchImpl }), configs, accounts, of,
    linkedConfig: () => of("/connected_accounts/link", "POST")[0]?.body?.auth_config_id,
  };
}

const oauthApp = (slug: string) => toolkit(slug, { auth_schemes: ["OAUTH2"] });
const managedApp = (slug: string) => toolkit(slug, { auth_schemes: ["oauth2", "api_key"], composio_managed_auth_schemes: ["oauth2"] });
const keyApp = (slug: string) => toolkit(slug, { auth_schemes: ["API_KEY"] });

async function only(fake: ReturnType<typeof fakeComposio>) {
  const { items: [item, ...rest] } = await fake.provider.listCatalog({ userId: "alice", limit: 50 });
  if (!item || rest.length) throw new Error("Expected exactly one catalog item");
  return item;
}

describe("Composio catalog readiness", () => {
  it.each([
    ["Composio's shared OAuth app", managedApp("app"), [], "ready", "oauth"],
    ["an operator OAuth app", oauthApp("app"), [config("app", "ac_own", "OAUTH2")], "ready", "oauth"],
    ["an API key toolkit", keyApp("app"), [], "ready", "api_key"],
    ["an OAuth toolkit whose only open way is a key", toolkit("app", { auth_schemes: ["OAUTH2", "API_KEY"] }), [], "ready", "api_key"],
    ["OAuth that nobody has set up", oauthApp("app"), [], "needs_configuration", undefined],
    ["an app the operator turned off", managedApp("app"), [config("app", "ac_off", "OAUTH2", { is_composio_managed: true, status: "DISABLED" })], "needs_configuration", undefined],
    ["a turned-off config with missing fields", managedApp("app"), [{ ...config("app", "ac_off", "OAUTH2", { status: "DISABLED", is_composio_managed: null }), auth_scheme: null }], "needs_configuration", undefined],
    ["a Basic-only toolkit", toolkit("app", { auth_schemes: ["BASIC"] }), [], "unsupported", undefined],
    ["a toolkit that needs no account", toolkit("app", { no_auth: true }), [], "unsupported", undefined],
  ] as const)("classifies %s", async (_name, row, configs, setupState, connectMethod) => {
    const item = await only(fakeComposio({ toolkits: [row], configs: [...configs] }));
    expect(item).toMatchObject({ setupState, connectable: setupState === "ready" });
    expect(item.connectMethod).toBe(connectMethod);
  });

  it("reads auth configs once for a full page and never creates one", async () => {
    const fake = fakeComposio({ toolkits: Array.from({ length: 50 }, (_, index) => oauthApp(`app${index}`)), configs: [config("app7", "ac_7", "OAUTH2")] });
    const { items } = await fake.provider.listCatalog({ userId: "alice", limit: 50 });
    expect(items.filter((item) => item.setupState === "ready").map((item) => item.id)).toEqual(["app7"]);
    expect(fake.of("/auth_configs", "GET")).toHaveLength(1);
    expect(fake.of("/auth_configs", "POST")).toHaveLength(0);
  });

  it("follows auth config cursors", async () => {
    const fake = fakeComposio({ toolkits: [oauthApp("app")], configPage: (cursor) => Response.json(cursor ? { items: [config("app", "ac_2", "OAUTH2")], next_cursor: null } : { items: [], next_cursor: "p2" }) });
    expect(await only(fake)).toMatchObject({ setupState: "ready" });
    expect(fake.of("/auth_configs", "GET")).toHaveLength(2);
  });

  it("checks an unseen toolkit by itself when the page cap stops the read", async () => {
    let page = 0;
    const fake = fakeComposio({ toolkits: [oauthApp("late"), managedApp("off")], configs: [config("late", "ac_late", "OAUTH2"), config("off", "ac_off", "OAUTH2", { is_composio_managed: true, status: "DISABLED" })], configPage: () => { page += 1; return Response.json({ items: [], next_cursor: `p${page}` }); } });
    const { items } = await fake.provider.listCatalog({ userId: "alice", limit: 50 });
    expect(items.map((item) => item.setupState)).toEqual(["ready", "needs_configuration"]);
    // Five capped pages, then one read for each toolkit still in doubt.
    expect(fake.of("/auth_configs", "GET").map((call) => call.params.get("toolkit_slug"))).toEqual([null, null, null, null, null, "late", "off"]);
  });

  it.each([
    ["the read fails", () => new Response("private upstream body", { status: 500 })],
    ["a cursor repeats", () => Response.json({ items: [], next_cursor: "same" })],
    ["a cursor is empty", () => Response.json({ items: [], next_cursor: "" })],
  ])("reports unverified when %s", async (_name, configPage) => {
    const item = await only(fakeComposio({ toolkits: [oauthApp("app")], configPage }));
    expect(item).toMatchObject({ setupState: "unverified", connectable: true });
    expect(item.connectMethod).toBeUndefined();
  });
});

describe("Composio catalog browsing", () => {
  it("maps valid categories, up to six, and survives malformed rows", async () => {
    const good = Array.from({ length: 7 }, (_, index) => ({ id: `cat-${index}`, name: `Category ${index}` }));
    const fake = fakeComposio({ toolkits: [
      { slug: "broken" },
      { ...keyApp("app"), meta: { description: null, logo: "not a url", categories: [null, { id: "no-name" }, { id: "bad?id", name: "Bad" }, ...good] } },
      { ...keyApp("plain"), meta: { categories: "none" } },
    ] });
    const { items } = await fake.provider.listCatalog({ userId: "alice", limit: 50 });
    expect(items.map((item) => item.id)).toEqual(["app", "plain"]);
    expect(items[0]?.categories).toEqual(good.slice(0, 6));
    expect(items[1]?.categories).toBeUndefined();
  });

  it.each([
    [{}, "usage", null],
    [{ query: "mail" }, "alphabetically", null],
    [{ category: "developer tools & devops" }, "usage", "developer tools & devops"],
    [{ category: "a=b?c" }, "usage", null],
  ])("sends sort and category for %j", async (query, sort, category) => {
    const fake = fakeComposio();
    await fake.provider.listCatalog({ userId: "alice", limit: 8, ...query });
    const params = fake.of("/toolkits", "GET")[0]?.params;
    expect([params?.get("sort_by"), params?.get("category")]).toEqual([sort, category]);
  });

  it("applies the category to a curated shelf", async () => {
    const fake = fakeComposio({ toolkits: [{ ...keyApp("a"), meta: { categories: [{ id: "crm", name: "CRM" }] } }, keyApp("b")] });
    const { items } = await fake.provider.listCatalog({ userId: "alice", limit: 8, services: ["a", "b"], category: "crm" });
    expect(items.map((item) => item.id)).toEqual(["a"]);
  });
});

describe("Composio catalog speed", () => {
  afterEach(() => vi.useRealTimers());

  it("asks for accounts, apps and setup at the same time", async () => {
    const waiting: Array<() => void> = [], asked: string[] = [];
    const provider = createConnectorProvider(env, { fetchImpl: async (input) => {
      asked.push(new URL(String(input)).pathname);
      await new Promise<void>((resolve) => waiting.push(resolve));
      return Response.json({ items: [], next_cursor: null });
    } });
    const page = provider.listCatalog({ userId: "alice", limit: 50 });
    await vi.waitFor(() => expect([...asked].sort()).toEqual(["/auth_configs", "/connected_accounts", "/toolkits"]));
    for (const answer of waiting) answer();
    expect(await page).toMatchObject({ items: [] });
  });

  it("answers a search that finds nothing without waiting for the setup state", async () => {
    const fake = fakeComposio({ toolkits: [], configPage: () => new Promise<Response>(() => {}) as unknown as Response });
    expect(await fake.provider.listCatalog({ userId: "alice", limit: 50, query: "nothing" })).toMatchObject({ items: [], hasMore: false });
  });

  it("reads the shared lists again only after their time, but the accounts every time", async () => {
    vi.useFakeTimers();
    const fake = fakeComposio({ toolkits: [oauthApp("app")] });
    const reads = () => ["/connected_accounts", "/toolkits", "/auth_configs"].map((path) => fake.of(path, "GET").length);
    await only(fake);
    await fake.provider.listCatalog({ userId: "bob", limit: 50 });
    expect(reads()).toEqual([2, 1, 1]);
    vi.advanceTimersByTime(60_001);
    await only(fake);
    expect(reads()).toEqual([3, 1, 2]);
    vi.advanceTimersByTime(10 * 60_000);
    await only(fake);
    expect(reads()).toEqual([4, 2, 3]);
  });

  it("does not reuse a search or a failed read", async () => {
    let fail = true;
    const fake = fakeComposio({ toolkits: [oauthApp("app")], configs: [config("app", "ac_1", "OAUTH2")], configPage: () => fail ? new Response("private", { status: 500 }) : Response.json({ items: [config("app", "ac_1", "OAUTH2")], next_cursor: null }) });
    expect((await only(fake)).setupState).toBe("unverified");
    fail = false;
    expect((await only(fake)).setupState).toBe("ready");
    for (let search = 0; search < 2; search += 1) await fake.provider.listCatalog({ userId: "alice", limit: 50, query: "app" });
    expect(fake.of("/toolkits", "GET")).toHaveLength(3);
  });

  it("shows a new auth config on the next read", async () => {
    const fake = fakeComposio({ toolkits: [managedApp("app")] });
    await only(fake);
    await fake.provider.beginConnect({ ...CONNECT, providerKey: "app" });
    await only(fake);
    expect(fake.of("/auth_configs", "GET").filter((call) => !call.params.has("toolkit_slug"))).toHaveLength(2);
  });
});

describe("Composio first connect", () => {
  it("creates the shared OAuth config once and links in the same call", async () => {
    const fake = fakeComposio({ toolkits: [managedApp("app")] });
    expect(await fake.provider.beginConnect({ ...CONNECT, providerKey: "app" })).toMatchObject({ ok: true, redirectUrl: "https://connect.example.test/link" });
    expect(fake.of("/auth_configs", "POST").map((call) => call.body)).toEqual([{ toolkit: { slug: "app" }, auth_config: { type: "use_composio_managed_auth", credentials: {} } }]);
    fake.accounts.length = 0;
    expect(await fake.provider.beginConnect({ ...CONNECT, userId: "bob", providerKey: "app" })).toMatchObject({ ok: true });
    expect(fake.of("/auth_configs", "POST")).toHaveLength(1);
  });

  it("creates an API key config that holds no key", async () => {
    const fake = fakeComposio({ toolkits: [keyApp("app")] });
    const begun = await fake.provider.beginConnect({ ...CONNECT, providerKey: "app" });
    expect(begun.ok).toBe(true);
    expect(fake.of("/auth_configs", "POST")[0]?.body).toEqual({ toolkit: { slug: "app" }, auth_config: { type: "use_custom_auth", auth_scheme: "API_KEY", name: "app API key", credentials: {} } });
    const [listed] = await fake.provider.listConnections({ userId: "alice" });
    expect(listed).toMatchObject({ id: begun.connectionId, authorizationFingerprint: begun.authorizationFingerprint, executionReady: true });
  });

  it("uses an existing API key config instead of creating another", async () => {
    const fake = fakeComposio({ toolkits: [keyApp("app")], configs: [config("app", "ac_key", "API_KEY")] });
    expect((await fake.provider.beginConnect({ ...CONNECT, providerKey: "app" })).ok).toBe(true);
    expect(fake.linkedConfig()).toBe("ac_key");
    expect(fake.of("/auth_configs", "POST")).toHaveLength(0);
  });

  it("prefers the operator's own OAuth app over Composio's shared app and a key", async () => {
    const fake = fakeComposio({ toolkits: [managedApp("app")], configs: [
      config("app", "ac_key", "API_KEY"), config("app", "ac_shared", "OAUTH2", { is_composio_managed: true }), config("app", "ac_own", "OAUTH2"),
    ] });
    expect((await fake.provider.beginConnect({ ...CONNECT, providerKey: "app" })).ok).toBe(true);
    expect(fake.linkedConfig()).toBe("ac_own");
  });

  it("keeps an existing account bound to its config after the operator adds their own app", async () => {
    const fake = fakeComposio({ toolkits: [managedApp("app")] });
    const begun = await fake.provider.beginConnect({ ...CONNECT, providerKey: "app" });
    fake.configs.push(config("app", "ac_own", "OAUTH2"));
    const [listed] = await fake.provider.listConnections({ userId: "alice" });
    expect(listed).toMatchObject({ id: begun.connectionId, authorizationFingerprint: begun.authorizationFingerprint, executionReady: true });
  });

  it.each([
    ["nobody set up its OAuth app", oauthApp("app"), []],
    ["the operator turned it off", managedApp("app"), [config("app", "ac_off", "OAUTH2", { status: "DISABLED" })]],
  ])("refuses without creating anything when %s", async (_name, row, configs) => {
    const fake = fakeComposio({ toolkits: [row], configs });
    expect(await fake.provider.beginConnect({ ...CONNECT, providerKey: "app" })).toMatchObject({ ok: false, error: expect.stringContaining("administrator") });
    expect(fake.of("/auth_configs", "POST")).toHaveLength(0);
    expect(fake.linkedConfig()).toBeUndefined();
  });

  it.each([
    ["Composio refuses", () => new Response("private upstream body", { status: 400 })],
    ["the toolkit differs", () => Response.json({ toolkit: { slug: "other" }, auth_config: { id: "ac_x", auth_scheme: "OAUTH2" } })],
    ["the scheme differs", () => Response.json({ toolkit: { slug: "app" }, auth_config: { id: "ac_x", auth_scheme: "API_KEY" } })],
  ])("stops before linking when %s", async (_name, createResponse) => {
    const fake = fakeComposio({ toolkits: [managedApp("app")], createResponse });
    expect(await fake.provider.beginConnect({ ...CONNECT, providerKey: "app" })).toEqual({ ok: false, provider: "composio", error: "Shiba could not set up this app in Composio. Try again in a moment." });
    expect(fake.linkedConfig()).toBeUndefined();
  });
});

describe("Composio requests in the Worker runtime", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("calls the global fetch without another object as its receiver", async () => {
    // Workers throw "Illegal invocation" in this case. Node does not, so the stub copies that rule.
    vi.stubGlobal("fetch", function (this: unknown) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
      return Promise.resolve(Response.json({ items: [], next_cursor: null }));
    });
    await expect(createConnectorProvider(env).listConnections({ userId: "alice" })).resolves.toEqual([]);
  });
});
