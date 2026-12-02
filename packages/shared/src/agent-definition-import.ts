import { z } from "zod";
import { CUSTOM_AGENT_ROLE_TEMPLATE_IDS } from "./custom-agents.js";
import type { EmployeeBundle, EmployeeBundleToolGrant } from "./employee-bundles.js";

export const AGENT_DEFINITION_SOURCE_FORMATS = ["claude-code", "codex", "cursor", "openclaw"] as const;
export type AgentDefinitionSourceFormat = (typeof AGENT_DEFINITION_SOURCE_FORMATS)[number];

export const AGENT_DEFINITION_IMPORT_MAX_FILES = 12;
export const AGENT_DEFINITION_IMPORT_MAX_FILE_CHARS = 64_000;

const bounded = (max: number) => z.string().trim().min(1).max(max);

export const agentDefinitionFileSchema = z.object({
  path: bounded(240),
  content: z.string().max(AGENT_DEFINITION_IMPORT_MAX_FILE_CHARS),
}).strict();
export type AgentDefinitionFile = z.infer<typeof agentDefinitionFileSchema>;

/** Browser/Worker wire input for a static agent-definition translation. */
export const agentDefinitionImportInputSchema = z.object({
  sourceFormat: z.enum(AGENT_DEFINITION_SOURCE_FORMATS).optional(),
  agentId: bounded(100).optional(),
  name: bounded(120).optional(),
  roleTemplateId: z.enum(CUSTOM_AGENT_ROLE_TEMPLATE_IDS).optional(),
  files: z.array(agentDefinitionFileSchema).min(1).max(AGENT_DEFINITION_IMPORT_MAX_FILES),
}).strict();
export type AgentDefinitionImportInput = z.infer<typeof agentDefinitionImportInputSchema>;

export interface AgentDefinitionTranslation {
  sourceFormat: AgentDefinitionSourceFormat;
  recipe: EmployeeBundle;
  toolGrants: EmployeeBundleToolGrant[];
  notes: string[];
  warnings: string[];
  unsupported: string[];
}

/** Browser-safe translation metadata returned beside an employee-bundle preview. */
export interface AgentDefinitionTranslationNotice {
  sourceFormat: AgentDefinitionSourceFormat;
  toolGrants: EmployeeBundleToolGrant[];
  notes: string[];
  warnings: string[];
  unsupported: string[];
}
