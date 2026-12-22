import { useEffect, useId, useRef, useState } from "react";
import { MessagesSquare, Network } from "lucide-react";
import type { EmployeeRuntimeDelegation, EmployeeRuntimeDelegationExchange } from "@shiba/shared";
import { QUIET_BUTTON } from "../ui/button-classes";

type ExchangeState =
  | { phase: "closed" }
  | { phase: "loading" }
  | { phase: "ready"; exchange: EmployeeRuntimeDelegationExchange }
  | { phase: "unavailable" }
  | { phase: "error" };

function tone(status: EmployeeRuntimeDelegation["status"]): string {
  if (status === "completed") return "border-(--border-1) bg-(--success-subtle) text-(--success-fg)";
  if (status === "pending") return "border-(--accent-border) bg-(--primary-soft) text-(--text-link)";
  if (status === "failed") return "border-(--border-1) bg-(--destructive-soft) text-(--destructive-fg)";
  return "border-(--border-1) bg-(--warning-subtle) text-(--warning-fg)";
}

function preview(result: string | undefined): string | null {
  if (!result) return null;
  return result.split("\n").map((line) => line.trim()).find((line) => line && !/^status:/i.test(line) && !/^evidence:/i.test(line) && !/^unblock:/i.test(line)) ?? null;
}

function permissionLabel(permission: string): string {
  return permission.replace(/^mcp:shiba:/, "").replace(/_/g, " ");
}

/** One delegation as "A asked B". The exchange is read on demand, so it survives a reload and is never cached in the page. */
export function DelegationExchangeCard({ delegation, askerName, targetName, readExchange }: {
  delegation: EmployeeRuntimeDelegation;
  askerName: string;
  targetName: string;
  readExchange: (delegationId: string) => Promise<EmployeeRuntimeDelegationExchange | null>;
}) {
  const [state, setState] = useState<ExchangeState>({ phase: "closed" });
  const latestRequest = useRef(0);
  const panelId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const open = state.phase !== "closed";
  const result = preview(delegation.result);
  const exchangeDelegation = state.phase === "ready" ? state.exchange.delegation : null;
  const maxHops = exchangeDelegation?.maxHops ?? null;
  const asker = exchangeDelegation?.asker.name || askerName;
  const target = exchangeDelegation ? `${exchangeDelegation.target.name || targetName}${exchangeDelegation.target.archived ? " (archived)" : ""}` : targetName;

  // Close only when the context changes. A reset on mount could run after a quick first click and undo it.
  useEffect(() => () => {
    latestRequest.current += 1;
    setState({ phase: "closed" });
  }, [readExchange]);

  useEffect(() => {
    if (state.phase === "ready") panelRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [state.phase]);

  const toggle = async () => {
    if (open && state.phase !== "error") {
      latestRequest.current += 1;
      setState({ phase: "closed" });
      return;
    }
    const request = ++latestRequest.current;
    setState({ phase: "loading" });
    try {
      const exchange = await readExchange(delegation.id);
      if (request === latestRequest.current) setState(exchange ? { phase: "ready", exchange } : { phase: "unavailable" });
    } catch {
      if (request === latestRequest.current) setState({ phase: "error" });
    }
  };

  return (
    <li className="rounded-lg border border-(--border-1) bg-(--panel) px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex size-6 items-center justify-center rounded-full bg-(--primary-soft) text-(--text-link)">
          <Network className="size-3.5" aria-hidden="true" />
        </span>
        <p className="min-w-0 flex-1 text-xs text-(--fg)">
          <span className="font-medium">{asker}</span> asked <span className="font-medium">{target}</span>
        </p>
        <span className={`rounded-full border px-2 py-0.5 font-mono text-[12px] ${tone(delegation.status)}`}>{delegation.status}</span>
      </div>
      <p className="mt-2 line-clamp-2 text-[12px] leading-relaxed text-(--fg)">{delegation.task}</p>
      <div className="mt-2 flex flex-wrap gap-1.5 text-[12px] text-(--muted-foreground-2)">
        <span className="rounded-full bg-(--card) px-2 py-0.5">{maxHops ? `hop ${delegation.lineage.hop} of ${maxHops}` : `hop ${delegation.lineage.hop}`}</span>
        <span className="rounded-full bg-(--card) px-2 py-0.5">{delegation.permissionCeiling.length} inherited permission{delegation.permissionCeiling.length === 1 ? "" : "s"}</span>
        <span className="rounded-full bg-(--card) px-2 py-0.5">child cannot widen access</span>
      </div>
      <p className="mt-1.5 text-[12px] text-(--muted-foreground-2)">
        {delegation.permissionCeiling.length
          ? <>Can use: <span className="wrap-break-word font-mono">{delegation.permissionCeiling.map(permissionLabel).join(", ")}</span></>
          : "Conversation only: no tools inherited."}
      </p>
      {result ? <p className="mt-2 line-clamp-2 text-[12px] leading-relaxed text-(--muted-foreground-2)">{result}</p> : null}
      {delegation.result || delegation.error ? (
        <details className="mt-2 text-[12px] text-(--muted-foreground-2)">
          <summary className="inline-flex min-h-11 cursor-pointer select-none items-center">Inspect delegated result</summary>
          <p className="mt-1 whitespace-pre-wrap wrap-break-word leading-relaxed">{delegation.result ?? delegation.error}</p>
        </details>
      ) : null}
      <button
        type="button"
        aria-expanded={state.phase === "error" ? false : open}
        aria-controls={state.phase === "ready" ? panelId : undefined}
        onClick={() => void toggle()}
        className={`${QUIET_BUTTON} mt-1 inline-flex min-h-11 items-center gap-1.5 border border-(--border-1) bg-(--card) text-xs text-(--fg)`}
      >
        <MessagesSquare className="size-3.5" aria-hidden="true" />
        {state.phase === "error" ? "Try again" : open ? "Close exchange" : "Open exchange"}
      </button>
      <p role="status" className="mt-2 text-[12px] text-(--muted-foreground-2)">
        {state.phase === "loading" ? "Loading exchange…" : state.phase === "unavailable" ? "This exchange isn't available to you." : ""}
      </p>
      <p role="alert" className="text-[12px] text-(--destructive-fg)">{state.phase === "error" ? "The exchange couldn't be loaded. Try again." : ""}</p>
      {state.phase === "ready" ? (
        <section ref={panelRef} id={panelId} aria-label={`Exchange between ${asker} and ${target}`} className="mt-2 border-t border-(--border-1) pt-2 text-[12px]">
          {state.exchange.messages.length ? (
            <ol className="flex flex-col gap-2">
              {state.exchange.messages.map((message) => (
                <li key={message.id}>
                  <p className="font-medium text-(--fg)">{message.role === "user" ? `${asker} asked` : `${target} answered`}</p>
                  <p className="whitespace-pre-wrap wrap-break-word leading-relaxed text-(--muted-foreground-1)">{message.content}</p>
                </li>
              ))}
            </ol>
          ) : <p className="text-(--muted-foreground-2)">No messages were recorded for this exchange.</p>}
        </section>
      ) : null}
    </li>
  );
}
