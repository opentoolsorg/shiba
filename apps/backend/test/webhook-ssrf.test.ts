import { describe, expect, it } from "vitest";
import { validateWebhookDestination } from "../src/webhooks/ssrf.js";

describe("webhook SSRF guard", () => {
  it("rejects non-https URLs", () => {
    expect(validateWebhookDestination("http://example.com/hook").ok).toBe(false);
  });

  it("rejects private loopback URLs", () => {
    expect(validateWebhookDestination("http://127.0.0.1/hook").ok).toBe(false);
    expect(validateWebhookDestination("https://127.0.0.1/hook").ok).toBe(false);
  });

  it.each([
    "https://[::1]/hook",
    "https://[fd00::1]/hook",
    "https://[fe80::1]/hook",
    "https://[::ffff:169.254.169.254]/hook",
    "https://[::ffff:0:127.0.0.1]/hook",
    "https://[::10.0.0.1]/hook",
    "https://[64:ff9b:1::10.0.0.1]/hook",
    "https://[2002:7f00:1::]/hook",
    "https://[2001:0:7f00:1::]/hook",
    "https://[fec0::1]/hook",
  ])("rejects the private IPv6 address in %s", (url) => {
    expect(validateWebhookDestination(url).ok).toBe(false);
  });

  it("rejects a blocked host that ends with a dot", () => {
    expect(validateWebhookDestination("https://worker.example.workers.dev./hook").ok).toBe(false);
  });

  it("accepts public https endpoints", () => {
    expect(validateWebhookDestination("https://hooks.example.com/shiba").ok).toBe(true);
    expect(validateWebhookDestination("https://[2606:4700:4700::1111]/hook").ok).toBe(true);
  });
});