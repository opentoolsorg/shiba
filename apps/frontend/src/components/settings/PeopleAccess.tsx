import { type PeopleAccessItem, type PeopleAccessKind, type PeopleAccessListResponse, peopleAccessListResponseSchema, peopleAccessRevokeResponseSchema } from "@shiba/shared";
import { type JSX, useCallback, useEffect, useState } from "react";
import { LoadErrorState } from "../LoadErrorState";
import { Card } from "../settings-ui";
import { SkeletonLines } from "../surface";
import { confirmAction } from "../ui/ConfirmDialog";

const ENDPOINT = "/api/admin/people-access";
const GROUPS: readonly { kind: PeopleAccessKind; title: string; empty: string }[] = [
  { kind: "devices", title: "Paired phones", empty: "No paired phones." },
  { kind: "apps", title: "Connected apps", empty: "No connected apps." },
];

/** The phones and connected apps of every person, so an operator can end them when a person leaves. */
export function PeopleAccess(): JSX.Element {
  const [items, setItems] = useState<PeopleAccessListResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const response = await fetch(ENDPOINT);
      if (!response.ok) throw new Error(`Could not load phones and connected apps (${response.status}).`);
      const parsed = peopleAccessListResponseSchema.safeParse(await response.json());
      if (!parsed.success) throw new Error("Invalid phones and connected apps response.");
      setItems(parsed.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function revoke(kind: PeopleAccessKind, item: PeopleAccessItem): Promise<void> {
    if (!(await confirmAction({
      title: `Revoke ${item.name}?`,
      description: `${item.userId} must ${kind === "devices" ? "pair this phone" : "connect this app"} again to use it.`,
      confirmLabel: "Revoke",
    }))) return;
    setBusy(true);
    try {
      const response = await fetch(`${ENDPOINT}/${kind}/${encodeURIComponent(item.id)}`, { method: "DELETE" });
      // 404: the person or another operator ended it first.
      if (!response.ok && response.status !== 404) throw new Error(`Could not revoke ${item.name} (${response.status}).`);
      if (response.ok && !peopleAccessRevokeResponseSchema.safeParse(await response.json().catch(() => null)).success)
        throw new Error("Could not confirm revocation. Reload to check whether access ended.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally { setBusy(false); }
  }

  if (error) return <LoadErrorState message={error} onRetry={() => void load()} />;
  if (!items) return <SkeletonLines rows={3} />;

  return (
    <div className="flex flex-col gap-6">
      <p className="text-xs text-(--muted-foreground-2)">
        A phone or a connected app keeps working after its person loses the sign-in. Revoke it here when a person leaves.
      </p>
      {GROUPS.map(({ kind, title, empty }) => (
        <section key={kind} aria-label={title}>
          <h2 className="mb-2 text-xs font-bold text-(--muted-foreground-2)">{title}</h2>
          <Card>
            <ul className="divide-y divide-(--border-1)">
              {items[kind].map((item) => (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="wrap-break-word">{item.name}</p>
                    <p className="text-xs text-(--muted-foreground-2) wrap-break-word">
                      {item.userId} · {item.detail} · Last used {item.lastUsedAt ? new Date(item.lastUsedAt).toLocaleString() : "never"}
                    </p>
                  </div>
                  <button type="button" aria-label={`Revoke ${item.name} of ${item.userId}`} disabled={busy} onClick={() => void revoke(kind, item)}
                    className="min-h-11 text-xs font-semibold text-(--destructive) disabled:opacity-50">
                    Revoke
                  </button>
                </li>
              ))}
            </ul>
            {items[kind].length === 0 ? <p className="px-4 py-3 text-xs text-(--muted-foreground-2)">{empty}</p> : null}
          </Card>
        </section>
      ))}
    </div>
  );
}
