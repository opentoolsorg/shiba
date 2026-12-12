import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";

const script = stripTypeScriptTypes(readFileSync(new URL("../browser/session-bootstrap.ts", import.meta.url), "utf8"));

it("starts the dashboard identity request before the application bundle", () => {
  const calls: Array<[string, RequestInit?]> = [];
  const response = Promise.resolve(new Response(null, { status: 401 }));
  const context = {
    AbortSignal,
    fetch: (url: string, init?: RequestInit) => {
      calls.push([url, init]);
      return response;
    },
  };
  runInNewContext(script, context);
  expect(calls).toHaveLength(1);
  expect(calls[0]?.[0]).toBe("/api/whoami");
  expect(calls[0]?.[1]).toMatchObject({ cache: "no-store", credentials: "same-origin", redirect: "manual" });
  const holder = context as typeof context & { __shibaWhoamiBootstrap?: { createdAt: number; promise: Promise<Response> } };
  expect(holder.__shibaWhoamiBootstrap?.promise).toBe(response);
  expect(typeof holder.__shibaWhoamiBootstrap?.createdAt).toBe("number");
});
