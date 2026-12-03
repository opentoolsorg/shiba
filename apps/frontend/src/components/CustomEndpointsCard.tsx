import type { CustomEndpointConnection, CustomEndpointsSnapshot } from "@shiba/shared";
import { type JSX, useCallback, useEffect, useRef, useState } from "react";
import { StatusNotice } from "./surface";

const INPUT =
  "mt-1 w-full border border-[var(--border-1)] bg-[var(--card)] p-2 font-mono text-[11px] text-[var(--fg)]";
const LABEL = "font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--muted-foreground-2)]";
const PRIMARY =
  "inline-flex min-h-9 touch:min-h-11 items-center rounded-full bg-[var(--primary)] px-4 py-2 font-mono text-[11px] font-semibold text-[var(--primary-text)] shadow-[var(--sh-card)] transition hover:brightness-110 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-40";
const SECONDARY =
  "inline-flex min-h-9 touch:min-h-11 items-center rounded-full border border-[var(--border-1)] bg-[var(--card)] px-3.5 py-2 font-mono text-[11px] font-medium text-[var(--fg)] transition hover:bg-[var(--secondary)] active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50";

function isEndpoint(value: unknown): value is CustomEndpointConnection {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<CustomEndpointConnection>;
  return (
    typeof record.id === "string" &&
    typeof record.label === "string" &&
    typeof record.baseURL === "string" &&
    typeof record.createdAt === "number"
  );
}

async function readError(response: Response): Promise<never> {
  const payload = (await response.json().catch(() => ({}))) as { error?: string };
  throw new Error(payload.error ?? `Request failed (${response.status}).`);
}

/**
 * Custom OpenAI-compatible endpoints — the user's own base URL + key, run
 * through the opencode-acp harness. The key is write-only here: it is
 * encrypted in the Worker's per-user vault and injected at egress, so the
 * list below can never show it.
 */
