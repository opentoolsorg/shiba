import { SCOPES, type Scope, type TokenRecord } from "./agent-tokens.js";

/**
 * Scopes the shared cross-user principal must never hold.
 *
 * `gmail:read` is personal mailbox access. `knowledge:write`, `tasks:read` and
 * `tasks:write` reach the employee notes and task tools, whose Ask level and
 * exact-payload approval live in the employee tool dispatch route, not in the
 * handlers. A principal that reaches the registry directly would bypass that
 * gate, so it holds none of them.
 */
const ORCHESTRATOR_EXCLUDED_SCOPES: readonly Scope[] = ["admin:tokens", "gmail:read", "knowledge:write", "tasks:read", "tasks:write"];
export const ORCHESTRATOR_SCOPES: Scope[] = SCOPES.filter((s) => !ORCHESTRATOR_EXCLUDED_SCOPES.includes(s));

export const ORCHESTRATOR_PRINCIPAL: TokenRecord = {
  principal: "orchestrator-agent",
  scopes: ORCHESTRATOR_SCOPES,
  created: 0,
  revoked: false,
};