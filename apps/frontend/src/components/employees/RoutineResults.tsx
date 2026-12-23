/** Home: what the AI employees finished by themselves in the last seven days. Without a result it does not show. */
import type { JSX } from "react";
import { useRoutineResults } from "../../team-routines";
import { formatTimeAgo } from "../../ui-helpers";
import { ListGroup, ListRow } from "../ui/ListRow";

export function RoutineResults({ workspaceId, onOpen }: { workspaceId: string; onOpen: (employeeId: string) => void }): JSX.Element | null {
  const results = useRoutineResults(workspaceId).data?.results ?? [];
  if (!results.length) return null;
  return <section aria-labelledby="home-routines" className="flex min-w-0 flex-col gap-2">
    <h2 id="home-routines" className="text-sm font-semibold text-(--fg)">From routines</h2>
    <ListGroup aria-label="From routines">
      {results.map(({ run, routineName, employeeId, employeeName }) => <ListRow key={run.id} title={`${employeeName}: ${routineName}`} description={run.status === "ready" ? run.result?.replace(/[#*`_\s]+/g, " ").trim() : `No result. ${run.error ?? ""}`}
        meta={formatTimeAgo(run.finishedAt ?? run.scheduledFor)} onClick={() => onOpen(employeeId)} />)}
    </ListGroup>
  </section>;
}
