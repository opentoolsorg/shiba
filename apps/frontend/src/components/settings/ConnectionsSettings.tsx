import {
  INTEGRATION_CATALOG,
  integrationProviderConnectionsResponseSchema,
  type IntegrationProviderConnection,
  type WorkspaceIntegrationConnection,
} from "@shiba/shared";
import type { JSX } from "react";
import { workspaceAppConnections } from "../../workspace-integrations-client";
import { ToneChip, type ChipTone } from "../ToneChip";
import { ReadBoundary, SettingsCard, SettingsNote, SettingsPageFrame, UnavailableState, settingsActionClass } from "./SettingsPageChrome";
import { readSettingsJson, useSettingsRead } from "./settings-read";

function providerLabel(providerKey: string): string {
  const entry = INTEGRATION_CATALOG.find(
    (item) => item.id === providerKey || item.openConnectorServiceIds?.includes(providerKey) || item.composioServiceIds?.includes(providerKey),
  );
  return entry?.name ?? providerKey;
}

interface ConnectionRow {
  id: string;
  providerKey: string;
  tone: ChipTone;
  state: string;
  details: string[];
}

const WORKSPACE_STATE: Record<WorkspaceIntegrationConnection["state"], { tone: ChipTone; label: string }> = {
  active: { tone: "ok", label: "Active" },
  pending: { tone: "pending", label: "Waiting for sign-in" },
  revoking: { tone: "pending", label: "Disconnecting" },
  revoked: { tone: "neutral", label: "Disconnected" },
  unknown: { tone: "pending", label: "State unknown" },
  error: { tone: "danger", label: "Needs attention" },
};

function workspaceRow(connection: WorkspaceIntegrationConnection): ConnectionRow {
  const state = WORKSPACE_STATE[connection.state];
  return {
    id: connection.id,
    providerKey: connection.providerKey,
    tone: state.tone,
    state: state.label,
    details: [
      connection.identityLabel ? `Account ${connection.identityLabel}` : "Account label not shown",
      connection.upstreamReady ? "Provider reports ready" : "Provider not confirmed ready",
      connection.health === "error" ? "Health check failed" : "Health not checked",
      `${connection.grantCount} current employee ${connection.grantCount === 1 ? "grant" : "grants"}`,
    ],
  };
}

function personalRow(connection: IntegrationProviderConnection): ConnectionRow {
  const state = connection.connectionState;
  return {
    id: connection.id,
    providerKey: connection.providerKey,
    tone: state === "active" ? "ok" : state === undefined ? "neutral" : "pending",
    state: state === "active" ? "Active" : state === "reauth_required" ? "Sign-in needed again" : state === "unavailable" ? "Unavailable" : "State not reported",
    details: [
      connection.identityLabel ? `Account ${connection.identityLabel}` : "Account label not shown",
      connection.executionReady === undefined ? "Readiness not reported" : connection.executionReady ? "Provider reports ready" : "Provider not confirmed ready",
      ...(connection.unavailableReason ? [connection.unavailableReason] : []),
    ],
  };
}

interface ConnectionsRead {
  configured: boolean;
  rows: ConnectionRow[];
  canManage: boolean | null;
}

async function readConnections(workspaceId: string | undefined, signal: AbortSignal): Promise<ConnectionsRead> {
  if (workspaceId) {
    const body = await workspaceAppConnections(workspaceId, signal);
    return { configured: body.configured !== false, rows: body.connections.map(workspaceRow), canManage: body.canManage };
  }
  const body = integrationProviderConnectionsResponseSchema.parse(
    await readSettingsJson("/api/integrations/provider/connections?includeUnavailable=1", undefined, signal),
  );
  return { configured: body.configured !== false, rows: body.connections.map(personalRow), canManage: null };
}

export function ConnectionsSettings({ workspaceId, onOpenIntegrations }: { workspaceId?: string; onOpenIntegrations?: () => void }): JSX.Element {
  const { state, reload } = useSettingsRead((signal) => readConnections(workspaceId, signal), workspaceId ?? "personal", `settings-connections:${workspaceId ?? "personal"}`);
  const scopeLabel = workspaceId ? "shared with this workspace" : "owned by you";
  return (
    <SettingsPageFrame title="Connections" description={`App accounts ${scopeLabel}, with the state the connector service reports for each.`}>
      <SettingsNote>
        A connection is a resource, not a permission. It lets no employee or member act until an exact grant exists, and each external action still needs its own approval.
      </SettingsNote>
      <ReadBoundary state={state} onRetry={reload} what="Connections">
        {(read) =>
          !read.configured ? (
            <UnavailableState title="App connections are not set up" reason="The connector service is not configured on this deployment, so no app account can be listed or connected." />
          ) : (
            <SettingsCard title={`Accounts (${read.rows.length})`} aside={read.canManage === null ? undefined : <span className="text-[12px] text-(--muted-foreground-2)">{read.canManage ? "You can manage these" : "Managed by owners and admins"}</span>}>
              {read.rows.length === 0 ? (
                <p className="px-4 py-4 text-xs text-(--muted-foreground-1)">No app accounts are connected here.</p>
              ) : (
                <ul className="m-0 flex list-none flex-col p-0">
                  {read.rows.map((row) => (
                    <li key={row.id} className="flex flex-col gap-1.5 border-b border-(--border-1) px-4 py-3 last:border-b-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="min-w-0 wrap-break-word text-sm text-(--fg)">
                          {providerLabel(row.providerKey)}
                          <span className="ml-2 font-mono text-[12px] text-(--muted-foreground-2)">{row.providerKey}</span>
                        </p>
                        <ToneChip tone={row.tone} label={row.state} />
                      </div>
                      <p className="wrap-break-word text-[12px] leading-5 text-(--muted-foreground-2)">{row.details.join(" · ")}</p>
                    </li>
                  ))}
                </ul>
              )}
            </SettingsCard>
          )
        }
      </ReadBoundary>
      {onOpenIntegrations ? (
        <div>
          <button type="button" className={settingsActionClass} onClick={onOpenIntegrations}>Open Apps to connect or disconnect<span aria-hidden="true">→</span></button>
        </div>
      ) : null}
    </SettingsPageFrame>
  );
}
