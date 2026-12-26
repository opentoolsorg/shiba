import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { runInNewContext } from "node:vm";
import { generateText, type ModelMessage } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { createTeamWorkspace } from "../src/team-workspaces-store.js";
import {
  browserPageMetadataInPage,
  browserStepsSchema,
  classifyBotCheck,
  selectorEffectInPage,
} from "../src/tools/browser-page.js";
import {
  bootstrapBrowserProfileState,
  listBrowserProfileStates,
  loadBrowserProfileStates,
  revokeBrowserProfileStates,
  saveBrowserProfileState,
} from "../src/tools/browser-profiles.js";
import {
  handleBrowserLogins,
  handleBrowserSecretRequests,
  handleBrowserSession,
} from "../src/tools/browser-routes.js";
import { BrowserSession } from "../src/tools/browser-session-do.js";
import {
  type BrowserCommand,
  browserCommand,
  chatBrowserKey,
} from "../src/tools/browser-sessions.js";
import { browserLoginCode } from "../src/tools/browser-sign-in.js";
import { createChatAgentMediaTools } from "../src/tools/chat-agent-tools.js";
import { registerAgentMediaMcpTools } from "../src/tools/register-mcp.js";
import { buildSessionAgentName } from "../src/web-sessions.js";
import { applyAllMigrations } from "./fixtures/all-migrations.js";

const { acquire, connect } = vi.hoisted(() => ({ acquire: vi.fn(), connect: vi.fn() }));
vi.mock("@cloudflare/puppeteer", () => ({ default: { acquire, connect } }));

const app = "https://dashboard.example.test";
const site = "https://accounts.example.test";
const owner = "owner@example.test";
const outsider = "outsider@example.test";
const browserKey = chatBrowserKey(owner);
const password = crypto.randomUUID();
const fakeSeed = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const databases: DatabaseSync[] = [];

afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
  for (const database of databases.splice(0)) database.close();
});

function fixture() {
  const db = new DatabaseSync(":memory:");
  databases.push(db);
  applyAllMigrations(db);
  const prepare = (sql: string, values: SQLInputValue[] = []) => ({
    bind: (...next: SQLInputValue[]) => prepare(sql, next),
    all: async () => ({ results: db.prepare(sql).all(...values) }),
    first: async () => db.prepare(sql).get(...values) ?? null,
    run: async () => /^\s*SELECT\b/i.test(sql) ? { results: db.prepare(sql).all(...values), meta: {} } : { meta: db.prepare(sql).run(...values) },
  });
  const table = new Map<string, unknown>();
  const storage = {
    get: async (key: string) => structuredClone(table.get(key)),
    put: async (key: string, value: unknown) => {
      table.set(key, structuredClone(value));
    },
    delete: async (key: string) => table.delete(key),
    setAlarm: vi.fn(),
  };
  let browserSession: BrowserSession | undefined;
  const env = {
    REQUIRE_ACCESS: "1",
    AGENT_AUDIT: {
      prepare,
      batch: async (commands: ReturnType<typeof prepare>[]) =>
        Promise.all(commands.map((cmd) => cmd.run())),
    },
    MODEL_CREDENTIAL_KEY: "ab".repeat(32),
    VAULT_WRITE_V2: "1",
    BROWSER: {},
    BrowserSession: {
      idFromName: (id: string) => id,
      get: vi.fn((id: string) => ({
        fetch: async (url: string, init: RequestInit) => {
          if (id === browserKey)
            return (browserSession ??= new BrowserSession({ storage } as never, env)).fetch(
              new Request(url, init),
            );
          if (typeof id === "string" && id.includes("secret-request")) {
            const secretStorage = ((
              env as unknown as { __secretStorage?: unknown }
            ).__secretStorage ??= {
              get: async (key: string) =>
                structuredClone(
                  (env as unknown as { __secretTable?: Map<string, unknown> }).__secretTable?.get(
                    key,
                  ),
                ),
              put: async (key: string, value: unknown) => {
                ((env as unknown as { __secretTable?: Map<string, unknown> }).__secretTable ??=
                  new Map()).set(key, structuredClone(value));
              },
              delete: async (key: string) =>
                ((env as unknown as { __secretTable?: Map<string, unknown> }).__secretTable ??=
                  new Map()).delete(key),
              setAlarm: vi.fn(),
            });
            return new BrowserSession({ storage: secretStorage } as never, env).fetch(
              new Request(url, init),
            );
          }
          return Response.json({ state: "none" });
        },
      })),
    },
  } as unknown as Env;
  const response = (command: BrowserCommand) =>
    (browserSession ??= new BrowserSession({ storage } as never, env)).fetch(
      new Request("https://browser-session.internal/command", {
        method: "POST",
        body: JSON.stringify(command),
      }),
    );
  const command = async <T>(value: BrowserCommand) => browserCommand<T>(env, browserKey, value);
  return {
    env,
    db,
    table,
    storage,
    command,
    response,
    restartBrowserSession: () => {
      browserSession = undefined;
    },
  };
}

