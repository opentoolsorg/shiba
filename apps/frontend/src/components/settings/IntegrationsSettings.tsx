import { integrationProviderHealthSchema, type IntegrationProviderHealth } from "@shiba/shared";
import type { JSX } from "react";
import { ToneChip, type ChipTone } from "../ToneChip";
import { ReadBoundary, SettingsCard, SettingsFacts, SettingsNote, SettingsPageFrame, settingsActionClass } from "./SettingsPageChrome";
import { readSettingsJson, useSettingsRead } from "./settings-read";
import { formatDay } from "./WorkspaceSettings";

interface IntegrationsRead {
  provider: string;
  status: { tone: ChipTone; label: string };
  detail: string;
  github: { publishConfigured: boolean } | null;
}

const HEALTH: Record<IntegrationProviderHealth["status"], { tone: ChipTone; label: string }> = {
  healthy: { tone: "ok", label: "Healthy" },
  degraded: { tone: "pending", label: "Degraded" },
  unavailable: { tone: "danger", label: "Unavailable" },
  unconfigured: { tone: "neutral", label: "Not configured" },
};

async function readIntegrations(workspaceId: string | undefined, signal: AbortSignal): Promise<IntegrationsRead> {
  if (workspaceId) {
    const body = (await readSettingsJson("/api/workspace-integrations/catalog?limit=1", workspaceId, signal)) as { workspaceId?: string; provider?: string; configured?: boolean };
    if (body.workspaceId !== undefined && body.workspaceId !== workspaceId) throw new Error("The response belongs to another workspace.");
    const configured = body.configured !== false;
    return {
      provider: body.provider ?? "unknown",
      status: configured ? { tone: "ok", label: "Configured" } : { tone: "neutral", label: "Not configured" },
      detail: configured ? "The connector service can list apps for this workspace." : "Shared app accounts cannot be connected until an operator configures the connector service.",
      github: null,
    };
  }
  const meta = (await readSettingsJson("/api/integrations/provider/meta", undefined, signal)) as { provider?: string; health?: unknown };
  const health = integrationProviderHealthSchema.parse(meta.health);
  const github = (await readSettingsJson("/api/integrations/github/status", undefined, signal).catch(() => null)) as { publishConfigured?: boolean } | null;
  return {
    provider: health.provider,
    status: HEALTH[health.status],
    detail: health.message ?? `Checked ${formatDay(health.checkedAt)}.`,
    github: typeof github?.publishConfigured === "boolean" ? { publishConfigured: github.publishConfigured } : null,
  };
}

export function IntegrationsSettings({ workspaceId, onOpenIntegrations }: { workspaceId?: string; onOpenIntegrations?: () => void }): JSX.Element {
  const { state, reload } = useSettingsRead((signal) => readIntegrations(workspaceId, signal), workspaceId ?? "personal", `settings-integrations:${workspaceId ?? "personal"}`);
  return (
    <SettingsPageFrame title="App service" description="Whether the services behind app connections are set up on this deployment.">
      <ReadBoundary state={state} onRetry={reload} what="Integrations">
        {(read) => (
          <>
            <SettingsCard title="Connector service" aside={<ToneChip tone={read.status.tone} label={read.status.label} />}>
              <SettingsFacts facts={[{ label: "Provider", value: <span className="font-mono text-[13px]">{read.provider}</span> }, { label: "Report", value: read.detail }]} />
            </SettingsCard>
            {read.github ? (
              <SettingsCard title="GitHub publishing" aside={<ToneChip tone={read.github.publishConfigured ? "ok" : "neutral"} label={read.github.publishConfigured ? "Configured" : "Not configured"} />}>
                <SettingsFacts facts={[{ label: "Meaning", value: "Whether this deployment has a GitHub credential available for approved publication. It is not approval to publish." }]} />
              </SettingsCard>
            ) : null}
          </>
        )}
      </ReadBoundary>
      <SettingsNote>These are deployment-level readings. A service being set up does not connect any account or grant any employee access.</SettingsNote>
      {onOpenIntegrations ? (
        <div>
          <button type="button" className={settingsActionClass} onClick={onOpenIntegrations}>Open Apps<span aria-hidden="true">→</span></button>
        </div>
      ) : null}
    </SettingsPageFrame>
  );
}
