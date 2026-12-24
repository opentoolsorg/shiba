// Keep everyday API and ChatGPT routes explicit. A pinned or legacy harness
// remains visible when selected; the server validates its deployment gate and
// capabilities before approval. Visibility is not a readiness guarantee.
export const HARNESS_OPTIONS: { value: string; label: string; desc: string }[] = [
  { value: "opencode", label: "OpenCode", desc: "Default autonomous coding engine" },
  { value: "claude-code", label: "Claude Code", desc: "Anthropic Claude Code CLI" },
  { value: "codex", label: "Codex (API credential)", desc: "OpenAI Codex CLI using the selected API route" },
  {
    value: "codex-subscription",
    label: "Codex (ChatGPT plan)",
    desc: "Your ChatGPT subscription — no AI Gateway token",
  },
  { value: "pi", label: "Pi", desc: "Earendil Pi agent — Anthropic, OpenAI, Google, xAI" },
  { value: "builtin", label: "Shiba agent", desc: "Shiba's built-in agent — any API-key model, no CLI" },
];

// Only these harnesses declare local support — the backend refuses anything
// else at intake (orchestrator.ts), so the local lane pins to this set.
export const LOCAL_HARNESS_OPTIONS: { value: string; label: string; desc: string }[] = [
  { value: "opencode", label: "OpenCode", desc: "Default autonomous coding engine" },
  { value: "claude-code", label: "Claude Code", desc: "Anthropic Claude Code CLI" },
  { value: "codex", label: "Codex", desc: "OpenAI Codex CLI" },
];
