import type { Env } from "../../env.js";
import { OpenConnectorIntegrationProvider } from "../../adapters/connector/openconnector/provider.js";
import { NoneConnectorProvider } from "../../adapters/connector/none/provider.js";
import { ComposioConnectorProvider } from "../../adapters/connector/composio/provider.js";
import type { ConnectorProvider } from "./provider.js";
import type { FetchImpl } from "./types.js";

export interface ConnectorDependencies {
  provider?: ConnectorProvider;
  fetchImpl?: FetchImpl;
}

/** Composition boundary: supply a port directly or select an adapter from configuration. */
export function createConnectorProvider(env: Env, dependencies: ConnectorDependencies = {}): ConnectorProvider {
  if (dependencies.provider) return dependencies.provider;
  const selected = env.CONNECTOR_PROVIDER?.trim().toLowerCase();
  if (selected === "composio") return new ComposioConnectorProvider({ env, fetchImpl: dependencies.fetchImpl });
  if (selected && selected !== "openconnector") return new NoneConnectorProvider();
  if (selected === "openconnector") return new OpenConnectorIntegrationProvider({ env, fetchImpl: dependencies.fetchImpl });
  // Migration-safe legacy fallback: only existing deployments with actual
  // OpenConnector configuration keep the unswitched legacy adapter. Every
  // other unset selector means Composio, matching new deployment config.
  if (env.OPEN_CONNECTOR || env.OPEN_CONNECTOR_URL || env.OPEN_CONNECTOR_ADMIN_TOKEN || env.OPEN_CONNECTOR_RUNTIME_TOKEN) {
    return new OpenConnectorIntegrationProvider({ env, fetchImpl: dependencies.fetchImpl });
  }
  return new ComposioConnectorProvider({ env, fetchImpl: dependencies.fetchImpl });
}

// Only a context key is shared. Each environment owns its injected provider.
let contextKey = Symbol("connector-context");
export function getIntegrationProvider(env: Env): ConnectorProvider {
  const context = env as Env & { [key: symbol]: ConnectorProvider | undefined };
  const key = contextKey;
  const existing = Object.hasOwn(context, key) ? context[key] : undefined;
  if (existing) return existing;
  const provider = createConnectorProvider(env);
  Object.defineProperty(context, key, { value: provider, configurable: true });
  return provider;
}

/** Compatibility helper: invalidate context keys without retaining provider instances. */
export function resetIntegrationProviderCacheForTests(): void {
  contextKey = Symbol("connector-context");
}
