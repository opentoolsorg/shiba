import { type JSX, useCallback, useEffect, useState } from "react";
import { changeEmployeeLifecycle } from "../../employee-lifecycle";
import { restoreExtensionSkill } from "../../extension-skills";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";
import { LoadErrorState } from "../LoadErrorState";
import { Card } from "../settings-ui";
import { SkeletonLines } from "../surface";

interface ArchivedItem {
  resourceKind: string;
  resourceId: string;
  title: string;
  archivedAt: number;
  restoreSupported: boolean;
}

export function ArchivedSettings({ workspaceId }: { workspaceId?: string }): JSX.Element {
  const [items, setItems] = useState<ArchivedItem[]>([]);
  const [incomplete, setIncomplete] = useState(false);
  const [loading, setLoading] = useState(Boolean(workspaceId));
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/governance/${workspaceId}/archived`, {
        headers: teamWorkspaceHeaders(workspaceId),
      });
      const body = (await response.json()) as { items?: ArchivedItem[]; incomplete?: boolean; error?: string };
      if (!response.ok) throw new Error(body.error ?? "Failed to load archived items.");
      setItems(body.items ?? []);
      setIncomplete(body.incomplete === true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!workspaceId)
    return (
      <p className="text-sm text-(--muted-foreground-2)">
        Select a team workspace to view archived resources.
      </p>
    );
  if (loading) return <SkeletonLines rows={4} />;
  if (error) return <LoadErrorState message={error} onRetry={() => void load()} />;

  return (
    <Card>
      <div className="flex items-center justify-between gap-3 border-b border-(--border-1) px-4 py-2 text-[12px] font-semibold text-(--muted-foreground-2)">
        <span>Resource</span>
        <span>Action</span>
      </div>
      <div className="divide-y divide-(--border-1)">
        {incomplete ? (
          <div className="p-4">
            <LoadErrorState message="Some archived items could not load, so this list is not complete." onRetry={() => void load()} />
          </div>
        ) : null}
        {items.length === 0 && !incomplete ? (
          <p className="p-4 text-sm text-(--muted-foreground-2)">
            Nothing archived yet. Archived employees, skills and tasks appear here. You can restore the employees and skills that you manage.
          </p>
        ) : null}
        {items.map((item) => (
          <ArchivedRow
            key={`${item.resourceKind}:${item.resourceId}`}
            item={item}
            workspaceId={workspaceId}
            onRestored={() => void load()}
          />
        ))}
      </div>
    </Card>
  );
}

function ArchivedRow({
  item,
  workspaceId,
  onRestored,
}: {
  item: ArchivedItem;
  workspaceId: string;
  onRestored: () => void;
}): JSX.Element {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
      <div>
        <p className="font-medium">{item.title}</p>
        <p className="text-xs text-(--muted-foreground-2)">
          {item.resourceKind} · {new Date(item.archivedAt).toLocaleString()}
        </p>
      </div>
      {item.restoreSupported ? (
        <RestoreButton workspaceId={workspaceId} item={item} onRestored={onRestored} />
      ) : null}
    </div>
  );
}

function RestoreButton({
  workspaceId,
  item,
  onRestored,
}: {
  workspaceId: string;
  item: ArchivedItem;
  onRestored: () => void;
}): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const restore = () => {
    setBusy(true);
    setFailed(false);
    const restored: Promise<unknown> = item.resourceKind === "skill"
      ? restoreExtensionSkill(item.resourceId, { workspaceId })
      : changeEmployeeLifecycle(item.resourceId, "restore", workspaceId);
    void restored
      .then(onRestored)
      .catch(() => setFailed(true))
      .finally(() => setBusy(false));
  };
  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={busy}
        className="min-h-11 text-xs font-semibold text-(--text-link) disabled:opacity-50"
        onClick={restore}
      >
        Restore
      </button>
      {failed ? (
        <p role="alert" className="flex items-center gap-2 text-xs text-(--destructive)">
          Restore failed. {item.title} is still archived.
          <button type="button" disabled={busy} onClick={restore} className="min-h-11 font-semibold text-(--text-link) underline disabled:opacity-50">
            Retry
          </button>
        </p>
      ) : null}
    </div>
  );
}
