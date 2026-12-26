import { registerIntegrationTools } from "./mcp-integration-tools.js";
/** Shared registration point used by both MCP serving and capability discovery. */
import type { Env } from "./env.js";
import type { ToolRegistry } from "./mcp-gateway.js";
import { registerEmailTools } from "./mcp-email-tools.js";
import { registerGmailTools } from "./mcp-gmail-tools.js";
import { registerExtensionSkillMcpTools } from "./extension-skills-tools.js";
import { registerMemoryTools } from "./mcp-memory-tools.js";
import { registerComputerTools } from "./mcp-computer-tools.js";
import { registerRunTools } from "./mcp-run-tools.js";
import { registerMcpServeTools } from "./mcp-serve.js";
import { registerScreenTools } from "./mcp-screen-tools.js";
import { registerNotesTools } from "./mcp-notes-tools.js";
import { registerTaskTools } from "./mcp-task-tools.js";
import { registerAgentMediaMcpTools, registerEmployeeBrowserTools } from "./tools/register-mcp.js";
import { registerPublishPageTool } from "./pages/publish-page-tool.js";

/** Register precisely the set of built-in handlers served on `/mcp`. */
export function registerAllMcpTools(registry: ToolRegistry, env: Env): void {
  registerIntegrationTools(registry, env);
  registerExtensionSkillMcpTools(registry, env);
  registerEmailTools(registry, env);
  registerGmailTools(registry);
  registerMemoryTools(registry, env);
  registerMcpServeTools(registry, env);
  registerRunTools(registry, env);
  registerComputerTools(registry, env);
  registerScreenTools(registry, env);
  registerNotesTools(registry, env);
  registerTaskTools(registry, env);
  registerAgentMediaMcpTools(registry, env);
  registerPublishPageTool(registry, env);
}

/** The tools that an employee can use: everything on `/mcp`, and the browser tools that need an employee's policy check. */
export function registerEmployeeTools(registry: ToolRegistry, env: Env): void {
  registerAllMcpTools(registry, env);
  registerEmployeeBrowserTools(registry, env);
}
