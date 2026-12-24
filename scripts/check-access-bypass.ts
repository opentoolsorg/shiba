#!/usr/bin/env node
/**
 * Compares ACCESS_BYPASS_PATHS with the paths that the Worker itself exempts
 * from Access identity. A bypassed path without an exemption answers 401 to
 * machine callers. A signature route without a bypass gets 403 at the edge.
 */
import { readFileSync } from "node:fs";
import { ACCESS_BYPASS_PATHS } from "./stage-config.ts";

const problems = [];
// The modules that the entrypoint's ordered auth dispatch reaches.
const indexText = ["index.ts", "request-auth.ts", "mcp-routes.ts", "routes/handlers.ts"]
  .map((file) => readFileSync(new URL(`../apps/backend/src/${file}`, import.meta.url), "utf8"))
  .join("\n")
  .replace(/"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (match) => (match.startsWith("/") ? "" : match));
const literalsIn = (text, name) => {
  const match = new RegExp(name + "\\s*=\\s*\\[([\\s\\S]*?)\\]").exec(text);
  return match ? [...match[1].matchAll(/"([^"]+)"/g)].map((row) => row[1]) : [];
};
const signaturePaths = new Set(literalsIn(indexText, "SIGNATURE_AUTHENTICATED"));
const hasMcpRule = /isMcpPath\s*\(/.test(indexText);
const hasV1Rule = /isV1ApiPath\s*\(/.test(indexText);
const hasLocalRuntimeRule = /isLocalRuntimePath\s*\(/.test(indexText);
const hasAgentHostRule = /startsWith\("\/api\/agent-host\/"\)/.test(indexText);
const hasSlackEmployeeRule = /SLACK_EMPLOYEE_EVENTS_PATH\.test\(/.test(indexText);
const hasAutomationRule = /parseAutomationWebhookPath\s*\(/.test(indexText);
const hasPublicWaitlistRule = /isPublicRequest\s*\(/.test(indexText);
const hasArtifactDownloadRule = /handleArtifactDownload\s*\(request,\s*env\)/.test(indexText);
for (const path of ACCESS_BYPASS_PATHS) {
  if (signaturePaths.has(path)) continue;
  if ((path === "/mcp" || path === "/mcp/*") && hasMcpRule) continue;
  if ((path === "/api/v1" || path === "/api/v1/*") && hasV1Rule) continue;
  if ((path === "/api/local" || path === "/api/local/*") && hasLocalRuntimeRule) continue;
  if (path === "/api/agent-host/*" && hasAgentHostRule) continue;
  if (path === "/api/slack/employees/*" && hasSlackEmployeeRule) continue;
  if (path === "/api/artifacts/download" && hasArtifactDownloadRule) continue;
  if (path === "/api/automations/*/trigger" && hasAutomationRule) continue;
  if (path === "/api/hooks/*" && /hooks/.test(indexText) && hasAutomationRule) continue;
  if ((path === "/api/waitlist" || path === "/internal/health") && hasPublicWaitlistRule) continue;
  problems.push(`ACCESS_BYPASS_PATHS "${path}" has no Worker auth exemption in apps/backend/src/index.ts`);
}
for (const path of signaturePaths) {
  if (!ACCESS_BYPASS_PATHS.includes(path)) {
    problems.push(`SIGNATURE_AUTHENTICATED "${path}" is missing from ACCESS_BYPASS_PATHS — machine callers will 403 at the edge`);
  }
}
if (signaturePaths.size === 0) problems.push("SIGNATURE_AUTHENTICATED was not found in the Worker source");

if (problems.length > 0) {
  for (const line of problems) console.error(`check-access-bypass: ${line}`);
  process.exit(1);
}
console.log(`check-access-bypass: ${ACCESS_BYPASS_PATHS.length} bypassed paths match the Worker's own exemptions`);
