import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

test("invalid internal configure requests leave the saved workspace unchanged", async () => {
  const origin = "https://shiba.example.test";
  const stored: Record<string, unknown> = { dashboardOrigin: origin };
  let receive: chrome.runtime.MessageListener | undefined;
  const unused = { addListener() {} };
  const stub = {
    runtime: {
      id: "test-extension",
      onConnect: unused,
      onInstalled: unused,
      onMessageExternal: unused,
      onMessage: { addListener(listener: chrome.runtime.MessageListener) { receive = listener; } },
    },
    storage: {
      local: {
        async get() { return { ...stored }; },
        async set(items: Record<string, unknown>) { Object.assign(stored, items); },
      },
      onChanged: unused,
    },
  };
  Object.defineProperty(globalThis, "chrome", { configurable: true, value: stub });
  try {
    await import("../background.js");
    assert.ok(receive);
    const listener = receive;
    const send = (message: unknown) => new Promise((resolve) => {
      assert.equal(listener(message, { id: stub.runtime.id }, resolve), true);
    });
    const before = await send({ type: "shiba.panel.state" });
    assert.deepEqual(before, { ok: true, origin, hostApprovals: [], stoppedAt: 0 });
    for (const invalid of [`${origin}/threads/`, `${origin}?next=1`, "https://user@shiba.example.test", "http://shiba.example.test", null]) {
      assert.deepEqual(await send({ type: "shiba.panel.configure", origin: invalid }), { ok: false, error: "Unsupported Shiba address." });
      assert.equal(stored.dashboardOrigin, origin);
      assert.deepEqual(await send({ type: "shiba.panel.state" }), before);
    }
  } finally {
    Reflect.deleteProperty(globalThis, "chrome");
  }
});

const ORIGIN = "https://shiba.example.test";
const FIRST = "a".repeat(32);
const SECOND = "b".repeat(32);
type Reply = { ok: boolean; error?: string; result?: { ok: boolean; error?: string } };

/** The real background script on a Chrome in memory, with a clock that the test moves. */
async function startExtension(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const stored: Record<string, unknown> = { dashboardOrigin: ORIGIN };
  const tabs = new Map<number, { id: number; url: string; active: boolean }>();
  const acted: number[] = [];
  const hooks: { beforeTabRead?: () => void } = {};
  let external: chrome.runtime.MessageListener | undefined;
  let internal: chrome.runtime.MessageListener | undefined;
  let nextTab = 1;
  const unused = { addListener() {} };
  const stub = {
    runtime: {
      id: "test-extension",
      getURL: (path: string) => `chrome-extension://test-extension/${path}`,
      onConnect: unused,
      onInstalled: unused,
      onMessageExternal: { addListener(listener: chrome.runtime.MessageListener) { external = listener; } },
      onMessage: { addListener(listener: chrome.runtime.MessageListener) { internal = listener; } },
    },
    storage: {
      local: {
        async get() { return { ...stored }; },
        async set(items: Record<string, unknown>) { Object.assign(stored, items); },
      },
      onChanged: unused,
    },
    tabs: {
      async create({ url }: { url: string }) {
        const created = { id: nextTab++, url, active: true };
        tabs.set(created.id, created);
        return created;
      },
      async get(id: number) {
        hooks.beforeTabRead?.();
        const found = tabs.get(id);
        if (!found) throw new Error("No tab.");
        return found;
      },
      async remove(ids: number | number[]) { for (const id of [ids].flat()) tabs.delete(id); },
      async group() { return 1; },
    },
    tabGroups: { async get() { return { id: 1 }; }, async update() {} },
    scripting: {
      async executeScript({ target }: { target: { tabId: number } }) {
        acted.push(target.tabId);
        return [{ result: { ok: true, action: "click" } }];
      },
    },
  };
  Object.defineProperty(globalThis, "chrome", { configurable: true, value: stub });
  t.after(() => { Reflect.deleteProperty(globalThis, "chrome"); });
  const fresh = `../background.js?test=${encodeURIComponent(t.name)}`;
  await import(fresh);
  const settle = async () => { for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve)); };
  const send = (message: object, url = `${ORIGIN}/threads/`) => new Promise<Reply>((resolve) => {
    assert.ok(external);
    external({ version: 1, ...message }, { url }, resolve as (response?: unknown) => void);
  });
  return {
    acted,
    hooks,
    send,
    run: (id: string, input: object) => send({ type: "shiba.command", command: { version: 1, id, input, createdAt: Date.now(), expiresAt: Date.now() + 120_000, session: "thread" } }),
    cancel: (commandId: unknown, url?: string) => send({ type: "shiba.cancel", commandId }, url),
    urls: () => [...tabs.values()].map((tab) => tab.url),
    async approve(host: string) {
      const page = [...tabs.values()].find((tab) => tab.url.endsWith(`approval.html?host=${host}`));
      assert.ok(page && internal);
      internal({ type: "shiba.host.approve", host }, { id: stub.runtime.id, url: page.url, tab: page } as chrome.runtime.MessageSender, () => undefined);
      await settle();
    },
    settle,
    async tick() { t.mock.timers.tick(200); await settle(); },
  };
}
const approvalPage = (host: string) => `chrome-extension://test-extension/approval.html?host=${host}`;
const STOPPED = "The person stopped this Chrome browser action.";

