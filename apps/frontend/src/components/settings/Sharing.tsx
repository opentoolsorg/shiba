import type { WorkspaceSharingPolicy } from "@shiba/shared";
import { type JSX, useCallback, useEffect, useState } from "react";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";
import { LoadErrorState } from "../LoadErrorState";
import { SkeletonLines } from "../surface";
import { GuestInvites } from "./GuestInvites";

type PolicyToggle = "publicLinksAllowed" | "guestInvitesAllowed" | "membersCanShare";

const rows: Array<{ field: PolicyToggle; label: string; hint?: string }> = [
  { field: "publicLinksAllowed", label: "Public share links" },
  {
    field: "guestInvitesAllowed",
    label: "Guest invites",
    hint: "Owners and admins can send one file or note to a person without an account. When off, no guest link opens.",
  },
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
    setError(null);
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
      // Another person can have changed the policy, so the next try needs the new version.
      await load();
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (!workspaceId)
    return (
      <p className="text-sm text-(--muted-foreground-2)">
        Select a team workspace to edit sharing policy.
      </p>
    );
  // The page stays while it loads again, because a new guest link is shown only once.
  if (policy?.workspaceId !== workspaceId) {
    if (loading) return <SkeletonLines rows={3} />;
    if (error) return <LoadErrorState message={error} onRetry={() => void load()} />;
    return <p className="text-sm text-(--muted-foreground-2)">Policy unavailable.</p>;
  }

  return (
    <section className="flex flex-col gap-3 text-sm">
      {error ? <p role="alert" className="text-xs text-(--destructive)">{error}</p> : null}
      {rows.map((row) => (
        <div
          key={row.field}
          className="flex items-center justify-between gap-4 rounded-lg border border-(--border-1) px-4 py-3"
        >
          <span className="flex flex-col gap-0.5">
            <span>{row.label}</span>
            {row.hint ? (
              <span className="text-xs text-(--muted-foreground-2)">{row.hint}</span>
            ) : null}
          </span>
          {canManage ? (
            <button
              type="button"
              role="switch"
              aria-checked={policy[row.field]}
              aria-label={row.label}
              disabled={busy}
              className="min-h-11 px-2 text-xs font-semibold text-(--text-link)"
              onClick={() => void toggle(row.field)}
            >
              {policy[row.field] ? "On" : "Off"}
            </button>
          ) : (
            <span className="text-xs text-(--muted-foreground-2)">
              {policy[row.field] ? "On" : "Off"}
            </span>
          )}
        </div>
      ))}
      {canManage ? <GuestInvites workspaceId={workspaceId} allowed={policy.guestInvitesAllowed} /> : (
        <p className="text-xs text-(--muted-foreground-2)">
          Only workspace owners and admins can change sharing policy.
        </p>
      )}
    </section>
  );
}