function request(
  path: string,
  {
    actor = owner,
    method = "GET",
    body,
    origin = app,
    authorization,
  }: {
    actor?: string;
    method?: string;
    body?: unknown;
    origin?: string;
    authorization?: string;
  } = {},
) {
  const headers = new Headers({ "content-type": "application/json", origin });
  if (actor) headers.set("Cf-Access-Authenticated-User-Email", actor);
  if (authorization) headers.set("authorization", authorization);
  return new Request(`${app}${path}`, {
    headers,
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function createLogin(env: Env) {
  const result = await handleBrowserLogins(
    request("/api/browser-logins", {
      method: "POST",
      body: {
        label: "Vendor console",
        origin: site,
        username: "operator",
        password,
        totpSecret: fakeSeed,
      },
    }),
    env,
  );
  expect(result.status).toBe(201);
  const { login } = (await result.json()) as { login: { id: string } };
  return login.id;
}

function rendering(initialUrl = site) {
  let address = initialUrl;
  let echoed = "";
  let focused = "";
  let asksForCode = false;
  let capturedLabel = "Password";
  const cookies: Array<Record<string, unknown>> = [];
  const secretFills: string[] = [];
  const secretWrites: string[] = [];
  const fillEvents: Array<{
    type: string;
    key?: string;
    keyCode?: number;
    charCode?: number;
    which?: number;
    data?: string;
    inputType?: string;
  }> = [];
  let fillInitialValue = "";
  let fillSelectionThrows = false;
  let secretFillError: Error | null = null;
  let secretValidationHook: (() => void) | null = null;
  let fillEventHook: ((input: { value: string }, event: { type: string }) => void) | null = null;
  const submit = vi.fn<(fields: string[]) => void>();
  const cdp = {
    send: vi.fn(
      async (
        method: string,
        data?: {
          functionDeclaration: string;
          arguments: Array<{ value: Record<string, unknown> }>;
        },
      ) => {
        if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "top-frame" } } };
        if (method === "Page.createIsolatedWorld") return { executionContextId: 4 };
        if (data!.functionDeclaration.includes("fillSameOriginSecretTarget")) {
          if (secretFillError) {
            const error = secretFillError;
            secretFillError = null;
            throw error;
          }
          const payload = data!.arguments[0]!.value as Record<string, unknown> & {
            selector: string;
            secret?: string;
            validateOnly?: boolean;
          };
          class FillEvent {
            type: string;
            bubbles: boolean;
            cancelable: boolean;
            defaultPrevented = false;
            constructor(type: string, options?: { bubbles?: boolean; cancelable?: boolean }) {
              this.type = type;
              this.bubbles = Boolean(options?.bubbles);
              this.cancelable = Boolean(options?.cancelable);
            }
            preventDefault() {
              if (this.cancelable) this.defaultPrevented = true;
            }
          }
          class FillKeyboardEvent extends FillEvent {
            key?: string;
            constructor(
              type: string,
              options?: { key?: string; bubbles?: boolean; cancelable?: boolean },
            ) {
              super(type, options);
              this.key = options?.key;
            }
          }
          class FillInputEvent extends FillEvent {
            data?: string;
            inputType?: string;
            constructor(
              type: string,
              options?: {
                data?: string;
                inputType?: string;
                bubbles?: boolean;
                cancelable?: boolean;
              },
            ) {
              super(type, options);
              this.data = options?.data;
              this.inputType = options?.inputType;
            }
          }
          class FillInput {
            private storedValue = fillInitialValue;
            type = "password";
            name = "password";
            autocomplete = "current-password";
            placeholder = capturedLabel;
            innerText = "";
            tagName = "INPUT";
            form = undefined;
            disabled = false;
            readOnly = false;
            isConnected = true;
            get value() {
              return this.storedValue;
            }
            set value(next: string) {
              this.storedValue = next;
              secretWrites.push(next);
            }
            get selectionStart() {
              return this.storedValue.length;
            }
            get selectionEnd() {
              return this.storedValue.length;
            }
            focus() {}
            setSelectionRange() {
              if (fillSelectionThrows) throw new Error("input type does not support selection");
            }
            dispatchEvent(event: FillKeyboardEvent | FillInputEvent | FillEvent) {
              fillEvents.push({
                type: event.type,
                key: "key" in event ? event.key : undefined,
                keyCode: "keyCode" in event ? (event.keyCode as number) : undefined,
                charCode: "charCode" in event ? (event.charCode as number) : undefined,
                which: "which" in event ? (event.which as number) : undefined,
                data: "data" in event ? event.data : undefined,
                inputType: "inputType" in event ? event.inputType : undefined,
              });
              fillEventHook?.(this, event);
              return !(event.cancelable && event.defaultPrevented);
            }
            getAttribute() {
              return null;
            }
            getBoundingClientRect() {
              return { width: 10, height: 10 };
            }
          }
          class FillTextArea {}
          const input = new FillInput();
          const result: unknown = runInNewContext(`(${data!.functionDeclaration})(payload)`, {
            payload,
            URL,
            location: new URL(address),
            getComputedStyle: () => ({ visibility: "visible", display: "block" }),
            document: {
              querySelector: (selector: string) => (selector === payload.selector ? input : null),
            },
            HTMLInputElement: FillInput,
            HTMLTextAreaElement: FillTextArea,
            Event: FillEvent,
            KeyboardEvent: FillKeyboardEvent,
            InputEvent: FillInputEvent,
          });
          if (payload.validateOnly) secretValidationHook?.();
          if (result === true && !payload.validateOnly && typeof payload.secret === "string")
            secretFills.push(payload.secret);
          return { result: { value: result } };
        }
        const fields = data!.arguments[0]!.value;
        class Input {
          value = "";
          readOnly = false;
          form?: Form;
          constructor(
            public name: string,
            public type: string,
            public autocomplete: string,
          ) {}
          matches() {
            return false;
          }
          getClientRects() {
            return [1];
          }
        }
        class Form {
          method = "post";
          elements: Input[] = [];
          matches() {
            return false;
          }
          getAttribute(name: string) {
            return name === "action" ? "/session" : null;
          }
          submit() {
            submit(this.elements.map((field) => field.value));
            echoed = `Fake echo: ${fields.password} ${fields.code} ${fakeSeed} ${btoa(String(fields.password))}`;
          }
        }
        const form = new Form();
        const secret = new Input("password", "password", "current-password");
        secret.form = form;
        form.elements = [
          new Input("login", "email", "username"),
          secret,
          new Input("code", "text", "one-time-code"),
        ];
        const result: unknown = runInNewContext(`(${data!.functionDeclaration})(fields)`, {
          fields,
          URL,
          location: new URL(address),
          getComputedStyle: () => ({ visibility: "visible" }),
          document: {
            baseURI: address,
            querySelectorAll: () => [secret],
            querySelector: () => null,
          },
          HTMLInputElement: Input,
          HTMLFormElement: Form,
        });
        expect(secret.value).toBe("");
        return { result: { value: result } };
      },
    ),
    detach: vi.fn(async () => {}),
  };
  const page = {
    viewport: () => ({ width: 800, height: 600 }),
    target: () => ({
      createCDPSession: async () => ({
        send: async () => ({ targetInfo: { targetId: "original-tab" } }),
        detach: async () => {},
      }),
    }),
    url: () => address,
    setUrl: (next: string) => {
      address = next;
    },
    goto: vi.fn(async () => {}),
    setViewport: vi.fn(async () => {}),
    title: () => echoed || "Vendor login",
    frames: () => [],
    mainFrame: () => null,
    evaluate: vi.fn(async (fn: (...args: unknown[]) => unknown, ...args: unknown[]) => {
      if (fn === (selectorEffectInPage as unknown)) return { submitsForm: false, credential: false };
      const source = fn.toString();
      if (source.includes("browserPageMetadataInPage")) {
        const request = args[0] as { mode?: string; selector?: string } | undefined;
        if (request?.mode === "inspect") {
          const passwordField = request.selector === "main>input:nth-of-type(1)";
          return passwordField
            ? {
                visible: true,
                label: capturedLabel,
                displayLabel: capturedLabel,
                tag: "input",
                role: "textbox",
                sensitive: true,
                credential: true,
                submitLike: false,
                submits: false,
                focused: true,
                disabled: false,
                labelTooLong: false,
              }
            : {
                visible: true,
                label: "Continue",
                displayLabel: "Continue",
                tag: "button",
                role: "button",
                sensitive: false,
                credential: false,
                submitLike: false,
                submits: false,
                focused: true,
                disabled: false,
                labelTooLong: false,
              };
        }
        if (request?.mode === "snapshot") {
          return {
            title: echoed || "Vendor login",
            text: echoed || "Vendor sign in",
            person: { title: "Vendor login", text: "Vendor sign in", challenge: false, signIn: true },
            elements: [
              {
                ref: "e1",
                role: "button",
                label: "Continue",
                exactLabel: "Continue",
                labelTooLong: false,
                tag: "button",
                disabled: false,
                sensitive: false,
                submitLike: false,
                selector: "main>button:nth-of-type(1)",
              },
              {
                ref: "e2",
                role: "textbox",
                label: capturedLabel,
                exactLabel: capturedLabel,
                labelTooLong: false,
                tag: "input",
                disabled: false,
                sensitive: true,
                submitLike: false,
                selector: "main>input:nth-of-type(1)",
              },
            ],
          };
        }
      }
      if (source.includes("reject all") || source.includes("elementFromPoint"))
        return source.includes("reject all") ? false : null;
      if (source.includes("activeElement")) return { sensitive: true, label: "Password" };
      if (source.includes("getClientRects"))
        return asksForCode && String(args[0]).includes("one-time-code");
      return echoed;
    }),
    cookies: vi.fn(async () => cookies),
    setCookie: vi.fn(async (...items: Array<Record<string, unknown>>) => {
      cookies.push(...items);
    }),
    waitForNetworkIdle: vi.fn(async () => {}),
    screenshot: vi.fn(async () => "ZmFrZS1wbmc="),
    createCDPSession: vi.fn(async () => cdp),
    setBypassServiceWorker: vi.fn(async () => {}),
    setRequestInterception: vi.fn(async () => {}),
    on: vi.fn(),
    off: vi.fn(),
    waitForNavigation: async () => ({ ok: () => true }),
    // `click` and `type` record what reached an element, whichever way the session found it.
    click: vi.fn(async (_selector: string) => {}),
    type: vi.fn(async (_selector: string, _text: string) => {}),
    emulateFocusedPage: async () => {},
    $: async (selector: string) => ({
      click: () => page.click(selector),
      focus: async () => {
        focused = selector;
      },
      dispose: async () => {},
    }),
    mouse: { click: vi.fn(), move: vi.fn(), wheel: vi.fn() },
    keyboard: {
      press: vi.fn(),
      sendCharacter: vi.fn(),
      type: (text: string) => page.type(focused, text),
    },
  };
  const asTarget = (tab: typeof page) => ({
    ...tab.target(),
    type: () => "page",
    page: vi.fn(async () => tab),
  });
  const original = asTarget(page);
  const browser = {
    pages: vi.fn(async () => [page]),
    targets: vi.fn(() => [original]),
    // Like the library: it looks at the list, and again when the list changes, until its time ends.
    waitForTarget: async (matches: (target: typeof original) => Promise<boolean>) => {
      for (let look = 0; look < 2; look += 1)
        for (const target of browser.targets()) if (await matches(target)) return target;
      throw new Error("Timed out after waiting 3000ms");
    },
    disconnect: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  };
  acquire.mockImplementation(async () => ({ sessionId: "remote-browser-only" }));
  connect.mockResolvedValue(browser);
  return {
    browser,
    page,
    cdp,
    submit,
    askForCode: () => {
      asksForCode = true;
    },
    original,
    asTarget,
    cookies,
    secretFills,
    secretWrites,
    fillEvents,
    setCapturedLabel: (value: string) => {
      capturedLabel = value;
    },
    setFillInputState: (value: string, selectionThrows: boolean) => {
      fillInitialValue = value;
      fillSelectionThrows = selectionThrows;
    },
    setSecretFillFailure: (error: Error) => {
      secretFillError = error;
    },
    setSecretValidationHook: (hook: (() => void) | null) => {
      secretValidationHook = hook;
    },
    setFillEventHook: (
      hook: ((input: { value: string }, event: { type: string }) => void) | null,
    ) => {
      fillEventHook = hook;
    },
  };
}

function inspectLabelMetadata(label: string, type = "text") {
  class MockInput {
    tagName = "INPUT";
    placeholder = label;
    innerText = "";
    name = "";
    autocomplete = "";
    disabled = false;
    constructor(public type: string) {}
    getAttribute() {
      return null;
    }
    getBoundingClientRect() {
      return { width: 10, height: 10 };
    }
  }
  const input = new MockInput(type);
  return runInNewContext(`(${browserPageMetadataInPage.toString()})(request)`, {
    request: { mode: "inspect", selector: "input" },
    document: { querySelector: () => input },
    getComputedStyle: () => ({ visibility: "visible", display: "block" }),
  }) as { label: string; displayLabel: string; sensitive: boolean; labelTooLong: boolean };
}

describe("browser ref metadata", () => {
  it("uses one canonical long label for sensitivity classification and exact freshness", () => {
    const label = `${"x".repeat(170)} password`;
    const metadata = inspectLabelMetadata(label, "text");
    expect(metadata.sensitive).toBe(true);
    expect(metadata.label).toBe(label);
    expect(metadata.displayLabel).not.toContain("password");
  });

  it("truncates display labels on Unicode code points without splitting surrogate pairs", () => {
    const emoji = "😀";
    const metadata = inspectLabelMetadata(`${"x".repeat(159)}${emoji}suffix`);
    expect(Array.from(metadata.displayLabel)).toHaveLength(160);
    expect(metadata.displayLabel.endsWith(emoji)).toBe(true);
    expect(metadata.displayLabel).not.toContain("�");
    expect(metadata.label.endsWith("suffix")).toBe(true);
  });

  it("fails overlong exact labels closed while keeping sensitivity classification consistent", () => {
    const metadata = inspectLabelMetadata(`${"x".repeat(1100)} password`);
    expect(metadata.labelTooLong).toBe(true);
    expect(metadata.label).toBe("");
    expect(metadata.sensitive).toBe(true);
  });
});