test("a cancel closes the approval tab, an approval at that moment does nothing, and the session stays open", async (t) => {
  const chrome = await startExtension(t);
  const first = chrome.run(FIRST, { action: "open", url: "https://one.example/" });
  await chrome.settle();
  assert.deepEqual(chrome.urls(), [approvalPage("one.example")]);
  assert.deepEqual(await chrome.cancel(FIRST), { ok: true });
  await chrome.approve("one.example");
  await chrome.tick();
  assert.deepEqual(chrome.urls(), []);
  assert.equal((await first).result?.error, STOPPED);
  assert.equal((await chrome.run(SECOND, { action: "open", url: "https://one.example/" })).result?.ok, true);
  assert.deepEqual(chrome.urls(), ["https://one.example/"]);
});

test("a cancel for another, malformed or foreign command leaves a waiting action alone", async (t) => {
  const chrome = await startExtension(t);
  const first = chrome.run(FIRST, { action: "open", url: "https://one.example/" });
  await chrome.settle();
  assert.deepEqual(await chrome.cancel(SECOND), { ok: true });
  assert.deepEqual(await chrome.cancel("not-an-id"), { ok: false, error: "Malformed cancel." });
  assert.equal((await chrome.cancel(FIRST, "https://other.example/")).ok, false);
  await chrome.tick();
  assert.deepEqual(chrome.urls(), [approvalPage("one.example")]);
  await chrome.approve("one.example");
  await chrome.tick();
  assert.equal((await first).result?.ok, true);
  // This cancel came before its command.
  assert.equal((await chrome.run(SECOND, { action: "open", url: "https://two.example/" })).result?.error, STOPPED);
  assert.deepEqual(chrome.urls(), ["https://one.example/"]);
});

test("a cancel directly before a click stops the click", async (t) => {
  const chrome = await startExtension(t);
  const open = chrome.run(FIRST, { action: "open", url: "https://one.example/" });
  await chrome.settle();
  await chrome.approve("one.example");
  await chrome.tick();
  await open;
  let cancelled: Promise<Reply> | undefined;
  chrome.hooks.beforeTabRead = () => { cancelled ??= chrome.cancel(SECOND); };
  assert.equal((await chrome.run(SECOND, { action: "click", selector: "#pay" })).result?.error, STOPPED);
  assert.deepEqual(await cancelled, { ok: true });
  assert.deepEqual(chrome.acted, []);
  assert.equal((await chrome.run("c".repeat(32), { action: "click", selector: "#pay" })).result?.ok, true);
  assert.equal(chrome.acted.length, 1);
});
