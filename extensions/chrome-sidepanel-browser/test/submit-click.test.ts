import assert from "node:assert/strict";
import test from "node:test";
import { approvalKey, PROTOCOL_VERSION } from "../policy.js";

test("a click that submits a form needs a selector that Shiba asks approval for", async () => {
  const origin = "https://shiba.example.test";
  const page = new URL("https://shop.example.test/cart");
  let clicks = 0;
  let receive: chrome.runtime.MessageListener | undefined;
  const unused = { addListener() {} };
  class FakeElement {
    type = "submit";
    form: object | null = {};
    getAttribute() { return null; }
    scrollIntoView() {}
    matches() { return false; }
    closest(query: string) { return query === "button,input" ? this : null; }
    click() { clicks++; }
  }
  const button = new FakeElement();
  const tab = { id: 1, url: page.href, active: true };
  const globals = {
    HTMLElement: FakeElement,
    location: page,
    document: { querySelector: () => button },
    chrome: {
      runtime: { id: "test-extension", onConnect: unused, onInstalled: unused, onMessage: unused,
        onMessageExternal: { addListener(listener: chrome.runtime.MessageListener) { receive = listener; } } },
      storage: {
        local: {
          async get() { return { dashboardOrigin: origin, ownedTabs: { 1: "chat" }, hostApprovals: { [approvalKey(origin, page.host)]: true } }; },
          async set() {},
        },
        onChanged: unused,
      },
      tabs: { async get() { return tab; } },
      scripting: {
        async executeScript({ func, args }: { func: (...args: unknown[]) => unknown; args: unknown[] }) { return [{ result: await func(...args) }]; },
      },
    },
  };
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { configurable: true, value });
  try {
    await import("../background.js");
    assert.ok(receive);
    const listener = receive;
    const click = (selector: string) => new Promise<{ result?: { ok: boolean; error?: string } }>((resolve) => {
      const now = Date.now();
      listener({ version: PROTOCOL_VERSION, type: "shiba.command", command: {
        version: PROTOCOL_VERSION, id: "a".repeat(32), createdAt: now, expiresAt: now + 60_000, session: "chat", input: { action: "click", selector },
      } }, { url: `${origin}/threads/` }, resolve as (response?: unknown) => void);
    });

    const hidden = await click("#confirm");
    assert.equal(hidden.result?.ok, false, JSON.stringify(hidden));
    assert.match(hidden.result?.error ?? "", /submits a form/);
    assert.equal(clicks, 0);

    assert.equal((await click('button[type="submit"]')).result?.ok, true);
    button.form = null;
    assert.equal((await click("#menu")).result?.ok, true);
    assert.equal(clicks, 2);
  } finally {
    for (const name of Object.keys(globals)) Reflect.deleteProperty(globalThis, name);
  }
});