describe("dashboard browser access", () => {
  it("uses the reconnected page viewport for frame metadata and input bounds", async () => {
    const f = fixture();
    const { page } = rendering();
    await f.command({ kind: "open", runId: owner, url: site });
    expect(await f.command({ kind: "frame", actor: owner })).toMatchObject(page.viewport());
    await f.command({
      kind: "control",
      actor: owner,
      runId: owner,
      control: { action: "takeover" },
    });
    const click = (x: number) =>
      f.command({
        kind: "control",
        actor: owner,
        runId: owner,
        control: { action: "input", input: { kind: "click", x, y: 599 } },
      });
    await click(799);
    await expect(click(800)).rejects.toThrow(/outside the browser viewport/);
    expect(page.mouse.click).toHaveBeenCalledExactlyOnceWith(799, 599);
  });

  it("pins the original tab across reconnects and refuses a replacement when it closes", async () => {
    const f = fixture();
    const { page, browser, original, asTarget } = rendering();
    await f.command({ kind: "open", runId: owner, url: site });
    const replacement = {
      ...page,
      title: () => "Not the original tab",
      target: () => ({
        createCDPSession: async () => ({
          send: async () => ({ targetInfo: { targetId: "different-tab" } }),
          detach: async () => {},
        }),
      }),
    };
    const different = asTarget(replacement);
    browser.pages.mockResolvedValue([replacement, page]);
    browser.targets.mockReturnValue([different, original]);
    expect(await f.command({ kind: "read" })).toMatchObject({ title: "Vendor login" });
    expect(different.page).not.toHaveBeenCalled();
    browser.pages.mockResolvedValue([replacement]);
    browser.targets.mockReturnValue([different]);
    expect(await f.command({ kind: "frame", actor: owner })).toEqual({ state: "closed" });
    expect(page.screenshot).not.toHaveBeenCalled();
  });
  it("requires human auth, scopes frame reads to the owner, and verifies a named thread before accessing its DO", async () => {
    const f = fixture();
    rendering();
    await f.command({ kind: "open", runId: owner, url: site });
    const path = "/api/sessions/browser";
    expect((await handleBrowserSession(request(path, { actor: "" }), f.env)).status).toBe(401);
    expect(
      (await handleBrowserSession(request(path, { authorization: "Bearer example" }), f.env))
        .status,
    ).toBe(401);
    const host = await handleBrowserSession(request(path), f.env);
    expect(host.headers.get("cache-control")).toBe("no-store");
    expect(await host.json()).toMatchObject({
      state: "live",
      image: "ZmFrZS1wbmc=",
      url: `${site}/`,
    });
    expect(
      await (await handleBrowserSession(request(path, { actor: outsider }), f.env)).json(),
    ).toEqual({ state: "none" });
    const sessionId = "11111111-1111-4111-8111-111111111111";
    const registry = vi.fn(async () =>
      Response.json({
        session: {
          id: sessionId,
          userId: owner,
          agentName: buildSessionAgentName(owner, sessionId),
          name: "Browser thread",
          createdAt: 1,
          updatedAt: 1,
        },
      }),
    );
    f.env.WorkOrchestrator = {
      idFromName: (id: string) => id,
      get: () => ({ fetch: registry, __unsafe_ensureInitialized: async () => {} }),
    } as never;
    expect(
      (
        await handleBrowserSession(
          request(`${path}?session=${sessionId}`, { actor: outsider }),
          f.env,
        )
      ).status,
    ).toBe(404);
    expect(registry).toHaveBeenCalledOnce();
    expect(
      (
        await handleBrowserSession(
          request(path, { method: "POST", origin: site, body: { action: "stop" } }),
          f.env,
        )
      ).status,
    ).toBe(403);
  });

  it("reconnects across requests, pauses every agent action, and records only take-over and hand-back", async () => {
    const f = fixture();
    const { browser, page } = rendering();
    await f.command({ kind: "open", runId: owner, url: site });
    expect(acquire.mock.calls[0]?.[1]).toMatchObject({
      guardrails: { allowedDomains: expect.arrayContaining(["example.test", "*.example.test"]) },
    });
    expect(
      await f.command({
        kind: "control",
        actor: owner,
        runId: owner,
        control: { action: "takeover" },
      }),
    ).toEqual({ state: "paused", controlling: true });
    await expect(f.command({ kind: "open", runId: owner, url: site })).rejects.toThrow(
      /paused: a person/,
    );
    await expect(f.command({ kind: "read" })).rejects.toThrow(/paused: a person/);
    await expect(f.command({ kind: "close" })).rejects.toThrow(/paused: a person/);
    await expect(
      f.command({
        kind: "control",
        actor: outsider,
        runId: owner,
        control: { action: "input", input: { kind: "click", x: 123, y: 456 } },
      }),
    ).rejects.toThrow(/paused: a person/);
    await f.command({
      kind: "control",
      actor: owner,
      runId: owner,
      control: { action: "input", input: { kind: "click", x: 123, y: 456 } },
    });
    expect(page.mouse.click).toHaveBeenCalledWith(123, 456);
    await f.command({
      kind: "control",
      actor: owner,
      runId: owner,
      control: { action: "handback" },
    });
    expect(await f.command({ kind: "read" })).toMatchObject({ url: `${site}/` });
    expect(connect.mock.calls.every(([, id]) => id === "remote-browser-only")).toBe(true);
    expect(browser.disconnect).toHaveBeenCalled();
    const rows = f.db
      .prepare("SELECT tool FROM audit_log ORDER BY rowid")
      .all()
      .map((row) => row.tool);
    expect(rows).toEqual(["browser_takeover", "browser_handback"]);
    await f.command({ kind: "end" });
    expect(await f.command({ kind: "frame", actor: owner })).toEqual({ state: "closed" });
    expect(browser.close).toHaveBeenCalledOnce();
  });

  it("keeps the panel in control on a page that did not load, and never shows a private address", async () => {
    const f = fixture();
    const { page } = rendering();
    const frame = () => f.command<Record<string, unknown>>({ kind: "frame", actor: owner });
    const control = (action: "takeover" | "handback") =>
      f.command({ kind: "control", actor: owner, runId: owner, control: { action } });
    await f.command({ kind: "open", runId: owner, url: site });
    await control("takeover");
    page.setUrl("chrome-error://chromewebdata/");
    expect(await frame()).toEqual({
      state: "paused", controlling: true, url: "", image: "ZmFrZS1wbmc=", width: 800, height: 600,
    });
    page.screenshot.mockClear();
    page.setUrl("http://10.0.0.5/admin");
    expect(await frame()).toEqual({ state: "paused", controlling: true, url: "", width: 800, height: 600 });
    expect(page.screenshot).not.toHaveBeenCalled();
    expect(await control("handback")).toEqual({ state: "live" });
  });

  it("keeps the browser open when the tab is not in the list while its page changes", async () => {
    const f = fixture();
    const { browser } = rendering();
    await f.command({ kind: "open", runId: owner, url: site });
    browser.targets.mockReturnValueOnce([]);
    expect(await f.command({ kind: "frame", actor: owner })).toMatchObject({ state: "live", image: "ZmFrZS1wbmc=" });
    expect(browser.close).not.toHaveBeenCalled();
  });

  it("stops at once while a command is stuck, and the stuck command does not bring the browser back", async () => {
    const f = fixture();
    const { page, browser } = rendering();
    await f.command({ kind: "open", runId: owner, url: site });
    let fail!: (error: Error) => void;
    const reached = new Promise<void>((started) => {
      page.click.mockImplementationOnce(() => {
        started();
        return new Promise((_resolve, reject) => { fail = reject; });
      });
    });
    const stuck = f.command({ kind: "click", selector: "button" });
    await reached;
    connect.mockRejectedValue(new Error("The session is in use"));
    expect(
      await f.command({ kind: "control", actor: owner, runId: owner, control: { action: "stop" } }),
    ).toMatchObject({ state: "closed" });
    expect(browser.close).toHaveBeenCalledOnce();
    fail(new Error("Target closed"));
    await expect(stuck).rejects.toThrow();
    expect(await f.command({ kind: "frame", actor: owner })).toEqual({ state: "closed" });
  });

  it("does not save a session again when its command ends after Stop", async () => {
    const f = fixture();
    const { page } = rendering();
    await f.command({ kind: "open", runId: owner, url: site });
    let finish!: () => void;
    const reached = new Promise<void>((started) => {
      page.click.mockImplementationOnce(() => {
        started();
        return new Promise<void>((resolve) => { finish = resolve; });
      });
    });
    const late = f.command({ kind: "click", selector: "button" });
    await reached;
    await f.command({ kind: "control", actor: owner, runId: owner, control: { action: "stop" } });
    finish();
    await expect(late).rejects.toThrow(/was stopped/);
    expect(f.table.has("session")).toBe(false);
  });

  it("says so when a page does not answer", async () => {
    const f = fixture();
    const { original } = rendering();
    await f.command({ kind: "open", runId: owner, url: site });
    vi.useFakeTimers();
    try {
      original.page.mockReturnValue(new Promise(() => {}));
      const read = expect(f.command({ kind: "read" })).rejects.toThrow(/does not answer/);
      await vi.advanceTimersByTimeAsync(10_000);
      await read;
    } finally {
      vi.useRealTimers();
    }
  });

  it("expires idle browsers even if a dashboard keeps polling", async () => {
    const f = fixture();
    const { browser } = rendering();
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    await f.command({ kind: "open", runId: owner, url: site });
    clock.mockReturnValue(1_100_000);
    await f.command({ kind: "frame", actor: owner });
    clock.mockReturnValue(1_181_000);
    await new BrowserSession({ storage: f.storage } as never, f.env).alarm();
    expect(await f.command({ kind: "frame", actor: owner })).toEqual({ state: "closed" });
    expect(browser.close).toHaveBeenCalledOnce();
  });
});

