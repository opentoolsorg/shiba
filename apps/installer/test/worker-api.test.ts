import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.ts";
import { InstallerSession } from "../src/installer-do.ts";
import type { DurableObjectNamespaceLike, InstallerEnv } from "../src/worker-types.ts";
import { MemoryDurableObjectState, TEST_KEY, testConfig } from "./helpers.ts";

function testNamespace() {
  const objects = new Map<string, InstallerSession>();
  return {
    idFromName(name: string) {
      return { toString: () => name };
    },
    get(id: { toString(): string }) {
      const key = id.toString();
      return {
        async fetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
          let object = objects.get(key);
          if (!object) {
            object = new InstallerSession(new MemoryDurableObjectState(), testEnv());
            objects.set(key, object);
          }
          return object.fetch(new Request(input, init));
        },
      };
    },
  } satisfies DurableObjectNamespaceLike;
}

function testEnv(): InstallerEnv {
  return {
    INSTALLER_TOKEN_KEY: TEST_KEY,
    CLOUDFLARE_OAUTH_CLIENT_ID: "",
  };
}

function envWithNamespace(): InstallerEnv {
  return { ...testEnv(), INSTALLER_SESSIONS: testNamespace() };
}

function executionContext() {
  return { waitUntil() {}, passThroughOnException() {} };
}

function cookieValue(header: string | null): string {
  return header?.split(";")[0] ?? "";
}

test("worker API mints signed HttpOnly session cookies and accepts them on later requests", async () => {
  const env = envWithNamespace();
  const created = await worker.fetch(
    new Request("https://installer.test/api/session", { method: "POST", body: "{}" }),
    env,
    executionContext(),
  );
  assert.equal(created.status, 200);
  const cookie = cookieValue(created.headers.get("set-cookie"));
  assert.match(cookie, /^shiba_installer_session=v1\./u);
  assert.match(created.headers.get("set-cookie") ?? "", /HttpOnly; Secure; SameSite=Lax/u);
  const snapshot = (await created.json()) as Record<string, unknown>;
  assert.equal(typeof snapshot.csrfToken, "string");

  const status = await worker.fetch(
    new Request("https://installer.test/api/session", { headers: { cookie } }),
    env,
    executionContext(),
  );
  assert.equal(status.status, 200);
  const statusBody = (await status.json()) as Record<string, unknown>;
  assert.equal(
    (statusBody.session as Record<string, unknown>).id,
    (snapshot.session as Record<string, unknown>).id,
  );
});

test("worker API rejects tampered session cookies and missing CSRF tokens", async () => {
  const env = envWithNamespace();
  const created = await worker.fetch(
    new Request("https://installer.test/api/session", { method: "POST", body: "{}" }),
    env,
    executionContext(),
  );
  const cookie = cookieValue(created.headers.get("set-cookie"));
  const snapshot = (await created.json()) as Record<string, unknown>;
  const csrf = String(snapshot.csrfToken);
  const tampered = `${cookie.slice(0, -1)}x`;
  const invalid = await worker.fetch(
    new Request("https://installer.test/api/session", { headers: { cookie: tampered } }),
    env,
    executionContext(),
  );
  assert.equal(((await invalid.json()) as Record<string, unknown>).session, null);

  const missingCsrf = await worker.fetch(
    new Request("https://installer.test/api/config", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify(testConfig()),
    }),
    env,
    executionContext(),
  );
  assert.equal(missingCsrf.status, 403);

  const configured = await worker.fetch(
    new Request("https://installer.test/api/config", {
      method: "POST",
      headers: { cookie, "content-type": "application/json", "x-installer-csrf": csrf },
      body: JSON.stringify(testConfig()),
    }),
    env,
    executionContext(),
  );
  assert.equal(configured.status, 200);
  const body = (await configured.json()) as Record<string, unknown>;
  assert.equal(
    (body.config as Record<string, unknown>).workerHost,
    "shiba-test.testsub.workers.dev",
  );
});
