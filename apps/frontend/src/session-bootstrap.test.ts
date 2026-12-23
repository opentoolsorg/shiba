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

const account = "owner@example.com";
const team = `ws_${"a".repeat(24)}`;
/** The addresses that the script asks for on `page`, with the workspace that each one names. */
function requests(stored: Record<string, string>, page: string): string[] {
  const calls: string[] = [];
  const url = new URL(page, "https://shiba.test");
  runInNewContext(script, {
    AbortSignal,
    fetch: (path: string, init: { headers?: Record<string, string> }) => {
      calls.push([path, init.headers?.["X-Shiba-Workspace"]].filter(Boolean).join("@"));
      return Promise.resolve(new Response(null));
    },
    localStorage: { getItem: (key: string) => stored[key] ?? null },
    location: { pathname: url.pathname, search: url.search, hash: url.hash },
  });
  return calls;
}
const signedIn = { "shiba:signed-in-account": account };
const inTeam = { ...signedIn, [`shiba:team-workspace:${encodeURIComponent(account)}`]: team };
const inPersonal = { ...signedIn, [`shiba:personal-workspace:${encodeURIComponent(account)}`]: "1" };

it.each<[string, Record<string, string>, string, string[]]>([
  ["nothing more for a browser without a signed-in account", { [`shiba:team-workspace:${encodeURIComponent(account)}`]: team }, "/app/", []],
  ["the last team's reads", inTeam, "/app/", ["/api/workspaces", `/api/custom-agents@${team}`, `/api/workspaces/${team}/work@${team}`]],
  ["the personal reads", inPersonal, "/app/", ["/api/workspaces", "/api/custom-agents", "/api/sessions", "/api/runs?view=summary"]],
  ["no list of runs on a page that shows no thread first", inPersonal, "/work/", ["/api/workspaces", "/api/custom-agents", "/api/sessions"]],
  ["only the directory while no workspace is chosen", signedIn, "/app/", ["/api/workspaces"]],
  ["only the directory for a link that names its own workspace", inTeam, `/threads/?workspace=ws_${"b".repeat(24)}`, ["/api/workspaces"]],
  ["nothing more for an invitation link", inTeam, `/app/?view=team&invite=1#invite=${"c".repeat(64)}`, []],
  ["nothing more on a page that is not the dashboard", inTeam, "/auth/reset", []],
])("asks beside the session check for %s", (_name, stored, page, expected) => {
  expect(requests(stored, page)).toEqual(["/api/whoami", ...expected]);
});
