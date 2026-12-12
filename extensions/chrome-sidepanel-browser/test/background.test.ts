import assert from "node:assert/strict";
import test from "node:test";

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
