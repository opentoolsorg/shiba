import { useCallback, useEffect, useRef, useState, type JSX } from "react";
import { toast } from "sonner";
import { Laptop, Plus, RefreshCw } from "lucide-react";
import {
  formatDesktopConnectionLabel,
  formatDesktopHarnessSummary,
  type ComputerStatus,
  type ConnectedComputer,
  pairFailureMessage,
  type PairingTokenResponse,
} from "@shiba/shared";
import { LoadErrorState } from "./LoadErrorState";
import { createLatest, shouldShowConnect, useDesktopStatus } from "../desktop-status";
import { ago } from "../computers-inventory";
import { BrowserProfileRow, SharedComputerRow, useComputerInventory } from "./ComputerInventoryRows";
import { Dialog, DialogBackdrop, DialogContent, DialogDescription, DialogIconClose, DialogTitle } from "./ui/Dialog";

const POLL_MS = 10_000;
const OPERATOR_DENIED_CODE = "deployment_operator_required";
const OPERATOR_DENIED_MESSAGE = "Deployment operator required.";

type FleetState =
  | { kind: "loading" }
  | { kind: "disabled" }
  | { kind: "restricted" }
  | { kind: "error"; message: string; computers: ConnectedComputer[] }
  | { kind: "ready"; computers: ConnectedComputer[] };

type Identity = { kind: "checking" } | { kind: "ok"; agent: string } | { kind: "down"; message: string };

const STATUS_DOT: Record<ComputerStatus, string> = {
  idle: "bg-emerald-500",
  busy: "bg-amber-500 animate-pulse",
  offline: "bg-zinc-400 dark:bg-zinc-600",
};

function countdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function PairingModal({ pairing, onClose }: { pairing: PairingTokenResponse; onClose: () => void }): JSX.Element {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, []);
  const remaining = pairing.expiresAt - now;
  const expired = remaining <= 0;

  const copy = () => {
    navigator.clipboard.writeText(pairing.connectCommand).then(
      () => toast("Connect command copied"),
      () => toast.error("Copy failed — select the command and copy it manually"),
    );
  };

  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }} closeOnOutsidePress={false}>
      <DialogBackdrop />
      <DialogContent className="max-w-xl gap-4 rounded-xl border-[var(--border-1)] bg-[var(--card)] p-5 shadow-overlay">
        <div className="flex items-start justify-between gap-4">
          <div>
            <DialogTitle className="text-[var(--fg)]">Add computer</DialogTitle>
            <DialogDescription className="mt-0.5 text-[var(--muted-foreground-1)]">
              Run this on the machine you want to pair. The token works once; the daemon then connects outbound only.
            </DialogDescription>
          </div>
          <DialogIconClose className="size-7 min-h-7 rounded-md text-[var(--muted-foreground-1)] hover:bg-[var(--panel)] hover:text-[var(--fg)]" />
        </div>
        <pre className="text-[12px] font-mono bg-[var(--panel)] border border-[var(--border-1)] rounded-lg p-3 whitespace-pre-wrap break-all text-[var(--fg)] select-all">
          {pairing.connectCommand}
        </pre>
        <p className="text-xs text-[var(--muted-foreground-1)]">Never share pairing tokens, and keep this command out of screenshots and chats.</p>
        <div className="flex items-center justify-between gap-3">
          <span className={`text-xs font-mono ${expired ? "text-red-500" : "text-[var(--muted-foreground-1)]"}`} aria-live="polite">
            {expired ? "Token expired — close and generate a new one" : `Expires in ${countdown(remaining)}`}
          </span>
          <button
            type="button"
            onClick={copy}
            disabled={expired}
            className="h-8 px-3 rounded-lg text-xs font-medium bg-[var(--fg)] text-[var(--bg)] hover:opacity-90 transition-colors disabled:opacity-40"
          >
            Copy command
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function RemoteAccessView({ workspaceId, actorId }: { workspaceId?: string; actorId?: string } = {}): JSX.Element {
  const inventory = useComputerInventory({ workspaceId, actorId });
  const [fleet, setFleet] = useState<FleetState>({ kind: "loading" });
  const [identity, setIdentity] = useState<Identity>({ kind: "checking" });
  const [pairing, setPairing] = useState<PairingTokenResponse | null>(null);
  const [pairingBusy, setPairingBusy] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState<string | null>(null);
  const { bridge, status: desktopStatus, refresh: refreshDesktop } = useDesktopStatus();
  const showConnectThisComputer = shouldShowConnect(bridge, desktopStatus);
  // Inside any Electron shell the token path belongs to the browser: this page
  // never mints and never shows a command, whichever bridge version it finds.
  const inShell = bridge !== undefined;
  const showConnectCommand = !inShell;
  const showBrowserInstruction = inShell && !showConnectThisComputer;
  const mounted = useRef(true);
  const [loads] = useState(createLatest);

  const load = useCallback(async () => {
    const seq = loads.next();
    const apply = (next: FleetState | ((prev: FleetState) => FleetState)) => {
      if (mounted.current && loads.isLatest(seq)) setFleet(next);
    };
    const failed = (message: string) =>
      apply((prev) => ({
        kind: "error",
        message,
        computers: prev.kind === "ready" || prev.kind === "error" ? prev.computers : [],
      }));
    try {
      const res = await fetch("/api/computers", { cache: "no-store" });
      if (res.status === 404) return apply({ kind: "disabled" });
      if (res.status === 403) {
        const denied = (await res.json().catch(() => null)) as { code?: unknown; error?: unknown } | null;
        if (denied?.code === OPERATOR_DENIED_CODE || denied?.error === OPERATOR_DENIED_MESSAGE) {
          return apply({ kind: "restricted" });
        }
        return failed("GET /api/computers failed with 403.");
      }
      if (!res.ok) return failed(`GET /api/computers failed with ${res.status}.`);
      const body = (await res.json()) as { computers?: ConnectedComputer[] };
      apply({ kind: "ready", computers: body.computers ?? [] });
    } catch {
      failed("Network error reaching /api/computers.");
    }
  }, [loads]);

  useEffect(() => {
    mounted.current = true;
    void load();
    const poll = window.setInterval(() => void load(), POLL_MS);
    return () => {
      mounted.current = false;
      window.clearInterval(poll);
    };
  }, [load]);

  useEffect(() => {
    fetch("/api/whoami", { redirect: "manual", cache: "no-store" })
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as { agent?: unknown } | null;
        if (!mounted.current) return;
        setIdentity(
          res.ok && typeof body?.agent === "string"
            ? { kind: "ok", agent: body.agent }
            : { kind: "down", message: `GET /api/whoami returned ${res.status || "a redirect"}.` },
        );
      })
      .catch(() => {
        if (mounted.current) setIdentity({ kind: "down", message: "Network error reaching /api/whoami." });
      });
  }, []);

  const addComputer = async () => {
    // Belt and braces with showConnectCommand: a shell window has no mint path.
    if (inShell) return;
    setPairingBusy(true);
    try {
      const res = await fetch("/api/computers/pairing-token", { method: "POST" });
      if (res.status === 404) { setFleet({ kind: "disabled" }); return; }
      if (res.status === 503) throw new Error("Pairing is not configured — set PAIRING_SECRET or LOCAL_ADAPTER_TOKEN on the Worker.");
      if (!res.ok) throw new Error(`POST /api/computers/pairing-token failed with ${res.status}.`);
      setPairing((await res.json()) as PairingTokenResponse);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create a pairing token.");
    } finally {
      setPairingBusy(false);
    }
  };

  // The token is minted inside the shell: this page never sees one.
  const connectThisComputer = async () => {
    if (!bridge) return;
    setPairingBusy(true);
    try {
      const result = await bridge.pair();
      if (!mounted.current) return;
      if (result.ok) toast("This computer is connected.");
      else if (result.code === "not_configured") setFleet({ kind: "disabled" });
      else toast.error(pairFailureMessage(result.code));
      refreshDesktop();
      void load();
    } catch {
      if (mounted.current) toast.error(pairFailureMessage("mint_failed"));
    } finally {
      if (mounted.current) setPairingBusy(false);
    }
  };

  const revoke = async (machine: ConnectedComputer) => {
    setConfirmRevoke(null);
    try {
      const res = await fetch("/api/computers/revoke", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ machineId: machine.machineId }),
      });
      if (!res.ok) throw new Error(`Revoke failed with ${res.status}.`);
      toast(`Revoked ${machine.hostname}`);
      setFleet((prev) =>
        prev.kind === "ready" || prev.kind === "error"
          ? { ...prev, computers: prev.computers.filter((c) => c.machineId !== machine.machineId) }
          : prev,
      );
      void load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Revoke failed.");
    }
  };

  const closePairing = useCallback(() => {
    setPairing(null);
    void load();
  }, [load]);

  const computers = fleet.kind === "ready" || fleet.kind === "error" ? fleet.computers : [];
  const online = computers.filter((c) => c.status !== "offline").length;
  const sharedItems = inventory.shared.items;
  const browserItems = inventory.browser.items;
  const hasExtraItems = sharedItems.length + browserItems.length > 0;
  const skipped = inventory.shared.skipped + inventory.browser.skipped;
  const notices = [inventory.shared.notice, inventory.browser.notice].filter((n): n is string => n !== null);
  const inventoryLoading = inventory.shared.kind === "loading" || inventory.browser.kind === "loading";
  const pairedSettled = fleet.kind === "ready" || fleet.kind === "disabled" || fleet.kind === "restricted";
  const showEmpty = pairedSettled && !inventoryLoading && computers.length === 0 && !hasExtraItems;
  const showList = computers.length > 0 || hasExtraItems;
  const onStop = async (item: Parameters<typeof inventory.stopShared>[0]) => {
    await inventory.stopShared(item);
    toast(`Stopped the computer in ${item.roomTitle}`);
  };
  const onRevoke = async (item: Parameters<typeof inventory.revokeProfile>[0]) => {
    await inventory.revokeProfile(item);
    toast(`Revoked ${item.origin}`);
  };

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-[var(--surface-subtle)] text-[var(--fg)]">
      <div className="border-b border-[var(--border-1)] bg-[var(--card)] px-6 py-4 flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div>
          <h2 className="text-base font-semibold text-[var(--fg)] flex items-center gap-2">
            <span>Remote Access</span>
            {fleet.kind === "ready" ? (
              <span className="text-xs font-mono px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
                {online}/{computers.length} online
              </span>
            ) : null}
          </h2>
          <p className="text-xs text-[var(--muted-foreground-1)] mt-0.5">
            Pair local machines with one command. Daemons connect outbound — no open ports on your computer.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {showBrowserInstruction ? (
            <p className="text-xs text-[var(--muted-foreground-1)] max-w-sm" role="note">
              To pair this machine, open this Shiba in your browser and use{" "}
              <span className="font-medium text-[var(--fg)]">Add computer</span> there. This
              window never creates a pairing token.
            </p>
          ) : null}
          {bridge && showConnectThisComputer ? (
            <button
              type="button"
              onClick={() => void connectThisComputer()}
              disabled={pairingBusy}
              className="h-8 px-3 rounded-lg text-xs font-medium bg-[var(--fg)] text-[var(--bg)] hover:opacity-90 transition-colors disabled:opacity-40"
            >
              {pairingBusy ? "Connecting…" : "Connect this computer"}
            </button>
          ) : null}
          {showConnectCommand && fleet.kind !== "restricted" ? (
            <button
              type="button"
              onClick={() => void addComputer()}
              disabled={fleet.kind !== "ready" || pairingBusy}
              className="h-8 px-3 rounded-lg text-xs font-medium bg-[var(--fg)] text-[var(--bg)] hover:opacity-90 transition-colors disabled:opacity-40"
            >
              {pairingBusy ? "Generating…" : "Add computer"}
            </button>
          ) : null}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-5xl mx-auto flex flex-col gap-6">
          <section aria-labelledby="connections-heading" className="flex flex-col gap-3">
            <div className="pb-1 border-b border-[var(--border-1)]">
              <h3 id="connections-heading" className="text-sm font-semibold text-[var(--fg)]">Connections</h3>
            </div>
            <div className="rounded-xl border border-[var(--border-1)] bg-[var(--card)] p-4 shadow-card grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="flex items-center gap-2">
                <span
                  className={`size-2 rounded-full ${identity.kind === "ok" ? "bg-emerald-500" : identity.kind === "down" ? "bg-red-500" : "bg-zinc-400"}`}
                  aria-hidden="true"
                />
                <span className="text-[var(--muted-foreground-1)]">Worker endpoint</span>
                <span className="font-mono text-[var(--fg)] truncate">
                  {identity.kind === "ok" ? "reachable" : identity.kind === "down" ? identity.message : "checking…"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[var(--muted-foreground-1)]">Signed in as</span>
                <span className="font-mono text-[var(--fg)] truncate">{identity.kind === "ok" ? identity.agent : "—"}</span>
              </div>
              {bridge ? (
                <div
                  className="sm:col-span-2 flex flex-col gap-1 border-t border-[var(--border-1)] pt-3"
                  role="status"
                  aria-live="polite"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={`size-2 rounded-full shrink-0 ${
                        desktopStatus?.state === "idle"
                          ? "bg-emerald-500"
                          : desktopStatus?.state === "busy"
                            ? "bg-amber-500 animate-pulse"
                            : desktopStatus?.state === "starting"
                              ? "bg-amber-500"
                              : "bg-zinc-400"
                      }`}
                      aria-hidden="true"
                    />
                    <span className="text-[var(--muted-foreground-1)]">This app</span>
                    <span className="font-mono text-[var(--fg)] truncate">
                      {desktopStatus
                        ? formatDesktopConnectionLabel(desktopStatus)
                        : "Checking desktop connection…"}
                    </span>
                  </div>
                  {desktopStatus?.harnesses?.length ? (
                    <p className="text-[12px] font-mono text-[var(--muted-foreground-1)] pl-4">
                      Harnesses: {formatDesktopHarnessSummary(desktopStatus.harnesses)}
                    </p>
                  ) : null}
                </div>
              ) : null}
              {fleet.kind === "disabled" ? (
                <div className="sm:col-span-2 flex flex-wrap items-center gap-2 border-t border-[var(--border-1)] pt-3">
                  <span className="text-[var(--muted-foreground-1)]">Local runtime</span>
                  <span className="font-mono text-[var(--fg)]">Operator enablement required; pairing alone does not enable it.</span>
                </div>
              ) : null}
            </div>
          </section>

          <section aria-labelledby="computers-heading" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pb-1 border-b border-[var(--border-1)]">
              <h3 id="computers-heading" className="text-sm font-semibold text-[var(--fg)]">Computers</h3>
              <span className="text-xs font-mono text-[var(--muted-foreground-1)]">
                {computers.length + sharedItems.length + browserItems.length} listed · paired machines refresh every {POLL_MS / 1000}s
              </span>
            </div>

            {fleet.kind === "loading" && !hasExtraItems ? (
              <p className="text-xs text-[var(--muted-foreground-1)] py-6 text-center">Loading fleet…</p>
            ) : null}
            {fleet.kind === "restricted" ? (
              <p role="note" className="text-xs text-[var(--muted-foreground-1)]">
                Paired computers are managed by deployment operators and are not listed for your account.
              </p>
            ) : null}
            {workspaceId && computers.length > 0 ? (
              <p role="note" className="text-xs text-[var(--muted-foreground-1)]">
                <span className="font-semibold text-[var(--fg)]">Deployment computers</span> are paired at the deployment level, not to this workspace. The shared computers and browser profiles listed with them belong to this workspace.
              </p>
            ) : null}
            {fleet.kind === "error" ? <LoadErrorState message={fleet.message} onRetry={() => void load()} /> : null}
            {inventory.shared.kind === "error" ? (
              <LoadErrorState message={`Shared computers: ${inventory.shared.message}`} onRetry={inventory.reload} />
            ) : null}
            {inventory.browser.kind === "error" ? (
              <LoadErrorState message={`Browser profiles: ${inventory.browser.message}`} onRetry={inventory.reload} />
            ) : null}
            {notices.map((notice) => (
              <p key={notice} role="status" className="text-xs text-[var(--muted-foreground-1)]">{notice}</p>
            ))}
            {skipped > 0 ? (
              <p role="status" className="text-xs text-[var(--muted-foreground-1)]">
                {skipped} lookup{skipped === 1 ? "" : "s"} failed, so some items may be missing.{" "}
                <button type="button" onClick={inventory.reload} className="underline">Retry</button>
              </p>
            ) : null}
            {showEmpty ? (
              <div className="flex flex-col items-center justify-center py-10 border border-dashed border-[var(--border-1)] rounded-xl bg-[var(--card)] text-center p-6">
                <Laptop className="size-8 text-[var(--muted-foreground-1)] mb-2" strokeWidth={1.5} />
                <h4 className="text-sm font-semibold text-[var(--fg)]">
                  {fleet.kind === "disabled"
                    ? "Remote access is off on this deployment"
                    : fleet.kind === "restricted"
                      ? "No shared computers or browser profiles"
                      : "No computers paired"}
                </h4>
                <p className="text-xs text-[var(--muted-foreground-1)] max-w-sm mt-0.5">
                  {fleet.kind === "disabled" ? (
                    <>
                      Set <code className="font-mono">SHIBA_LOCAL_RUNTIME=1</code> on the Worker to pair local daemons.
                    </>
                  ) : fleet.kind === "restricted" ? (
                    "Shared computers and employee browser profiles for the selected workspace appear here."
                  ) : showConnectCommand ? (
                    "Use Add computer to generate a one-time connect command."
                  ) : (
                    "Open this Shiba in your browser and use Add computer there to pair this machine."
                  )}
                </p>
              </div>
            ) : null}
            {showList ? (
              <ul className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {computers.map((c) => (
                  <li
                    key={c.machineId}
                    aria-label={`Paired computer ${c.hostname}`}
                    className="rounded-xl border border-[var(--border-1)] bg-[var(--card)] p-4 shadow-card flex flex-col gap-2"
                  >
                    <div className="flex items-center gap-2">
                      <span className={`size-2 rounded-full shrink-0 ${STATUS_DOT[c.status]}`} title={c.status} aria-hidden="true" />
                      <span className="text-sm font-semibold text-[var(--fg)] truncate flex-1">{c.hostname}</span>
                      {desktopStatus?.machineId === c.machineId ? (
                        <span className="text-[12px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
                          This computer
                        </span>
                      ) : null}
                      <span className="text-[12px] font-mono uppercase text-[var(--muted-foreground-1)]">{c.status}</span>
                    </div>
                    <div className="text-[12px] font-mono text-[var(--muted-foreground-1)] flex flex-wrap gap-x-3">
                      {workspaceId ? <span>deployment</span> : null}
                      <span>{c.platform}</span>
                      <span>v{c.daemonVersion}</span>
                      <span>seen {ago(c.lastHeartbeat)}</span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {c.harnesses.length === 0 ? (
                        <span className="text-[12px] text-[var(--muted-foreground-1)]">no harnesses detected</span>
                      ) : (
                        c.harnesses.map((h) => (
                          <span
                            key={h}
                            className="text-[12px] font-mono px-1.5 py-0.5 rounded-md bg-[var(--panel)] text-[var(--fg)] border border-[var(--border-1)]"
                          >
                            {h}
                          </span>
                        ))
                      )}
                    </div>
                    <div className="flex justify-end gap-2 pt-1 border-t border-[var(--border-1)] mt-1">
                      {confirmRevoke === c.machineId ? (
                        <>
                          <span className="text-[12px] text-red-500 self-center">Revoke {c.hostname}?</span>
                          <button
                            type="button"
                            onClick={() => setConfirmRevoke(null)}
                            className="h-7 touch:min-h-11 px-2 rounded-md text-xs border border-[var(--border-1)] bg-[var(--card)] text-[var(--fg)] hover:bg-[var(--panel)] transition-colors"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => void revoke(c)}
                            className="h-7 touch:min-h-11 px-2 rounded-md text-xs font-semibold text-white bg-red-600 hover:bg-red-700 transition-colors"
                          >
                            Confirm revoke
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmRevoke(c.machineId)}
                          className="h-7 touch:min-h-11 px-2 rounded-md text-xs text-red-600 dark:text-red-400 border border-red-200 dark:border-red-900/50 bg-red-50/50 dark:bg-red-950/20 hover:bg-red-100 transition-colors"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  </li>
                ))}
                {sharedItems.map((item) => (
                  <SharedComputerRow key={`${item.session.id}:${item.session.version}`} item={item} onStop={onStop} />
                ))}
                {browserItems.map((item) => (
                  <BrowserProfileRow key={`${item.employeeId}:${item.origin}:${item.revision}`} item={item} onRevoke={onRevoke} />
                ))}
              </ul>
            ) : null}
          </section>
        </div>
      </div>

      {pairing && showConnectCommand && !inShell ? (
        <PairingModal pairing={pairing} onClose={closePairing} />
      ) : null}
    </div>
  );
}