export function CustomEndpointsCard(): JSX.Element {
  const [endpoints, setEndpoints] = useState<CustomEndpointConnection[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [label, setLabel] = useState("");
  const [baseURL, setBaseURL] = useState("");
  const [key, setKey] = useState("");
  const [defaultModel, setDefaultModel] = useState("");
  const generation = useRef(0);

  const reload = useCallback(() => {
    const ticket = ++generation.current;
    void fetch("/api/custom-endpoints", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) await readError(response);
        const body = (await response.json()) as CustomEndpointsSnapshot;
        if (!body || !Array.isArray(body.endpoints) || !body.endpoints.every(isEndpoint)) {
          throw new Error("Custom endpoints returned an invalid response.");
        }
        if (ticket !== generation.current) return;
        setEndpoints(body.endpoints);
        setError(null);
      })
      .catch((err: unknown) => {
        if (ticket !== generation.current) return;
        setError(err instanceof Error ? err.message : String(err));
        setEndpoints((current) => current ?? []);
      });
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const connect = useCallback(async () => {
    const ticket = ++generation.current;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/custom-endpoints", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label,
          baseURL,
          key,
          ...(defaultModel.trim() !== "" ? { defaultModel: defaultModel.trim() } : {}),
        }),
      });
      if (!response.ok) await readError(response);
      setLabel("");
      setBaseURL("");
      setKey("");
      setDefaultModel("");
      reload();
    } catch (err) {
      if (ticket === generation.current) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (ticket === generation.current) setBusy(false);
    }
  }, [label, baseURL, key, defaultModel, reload]);

  const remove = useCallback(
    async (id: string) => {
      const ticket = ++generation.current;
      setBusy(true);
      setError(null);
      try {
        const response = await fetch(`/api/custom-endpoints/${id}`, { method: "DELETE" });
        if (!response.ok) await readError(response);
        const body = (await response.json()) as CustomEndpointsSnapshot;
        if (ticket !== generation.current) return;
        if (body && Array.isArray(body.endpoints) && body.endpoints.every(isEndpoint)) {
          setEndpoints(body.endpoints);
        } else {
          reload();
        }
      } catch (err) {
        if (ticket === generation.current) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (ticket === generation.current) setBusy(false);
      }
    },
    [reload],
  );

  const canConnect =
    !busy && label.trim() !== "" && baseURL.trim() !== "" && key.trim().length >= 12;

  return (
    <section className="flex flex-col gap-3" data-testid="custom-endpoints-section">
      <div className="flex flex-wrap items-end justify-between gap-2 border-b border-[var(--border-1)] pb-2">
        <h3 className="text-sm font-semibold text-[var(--fg)]">Custom endpoints</h3>
        <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--muted-foreground-2)]">
          Any OpenAI-compatible API, your key, encrypted per user.
        </p>
      </div>

      {error ? <StatusNotice tone="err">{error}</StatusNotice> : null}

      {endpoints !== null && endpoints.length > 0 ? (
        <ul className="grid min-w-0 gap-4 sm:grid-cols-2">
          {endpoints.map((endpoint) => (
            <li
              key={endpoint.id}
              data-testid={`custom-endpoint-${endpoint.id}`}
              className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-transparent bg-[var(--surface-subtle)]"
            >
              <header className="flex items-center justify-between gap-3 px-4 py-3">
                <h4 className="truncate text-[13px] font-semibold text-[var(--fg)]">
                  {endpoint.label}
                </h4>
                <button
                  type="button"
                  className={SECONDARY}
                  disabled={busy}
                  data-testid={`custom-endpoint-delete-${endpoint.id}`}
                  onClick={() => void remove(endpoint.id)}
                >
                  Disconnect
                </button>
              </header>
              <div className="flex flex-1 flex-col px-4 pb-4">
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 break-words text-[11px] text-[var(--muted-foreground-2)]">
                  <dt>Base URL</dt>
                  <dd className="font-mono">{endpoint.baseURL}</dd>
                  {endpoint.defaultModel ? (
                    <>
                      <dt>Default model</dt>
                      <dd className="font-mono">{endpoint.defaultModel}</dd>
                    </>
                  ) : null}
                  <dt>Model string</dt>
                  <dd className="font-mono">
                    custom/{endpoint.id}/{endpoint.defaultModel ?? "<model-id>"}
                  </dd>
                </dl>
                <p className="mt-2 text-[11px] leading-relaxed text-[var(--muted-foreground-2)]">
                  Use the model string as the task's coding model. Runs go through the opencode-acp
                  harness; the key is attached outside the sandbox.
                </p>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-[var(--muted-foreground-2)]">
          No custom endpoints yet. Connect one to run models your deployment does not ship.
        </p>
      )}

      <form
        className="flex flex-col gap-3 rounded-xl border border-transparent bg-[var(--surface-subtle)] px-4 py-4"
        data-testid="custom-endpoint-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (canConnect) void connect();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className={LABEL}>Label</span>
            <input
              type="text"
              className={INPUT}
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder="My inference server"
              autoComplete="off"
              disabled={busy}
              data-testid="custom-endpoint-label"
            />
          </label>
          <label className="block">
            <span className={LABEL}>Base URL</span>
            <input
              type="text"
              className={INPUT}
              value={baseURL}
              onChange={(event) => setBaseURL(event.target.value)}
              placeholder="https://api.example.com/v1"
              autoComplete="off"
              disabled={busy}
              data-testid="custom-endpoint-baseurl"
            />
          </label>
          <label className="block">
            <span className={LABEL}>API key</span>
            <input
              type="password"
              className={INPUT}
              value={key}
              onChange={(event) => setKey(event.target.value)}
              autoComplete="off"
              disabled={busy}
              data-testid="custom-endpoint-key"
            />
          </label>
          <label className="block">
            <span className={LABEL}>Default model (optional)</span>
            <input
              type="text"
              className={INPUT}
              value={defaultModel}
              onChange={(event) => setDefaultModel(event.target.value)}
              placeholder="gemini-2.5-flash"
              autoComplete="off"
              disabled={busy}
              data-testid="custom-endpoint-default-model"
            />
          </label>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="submit"
            className={PRIMARY}
            disabled={!canConnect}
            data-testid="custom-endpoint-connect"
          >
            {busy ? "Working…" : "Connect endpoint"}
          </button>
          <p className="text-[11px] text-[var(--muted-foreground-2)]">
            https only; public hosts; the key never appears here again.
          </p>
        </div>
      </form>
    </section>
  );
}
