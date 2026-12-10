import { useEffect, useRef, useState, type JSX } from "react";
import { teamWorkspaceHeaders, teamWorkspaceRequest } from "../../team-workspaces-client";

interface PrimaryBotResponse {
  actorId: string | null;
  source: "saved" | "default";
}

interface PrimaryBotPickerProps {
  workspaceId: string;
  agents: { id: string; name: string }[] | null;
}

export function PrimaryBotPicker(props: PrimaryBotPickerProps): JSX.Element {
  return <WorkspacePrimaryBotPicker key={props.workspaceId} {...props} />;
}

function WorkspacePrimaryBotPicker({ workspaceId, agents }: PrimaryBotPickerProps): JSX.Element {
  const [actorId, setActorId] = useState("");
  const [source, setSource] = useState<"" | "saved" | "default">("");
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const pending = useRef(true);
  const controller = useRef<AbortController | null>(null);
  const path = `/api/workspaces/${encodeURIComponent(workspaceId)}/primary-bot`;
  const loading = agents === null || (!loaded && busy);

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt retries a failed load.
  useEffect(() => {
    const request = new AbortController();
    controller.current = request;
    void (async () => {
      try {
        const body = await teamWorkspaceRequest<PrimaryBotResponse>(path, {
          signal: request.signal,
          headers: teamWorkspaceHeaders(workspaceId),
        });
        if (request.signal.aborted) return;
        setActorId(body.actorId ?? "");
        setSource(body.source);
        setLoaded(true);
      } catch (cause) {
        if (!request.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load the primary employee.");
      } finally {
        if (!request.signal.aborted) {
          pending.current = false;
          setBusy(false);
        }
      }
    })();
    return () => controller.current?.abort();
  }, [path, workspaceId, attempt]);

  const save = async (next: string) => {
    if (!loaded || pending.current || !next || next === actorId || !agents?.some((agent) => `agent:${agent.id}` === next)) return;
    pending.current = true;
    setBusy(true);
    setError("");
    const request = new AbortController();
    controller.current = request;
    try {
      const body = await teamWorkspaceRequest<PrimaryBotResponse>(path, {
        method: "PUT",
        signal: request.signal,
        headers: teamWorkspaceHeaders(workspaceId),
        body: JSON.stringify({ actorId: next }),
      });
      if (request.signal.aborted) return;
      setActorId(body.actorId ?? "");
      setSource(body.source);
    } catch (cause) {
      if (!request.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not save the primary employee.");
    } finally {
      if (!request.signal.aborted) {
        pending.current = false;
        setBusy(false);
      }
    }
  };

  return (
    <section aria-label="Primary employee" className="border border-[var(--border-1)] bg-[var(--card)] p-4">
      <label className="flex max-w-md flex-col gap-1 text-xs text-[var(--muted-foreground-2)]">
        Primary employee
        <select
          aria-label="Primary employee"
          aria-busy={busy || loading}
          disabled={!loaded || busy || loading}
          value={agents ? actorId : ""}
          onChange={(event) => void save(event.target.value)}
          className="min-h-11 border border-[var(--border-1)] bg-[var(--card)] px-2 text-sm text-[var(--fg)]"
        >
          <option value="" disabled>Choose an employee</option>
          {agents && actorId && !agents.some((agent) => `agent:${agent.id}` === actorId) ? (
            <option value={actorId} disabled>Current primary employee (unavailable)</option>
          ) : null}
          {agents?.map((agent) => (
            <option key={agent.id} value={`agent:${agent.id}`}>
              {`Set ${agent.name} as primary`}
            </option>
          ))}
        </select>
      </label>
      {busy || loading ? <p role="status" className="mt-2 text-xs">{loading ? "Loading primary employee…" : "Saving primary employee…"}</p> : null}
      {!loading && source === "default" ? (
        <p className="mt-2 text-xs text-[var(--muted-foreground-2)]">Using the earliest saved employee until you choose one.</p>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-xs">{error}</p> : null}
      {error && !loaded && !busy ? (
        <button type="button" className="mt-2 min-h-11 text-sm underline" onClick={() => {
          pending.current = true;
          setBusy(true);
          setError("");
          setAttempt((value) => value + 1);
        }}>Retry loading primary employee</button>
      ) : null}
    </section>
  );
}
