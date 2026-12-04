/**
 * Built-in harness contract — the seam between the Worker-side harness
 * (`builtin.ts`) and Shiba's own agent script that runs inside the sandbox
 * (`builtin-agent-source.ts`). No vendor CLI is involved: the script is
 * written into the container at run time, the same way the ACP driver is.
 *
 * The script talks to the model through the existing egress proxy with the
 * dummy key, so the real BYOK credential never enters the container.
 */

/** Wire protocol the script speaks to the model provider. */
export type BuiltinProtocol = "openai-chat" | "anthropic-messages";

/** Run config embedded into the script as a JSON literal. */
export interface BuiltinRunConfig {
  /** Bare model id as the provider expects it (provider prefix stripped). */
  readonly model: string;
  readonly protocol: BuiltinProtocol;
  /** Full endpoint URL, e.g. `https://api.deepseek.com/chat/completions`. */
  readonly endpoint: string;
  /** Container env var holding the dummy key the egress proxy swaps. */
  readonly keyEnv: string;
  readonly task: string;
  /** Absolute workspace root; every file tool is confined to it. */
  readonly workdir: string;
  /** Hard cap on model turns before the script stops with an error. */
  readonly maxSteps: number;
  /** Per-command timeout for the run_command tool. */
  readonly commandTimeoutMs: number;
}

/**
 * One NDJSON line the script prints on stdout. Anything else on stdout is a
 * protocol error; diagnostics go to stderr.
 */
export type BuiltinAgentLine =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "tool"; readonly name: BuiltinToolName; readonly summary: string }
  | { readonly type: "tool_result"; readonly name: BuiltinToolName; readonly ok: boolean; readonly summary: string }
  | { readonly type: "usage"; readonly inputTokens?: number; readonly outputTokens?: number }
  | { readonly type: "error"; readonly message: string }
  | { readonly type: "done"; readonly summary: string };

/** Tools the script offers the model. */
export const BUILTIN_TOOL_NAMES = [
  "read_file",
  "write_file",
  "edit_file",
  "list_dir",
  "search",
  "run_command",
  "finish",
] as const;

export type BuiltinToolName = (typeof BUILTIN_TOOL_NAMES)[number];

/** Deterministic script path — configFile() writes what buildArgv runs. */
export function builtinAgentPath(sandboxId: string): string {
  return `/workspace/${sandboxId}.shiba-agent.cjs`;
}
