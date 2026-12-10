import { useCallback, useEffect, useRef, useState, type JSX } from "react";
import { toast } from "sonner";
import {
  loadBrowserProfiles,
  loadSharedComputers,
  revokeBrowserProfile,
  stopSharedComputer,
  type BrowserProfileItem,
  type InventoryScope,
  type SharedComputerItem,
  type SourceState,
  ago,
} from "../computers-inventory";

export type Inventory = {
  shared: SourceState<SharedComputerItem>;
  browser: SourceState<BrowserProfileItem>;
  reload: () => void;
  stopShared: (item: SharedComputerItem) => Promise<void>;
  revokeProfile: (item: BrowserProfileItem) => Promise<void>;
};

export function useComputerInventory({ workspaceId, actorId }: InventoryScope): Inventory {
  const [shared, setShared] = useState<SourceState<SharedComputerItem>>({ kind: "idle" });
  const [browser, setBrowser] = useState<SourceState<BrowserProfileItem>>({ kind: "loading" });
  const abort = useRef<AbortController | null>(null);
  const sharedScope = workspaceId && actorId ? { workspaceId, actorId } : null;

  const reload = useCallback(() => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    const settle = async <T,>(set: (next: SourceState<T> | ((prev: SourceState<T>) => SourceState<T>)) => void, run: () => Promise<SourceState<T>>) => {
      set((prev) => (prev.kind === "ready" ? prev : { kind: "loading" }));
      try {
        const next = await run();
        if (!controller.signal.aborted) set(next);
      } catch (cause) {
        if (controller.signal.aborted) return;
        set({ kind: "error", message: cause instanceof Error ? cause.message : "The lookup failed." });
      }
    };
    if (sharedScope) void settle(setShared, () => loadSharedComputers(sharedScope, controller.signal));
    else setShared({ kind: "idle" });
    void settle(setBrowser, () => loadBrowserProfiles({ workspaceId }, controller.signal));
  }, [workspaceId, actorId]);

  useEffect(() => {
    reload();
    return () => abort.current?.abort();
  }, [reload]);

  return {
    shared,
    browser,
    reload,
    stopShared: async (item) => {
      if (!sharedScope) return;
      await stopSharedComputer(sharedScope, item, new AbortController().signal);
      reload();
    },
    revokeProfile: async (item) => {
      await revokeBrowserProfile({ workspaceId }, item);
      reload();
    },
  };
}

const CARD = "rounded-xl border border-[var(--border-1)] bg-[var(--card)] p-4 shadow-card flex flex-col gap-2";
const ACTION =
  "h-7 touch:min-h-11 px-2 rounded-md text-xs border transition-colors";
const REVOKE =
  `${ACTION} text-red-600 dark:text-red-400 border-red-200 dark:border-red-900/50 bg-red-50/50 dark:bg-red-950/20 hover:bg-red-100`;
const CANCEL = `${ACTION} border-[var(--border-1)] bg-[var(--card)] text-[var(--fg)] hover:bg-[var(--panel)]`;
const CONFIRM = `${ACTION} font-semibold text-white border-transparent bg-red-600 hover:bg-red-700`;
const STATE_DOT: Record<string, string> = {
  running: "bg-emerald-500",
  starting: "bg-amber-500 animate-pulse",
  funded: "bg-amber-500",
  draft: "bg-zinc-400 dark:bg-zinc-600",
  blocked: "bg-red-500",
  unknown: "bg-red-500",
};

function ConfirmedAction({
  label,
  question,
  confirmLabel,
  onConfirm,
}: {
  label: string;
  question: string;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
}): JSX.Element {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const run = async () => {
    setBusy(true);
    try {
      await onConfirm();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : `${label} failed.`);
    } finally {
      if (mounted.current) {
        setBusy(false);
        setConfirming(false);
      }
    }
  };
  return (
    <div className="flex justify-end gap-2 pt-1 border-t border-[var(--border-1)] mt-1">
      {confirming ? (
        <>
          <span className="text-[12px] text-red-500 self-center">{question}</span>
          <button type="button" className={CANCEL} disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
          <button type="button" className={CONFIRM} disabled={busy} onClick={() => void run()}>{confirmLabel}</button>
        </>
      ) : (
        <button type="button" className={REVOKE} onClick={() => setConfirming(true)}>{label}</button>
      )}
    </div>
  );
}

export function SharedComputerRow({ item, onStop }: { item: SharedComputerItem; onStop: (item: SharedComputerItem) => Promise<void> }): JSX.Element {
  const { session, roomTitle } = item;
  const expired = session.contract.expiresAt <= Date.now();
  return (
    <li className={CARD} aria-label={`Shared computer in ${roomTitle}`}>
      <div className="flex items-center gap-2">
        <span className={`size-2 rounded-full shrink-0 ${STATE_DOT[session.state] ?? STATE_DOT.unknown}`} aria-hidden="true" />
        <span className="text-sm font-semibold text-[var(--fg)] truncate flex-1">{roomTitle}</span>
        <span className="text-[12px] font-mono uppercase text-[var(--muted-foreground-1)]">{session.state}</span>
      </div>
      <div className="text-[12px] font-mono text-[var(--muted-foreground-1)] flex flex-wrap gap-x-3">
        <span>shared computer</span>
        <span>owner {session.contract.ownerId}</span>
        <span>{expired ? `expired ${ago(session.contract.expiresAt)}` : `expires ${new Date(session.contract.expiresAt).toLocaleTimeString()}`}</span>
      </div>
      {session.canStop ? (
        <ConfirmedAction label="Stop" question={`Stop the computer in ${roomTitle}?`} confirmLabel="Confirm stop" onConfirm={() => onStop(item)} />
      ) : null}
    </li>
  );
}

export function BrowserProfileRow({ item, onRevoke }: { item: BrowserProfileItem; onRevoke: (item: BrowserProfileItem) => Promise<void> }): JSX.Element {
  return (
    <li className={CARD} aria-label={`Browser profile ${item.origin} for ${item.employeeName}`}>
      <div className="flex items-center gap-2">
        <span className="size-2 rounded-full shrink-0 bg-emerald-500" aria-hidden="true" />
        <span className="text-sm font-semibold text-[var(--fg)] truncate flex-1">{item.origin}</span>
        <span className="text-[12px] font-mono uppercase text-[var(--muted-foreground-1)]">stored</span>
      </div>
      <div className="text-[12px] font-mono text-[var(--muted-foreground-1)] flex flex-wrap gap-x-3">
        <span>browser profile</span>
        <span>{item.employeeName}</span>
        <span>updated {ago(item.updatedAt)}</span>
      </div>
      <ConfirmedAction label="Revoke" question={`Revoke ${item.origin}?`} confirmLabel="Confirm revoke" onConfirm={() => onRevoke(item)} />
    </li>
  );
}
