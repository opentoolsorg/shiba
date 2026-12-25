/**
 * Load self-hosted sandbox provider plugins (before any run uses sandboxes).
 *
 * Set `SHIBA_SANDBOX_PLUGIN` to a module id that calls `registerSandboxProvider`
 * from `@shiba/sandbox` (see docs/sandbox-custom-provider.md).
 */
import { flag } from "../config/flags.js";

export async function loadSandboxPlugins(env: { SHIBA_SANDBOX_PLUGIN?: string }): Promise<void> {
  const plugin = flag(env, "SHIBA_SANDBOX_PLUGIN")?.trim();
  if (!plugin) return;
  await import(/* @vite-ignore */ plugin);
}

void loadSandboxPlugins(
  typeof process !== "undefined" ? (process.env as { SHIBA_SANDBOX_PLUGIN?: string }) : {},
).catch(() => undefined);
