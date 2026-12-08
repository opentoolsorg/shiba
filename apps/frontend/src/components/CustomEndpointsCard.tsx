import type { CustomEndpointConnection, CustomEndpointsSnapshot } from "@shiba/shared";
import { type JSX, useCallback, useEffect, useRef, useState } from "react";
import { StatusNotice } from "./surface";

const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]";
const INPUT = `mt-1.5 block w-full rounded-md border border-[var(--border-2)] bg-[var(--card)] px-3 py-2 text-base text-[var(--fg)] placeholder:text-[var(--muted-foreground-3)] disabled:opacity-60 sm:text-sm ${FOCUS}`;
const LABEL = "block text-[13px] font-medium text-[var(--fg)]";
const BUTTON_BASE = `inline-flex min-h-9 touch:min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-md px-3 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;
const PRIMARY = `${BUTTON_BASE} bg-[var(--primary)] text-[var(--primary-text)] hover:brightness-110`;
const SECONDARY = `${BUTTON_BASE} border border-[var(--border-1)] bg-[var(--card)] text-[var(--fg)] hover:bg-[var(--secondary)]`;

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
      <div>
        <h3 className="text-sm font-semibold text-[var(--fg)]">Custom endpoints</h3>
        <p className="mt-0.5 text-[13px] leading-5 text-[var(--muted-foreground-2)]">
          Connect any OpenAI-compatible API with your own key. The key is encrypted for your account.
        </p>
      </div>

      {error ? <StatusNotice tone="err">{error}</StatusNotice> : null}

      {endpoints !== null && endpoints.length > 0 ? (
        <ul className="grid min-w-0 gap-4 sm:grid-cols-2">
          {endpoints.map((endpoint) => (
            <li
              key={endpoint.id}
              data-testid={`custom-endpoint-${endpoint.id}`}
              className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-[var(--border-1)] bg-[var(--card)]"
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
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 break-words text-[12px] text-[var(--muted-foreground-2)]">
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
                <p className="mt-2 text-[12px] leading-relaxed text-[var(--muted-foreground-2)]">
                  Use the model string as the task's coding model. The key is added outside the
                  sandbox, so the task never sees it.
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
        className="flex flex-col gap-3 rounded-lg border border-[var(--border-1)] bg-[var(--card)] px-4 py-4"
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
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            className={PRIMARY}
            disabled={!canConnect}
            data-testid="custom-endpoint-connect"
          >
            {busy ? "Working…" : "Connect endpoint"}
          </button>
          <p className="text-[12px] text-[var(--muted-foreground-2)]">
            Use an https address on a public host. The key is never shown again.
          </p>
        </div>
      </form>
    </section>
  );
}
