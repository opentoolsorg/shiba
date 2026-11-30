import { describe, expect, it, vi } from "vitest";
import { Shiba } from "../src/client.js";

describe("same-origin SDK mode", () => {
  it("omits Authorization when no API key is configured", async () => {
    const fetchImpl = vi.fn(async () => Response.json({ agents: [] }));
    const sdk = new Shiba({ baseUrl: "https://shiba.test", fetch: fetchImpl });
    await sdk.employees.list();
    const init = fetchImpl.mock.calls[0]?.[1] as RequestInit;
    expect((init.headers as Record<string, string>).authorization).toBeUndefined();
  });
});