describe("saved browser logins", () => {
  it.each([false, true])(
    "executes only after an affirmative SDK approval response (approved=%s)",
    async (approved) => {
      const f = fixture();
      const { submit } = rendering();
      const loginId = await createLogin(f.env);
      await f.command({ kind: "open", runId: owner, url: site });
      const tools = createChatAgentMediaTools(f.env, {
        runId: owner,
        userId: owner,
        canUseBrowserLogins: async () => true,
      });
      const usage = {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      };
      const model = new MockLanguageModelV4({
        doGenerate: [
          {
            usage,
            warnings: [],
            finishReason: { unified: "tool-calls", raw: undefined },
            content: [
              {
                type: "tool-call",
                toolName: "browser_sign_in",
                toolCallId: "sdk-login",
                input: JSON.stringify({ loginId }),
              },
            ],
          },
          {
            usage,
            warnings: [],
            finishReason: { unified: "stop", raw: undefined },
            content: [{ type: "text", text: "Done" }],
          },
        ],
      });
      const messages: ModelMessage[] = [
        { role: "user", content: "Use the synthetic saved login." },
      ];
      const pending = await generateText({ model, tools, messages });
      const approval = pending.content.find((part) => part.type === "tool-approval-request");
      if (!approval || approval.isAutomatic) throw new Error("Expected a manual approval.");
      expect(submit).not.toHaveBeenCalled();
      messages.push(...pending.responseMessages, {
        role: "tool",
        content: [{ type: "tool-approval-response", approvalId: approval.approvalId, approved }],
      });
      const result = await generateText({ model, tools, messages });
      expect(submit).toHaveBeenCalledTimes(approved ? 1 : 0);
      const visible = JSON.stringify([messages, result.responseMessages, model.doGenerateCalls]);
      expect(visible.includes(password) || visible.includes(fakeSeed)).toBe(false);
      if (approved) expect(visible).toContain("Vendor console");
    },
  );
  it.each([
    ["DELETE", "frame"],
    ["PATCH", "frame"],
    ["DELETE", "input"],
    ["PATCH", "input"],
    ["invalid URL", "frame"],
  ] as const)("invalidates the live signed-in tab on %s before %s", async (reason, check) => {
    const f = fixture();
    const { page, browser } = rendering();
    const loginId = await createLogin(f.env);
    const args = { loginId, actor: owner, toolCallId: "revocable" };
    await f.command({ kind: "open", runId: owner, url: site });
    await f.command({ kind: "prepare-sign-in", ...args });
    expect(await f.command({ kind: "sign-in", ...args })).toMatchObject({ signedIn: true });
    if (check === "input")
      await f.command({
        kind: "control",
        actor: owner,
        runId: owner,
        control: { action: "takeover" },
      });
    if (reason === "invalid URL") page.setUrl("about:blank");
    else {
      const update = await handleBrowserLogins(
        request(`/api/browser-logins/${loginId}`, {
          method: reason,
          ...(reason === "PATCH" ? { body: { label: "Rotated" } } : {}),
        }),
        f.env,
      );
      expect(update.ok).toBe(true);
    }
    if (check === "input") {
      await expect(
        f.command({
          kind: "control",
          actor: owner,
          runId: owner,
          control: {
            action: "input",
            input: { kind: "click", x: 10, y: 10 },
          },
        }),
      ).rejects.toThrow(/was closed/);
    } else {
      expect(await f.command({ kind: "frame", actor: owner })).toEqual({ state: "closed" });
    }
    expect(browser.close).toHaveBeenCalledOnce();
    expect(page.screenshot).not.toHaveBeenCalled();
    expect(page.mouse.click).not.toHaveBeenCalled();
  });
  it("scopes CRUD, keeps fields write-only, and enforces a canonical origin", async () => {
    const { env, db } = fixture();
    const id = await createLogin(env);
    const path = `/api/browser-logins/${id}`;
    const stored = db.prepare("SELECT * FROM browser_logins").get()!;
    expect(String(stored.password_ciphertext)).toMatch(/^v2\.legacy\.browser-login\./);
    expect(stored.totp_ciphertext).not.toEqual(stored.password_ciphertext);
    const results = [
      await handleBrowserLogins(request(path), env),
      await handleBrowserLogins(request("/api/browser-logins"), env),
      await handleBrowserLogins(
        request(path, { method: "PATCH", body: { label: "Updated login" } }),
        env,
      ),
    ];
    for (const result of results) {
      const output = await result.text();
      expect(
        output.includes(password) || output.includes(fakeSeed) || output.includes("ciphertext"),
      ).toBe(false);
    }
    expect((await handleBrowserLogins(request(path, { actor: outsider }), env)).status).toBe(404);
    expect(
      (
        await handleBrowserLogins(
          request(path, { method: "PATCH", body: { origin: "https://login.example.test" } }),
          env,
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await handleBrowserLogins(
          request(path, { method: "PATCH", body: { origin: "https://*.example.test" } }),
          env,
        )
      ).status,
    ).toBe(400);
    expect((await handleBrowserLogins(request(path, { method: "DELETE" }), env)).status).toBe(200);
    expect((await handleBrowserLogins(request(path), env)).status).toBe(404);
  });

  it("allows workspace owners and admins but not members or outsiders to manage logins", async () => {
    const f = fixture();
    const { env, db } = f;
    const { workspaceId } = await createTeamWorkspace({ AGENT_AUDIT: env.AGENT_AUDIT! }, owner, {
      name: "Credential fixture",
    });
    const workspace = `/api/browser-logins?workspaceId=${workspaceId}`;
    const include = db.prepare(`INSERT INTO team_workspace_memberships
      (tenant_id, workspace_id, user_id, role, status, version, joined_at)
      SELECT tenant_id, workspace_id, ?, ?, 'active', 1, 1 FROM team_workspace_memberships WHERE workspace_id = ? AND user_id = ?`);
    include.run("member@example.test", "member", workspaceId, owner);
    include.run("admin@example.test", "admin", workspaceId, owner);
    const body = { label: "Team console", origin: site, username: owner, password };
    const created = await handleBrowserLogins(request(workspace, { method: "POST", body }), env);
    expect(created.status).toBe(201);
    const { login } = (await created.json()) as { login: { id: string } };
    expect(
      (await handleBrowserLogins(request(workspace, { actor: "admin@example.test" }), env)).status,
    ).toBe(200);
    expect(
      (
        await handleBrowserLogins(
          request(workspace, { actor: "member@example.test", method: "POST", body }),
          env,
        )
      ).status,
    ).toBe(403);
    expect((await handleBrowserLogins(request(workspace, { actor: outsider }), env)).status).toBe(
      404,
    );
    expect(await (await handleBrowserLogins(request("/api/browser-logins"), env)).json()).toEqual({
      logins: [],
    });
    const { submit } = rendering();
    await f.command({ kind: "open", runId: owner, url: site });
    await expect(
      f.command({
        kind: "prepare-sign-in",
        actor: "member@example.test",
        loginId: login.id,
        toolCallId: "member",
      }),
    ).rejects.toThrow(/unavailable in this scope/);
    await f.command({
      kind: "prepare-sign-in",
      actor: "admin@example.test",
      loginId: login.id,
      toolCallId: "admin",
    });
    db.prepare(
      "UPDATE team_workspace_memberships SET role = 'member' WHERE workspace_id = ? AND user_id = ?",
    ).run(workspaceId, "admin@example.test");
    await expect(
      f.command({
        kind: "sign-in",
        actor: "admin@example.test",
        loginId: login.id,
        toolCallId: "admin",
      }),
    ).rejects.toThrow(/unavailable in this scope/);
    expect(submit).not.toHaveBeenCalled();
  });

  it("invalidates an approval when the saved login is changed", async () => {
    const f = fixture();
    const loginId = await createLogin(f.env);
    const { submit } = rendering();
    const opts = { loginId, actor: owner, toolCallId: "rev-bound-approval" };
    await f.command({ kind: "open", runId: owner, url: site });
    await f.command({ kind: "prepare-sign-in", ...opts });
    expect(
      (
        await handleBrowserLogins(
          request(`/api/browser-logins/${loginId}`, {
            method: "PATCH",
            body: { username: "another operator" },
          }),
          f.env,
        )
      ).ok,
    ).toBe(true);
    await expect(f.command({ kind: "sign-in", ...opts })).rejects.toThrow(/changed after approval/);
    expect(submit).not.toHaveBeenCalled();
  });

  it("requires the SDK approval path and checks the page origin before and after approval", async () => {
    const f = fixture();
    const loginId = await createLogin(f.env);
    const { page } = rendering();
    const tools = createChatAgentMediaTools(f.env, {
      runId: owner,
      userId: owner,
      canUseBrowserLogins: async () => true,
    });
    const signIn = tools.browser_sign_in!;
    const options = { toolCallId: "tool-request", messages: [], context: undefined };
    const approval = signIn.needsApproval as (
      input: { loginId: string },
      options: unknown,
    ) => Promise<boolean>;
    await f.command({ kind: "open", runId: owner, url: site });
    await expect(signIn.execute?.({ loginId }, options)).rejects.toThrow(/fresh human approval/);
    page.setUrl("https://accounts.example.test:444");
    await expect(approval({ loginId }, options)).rejects.toThrow(/does not match/);
    page.setUrl(site);
    expect(await approval({ loginId }, options)).toBe(true);
    page.setUrl("https://sub.accounts.example.test");
    await expect(signIn.execute?.({ loginId }, options)).rejects.toThrow(/does not match/);
    expect(page.createCDPSession).not.toHaveBeenCalled();
  });

  it("fills the fake isolated form, redacts credentials from outputs, and won't replay approval", async () => {
    const f = fixture();
    const loginId = await createLogin(f.env);
    const { submit, page } = rendering();
    const clock = vi.spyOn(Date, "now").mockReturnValue(59_000);
    const opts = { loginId, actor: owner, toolCallId: "approval-1" };
    expect(await browserLoginCode(fakeSeed, clock())).toBe("287082");
    await f.command({ kind: "open", runId: owner, url: site });
    await f.command({ kind: "prepare-sign-in", ...opts });
    const result = await f.command({ kind: "sign-in", ...opts });
    expect(result).toEqual({ signedIn: true, url: site, loginLabel: "Vendor console" });
    expect(submit.mock.calls[0]?.[0]?.[0]).toBe("operator");
    expect(submit.mock.calls[0]?.[0]?.[1] === password).toBe(true);
    expect(submit.mock.calls[0]?.[0]?.[2]).toBe("287082");
    const sameOrigin = {
      isInterceptResolutionHandled: () => false,
      url: () => `${site}/session`,
      continue: vi.fn(async () => {}),
      abort: vi.fn(async () => {}),
    };
    const otherOrigin = { ...sameOrigin, url: () => "https://accounts.example.test:444/session" };
    const handle = page.on.mock.calls.find(([event]) => event === "request")?.[1];
    handle(sameOrigin);
    handle(otherOrigin);
    expect(sameOrigin.continue).toHaveBeenCalledOnce();
    expect(otherOrigin.abort).toHaveBeenCalledOnce();
    const read = await f.command({ kind: "read" });
    expect(read).toMatchObject({ text: "Fake echo: [redacted] [redacted] [redacted] [redacted]" });
    const retained = JSON.stringify([
      result,
      read,
      [...f.table.values()],
      f.db.prepare("SELECT * FROM audit_log").all(),
    ]);
    expect(
      retained.includes(password) ||
        retained.includes(fakeSeed) ||
        retained.includes("287082") ||
        retained.includes(btoa(password)),
    ).toBe(false);
    await expect(f.command({ kind: "screenshot", runId: owner })).rejects.toThrow(
      /disabled after saved sign-in/,
    );
    expect(page.screenshot).not.toHaveBeenCalled();
    await expect(f.command({ kind: "sign-in", ...opts })).rejects.toThrow(/fresh human approval/);
    await f.command({ kind: "open", runId: owner, url: site });
    await expect(f.command({ kind: "prepare-sign-in", ...opts })).rejects.toThrow(
      /no longer applies/,
    );
  });

  it("keeps the browser open for a person when the site asks for a code", async () => {
    const f = fixture();
    const loginId = await createLogin(f.env);
    const { askForCode } = rendering();
    askForCode();
    const opts = { loginId, actor: owner, toolCallId: "approval-code" };
    await f.command({ kind: "open", runId: owner, url: site });
    await f.command({ kind: "prepare-sign-in", ...opts });
    expect(await f.command({ kind: "sign-in", ...opts })).toEqual({
      signedIn: false,
      needsCode: true,
      url: site,
      loginLabel: "Vendor console",
    });
    expect(
      await f.command({ kind: "control", runId: owner, actor: owner, control: { action: "takeover" } }),
    ).toMatchObject({ state: "paused", controlling: true });
  });

  it("doesn't forward a Browser Rendering error containing a synthetic password, and refuses MCP self-approval", async () => {
    const f = fixture();
    const loginId = await createLogin(f.env);
    const { cdp } = rendering();
    const opts = { loginId, actor: owner, toolCallId: "approval-2" };
    await f.command({ kind: "open", runId: owner, url: site });
    await f.command({ kind: "prepare-sign-in", ...opts });
    cdp.send.mockRejectedValue(new Error(password));
    const result = await f.command({ kind: "sign-in", ...opts });
    expect(result).toEqual({ signedIn: false, url: site, loginLabel: "Vendor console" });
    expect(JSON.stringify(result).includes(password)).toBe(false);
    expect(await f.command({ kind: "frame", actor: owner })).toEqual({ state: "closed" });
    const handlers = new Map();
    registerAgentMediaMcpTools(
      {
        registerTool: (name: string, _scope: string, handler: unknown) =>
          handlers.set(name, handler),
      } as never,
      f.env,
    );
    const denied = await handlers.get("browser_sign_in")({ loginId, approved: true });
    expect(denied).toMatchObject({
      isError: true,
      structuredContent: { status: "approval_required" },
    });
  });
});

describe("browser profiles, snapshots, steps, and teach recording", () => {
  it("returns a snapshot on open, refuses stale refs, and runs bounded declarative steps", async () => {
    const f = fixture();
    const { page } = rendering();
    const opened = await f.command<{
      snapshot: {
        revision: number;
        elements: Array<{ ref: string; label: string }>;
        cookieBannerRejected: boolean;
        botCheck: { suspected: boolean };
      };
    }>({ kind: "open", runId: owner, url: site });
    expect(opened.snapshot.revision).toBe(1);
    expect(opened.snapshot.elements).toEqual([
      expect.objectContaining({ ref: "r1.e1", label: "Continue" }),
      expect.objectContaining({ ref: "r1.e2", label: "Password" }),
    ]);
    await expect(
      f.command({ kind: "steps", steps: [{ kind: "type", ref: "r1.e2", text: password }] }),
    ).rejects.toThrow(/Credential fields/);
    expect(opened.snapshot.cookieBannerRejected).toBe(false);
    expect(opened.snapshot.botCheck.suspected).toBe(false);
    await expect(
      f.command({ kind: "steps", steps: [{ kind: "click", ref: "r999.e1" }] }),
    ).rejects.toThrow(/stale/);
    const result = await f.command<{
      results: Array<Record<string, unknown>>;
      snapshot: { revision: number };
    }>({
      kind: "steps",
      steps: [
        { kind: "click", ref: "r1.e1" },
        { kind: "type", ref: "r1.e1", text: "ordinary input" },
        { kind: "key", key: "Enter" },
        { kind: "wait", ms: 100 },
      ],
    });
    expect(result.results).toHaveLength(4);
    expect(result.snapshot.revision).toBe(2);
    expect(page.click).toHaveBeenCalledWith("main>button:nth-of-type(1)");
    expect(page.type).toHaveBeenCalledWith("main>button:nth-of-type(1)", "ordinary input");
    await expect(
      f.command({ kind: "steps", steps: [{ kind: "click", ref: "r1.e1" }] }),
    ).rejects.toThrow(/stale/);
  });

  it("encrypts employee profile cookies and restores them only for the same employee", async () => {
    const f = fixture();
    const profile = { orgId: "self-hosted", employeeId: "employee-1" };
    const first = rendering();
    await f.command({ kind: "open", runId: owner, url: site, profile });
    first.cookies.push({
      name: "session",
      value: "cookie-secret-value",
      domain: "accounts.example.test",
      path: "/",
      expires: 4102444800,
      httpOnly: true,
      secure: true,
    });
    await f.command({ kind: "click", selector: "main>button:nth-of-type(1)" });
    expect(JSON.stringify([...f.table.values()])).not.toContain("cookie-secret-value");
    await f.command({ kind: "close" });
    const row = f.db
      .prepare("SELECT state_ciphertext FROM browser_profile_states WHERE employee_id = ?")
      .get("employee-1") as { state_ciphertext: string };
    expect(row.state_ciphertext).toMatch(/^v2\./);
    expect(row.state_ciphertext).not.toContain("cookie-secret-value");
    expect(JSON.stringify(row)).not.toContain(encodeURIComponent("cookie-secret-value"));
    expect(JSON.stringify([...f.table.values()])).not.toContain("cookie-secret-value");

    acquire.mockClear();
    const second = rendering();
    await f.command({ kind: "open", runId: `${owner}-next`, url: site, profile });
    expect(second.page.setCookie).toHaveBeenCalledWith(
      expect.objectContaining({ name: "session", value: "cookie-secret-value" }),
    );

    const other = rendering();
    other.page.setCookie.mockClear();
    await f.command({
      kind: "open",
      runId: `${owner}-other`,
      url: site,
      profile: { ...profile, employeeId: "employee-2" },
    });
    expect(other.page.setCookie).not.toHaveBeenCalled();
  });

  it("does not persist or restore employee profile cookies for plain HTTP origins", async () => {
    const f = fixture();
    const profile = { orgId: "self-hosted", employeeId: "employee-http" };
    const first = rendering("http://legacy.example");
    await f.command({ kind: "open", runId: owner, url: "http://legacy.example", profile });
    expect(first.page.setCookie).not.toHaveBeenCalled();
    first.cookies.push({ name: "session", value: "plaintext-http-cookie", path: "/" });
    await f.command({ kind: "click", selector: "main>button:nth-of-type(1)" });
    const rows = f.db
      .prepare("SELECT origin FROM browser_profile_states WHERE employee_id = ?")
      .all("employee-http") as Array<{ origin: string }>;
    expect(rows).toEqual([]);
    expect(JSON.stringify([...f.table.values()])).not.toContain("plaintext-http-cookie");
  });

  it("captures and uses ordinary snapshot refs without a vault key", async () => {
    const f = fixture();
    delete (f.env as { MODEL_CREDENTIAL_KEY?: string }).MODEL_CREDENTIAL_KEY;
    delete (f.env as { VAULT_WRITE_V2?: string }).VAULT_WRITE_V2;
    rendering();
    await f.command({ kind: "open", runId: owner, url: site });
    await expect(
      f.command({ kind: "steps", steps: [{ kind: "click", ref: "r1.e1" }] }),
    ).resolves.toMatchObject({ results: [{ ok: true }] });
    const stored = f.table.get("session") as
      | { refs?: { targets: Record<string, Record<string, unknown>> } }
      | undefined;
    expect(stored?.refs?.targets["r2.e2"]).toBeTruthy();
    expect(stored?.refs?.targets["r2.e2"]).not.toHaveProperty("labelCiphertext");
    expect(stored?.refs?.targets["r2.e2"]).not.toHaveProperty("exactLabel");
  });

  it("fails closed after a Durable Object restart until a fresh snapshot", async () => {
    const f = fixture();
    rendering();
    await f.command({ kind: "open", runId: owner, url: site });
    f.restartBrowserSession();
    await expect(
      f.command({ kind: "steps", steps: [{ kind: "click", ref: "r1.e1" }] }),
    ).rejects.toThrow(/changed after the snapshot|stale/);
    await f.command({ kind: "snapshot" });
    await expect(
      f.command({ kind: "steps", steps: [{ kind: "click", ref: "r2.e1" }] }),
    ).resolves.toMatchObject({ results: [{ ok: true }] });
  });

  it("records only human takeover input, masks sensitive text, and drafts a disabled skill", async () => {
    const f = fixture();
    rendering();
    await f.command({ kind: "open", runId: owner, url: site });
    await f.command({
      kind: "control",
      actor: owner,
      runId: owner,
      control: { action: "takeover" },
    });
    await expect(
      f.command({
        kind: "control",
        actor: owner,
        runId: owner,
        control: { action: "record-start" },
      }),
    ).resolves.toMatchObject({ recording: true });
    await f.command({
      kind: "control",
      actor: owner,
      runId: owner,
      control: { action: "input", input: { kind: "click", x: 10, y: 10 } },
    });
    await f.command({
      kind: "control",
      actor: owner,
      runId: owner,
      control: { action: "input", input: { kind: "text", text: password } },
    });
    const stopped = await f.command<{ steps: number; skillId: string; instructions: string }>({
      kind: "control",
      actor: owner,
      runId: owner,
      control: { action: "record-stop" },
    });
    expect(stopped.steps).toBe(2);
    expect(stopped.instructions).toContain("operator-provided secret");
    expect(stopped.instructions).not.toContain(password);
    const skill = f.db
      .prepare("SELECT enabled, instructions FROM org_extension_skills WHERE id = ?")
      .get(stopped.skillId) as { enabled: number; instructions: string };
    expect(skill.enabled).toBe(0);
    expect(skill.instructions).not.toContain(password);
    expect(JSON.stringify([...f.table.values()])).not.toContain(password);
  });
});

describe("masked browser secret requests", () => {
  it("seals a masked secret in the DO, fills one sensitive ref once, redacts it, and blocks automation afterwards", async () => {
    const f = fixture();
    const { secretFills, secretWrites, fillEvents, setFillEventHook } = rendering();
    const toolCallId = "secret_tool_call_1";
    const secret = `mask-${crypto.randomUUID()}`;
    let keyupSawCompleteValue = false;
    setFillEventHook((input, event) => {
      if (event.type === "keyup" && input.value === secret) keyupSawCompleteValue = true;
    });
    await f.command({ kind: "open", runId: owner, url: site });
    await f.command({ kind: "validate-secret-target", origin: site, ref: "r1.e2" });
    await browserCommand(f.env, JSON.stringify(["secret-request", toolCallId]), {
      kind: "secret-prepare",
      actor: owner,
      browserKey: browserKey,
      toolCallId,
      origin: site,
      label: "Vendor password",
      ref: "r1.e2",
      secretKind: "password",
    });
    const bad = await handleBrowserSecretRequests(
      request("/api/browser-secret-requests", {
        actor: outsider,
        method: "POST",
        body: { toolCallId, secret },
      }),
      f.env,
    );
    expect(bad.status).toBe(409);
    const submitted = await handleBrowserSecretRequests(
      request("/api/browser-secret-requests", { method: "POST", body: { toolCallId, secret } }),
      f.env,
    );
    expect(submitted.status).toBe(200);
    expect(await submitted.text()).not.toContain(secret);
    const result = await f.command<{ filled: boolean; snapshot: { elements: unknown[] } }>({
      kind: "fill-secret",
      actor: owner,
      browserKey,
      toolCallId,
    });
    expect(result.filled).toBe(true);
    expect(secretFills).toEqual([secret]);
    expect(secretWrites.at(-1)).toBe(secret);
    expect(keyupSawCompleteValue).toBe(true);
    for (const type of ["keydown", "keypress", "beforeinput", "input", "keyup", "change"]) {
      expect(fillEvents.some((event) => event.type === type)).toBe(true);
    }
    const retained = JSON.stringify([
      result,
      [...f.table.values()],
      f.db.prepare("SELECT * FROM audit_log").all(),
    ]);
    expect(
      retained.includes(secret) ||
        retained.includes(encodeURIComponent(secret)) ||
        retained.includes(btoa(secret)),
    ).toBe(false);
    const storedSession = [...f.table.values()].find(
      (value) => typeof value === "object" && value !== null && "secretFills" in value,
    ) as { secretFills?: Array<Record<string, unknown>> } | undefined;
    expect(Object.keys(storedSession?.secretFills?.[0] ?? {}).sort()).toEqual([
      "actor",
      "ciphertext",
      "origin",
      "toolCallId",
    ]);
    await expect(
      f.command({ kind: "fill-secret", actor: owner, browserKey, toolCallId }),
    ).rejects.toThrow(/Browser action failed|not supplied|expired/);
    await expect(
      f.command({ kind: "steps", steps: [{ kind: "click", ref: "r2.e1" }] }),
    ).rejects.toThrow(/disabled after credential use|stale/);
    await expect(f.command({ kind: "screenshot", runId: owner })).rejects.toThrow(
      /disabled after credential use/,
    );
  });

  it("reports fill success when verification clears an accepted one-time code", async () => {
    const f = fixture();
    const { secretFills, secretWrites, fillEvents, setFillEventHook } = rendering();
    const toolCallId = "secret_tool_call_otp";
    const secret = "928471";
    setFillEventHook((input, event) => {
      if (event.type === "input" && input.value === secret) input.value = "";
    });
    await f.command({ kind: "open", runId: owner, url: site });
    await browserCommand(f.env, JSON.stringify(["secret-request", toolCallId]), {
      kind: "secret-prepare",
      actor: owner,
      browserKey,
      toolCallId,
      origin: site,
      label: "One-time code",
      ref: "r1.e2",
      secretKind: "otp",
    });
    await handleBrowserSecretRequests(
      request("/api/browser-secret-requests", { method: "POST", body: { toolCallId, secret } }),
      f.env,
    );
    const result = await f.command<{ filled: boolean }>({
      kind: "fill-secret",
      actor: owner,
      browserKey,
      toolCallId,
    });
    expect(result.filled).toBe(true);
    expect(secretWrites).toContain(secret);
    expect(secretFills).toEqual([secret]);
    const firstPress = fillEvents.find((event) => event.type === "keypress");
    expect(firstPress).toMatchObject({ key: "9", keyCode: 57, charCode: 57, which: 57 });
    const firstUp = fillEvents.find((event) => event.type === "keyup");
    expect(firstUp).toMatchObject({ key: "9", keyCode: 57, charCode: 0, which: 57 });
  });

  it("replaces a pre-filled password even when selection writes throw", async () => {
    const f = fixture();
    const { secretFills, secretWrites, setFillInputState } = rendering();
    const toolCallId = "secret_tool_call_replace";
    const secret = `replace-${crypto.randomUUID()}`;
    setFillInputState("old-password", true);
    await f.command({ kind: "open", runId: owner, url: site });
    await browserCommand(f.env, JSON.stringify(["secret-request", toolCallId]), {
      kind: "secret-prepare",
      actor: owner,
      browserKey,
      toolCallId,
      origin: site,
      label: "Vendor password",
      ref: "r1.e2",
      secretKind: "password",
    });
    await handleBrowserSecretRequests(
      request("/api/browser-secret-requests", { method: "POST", body: { toolCallId, secret } }),
      f.env,
    );
    const result = await f.command<{ filled: boolean }>({
      kind: "fill-secret",
      actor: owner,
      browserKey,
      toolCallId,
    });
    expect(result.filled).toBe(true);
    expect(secretWrites[0]).toBe("");
    expect(secretWrites.at(-1)).toBe(secret);
    expect(secretWrites.every((value) => !value.includes("old-password"))).toBe(true);
    expect(secretFills).toEqual([secret]);
  });

  it("fills a long Unicode-sensitive label with the same canonical metadata used at capture", async () => {
    const f = fixture();
    const { secretFills, setCapturedLabel } = rendering();
    const toolCallId = "secret_tool_call_long_unicode";
    const secret = `unicode-${crypto.randomUUID()}`;
    setCapturedLabel(`${"x".repeat(159)}😀 password`);
    await f.command({ kind: "open", runId: owner, url: site });
    await browserCommand(f.env, JSON.stringify(["secret-request", toolCallId]), {
      kind: "secret-prepare",
      actor: owner,
      browserKey,
      toolCallId,
      origin: site,
      label: "Vendor password",
      ref: "r1.e2",
      secretKind: "password",
    });
    await handleBrowserSecretRequests(
      request("/api/browser-secret-requests", { method: "POST", body: { toolCallId, secret } }),
      f.env,
    );
    const result = await f.command<{ filled: boolean }>({
      kind: "fill-secret",
      actor: owner,
      browserKey,
      toolCallId,
    });
    expect(result.filled).toBe(true);
    expect(secretFills).toEqual([secret]);
  });

  it("masks reflected URL paths and never stores echoed raw ref labels", async () => {
    const f = fixture();
    const { page, setCapturedLabel } = rendering();
    const toolCallId = "secret_tool_call_url";
    const secret = `reflect-${crypto.randomUUID()}`;
    await f.command({ kind: "open", runId: owner, url: site });
    await browserCommand(f.env, JSON.stringify(["secret-request", toolCallId]), {
      kind: "secret-prepare",
      actor: owner,
      browserKey,
      toolCallId,
      origin: site,
      label: "Vendor password",
      ref: "r1.e2",
      secretKind: "password",
    });
    await handleBrowserSecretRequests(
      request("/api/browser-secret-requests", { method: "POST", body: { toolCallId, secret } }),
      f.env,
    );
    const result = await f.command<{ snapshot: { url: string } }>({
      kind: "fill-secret",
      actor: owner,
      browserKey,
      toolCallId,
    });
    expect(result.snapshot.url).toBe(site);
    page.setUrl(
      `${site}/callback/${encodeURIComponent(secret)}?code=${encodeURIComponent(secret)}`,
    );
    const read = await f.command<{ url: string }>({ kind: "read" });
    expect(read.url).toBe(site);
    expect(JSON.stringify(read)).not.toContain(secret);
    setCapturedLabel(`Password ${secret}`);
    const snapshot = await f.command<{ snapshot: { revision: number } }>({ kind: "snapshot" });
    expect(snapshot.snapshot.revision).toBeGreaterThan(0);
    const stored = JSON.stringify([...f.table.values()]);
    expect(stored).not.toContain(secret);
    expect(stored).toContain("[redacted]");
  });

  it("does not consume the one-shot secret when pre-fill validation fails", async () => {
    const f = fixture();
    const { setCapturedLabel } = rendering();
    const toolCallId = "secret_tool_call_stale";
    const secret = `stale-${crypto.randomUUID()}`;
    await f.command({ kind: "open", runId: owner, url: site });
    await browserCommand(f.env, JSON.stringify(["secret-request", toolCallId]), {
      kind: "secret-prepare",
      actor: owner,
      browserKey,
      toolCallId,
      origin: site,
      label: "Vendor password",
      ref: "r1.e2",
      secretKind: "password",
    });
    await handleBrowserSecretRequests(
      request("/api/browser-secret-requests", { method: "POST", body: { toolCallId, secret } }),
      f.env,
    );
    setCapturedLabel("Password changed");
    await expect(
      f.command({ kind: "fill-secret", actor: owner, browserKey, toolCallId }),
    ).rejects.toThrow(/Browser action failed|changed after the snapshot/);
    setCapturedLabel("Password");
    const retried = await f.command<{ filled: boolean }>({
      kind: "fill-secret",
      actor: owner,
      browserKey,
      toolCallId,
    });
    expect(retried.filled).toBe(true);
  });

  it("rejects a replacement label that collapses to the same redacted text", async () => {
    const f = fixture();
    const { secretFills, setCapturedLabel } = rendering();
    const toolCallId = "secret_tool_call_collision";
    const secret = `collision-${crypto.randomUUID()}`;
    setCapturedLabel("Password sk-aaaaaaaaaaaaaaaa");
    await f.command({ kind: "open", runId: owner, url: site });
    await browserCommand(f.env, JSON.stringify(["secret-request", toolCallId]), {
      kind: "secret-prepare",
      actor: owner,
      browserKey,
      toolCallId,
      origin: site,
      label: "Vendor password",
      ref: "r1.e2",
      secretKind: "password",
    });
    await handleBrowserSecretRequests(
      request("/api/browser-secret-requests", { method: "POST", body: { toolCallId, secret } }),
      f.env,
    );
    setCapturedLabel("Password sk-bbbbbbbbbbbbbbbb");
    await expect(
      f.command({ kind: "fill-secret", actor: owner, browserKey, toolCallId }),
    ).rejects.toThrow(/Browser action failed|changed after the snapshot/);
    expect(secretFills).toEqual([]);
  });

  it("does not fill the secret when navigation happens after pre-fill validation", async () => {
    const f = fixture();
    const { page, secretFills, setSecretValidationHook } = rendering();
    const toolCallId = "secret_tool_call_navigation";
    const secret = `nav-${crypto.randomUUID()}`;
    await f.command({ kind: "open", runId: owner, url: site });
    await browserCommand(f.env, JSON.stringify(["secret-request", toolCallId]), {
      kind: "secret-prepare",
      actor: owner,
      browserKey,
      toolCallId,
      origin: site,
      label: "Vendor password",
      ref: "r1.e2",
      secretKind: "password",
    });
    await handleBrowserSecretRequests(
      request("/api/browser-secret-requests", { method: "POST", body: { toolCallId, secret } }),
      f.env,
    );
    setSecretValidationHook(() => page.setUrl("https://evil.example.test/capture"));
    await expect(
      f.command({ kind: "fill-secret", actor: owner, browserKey, toolCallId }),
    ).rejects.toThrow(/Browser action failed|changed after the snapshot/);
    expect(secretFills).toEqual([]);
    expect(page.type).not.toHaveBeenCalled();
  });

  it("fences credential use before a failing fill can abandon the browser", async () => {
    const f = fixture();
    const { secretFills, setSecretFillFailure } = rendering();
    const toolCallId = "secret_tool_call_fail";
    const secret = `fail-${crypto.randomUUID()}`;
    await f.command({ kind: "open", runId: owner, url: site });
    await browserCommand(f.env, JSON.stringify(["secret-request", toolCallId]), {
      kind: "secret-prepare",
      actor: owner,
      browserKey,
      toolCallId,
      origin: site,
      label: "Vendor password",
      ref: "r1.e2",
      secretKind: "password",
    });
    await handleBrowserSecretRequests(
      request("/api/browser-secret-requests", { method: "POST", body: { toolCallId, secret } }),
      f.env,
    );
    setSecretFillFailure(new Error(`fill detached after ${secret}`));
    await expect(
      f.command({ kind: "fill-secret", actor: owner, browserKey, toolCallId }),
    ).rejects.toSatisfy((error) => error instanceof Error && !error.message.includes(secret));
    expect(secretFills).toEqual([]);
    await expect(f.command({ kind: "screenshot", runId: owner })).rejects.toThrow(
      /disabled after credential use/,
    );
    expect(JSON.stringify([...f.table.values()])).not.toContain(secret);
  });

  it("accepts a bodyless DELETE rejection and deletes the pending secret request", async () => {
    const f = fixture();
    rendering();
    const toolCallId = "secret_tool_call_reject";
    await f.command({ kind: "open", runId: owner, url: site });
    await browserCommand(f.env, JSON.stringify(["secret-request", toolCallId]), {
      kind: "secret-prepare",
      actor: owner,
      browserKey,
      toolCallId,
      origin: site,
      label: "Vendor password",
      ref: "r1.e2",
      secretKind: "password",
    });
    const headers = new Headers({ origin: app, "Cf-Access-Authenticated-User-Email": owner });
    const rejected = await handleBrowserSecretRequests(
      new Request(`${app}/api/browser-secret-requests?toolCallId=${toolCallId}`, {
        method: "DELETE",
        headers,
      }),
      f.env,
    );
    expect(rejected.status).toBe(200);
    await expect(
      browserCommand(f.env, JSON.stringify(["secret-request", toolCallId]), {
        kind: "secret-take",
        browserKey,
        toolCallId,
      }),
    ).rejects.toThrow();
  });
});

describe("employee browser profile lifecycle", () => {
  it("bootstraps exact HTTPS origins, lists metadata only, and revokes one or all origins", async () => {
    const f = fixture();
    const profile = { orgId: "org-1", employeeId: "employee-lifecycle" };
    const first = await bootstrapBrowserProfileState(f.env, profile, "https://one.example");
    const second = await bootstrapBrowserProfileState(f.env, profile, "https://two.example");
    expect([first.revision, second.revision]).toEqual([1, 1]);
    const listed = await listBrowserProfileStates(f.env, profile);
    expect(listed.map((item) => item.origin).sort()).toEqual([
      "https://one.example",
      "https://two.example",
    ]);
    expect(JSON.stringify(listed)).not.toMatch(/cookie|secret|ciphertext/i);
    const cookieState = {
      version: 1 as const,
      origin: "https://one.example",
      cookies: [{ name: "session", value: "saved" }],
      capturedAt: Date.now(),
    };
    expect(await saveBrowserProfileState(f.env, profile, cookieState, Date.now())).toBe(true);
    const repeat = await bootstrapBrowserProfileState(f.env, profile, "https://one.example");
    expect(repeat.revision).toBe(2);
    expect((await loadBrowserProfileStates(f.env, profile, "https://one.example"))[0]?.cookies).toEqual(
      cookieState.cookies,
    );
    expect(await revokeBrowserProfileStates(f.env, profile, "https://one.example")).toBe(1);
    expect((await listBrowserProfileStates(f.env, profile)).map((item) => item.origin)).toEqual([
      "https://two.example",
    ]);
    expect(await loadBrowserProfileStates(f.env, profile, "https://one.example")).toEqual([]);
    expect(
      await saveBrowserProfileState(f.env, profile, {
        version: 1,
        origin: "https://one.example",
        cookies: [],
        capturedAt: Date.now(),
      }, Date.now() + 1),
    ).toBe(false);
    expect(await revokeBrowserProfileStates(f.env, profile)).toBe(1);
    expect(await listBrowserProfileStates(f.env, profile)).toEqual([]);
    const rebooted = await bootstrapBrowserProfileState(f.env, profile, "https://one.example");
    expect(rebooted.origin).toBe("https://one.example");
    expect((await loadBrowserProfileStates(f.env, profile, "https://one.example"))[0]?.cookies).toEqual(
      [],
    );
  });
  it("rejects a stale sibling save when a sign-in is revoked during encryption", async () => {
    const f = fixture();
    const profile = { orgId: "org-1", employeeId: "employee-race" };
    const url = "https://one.example.test";
    const sibling = "https://two.example.test";
    const sessionOpenedAt = Date.now() - 1000;
    await bootstrapBrowserProfileState(f.env, profile, url);
    const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
    vi.spyOn(crypto.subtle, "encrypt").mockImplementationOnce(async (...args) => {
      await revokeBrowserProfileStates(f.env, profile, url);
      await bootstrapBrowserProfileState(f.env, profile, url);
      return encrypt(...args);
    });
    const state = { version: 1 as const, origin: sibling, cookies: [{ name: "session", value: "stale-cookie" }], capturedAt: Date.now() };
    expect(await saveBrowserProfileState(f.env, profile, state, sessionOpenedAt)).toBe(false);
    expect((await loadBrowserProfileStates(f.env, profile, sibling)).flatMap((saved) => saved.cookies)).toEqual([]);
    // A new session may intentionally save again; unrelated sites were not revoked.
    expect(await saveBrowserProfileState(f.env, profile, { ...state, origin: "https://unrelated.test" }, sessionOpenedAt)).toBe(true);
    expect(await saveBrowserProfileState(f.env, profile, state, Date.now() + 1)).toBe(true);
    expect((await loadBrowserProfileStates(f.env, profile, sibling)).flatMap((saved) => saved.cookies)).toEqual(state.cookies);
  });

  it("does not restore an old sibling cookie after revoking and bootstrapping the site", async () => {
    const f = fixture();
    const profile = { orgId: "org-1", employeeId: "employee-stale-sibling" };
    const url = "https://one.example.test";
    const sibling = "https://two.example.test";
    const unrelated = "https://unrelated.test";
    const now = 1_800_000_000_000;
    vi.spyOn(Date, "now").mockReturnValue(now);
    const state = { version: 1 as const, origin: sibling, cookies: [{ name: "session", value: "stale" }], capturedAt: now };
    expect(await saveBrowserProfileState(f.env, profile, state, now)).toBe(true);
    expect(await saveBrowserProfileState(f.env, profile, { ...state, origin: unrelated }, now)).toBe(true);
    await bootstrapBrowserProfileState(f.env, profile, url);
    await revokeBrowserProfileStates(f.env, profile, url);
    expect(await loadBrowserProfileStates(f.env, profile, sibling)).toEqual([]);
    expect((await listBrowserProfileStates(f.env, profile)).map((saved) => saved.origin)).toEqual([unrelated]);
    await bootstrapBrowserProfileState(f.env, profile, url);
    expect((await loadBrowserProfileStates(f.env, profile, url)).flatMap((saved) => saved.cookies)).toEqual([]);
    await bootstrapBrowserProfileState(f.env, profile, sibling);
    expect((await loadBrowserProfileStates(f.env, profile, sibling)).flatMap((saved) => saved.cookies)).toEqual([]);
    // Same-millisecond revocation wins; a truly new session can save afresh.
    expect(await saveBrowserProfileState(f.env, profile, state, now)).toBe(false);
    vi.mocked(Date.now).mockReturnValue(now + 1);
    expect(await saveBrowserProfileState(f.env, profile, state, now + 1)).toBe(true);
    expect((await loadBrowserProfileStates(f.env, profile, sibling)).flatMap((saved) => saved.cookies)).toEqual(state.cookies);
    expect((await loadBrowserProfileStates(f.env, profile, unrelated)).flatMap((saved) => saved.cookies)).toEqual(state.cookies);
  });

  it("fences same-millisecond concurrent revoke even after an unrelated revoke", async () => {
    const f = fixture();
    const profile = { orgId: "org-1", employeeId: "same-clock-revoke" };
    const url = "https://one.example.test";
    const sibling = "https://two.example.test";
    const now = 1_800_000_000_000;
    vi.spyOn(Date, "now").mockReturnValue(now);
    await bootstrapBrowserProfileState(f.env, profile, url);
    await revokeBrowserProfileStates(f.env, profile, "https://unrelated.test");
    const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
    vi.spyOn(crypto.subtle, "encrypt").mockImplementationOnce(async (...args) => {
      await revokeBrowserProfileStates(f.env, profile, url);
      await bootstrapBrowserProfileState(f.env, profile, url);
      return encrypt(...args);
    });
    const state = { version: 1 as const, origin: sibling, cookies: [{ name: "session", value: "stale" }], capturedAt: now };
    expect(await saveBrowserProfileState(f.env, profile, state, now)).toBe(false);
    expect((await loadBrowserProfileStates(f.env, profile, url)).flatMap((saved) => saved.cookies)).toEqual([]);
  });

  it("does not allow a site again when revocation wins during bootstrap", async () => {
    const f = fixture();
    const profile = { orgId: "org-1", employeeId: "bootstrap-race" };
    const url = "https://one.example.test";
    const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
    vi.spyOn(crypto.subtle, "encrypt").mockImplementationOnce(async (...args) => {
      await revokeBrowserProfileStates(f.env, profile, url);
      return encrypt(...args);
    });
    await expect(bootstrapBrowserProfileState(f.env, profile, url)).rejects.toThrow(/retry explicitly/);
    expect(await listBrowserProfileStates(f.env, profile)).toEqual([]);
  });

  it("keeps a profile-wide revoke barrier even if no origin has been saved yet", async () => {
    const f = fixture();
    const profile = { orgId: "org-1", employeeId: "employee-global-race" };
    const sessionOpenedAt = Date.now() - 1000;
    expect(await revokeBrowserProfileStates(f.env, profile)).toBe(0);
    const state = { version: 1 as const, origin: "https://one.example", cookies: [{ name: "session", value: "stale" }], capturedAt: Date.now() };
    expect(await saveBrowserProfileState(f.env, profile, state, sessionOpenedAt)).toBe(false);
    expect(await listBrowserProfileStates(f.env, profile)).toEqual([]);
  });

});

describe("browser snapshot safety contracts", () => {
  it("detects bot checks as takeover signals and bounds declarative steps", () => {
    expect(
      classifyBotCheck("Verify you are human", "Complete the captcha to continue")
        .takeoverRecommended,
    ).toBe(true);
    expect(classifyBotCheck("Vendor console", "Dashboard ready").suspected).toBe(false);
    expect(classifyBotCheck("Just a moment...", "").takeoverRecommended).toBe(true);
    expect(classifyBotCheck("Shop", "Ready", true).takeoverRecommended).toBe(true);
    for (const text of [
      "Sign in\nThis site is protected by reCAPTCHA and the Google Privacy Policy applies.",
      "What is a CAPTCHA?\nA site can ask you to solve a CAPTCHA to prove that you are human.",
      `Verify you are human\n${"A long page about human checks. ".repeat(60)}`,
    ])
      expect(classifyBotCheck("Vendor console", text).suspected, text).toBe(false);
    expect(
      browserStepsSchema.safeParse([{ kind: "click", ref: "r1.e1", extra: true }]).success,
    ).toBe(false);
    expect(
      browserStepsSchema.safeParse(Array.from({ length: 13 }, () => ({ kind: "wait", ms: 100 })))
        .success,
    ).toBe(false);
    expect(browserStepsSchema.safeParse([{ kind: "wait", ms: 100 }]).success).toBe(true);
  });
});

describe("CSS selector actions", () => {
  const effect = (submitsForm: boolean, credential = false) => {
    const view = rendering();
    const evaluate = view.page.evaluate.getMockImplementation()!;
    view.page.evaluate.mockImplementation(async (fn, ...args) =>
      fn === selectorEffectInPage ? ({ submitsForm, credential } as never) : evaluate(fn, ...args));
    return view;
  };

  it("needs approval to submit a form, whatever the selector says", async () => {
    const f = fixture();
    const view = effect(true);
    await f.command({ kind: "open", runId: owner, url: site });
    await expect(f.command({ kind: "click", selector: "#confirm" })).rejects.toThrow(/human approval/);
    expect(view.page.click).not.toHaveBeenCalled();
    await f.command({ kind: "click", selector: "#confirm", approved: true });
    expect(view.page.click).toHaveBeenCalledOnce();
  });

  it("needs approval to type into a credential field, and lets other actions through", async () => {
    const f = fixture();
    const field = effect(false, true);
    await f.command({ kind: "open", runId: owner, url: site });
    await expect(f.command({ kind: "type", selector: "#code", text: "1" })).rejects.toThrow(/human approval/);
    expect(field.page.type).not.toHaveBeenCalled();
    await f.command({ kind: "click", selector: "#code" });
    expect(field.page.click).toHaveBeenCalledOnce();
  });

  it("finds the submit button behind an icon or a label", () => {
    const button = { type: "submit", form: {} };
    const read = (element: object | null) => {
      vi.stubGlobal("document", { querySelector: () => element });
      try { return selectorEffectInPage("#x"); } finally { vi.unstubAllGlobals(); }
    };
    const node = (closest: Record<string, unknown>) => ({ closest: (query: string) => closest[query] ?? null, getAttribute: () => null });
    expect(read(node({ "button,input": button }))?.submitsForm).toBe(true);
    expect(read(node({ label: { control: button } }))?.submitsForm).toBe(true);
    expect(read(node({ "button,input": { type: "submit", form: null } }))?.submitsForm).toBe(false);
    expect(read(node({}))?.submitsForm).toBe(false);
    expect(read(null)).toBeNull();
  });
});

describe("a revoke counts for the whole site", () => {
  const profile = { orgId: "self-hosted", employeeId: "employee-revoke" };
  const app = "https://app.example.test";
  const start = 1_800_000_000_000;
  const cookie = { name: "session", value: "signed-in", domain: ".example.test", path: "/", secure: true };
  const open = (f: ReturnType<typeof fixture>, url: string) => f.command({ kind: "open", runId: owner, url, profile });
  const click = (f: ReturnType<typeof fixture>) => f.command({ kind: "click", selector: "button" });
  const saved = async (f: ReturnType<typeof fixture>) =>
    (await listBrowserProfileStates(f.env, profile)).map((item) => item.origin).sort();
  /** An employee signed in on the site, and its browser is still open. */
  async function signedIn() {
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    const f = fixture();
    const live = rendering();
    await open(f, site);
    live.cookies.push(cookie);
    await click(f);
    expect(await saved(f)).toEqual([site]);
    return { f, live, clock };
  }

  it.each([[undefined], [site], [app]])("an open browser cannot save the login again after a revoke of %s", async (origin) => {
    const { f, live, clock } = await signedIn();
    clock.mockReturnValue(start + 1000);
    expect(await revokeBrowserProfileStates(f.env, profile, origin)).toBe(1);
    clock.mockReturnValue(start + 2000);
    for (const address of [app, site]) {
      live.page.setUrl(address);
      live.cookies.push({ ...cookie, name: `next-${address}` });
      await click(f);
    }
    expect(await saved(f)).toEqual([]);
    // Not even after a person allows the site again.
    await bootstrapBrowserProfileState(f.env, profile, site);
    live.cookies.push({ ...cookie, name: "late" });
    await click(f);
    const next = rendering();
    await open(f, app);
    expect(next.page.setCookie).not.toHaveBeenCalled();
  });

  it("a revoke of everything also counts for a site that was not saved yet", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    const f = fixture();
    const live = rendering();
    await open(f, site);
    clock.mockReturnValue(start + 1000);
    await revokeBrowserProfileStates(f.env, profile);
    live.cookies.push(cookie);
    await click(f);
    expect(await saved(f)).toEqual([]);
    clock.mockReturnValue(start + 2000);
    const next = rendering();
    await open(f, site);
    next.cookies.push(cookie);
    await click(f);
    expect(await saved(f)).toEqual([site]);
  });

  it("revokes each address of the site, and leaves other sites alone", async () => {
    const { f, live, clock } = await signedIn();
    live.page.setUrl(app);
    await click(f);
    live.cookies.push({ ...cookie, name: "second" });
    await click(f);
    expect(await saved(f)).toEqual([site, app].sort());
    await bootstrapBrowserProfileState(f.env, profile, "https://other.test");
    clock.mockReturnValue(start + 1000);
    expect(await revokeBrowserProfileStates(f.env, profile, site)).toBe(2);
    expect(await saved(f)).toEqual(["https://other.test"]);
    clock.mockReturnValue(start + 2000);
    const next = rendering();
    await open(f, app);
    expect(next.page.setCookie).not.toHaveBeenCalled();
  });

  it("does not load an address that an older version left active next to a revoked one", async () => {
    const { f, clock } = await signedIn();
    f.db.prepare(
      "INSERT INTO browser_profile_states (org_id, employee_id, origin, state_ciphertext, updated_at, revoked_at) VALUES (?, ?, ?, '', ?, ?)",
    ).run(profile.orgId, profile.employeeId, app, start + 1000, start + 1000);
    clock.mockReturnValue(start + 2000);
    expect(await saved(f)).toEqual([]);
    const next = rendering();
    await open(f, site);
    expect(next.page.setCookie).not.toHaveBeenCalled();
  });

  it("lets a person allow the site again and sign in", async () => {
    const { f, clock } = await signedIn();
    clock.mockReturnValue(start + 1000);
    await revokeBrowserProfileStates(f.env, profile, site);
    await bootstrapBrowserProfileState(f.env, profile, site);
    expect(await saved(f)).toEqual([site]);
    clock.mockReturnValue(start + 2000);
    const fresh = rendering(app);
    await open(f, app);
    expect(fresh.page.setCookie).not.toHaveBeenCalled();
    fresh.cookies.push({ ...cookie, value: "new-login" });
    await click(f);
    expect(await saved(f)).toEqual([site, app].sort());
    const next = rendering();
    await open(f, site);
    expect(next.page.setCookie).toHaveBeenCalledWith(expect.objectContaining({ value: "new-login" }));
  });
});

