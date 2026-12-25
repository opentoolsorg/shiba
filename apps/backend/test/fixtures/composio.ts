import { createHash } from "node:crypto";
import { vi } from "vitest";

export const COMPOSIO_FIXTURE_ENV = { COMPOSIO_API_KEY: "fixture-composio-key", COMPOSIO_API_BASE_URL: "http://127.0.0.1" };

export interface ComposioFixtureAccount {
  id: string;
  user_id: string;
  toolkit: { slug: string };
  auth_config: { id: string; auth_scheme: string };
  status: string;
  is_disabled: boolean;
  data: { displayName: string };
}

const digest = (text: string) => createHash("sha256").update(text).digest("hex");
/** The user id that Shiba sends for a person (`u_`) or a team workspace (`w_`). */
export const composioFixtureUser = (scope: "user" | "workspace", id: string) => `${scope === "user" ? "u" : "w"}_${digest(`shiba:composio:${scope}:v1:${id}`).slice(0, 32)}`;
/** The consent fingerprint of an account. Its connection id is `cmp_<fingerprint>`. */
export const composioFixtureFingerprint = (account: ComposioFixtureAccount) =>
  digest(JSON.stringify([account.user_id, account.toolkit.slug, account.id, account.auth_config.id]));

export function composioFixtureAccount(user: string, toolkit: string, id: string, displayName: string, status = "ACTIVE"): ComposioFixtureAccount {
  return { id, user_id: user, toolkit: { slug: toolkit }, auth_config: { id: `ac_${toolkit}`, auth_scheme: "OAUTH2" }, status, is_disabled: false, data: { displayName } };
}

/**
 * In-memory Composio with one app and one action, `<service>.create_issue` unless the test names another.
 * It replaces only the HTTP of the Composio API. No sign-in, account or vendor is contacted.
 */
export function composioFixture(service = "github", inputSchema: Record<string, unknown> = { type: "object", properties: { title: { type: "string" } } }, action = "create_issue") {
  const accounts: ComposioFixtureAccount[] = [];
  /** Arguments of each action request that Shiba sent, also when it names a wrong account. */
  const effects: unknown[] = [];
  const hooks: { afterAccountRead?: () => void; action?: () => Response | Promise<Response> } = {};
  const toolSlug = `${service.toUpperCase()}_${action.toUpperCase()}`;
  const toolkit = { slug: service, name: "Fixture app", composio_managed_auth_schemes: ["OAUTH2"], auth_config_details: [{ mode: "OAUTH2" }], meta: { description: "Fixture app" } };
  const tool = { slug: toolSlug, name: "Create issue", description: "Fixture write", toolkit: { slug: service }, input_parameters: inputSchema };
  let links = 0;
  const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input)), method = init?.method ?? "GET", path = `${method} ${url.pathname}`;
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, string> : {};
    if (path === "GET /connected_accounts") {
      const items = structuredClone(accounts.filter((account) => url.searchParams.getAll("user_ids").includes(account.user_id)));
      const after = hooks.afterAccountRead;
      hooks.afterAccountRead = undefined;
      after?.();
      return Response.json({ items, next_cursor: null });
    }
    if (path === "GET /toolkits") return Response.json({ items: [toolkit], next_cursor: null, total_items: 1 });
    if (path === `GET /toolkits/${service}`) return Response.json(toolkit);
    if (path === "GET /auth_configs") return Response.json({ items: [{ id: `ac_${service}`, auth_scheme: "OAUTH2", is_composio_managed: true, toolkit: { slug: service } }], next_cursor: null });
    if (path === "POST /connected_accounts/link") {
      // Composio lists the account at once, and it becomes ACTIVE when the person signs in.
      const account = composioFixtureAccount(body.user_id!, service, `ca_link_${links += 1}`, "Explicit workspace-shared account", "INITIATED");
      accounts.push(account);
      return Response.json({ redirect_url: `https://oauth.vendor.example/authorize?state=${account.id}`, link_token: "fixture-link", expires_at: "2099-01-01T00:00:00Z", connected_account_id: account.id });
    }
    if (method === "DELETE" && url.pathname.startsWith("/connected_accounts/")) {
      const index = accounts.findIndex((account) => url.pathname.endsWith(`/${account.id}`));
      if (index < 0) return Response.json({ error: { message: "Connected account not found" } }, { status: 404 });
      accounts.splice(index, 1);
      return Response.json({ success: true, revoke_job_id: "fixture-revoke-job" });
    }
    if (path === "GET /tools") return Response.json({ items: [tool], next_cursor: null });
    if (path === `GET /tools/${toolSlug}`) return Response.json(tool);
    if (path === `POST /tools/execute/${toolSlug}`) {
      effects.push(body.arguments);
      if (!accounts.some((account) => account.id === body.connected_account_id && account.user_id === body.user_id)) throw new Error("The action names an account of another user");
      return hooks.action?.() ?? Response.json({ successful: true, data: { id: "shared-result", title: "Created with exact consent" }, error: null });
    }
    throw new Error(`Unexpected Composio fixture request ${path}`);
  });
  return {
    accounts, effects, hooks, transport,
    /** Completes the newest sign-in that a person started. */
    signIn() { accounts.at(-1)!.status = "ACTIVE"; return accounts.at(-1)!; },
  };
}
