import { useEffect, useState, type JSX } from "react";
import { ArrowRight, Blocks } from "lucide-react";
import { listWorkspaceAppRequests } from "../../workspace-app-requests-client";

/** Home line for owners and admins: how many app requests wait for them. A failed read shows nothing. */
export function AppRequestsNotice({ workspaceId, onReview }: { workspaceId: string; onReview: () => void }): JSX.Element | null {
  const [open, setOpen] = useState<{ workspaceId: string; count: number } | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    void listWorkspaceAppRequests(workspaceId, abort.signal).then((body) => {
      if (!abort.signal.aborted) setOpen({ workspaceId, count: body.canManage ? body.requests.filter((request) => request.status === "open").length : 0 });
    }).catch(() => {});
    return () => abort.abort();
  }, [workspaceId]);
  if (!open || open.workspaceId !== workspaceId || open.count === 0) return null;
  return (
    <div className="shiba-overview-notice" data-testid="app-requests-notice">
      <Blocks className="size-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1">Your team asked for {open.count === 1 ? "an app" : `${open.count} apps`}.</p>
      <button type="button" onClick={onReview} className="shiba-overview-link">Review requests <ArrowRight className="size-3.5" aria-hidden="true" /></button>
    </div>
  );
}