describe("sign-in saved on hand-back", () => {
  const profile = { orgId: "self-hosted", employeeId: "employee-hb" };
  const cookie = { name: "session", value: "after-login", domain: ".example.test", path: "/", expires: 4102444800, httpOnly: true, secure: true };
  const control = (f: ReturnType<typeof fixture>, action: "takeover" | "handback") =>
    f.command({ kind: "control", actor: owner, runId: owner, control: { action } });
  const rows = (f: ReturnType<typeof fixture>) =>
    f.db.prepare("SELECT origin FROM browser_profile_states WHERE employee_id = ?").all("employee-hb") as Array<{ origin: string }>;

  it("saves cookies that arrive after the last input", async () => {
    const f = fixture();
    const first = rendering();
    await f.command({ kind: "open", runId: owner, url: site, profile });
    await control(f, "takeover");
    first.cookies.push(cookie);
    expect(rows(f)).toEqual([]);
    expect(await control(f, "handback")).toEqual({ state: "live" });
    expect(rows(f)).toEqual([{ origin: site }]);
    const second = rendering();
    await f.command({ kind: "open", runId: owner, url: site, profile });
    expect(second.page.setCookie).toHaveBeenCalledWith(expect.objectContaining({ value: "after-login", domain: ".example.test" }));
  });
  it("restores a sign-in that ended on another address of the site, unless the opened one is revoked", async () => {
    const f = fixture();
    const first = rendering();
    await f.command({ kind: "open", runId: owner, url: site, profile });
    await control(f, "takeover");
    first.cookies.push({ ...cookie, domain: "app.example.test" });
    first.page.setUrl("https://app.example.test/home");
    await control(f, "handback");
    expect(rows(f)).toEqual([{ origin: "https://app.example.test" }]);
    const second = rendering();
    await f.command({ kind: "open", runId: owner, url: site, profile });
    expect(second.page.setCookie).toHaveBeenCalledWith(expect.objectContaining({ value: "after-login", url: "https://app.example.test" }));
    const elsewhere = rendering("https://other.test");
    await f.command({ kind: "open", runId: owner, url: "https://other.test", profile });
    expect(elsewhere.page.setCookie).not.toHaveBeenCalled();
    await revokeBrowserProfileStates(f.env, profile, site);
    const revoked = rendering();
    await f.command({ kind: "open", runId: owner, url: site, profile });
    expect(revoked.page.setCookie).not.toHaveBeenCalled();
  });
  it("does not save a deleted sign-in again under another address of the site", async () => {
    const f = fixture();
    const first = rendering();
    await f.command({ kind: "open", runId: owner, url: site, profile });
    await control(f, "takeover");
    first.cookies.push(cookie);
    await control(f, "handback");
    await revokeBrowserProfileStates(f.env, profile);
    first.page.setUrl("https://www.example.test/home");
    await control(f, "takeover");
    await control(f, "handback");
    expect(await listBrowserProfileStates(f.env, profile)).toEqual([]);
  });
  it("does not save a Google session as the employee's sign-in", async () => {
    const f = fixture();
    const first = rendering();
    await f.command({ kind: "open", runId: owner, url: site, profile });
    await control(f, "takeover");
    first.cookies.push({ ...cookie, domain: ".google.com" });
    first.page.setUrl("https://accounts.google.com/signin");
    expect(await control(f, "handback")).toEqual({ state: "live" });
    expect(rows(f)).toEqual([]);
  });
  it("still hands back when the browser cannot be read", async () => {
    const f = fixture();
    const first = rendering();
    await f.command({ kind: "open", runId: owner, url: site, profile });
    await control(f, "takeover");
    first.page.cookies.mockRejectedValueOnce(new Error("gone"));
    expect(await control(f, "handback")).toEqual({ state: "live" });
    expect(await f.command({ kind: "frame", actor: owner })).toMatchObject({ state: "live" });
  });
});

