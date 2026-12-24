/**
 * Shared plumbing for user-requested live "Test connection" probes.
 *
 * A probe makes one read-only call with an existing credential path and
 * reports a plain-language outcome. It never returns credentials or upstream
 * response bodies, and it is rate limited per connection behind an owner-scoped
 * aggregate ceiling so a button cannot become an upstream quota drain.
 */
import type { ConnectionTestCode, ConnectionTestResult, ConnectorAccountTestInput, IntegrationProviderConnection } from "@shiba/shared";
import type { Env } from "./env.js";
import { sha256Hex } from "./agent-tokens.js";
import type { ConnectorProvider } from "./ports/connector/provider.js";
import { ConnectorProviderError } from "./ports/connector/errors.js";

/** In-isolate fallback when the CONNECTION_TEST_RATE_LIMIT binding is absent. */
const FALLBACK_COOLDOWN_MS = 10_000;
const FALLBACK_MAX_KEYS = 1_000;
const recentTests = new Map<string, number>();

export function passed(detail: string, checkedAt = Date.now()): ConnectionTestResult {
  return { ok: true, status: "passed", checkedAt, detail };
}

export function failed(code: ConnectionTestCode, detail: string, checkedAt = Date.now()): ConnectionTestResult {
  return { ok: false, status: code === "unsupported" ? "unsupported" : "failed", checkedAt, detail, code };
}

/** Results are always 200 except a rate-limit refusal, so the UI can show the reason. */
export function connectionTestResponse(result: ConnectionTestResult): Response {
  return Response.json(result, {
    status: result.code === "rate_limited" ? 429 : 200,
    headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" },
  });
}

/**
 * Admit one probe for `connectionKeys` (already owner/workspace scoped by the
 * caller). Multiple keys apply hierarchical limits, such as an owner aggregate
 * plus the selected connection. Returns a refusal when any bucket was used too recently.
 */
export async function admitConnectionTest(
  env: Pick<Env, "CONNECTION_TEST_RATE_LIMIT">,
  connectionKeys: string | readonly string[],
  now = Date.now(),
): Promise<ConnectionTestResult | null> {
  const keys = [...new Set(Array.isArray(connectionKeys) ? connectionKeys : [connectionKeys])];
  const refusal = failed("rate_limited", "This connection was tested moments ago. Wait a minute and try again.", now);
  for (const connectionKey of keys) {
    const key = `connection-test:${await sha256Hex(connectionKey)}`;
    if (env.CONNECTION_TEST_RATE_LIMIT) {
      if (!(await env.CONNECTION_TEST_RATE_LIMIT.limit({ key })).success) return refusal;
      continue;
    }
    const last = recentTests.get(key);
    if (last !== undefined && now - last < FALLBACK_COOLDOWN_MS) return refusal;
    if (recentTests.size >= FALLBACK_MAX_KEYS) recentTests.clear();
    recentTests.set(key, now);
  }
  return null;
}

/** Test-only reset for the in-isolate cooldown. */
export function resetConnectionTestCooldownForTests(): void {
  recentTests.clear();
}

function connectorLabel(provider: ConnectorProvider): string {
  return provider.adapterId === "composio" ? "Composio" : "The connector service";
}

function stateResult(provider: ConnectorProvider, connection: IntegrationProviderConnection, checkedAt: number): ConnectionTestResult {
  const label = connectorLabel(provider);
  if (connection.reconnectSupported === false && (connection.executionReady === false || connection.connectionState !== "active")) {
    return failed("unsupported", connection.unavailableReason ?? `${label} cannot verify the ${connection.providerKey} account through a user reconnect. Ask the operator who manages the account to check it.`, checkedAt);
  }
  if (connection.connectionState === "reauth_required") {
    return failed("expired_or_revoked", `${label} reports the ${connection.providerKey} sign-in has expired. Reconnect to restore access.`, checkedAt);
  }
  if (connection.executionReady === false || connection.connectionState === "unavailable") {
    return failed("expired_or_revoked", `${label} reports the ${connection.providerKey} authorization is disabled or revoked. Reconnect to restore access.`, checkedAt);
  }
  return passed(
    `${label} confirmed the ${connection.providerKey} account is active just now. No action was run in ${connection.providerKey}; individual actions can still fail if a permission is missing.`,
    checkedAt,
  );
}

/**
 * Live, read-only probe for one owned app account: re-read the account from the
 * connector service through the existing port. Never executes an app action.
 */
export async function testConnectorAccount(
  provider: ConnectorProvider,
  args: ConnectorAccountTestInput & { userId: string; workspaceId?: string; authorizationFingerprint?: string },
  now: () => number = Date.now,
): Promise<ConnectionTestResult> {
  if (provider.adapterId === "none" || !provider.capabilities.configured) {
    return failed("unsupported", "App connections are not set up on this deployment, so there is nothing to test.", now());
  }
  try {
    const rows = await provider.listConnections({
      userId: args.userId,
      includeUnavailable: true,
      ...(args.workspaceId !== undefined ? { workspaceId: args.workspaceId } : {}),
    });
    const checkedAt = now();
    const selected = rows.find((row) => row.id === args.connectionId && row.providerKey === args.providerKey);
    if (!selected) {
      return failed("not_connected", `No ${args.providerKey} account was found. It may have been disconnected or revoked; connect it again.`, checkedAt);
    }
    if (args.authorizationFingerprint !== undefined && selected.authorizationFingerprint !== args.authorizationFingerprint) {
      return failed("account_changed", `The ${args.providerKey} account behind this connection was replaced after it was shared. Disconnect it and share it again with fresh consent.`, checkedAt);
    }
    return stateResult(provider, selected, checkedAt);
  } catch (error) {
    const checkedAt = now();
    const label = connectorLabel(provider);
    if (error instanceof ConnectorProviderError) {
      if (error.code === "rate_limited") return failed("rate_limited", `${label} is rate limiting requests. Try again in a minute.`, checkedAt);
      if (error.code === "not_configured") return failed("not_configured", `${label} is not fully configured on this deployment. Ask an operator to finish setup.`, checkedAt);
      if (error.code === "auth_expired" || error.code === "forbidden") {
        return failed("not_configured", `This deployment's ${label} credentials were rejected, so no account could be checked. Ask an operator to update them.`, checkedAt);
      }
    }
    return failed("unreachable", `${label} could not be reached. Try again shortly.`, checkedAt);
  }
}
