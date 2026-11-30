import type { EmployeeBundle } from "./employee-bundles.js";

/** Declarative package formats accepted by the static import translator. */
export const AGENT_PACKAGE_SOURCE_FORMATS = ["openclaw", "hermes", "grok", "chatgpt", "agent-plugins"] as const;
export type AgentPackageSourceFormat = (typeof AGENT_PACKAGE_SOURCE_FORMATS)[number];

export interface AgentPackageRemoteMcp {
  name: string;
  transport: "streamable-http";
  url: string;
  configurationRequired: string[];
}

/** Preview payload: a translated employee bundle plus explicit loss/unsupported report. */
export interface AgentPackageTranslation {
  sourceFormat: AgentPackageSourceFormat;
  recipe: EmployeeBundle;
  remoteMcp: AgentPackageRemoteMcp[];
  warnings: string[];
  unsupported: string[];
}

/** Browser-safe translation metadata returned beside an employee-bundle preview. */
export interface AgentPackageTranslationNotice {
  sourceFormat: AgentPackageSourceFormat;
  remoteMcp: AgentPackageRemoteMcp[];
  warnings: string[];
  unsupported: string[];
}