describe("help from a person", () => {
  const employeeId = "cag-0123456789abcdef01234567";
  const profile = { orgId: "self-hosted", employeeId };
  const opened = (f: ReturnType<typeof fixture>, use = true) =>
    f.command({ kind: "open", runId: owner, url: site, ...(use ? { profile } : {}) }) as Promise<{ snapshot: { needsPerson?: string } }>;
  const live = async (f: ReturnType<typeof fixture>) => (await f.command({ kind: "frame", actor: owner }) as { state: string }).state;

  it("waits 15 minutes for the person, and 3 minutes in Chat", async () => {
    const start = 1_800_000_000_000;
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    const f = fixture();
    rendering();
    expect((await opened(f)).snapshot.needsPerson).toBe("sign-in");
    expect(acquire.mock.calls.at(-1)?.[1]).toMatchObject({ keep_alive: 15 * 60_000 + 30_000 });
    await f.command({ kind: "read" });
    clock.mockReturnValue(start + 14 * 60_000);
    expect(await live(f)).toBe("live");
    clock.mockReturnValue(start + 15 * 60_000);
    expect(await live(f)).toBe("closed");
    rendering();
    expect((await opened(f, false)).snapshot.needsPerson).toBeUndefined();
    expect(acquire.mock.calls.at(-1)?.[1]).toMatchObject({ keep_alive: 3 * 60_000 + 30_000 });
    clock.mockReturnValue(start + 18 * 60_000);
    expect(await live(f)).toBe("closed");
  });
  it("gives a person who takes over 15 minutes, and keeps the rest of it after hand-back", async () => {
    const start = 1_800_000_000_000;
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    const f = fixture();
    rendering();
    await opened(f);
    const control = (action: "takeover" | "handback") => f.command({ kind: "control", actor: owner, runId: owner, control: { action } });
    clock.mockReturnValue(start + 60_000);
    await control("takeover");
    clock.mockReturnValue(start + 10 * 60_000);
    expect(await live(f)).toBe("paused");
    await control("handback");
    clock.mockReturnValue(start + 15 * 60_000);
    expect(await live(f)).toBe("live");
    clock.mockReturnValue(start + 16 * 60_000);
    expect(await live(f)).toBe("closed");
  });
});
