import type { WorkspaceSharingPolicy } from "@shiba/shared";
import { type JSX, useCallback, useEffect, useState } from "react";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";
import { LoadErrorState } from "../LoadErrorState";
import { SkeletonLines } from "../surface";

type PolicyToggle = "publicLinksAllowed" | "guestInvitesAllowed" | "membersCanShare";

const rows: Array<{ field: PolicyToggle; label: string; hint?: string }> = [
  { field: "publicLinksAllowed", label: "Public share links" },
  { field: "guestInvitesAllowed", label: "Guest invites" },
  {
    field: "membersCanShare",
    label: "Members can share skills, MCP servers and connectors",
    hint: "When off, only owners and admins can share them with the workspace. Sharing never moves credentials.",
  },
];

export function SharingSettings({ workspaceId }: { workspaceId?: string }): JSX.Element {
  const [policy, setPolicy] = useState<WorkspaceSharingPolicy | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(Boolean(workspaceId));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/governance/${workspaceId}/policy`, {
        headers: teamWorkspaceHeaders(workspaceId),
      });
      const body = (await response.json()) as { policy?: WorkspaceSharingPolicy; canManage?: boolean; error?: string };
      if (!response.ok) throw new Error(body.error ?? "Failed to load policy.");
      setPolicy(body.policy ?? null);
      setCanManage(body.canManage === true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function toggle(field: PolicyToggle): Promise<void> {
    if (!workspaceId || !policy) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/governance/${workspaceId}/policy`, {
        method: "PATCH",
        headers: { ...teamWorkspaceHeaders(workspaceId), "content-type": "application/json" },
        body: JSON.stringify({
          expectedVersion: policy.version,
          [field]: !policy[field],
        }),
      });
      const body = (await response.json()) as { policy?: WorkspaceSharingPolicy; error?: string };
      if (!response.ok) throw new Error(body.error ?? "Update failed.");
      setPolicy(body.policy ?? policy);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (!workspaceId)
    return (
      <p className="text-sm text-[var(--muted-foreground-2)]">
        Select a team workspace to edit sharing policy.
      </p>
    );
  if (loading) return <SkeletonLines rows={3} />;
  if (error) return <LoadErrorState message={error} onRetry={() => void load()} />;
  if (!policy)
    return <p className="text-sm text-[var(--muted-foreground-2)]">Policy unavailable.</p>;

  return (
    <section className="flex flex-col gap-3 text-sm">
      {rows.map((row) => (
        <div
          key={row.field}
          className="flex items-center justify-between gap-4 rounded-lg border border-[var(--border-1)] px-4 py-3"
        >
          <span className="flex flex-col gap-0.5">
            <span>{row.label}</span>
            {row.hint ? (
              <span className="text-xs text-[var(--muted-foreground-2)]">{row.hint}</span>
            ) : null}
          </span>
          {canManage ? (
            <button
              type="button"
              role="switch"
              aria-checked={policy[row.field]}
              aria-label={row.label}
              disabled={busy}
              className="min-h-11 px-2 text-xs font-semibold text-[var(--text-link)]"
              onClick={() => void toggle(row.field)}
            >
              {policy[row.field] ? "On" : "Off"}
            </button>
          ) : (
            <span className="text-xs text-[var(--muted-foreground-2)]">
              {policy[row.field] ? "On" : "Off"}
            </span>
          )}
        </div>
      ))}
      {canManage ? null : (
        <p className="text-xs text-[var(--muted-foreground-2)]">
          Only workspace owners and admins can change sharing policy.
        </p>
      )}
    </section>
  );
}
