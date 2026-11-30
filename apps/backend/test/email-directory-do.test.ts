import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { fakeSqlStorage } from "./fixtures/do-sql-storage.js";
import type { Env } from "../src/env.js";
import { EmailDirectory, claimEmployeeEmail, emailDirectoryStub, lookupEmployeeEmail, normalizeEmployeeEmailAddress, releaseEmployeeEmail } from "../src/email-directory-do.js";

function harness() {
  const db = new DatabaseSync(":memory:");
  const ctx = {
    id: { name: "__email_directory__", toString: () => "id", equals: () => false },
    storage: fakeSqlStorage(db),
    blockConcurrencyWhile: async (fn: () => Promise<unknown>) => fn(),
    waitUntil: () => {},
  };
  const env = {} as Env;
  const object = new EmailDirectory(ctx as unknown as DurableObjectState, env);
  const stub = { fetch: (request: Request) => object.fetch(request) };
  env.EmailDirectory = {
    idFromName: (name: string) => ({ name }),
    get: () => stub,
  } as unknown as DurableObjectNamespace;
  return { env, stub };
}

describe("EmailDirectory DO", () => {
  it("claims, looks up, and releases exactly one enabled employee address", async () => {
    const { env } = harness();
    const entry = await claimEmployeeEmail(env, { address: "scout@agents.example.com", orgId: "org-a", agentId: "cag-1" });
    expect(entry).toMatchObject({ address: "scout@agents.example.com", orgId: "org-a", agentId: "cag-1" });
    expect(await lookupEmployeeEmail(env, "scout@agents.example.com")).toMatchObject({ agentId: "cag-1" });
    await releaseEmployeeEmail(env, { address: "scout@agents.example.com", orgId: "org-a", agentId: "cag-1" });
    expect(await lookupEmployeeEmail(env, "scout@agents.example.com")).toBeNull();
  });

  it("atomically refuses another employee's claim and deletion is ownership-scoped", async () => {
    const { env } = harness();
    await claimEmployeeEmail(env, { address: "scout@agents.example.com", orgId: "org-a", agentId: "cag-1" });
    await expect(claimEmployeeEmail(env, { address: "scout@agents.example.com", orgId: "org-a", agentId: "cag-2" })).rejects.toThrow("email_address_taken");
    await releaseEmployeeEmail(env, { address: "scout@agents.example.com", orgId: "org-b", agentId: "cag-2" });
    expect(await lookupEmployeeEmail(env, "scout@agents.example.com")).toMatchObject({ agentId: "cag-1" });
  });

  it("accepts a single-letter employee local part", () => {
    expect(normalizeEmployeeEmailAddress("a@agents.example.com")).toBe("a@agents.example.com");
  });

  it("uses one reserved singleton stub name", () => {
    const { env } = harness();
    expect(emailDirectoryStub(env)).toBeDefined();
  });
});
