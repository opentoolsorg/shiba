import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

function harness() {
  const listeners = new Map<string, EventListener>();
  const notifications: { title: string; options: NotificationOptions }[] = [];
  const shown: { target: string; focused: boolean; opened: boolean }[] = [];
  const self = {
    location: { origin: "https://shiba.test" },
    skipWaiting: async () => undefined,
    addEventListener: (type: string, listener: EventListener) => listeners.set(type, listener),
    registration: {
      showNotification: async (title: string, options: NotificationOptions) => {
        notifications.push({ title, options });
      },
    },
    clients: {
      claim: async () => undefined,
      matchAll: async () => [{
        url: "https://shiba.test/app/",
        focus: async () => { shown.push({ target: "focused", focused: true, opened: false }); },
        navigate: async (url: string) => { shown.push({ target: url, focused: false, opened: false }); },
      }],
      openWindow: async (url: string) => { shown.push({ target: url, focused: false, opened: true }); },
    },
  };
  vm.runInNewContext(stripTypeScriptTypes(readFileSync(new URL("../browser/push-sw.ts", import.meta.url), "utf8")), { self, URL });
  return { listeners, notifications, shown };
}

async function dispatch(listener: EventListener, event: Record<string, unknown>) {
  let completion: Promise<void> = Promise.resolve();
  (event as { waitUntil?: (promise: Promise<void>) => void }).waitUntil = (promise) => {
    completion = promise;
  };
  listener(event as unknown as Event);
  await completion;
}

describe("push service worker contract", () => {
  it("shows encrypted-browser plaintext wake content without exposing endpoint or key material", async () => {
    const h = harness();
    const push = h.listeners.get("push")!;
    await dispatch(push, {
      data: {
        json: () => ({
          notificationId: "ntf_1",
          kind: "approval-needed",
          title: "Approval needed",
          body: "Review the deployment",
          deepLink: "shiba://approvals/approval-1",
        }),
      },
    });
    expect(h.notifications).toHaveLength(1);
    expect(h.notifications[0]?.title).toBe("Approval needed");
    expect(h.notifications[0]?.options.body).toBe("Review the deployment");
    expect(h.notifications[0]?.options.data).toMatchObject({ target: "/work/?view=board&task=approval-1&taskKind=approval&tab=approval" });
    expect(JSON.stringify(h.notifications[0])).not.toMatch(/auth-secret|p256dh|subscription-secret/);
  });

  it("maps exact run alerts into the run inspector even when the run id is not a thread id", async () => {
    const h = harness();
    await dispatch(h.listeners.get("push")!, {
      data: {
        json: () => ({
          notificationId: "ntf_run",
          kind: "run-finished",
          title: "Run finished",
          body: "Inspect the result",
          deepLink: "shiba://runs/agent-tool%3Aa1",
        }),
      },
    });
    expect(h.notifications[0]?.options.data).toMatchObject({
      target: "/work/?view=board&task=agent-tool%3Aa1&taskKind=run&tab=steps",
    });
  });

  it("opens spend alerts on the usage page", async () => {
    const h = harness();
    await dispatch(h.listeners.get("push")!, {
      data: {
        json: () => ({
          notificationId: "ntf_usage",
          kind: "usage-alert",
          title: "Workspace credits 90% used",
          body: "$9.00 of $10.00 used.",
          deepLink: "shiba://usage/usage_0123456789abcdef01234567",
        }),
      },
    });
    expect(h.notifications[0]?.options.data).toMatchObject({ target: "/settings/?tab=analytics" });
  });

  it("uses a generic wake notification when a legacy keyless push has no payload", async () => {
    const h = harness();
    await dispatch(h.listeners.get("push")!, { data: null });
    expect(h.notifications[0]?.title).toBe("Shiba needs your attention");
    expect(h.notifications[0]?.options.data).toMatchObject({ target: "/app/" });
  });

  it("focuses an existing dashboard client and navigates to the exact deep-link surface", async () => {
    const h = harness();
    const notification = {
      close: () => undefined,
      data: { target: "/threads/?session=123e4567-e89b-42d3-a456-426614174000" },
    };
    await dispatch(h.listeners.get("notificationclick")!, { notification });
    expect(h.shown.some((item) => item.focused)).toBe(true);
    expect(h.shown.some((item) => item.target.includes("/threads/?session="))).toBe(true);
  });
});
