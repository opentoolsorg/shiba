import type { AcpProviderId, OrgModelProvider } from "@shiba/shared";
import { type JSX, useState } from "react";

/** Files in `apps/web/public/integration-logos`. The README there names their source. */
const LOGO_FILES: Record<AcpProviderId | OrgModelProvider, string> = {
  claude: "claude-icon",
  codex: "openai-icon",
  gemini: "antigravity",
  grok: "grok-icon",
  cursor: "cursor-icon",
  anthropic: "anthropic-icon",
  openai: "openai-icon",
  google: "google-gemini-icon",
  openrouter: "openrouter-icon",
  xai: "grok-icon",
  deepseek: "deepseek-icon",
  mistral: "mistral-ai-icon",
  opencode: "opencode-icon",
  groq: "groq",
  copilot: "github-copilot",
  kimi: "kimi-icon-clean",
  meta: "meta-icon",
  zai: "z-ai",
  minimax: "minimax-icon",
  qwen: "qwen-icon",
};

/** The brand mark of an AI provider, or its first letter. The name must stand next to it. */
export function ProviderLogo({ id, label }: { id: AcpProviderId | OrgModelProvider; label: string }): JSX.Element {
  const [failed, setFailed] = useState<string>();
  const file = LOGO_FILES[id];
  if (!file || failed === file) {
    return (
      <span
        aria-hidden="true"
        className="flex size-9 shrink-0 items-center justify-center rounded-md border border-(--border-1) bg-(--secondary) text-[13px] font-semibold text-(--fg)"
      >
        {label.trim().charAt(0).toUpperCase()}
      </span>
    );
  }
  // Some marks are black, so the tile stays white in the dark theme too.
  return (
    <img
      src={`/integration-logos/${file}.svg`}
      alt=""
      width={36}
      height={36}
      className="size-9 shrink-0 rounded-md border border-(--border-1) bg-white object-contain p-1.5"
      onError={() => setFailed(file)}
    />
  );
}
