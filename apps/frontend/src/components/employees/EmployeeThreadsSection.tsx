import type { JSX } from "react";
import { agentThreads, type WebThread } from "../../agent-threads";
import { formatTimeAgo } from "../../ui-helpers";
import type { CustomAgentWire } from "../CustomAgentsView";
import { MUTED, PRIMARY } from "./employee-styles";

export interface EmployeeThreadsSectionProps {
  employee: CustomAgentWire;
  threads?: readonly WebThread[];
  loading?: boolean;
  unavailable?: boolean;
  onOpenThread?: (threadId: string) => void;
  /** Opens the newest chat, or an empty one. Absent for an archived employee. */
  onChat?: () => void;
  busy?: boolean;
}

/** The chats of a personal employee. Each one opens on its own page, where the conversation and its run tools are. */
export function EmployeeThreadsSection({ employee, threads = [], loading = false, unavailable = false, onOpenThread, onChat, busy = false }: EmployeeThreadsSectionProps): JSX.Element {
  const list = agentThreads([...threads], employee.id);
  return <div className="flex min-w-0 flex-col gap-4 overflow-y-auto p-4 text-sm lg:p-6">
    {onChat ? <div><button type="button" className={PRIMARY} disabled={busy} onClick={onChat}>{busy ? "Opening chat…" : "Chat"}<span className="sr-only"> with {employee.config.name}</span></button></div> : null}
    {onOpenThread ? <div>
      <h2 className="text-xs font-medium">Chats</h2>
      {loading ? <p className={`mt-1 text-xs ${MUTED}`}>Loading chats…</p>
        : unavailable ? <p className="mt-1 text-xs text-(--warning-fg)">Your chats did not load. Reload the page to try again.</p>
        : list.length === 0 ? <p className={`mt-1 text-xs ${MUTED}`}>No chats yet.</p>
        : <ul aria-label={`${employee.config.name} chats`} className="mt-1 flex flex-col divide-y divide-(--border-1)">{list.map((thread) => <li key={thread.id}>
          <button type="button" onClick={() => onOpenThread(thread.id)} className="flex min-h-11 w-full items-center gap-3 text-left text-[13px] text-(--fg) hover:text-(--text-link) focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--ring)">
            <span className="min-w-0 flex-1 truncate">{thread.name}</span>
            <span className={`shrink-0 text-[12px] ${MUTED}`}>{formatTimeAgo(thread.updatedAt)}</span>
          </button>
        </li>)}</ul>}
    </div> : null}
  </div>;
}
