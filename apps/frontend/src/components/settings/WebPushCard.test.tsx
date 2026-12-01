// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebPushCard } from "./WebPushCard";

function bytes(length: number): ArrayBuffer {
  return new Uint8Array(length).fill(7).buffer;
}

function installPushMocks(permission: NotificationPermission = "granted") {
  const subscription = {
    endpoint: "https://push.example.test/subscription-secret",
    getKey: (name: string) => bytes(name === "auth" ? 16 : 65),
    unsubscribe: vi.fn(async () => true),
  };
  const registration = {
    pushManager: {
      subscribe: vi.fn(async () => subscription),
      getSubscription: vi.fn(async () => null),
    },
  };
  Object.defineProperty(window.navigator, "serviceWorker", {
    configurable: true,
    value: {
      register: vi.fn(async () => registration),
      getRegistration: vi.fn(async () => registration),
    },
  });
  vi.stubGlobal("PushManager", function PushManager() {});
  vi.stubGlobal("Notification", {
    permission,
    requestPermission: vi.fn(async () => permission),
  });
  return { subscription, registration };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  delete (window.navigator as { serviceWorker?: unknown }).serviceWorker;
});

describe("WebPushCard", () => {
  it("registers the service worker and encrypted endpoint without rendering endpoint or keys", async () => {
    const mocks = installPushMocks();
    const requests: { path: string; body?: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      requests.push({ path, body: typeof init?.body === "string" ? init.body : undefined });
      if (path === "/api/v1/notifications/webpush-key") return Response.json({ ok: true, publicKey: "B".repeat(87) });
      if (path === "/api/v1/notifications/endpoints") return Response.json({ ok: true, endpoint: { endpointId: "nep_1" } });
      return Response.json({ ok: true });
    }));
    render(<WebPushCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Enable browser push" }));
    await screen.findByText("Browser push is on");
    expect(window.navigator.serviceWorker.register).toHaveBeenCalledWith("/app/push-sw.js", { scope: "/app/" });
    const registration = requests.find((request) => request.path === "/api/v1/notifications/endpoints");
    expect(registration?.body).toContain("https://push.example.test/subscription-secret");
    expect(registration?.body).toContain("auth");
    expect(registration?.body).toContain("p256dh");
    expect(document.body.textContent).not.toContain("subscription-secret");
    expect(document.body.textContent).not.toContain("p256dh");
    expect(mocks.registration.pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: expect.any(Uint8Array),
    });
  });

  it("explains unsupported browsers and denied permission without a network registration", async () => {
    render(<WebPushCard />);
    expect(await screen.findByText("Browser push unavailable")).toBeTruthy();
    cleanup();
    installPushMocks("denied");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true })));
    render(<WebPushCard />);
    expect(await screen.findByText("Notifications blocked")).toBeTruthy();
  });
});
