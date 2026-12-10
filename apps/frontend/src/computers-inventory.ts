import type { SharedComputerSession } from "@shiba/shared";
import { SharedComputerClient } from "./shared-computer-client";
import { teamWorkspaceHeaders } from "./team-workspaces-client";

const MAX_ROOMS = 25;
const MAX_EMPLOYEES = 50;
const BATCH = 5;

export type InventoryScope = { workspaceId?: string; actorId?: string };

export type SharedComputerItem = { session: SharedComputerSession; roomId: string; roomTitle: string };
export type BrowserProfileItem = {
  employeeId: string;
  employeeName: string;
  origin: string;
  revision: number;
  updatedAt: number;
};

export type SourceState<T> = {
  kind: "idle" | "loading" | "ready" | "error";
  items: T[];
  skipped: number;
  notice: string | null;
  message: string;
};

export function sourceState<T>(
  kind: SourceState<T>["kind"],
  patch: Partial<Omit<SourceState<T>, "kind">> = {},
): SourceState<T> {
  return { kind, items: [], skipped: 0, notice: null, message: "", ...patch };
}

export function ago(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86_400)}d ago`;
}

async function getJson<T>(path: string, scope: InventoryScope, signal: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    headers: { accept: "application/json", ...teamWorkspaceHeaders(scope.workspaceId) },
    credentials: "same-origin",
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw new Error(`GET ${path.split("?")[0]} failed with ${response.status}.`);
  return (await response.json()) as T;
}

async function inBatches<I, O>(inputs: I[], run: (input: I) => Promise<O>): Promise<PromiseSettledResult<O>[]> {
  const settled: PromiseSettledResult<O>[] = [];
  for (let at = 0; at < inputs.length; at += BATCH) {
    settled.push(...(await Promise.allSettled(inputs.slice(at, at + BATCH).map(run))));
  }
  return settled;
}

function collect<T>(settled: PromiseSettledResult<T[]>[], signal: AbortSignal, notice: string | null): SourceState<T> {
  signal.throwIfAborted();
  const items = settled.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
  const skipped = settled.filter((result) => result.status === "rejected").length;
  if (items.length === 0 && skipped > 0 && skipped === settled.length) {
    throw new Error("None of the lookups succeeded.");
  }
  return sourceState("ready", { items, skipped, notice });
}

function capNotice(total: number, cap: number, noun: string): string | null {
  return total > cap ? `Showing the first ${cap} of ${total} ${noun}; the rest are not listed here.` : null;
}

export async function loadSharedComputers(
  scope: Required<InventoryScope>,
  signal: AbortSignal,
): Promise<SourceState<SharedComputerItem>> {
  const listed = await getJson<{ rooms?: Array<{ roomId: string; title?: string }> }>(
    "/api/collaboration/rooms",
    scope,
    signal,
  );
  const allRooms = listed.rooms ?? [];
  const rooms = allRooms.slice(0, MAX_ROOMS);
  const settled = await inBatches(rooms, async (room) => {
    const client = new SharedComputerClient({ workspaceId: scope.workspaceId, roomId: room.roomId, actorId: scope.actorId });
    const state = await client.state(signal);
    return state.sessions
      .filter((session) => session.state !== "stopped")
      .map((session) => ({ session, roomId: room.roomId, roomTitle: room.title ?? room.roomId }));
  });
  return rooms.length === 0
    ? sourceState("ready")
    : collect(settled, signal, capNotice(allRooms.length, MAX_ROOMS, "rooms"));
}

export async function stopSharedComputer(
  scope: Required<InventoryScope>,
  item: SharedComputerItem,
  signal: AbortSignal,
): Promise<void> {
  const client = new SharedComputerClient({ workspaceId: scope.workspaceId, roomId: item.roomId, actorId: scope.actorId });
  await client.stop(item.session, signal);
}

export async function loadBrowserProfiles(
  scope: InventoryScope,
  signal: AbortSignal,
): Promise<SourceState<BrowserProfileItem>> {
  const listed = await getJson<{ agents?: Array<{ id: string; slug?: string; config?: { name?: string }; archivedAt?: number }> }>(
    "/api/custom-agents",
    scope,
    signal,
  );
  const active = (listed.agents ?? []).filter((agent) => agent.archivedAt === undefined);
  const employees = active.slice(0, MAX_EMPLOYEES);
  const settled = await inBatches(employees, async (employee) => {
    const body = await getJson<{ profiles?: Array<{ origin: string; revision: number; updatedAt: number }> }>(
      `/api/custom-agents/${encodeURIComponent(employee.id)}/browser-profiles`,
      scope,
      signal,
    );
    return (body.profiles ?? []).map((profile) => ({
      employeeId: employee.id,
      employeeName: employee.config?.name ?? employee.slug ?? employee.id,
      origin: profile.origin,
      revision: profile.revision,
      updatedAt: profile.updatedAt,
    }));
  });
  return employees.length === 0
    ? sourceState("ready")
    : collect(settled, signal, capNotice(active.length, MAX_EMPLOYEES, "employees"));
}

export async function revokeBrowserProfile(scope: InventoryScope, item: BrowserProfileItem): Promise<void> {
  const response = await fetch(
    `/api/custom-agents/${encodeURIComponent(item.employeeId)}/browser-profiles?origin=${encodeURIComponent(item.origin)}`,
    { method: "DELETE", headers: teamWorkspaceHeaders(scope.workspaceId), credentials: "same-origin", cache: "no-store" },
  );
  if (!response.ok) throw new Error(`Revoke failed with ${response.status}.`);
}
