import { describe, expect, it } from "vitest";
import { Shiba, ShibaApiError } from "../src/index.js";
import { redactSecrets } from "../src/errors.js";
import { startMockShiba } from "./mock-server.js";

describe("@shiba/sdk client", () => {
  it("lists threads against the mock server", async () => {
    const mock = await startMockShiba();
    const shiba = new Shiba({ baseUrl: mock.baseUrl, apiKey: "shk_test_key" });
    const threads = await shiba.threads.list();
    expect(threads[0]?.threadId).toBe("t1");
    await mock.close();
  });

  it("auto-fills requestId on create", async () => {
    const mock = await startMockShiba();
    const shiba = new Shiba({ baseUrl: mock.baseUrl, apiKey: "shk_test_key" });
    const created = await shiba.threads.create({ repoUrl: "https://github.com/a/r", task: "hi" });
    expect(created.approvalId).toBe("a1");
    await mock.close();
  });

  it("streams SSE events", async () => {
    const mock = await startMockShiba();
    const shiba = new Shiba({ baseUrl: mock.baseUrl, apiKey: "shk_test_key" });
    const events = [];
    for await (const event of shiba.threads.stream("t1", { reconnect: false })) {
      events.push(event);
    }
    expect((events[0] as { type?: string })?.type).toBe("run.completed");
    await mock.close();
  });

  it("redacts secrets in errors", async () => {
    const mock = await startMockShiba();
    const shiba = new Shiba({ baseUrl: mock.baseUrl, apiKey: "shk_secret_value_12345678" });
    await expect(shiba.threads.list()).rejects.toBeInstanceOf(ShibaApiError);
    expect(redactSecrets("token shk_secret_value_12345678")).not.toContain("shk_secret");
    expect(redactSecrets("device eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.c2lnbmF0dXJldmFsdWU")).not.toContain("eyJhbGci");
    expect(redactSecrets("refresh shdr_device_refresh_value")).not.toContain("shdr_device");
    await mock.close();
  });
});

describe("typed mobile run, event, subagent, and artifact responses", () => {
  it("downloads authenticated artifact bytes and verifies SHA-256", async () => {
    const bytes = new TextEncoder().encode("artifact bytes");
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const sha256 = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    const mock = await startMockShiba({
      routes(req, res) {
        if (!String(req.headers.authorization).includes("shk_test")) {
          res.writeHead(401).end();
          return;
        }
        const url = new URL(req.url ?? "/", "http://localhost");
        if (url.pathname === "/api/v1/threads/t1/artifacts") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              ok: true,
              threadId: "t1",
              artifacts: [
                { index: 0, path: "out.txt", mediaType: "text/plain", bytes: bytes.length, sha256 },
              ],
            }),
          );
          return;
        }
        if (url.pathname === "/api/v1/threads/t1/artifacts/0/content") {
          res.writeHead(200, { "content-type": "text/plain" });
          res.end(bytes);
          return;
        }
        res.writeHead(404).end();
      },
    });
    const shiba = new Shiba({ baseUrl: mock.baseUrl, apiKey: "shk_test_key" });
    const artifact = await shiba.artifacts.content("t1", 0);
    expect(new TextDecoder().decode(artifact.bytes)).toBe("artifact bytes");
    expect(artifact.sha256).toBe(sha256);
    await mock.close();
  });

  it("exposes typed run, subagent, and event methods", async () => {
    const mock = await startMockShiba({
      routes(req, res) {
        if (!String(req.headers.authorization).includes("shk_test")) {
          res.writeHead(401).end();
          return;
        }
        const url = new URL(req.url ?? "/", "http://localhost");
        const json = (value: unknown) => {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(value));
        };
        if (url.pathname === "/api/v1/threads/t1/runs")
          return json({
            ok: true,
            nextCursor: null,
            runs: [
              {
                id: "t1",
                threadId: "t1",
                status: "completed",
                createdAt: "1",
                startedAt: null,
                finishedAt: "2",
              },
            ],
          });
        if (url.pathname === "/api/v1/threads/t1/subagents")
          return json({ items: [], cursor: null });
        if (url.pathname === "/api/v1/events/head") return json({ ok: true, cursor: "9" });
        if (url.pathname === "/api/v1/events")
          return json({ ok: true, events: [], hasMore: false, nextCursor: "9" });
        res.writeHead(404).end();
      },
    });
    const shiba = new Shiba({ baseUrl: mock.baseUrl, apiKey: "shk_test_key" });
    expect((await shiba.runs.list("t1")).runs[0]?.status).toBe("completed");
    expect((await shiba.subagents.list("t1")).items).toEqual([]);
    expect((await shiba.events.head()).cursor).toBe("9");
    expect((await shiba.events.list({ cursor: "1", types: ["run.completed"] })).nextCursor).toBe(
      "9",
    );
    await mock.close();
  });
});
