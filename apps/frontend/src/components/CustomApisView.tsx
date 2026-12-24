import {
  CUSTOM_API_AUTH_SCHEMES,
  type CustomApiAuthScheme,
  type CustomApiImportResult,
  type CustomApiIntegration,
  type CustomApiLevelRow,
  type CustomApiRequestPreview,
  type CustomApiSnapshot,
} from "@shiba/shared";
import { type JSX, useCallback, useEffect, useRef, useState } from "react";
import { teamWorkspaceHeaders } from "../team-workspaces-client";
import { StatusNotice } from "./surface";

const FOCUS =
  "focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)";
const INPUT = `mt-1.5 block w-full rounded-md border border-(--border-2) bg-(--card) px-3 py-2 text-base text-(--fg) placeholder:text-(--muted-foreground-3) disabled:opacity-60 sm:text-sm ${FOCUS}`;
const CODE = `${INPUT} font-mono text-[12px] sm:text-[12px]`;
const LABEL = "block text-[13px] font-medium text-(--fg)";
const BUTTON_BASE = `inline-flex min-h-9 touch:min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;
const PRIMARY = `${BUTTON_BASE} bg-(--primary) text-(--primary-text) hover:brightness-110`;
const SECONDARY = `${BUTTON_BASE} border border-(--border-1) bg-(--card) text-(--fg) hover:bg-(--secondary)`;

const SCHEME_LABELS: Record<CustomApiAuthScheme, string> = {
  none: "No credential",
  bearer: "Bearer token",
  api_key_header: "API key in a header",
  api_key_query: "API key in the query string",
  basic: "Basic auth (user name and password)",
  hmac_body: "HMAC-SHA256 signature of the body",
};

const LEVEL_LABELS = { ask: "Ask", auto: "Auto", off: "Off" } as const;

interface Draft {
  id?: string;
  name: string;
  baseUrl: string;
  authScheme: CustomApiAuthScheme;
  setting: string;
  credential: string;
  operations: string;
}

const EMPTY_DRAFT: Draft = { name: "", baseUrl: "", authScheme: "bearer", setting: "", credential: "", operations: "[]" };

/** The one auth setting each scheme takes, by its config field. */
const SCHEME_SETTING: Partial<Record<CustomApiAuthScheme, { field: "headerName" | "queryName" | "username" | "signatureHeader"; label: string; placeholder: string }>> = {
  api_key_header: { field: "headerName", label: "Header name", placeholder: "X-API-Key" },
  api_key_query: { field: "queryName", label: "Query parameter", placeholder: "api_key" },
  basic: { field: "username", label: "User name", placeholder: "service-user" },
  hmac_body: { field: "signatureHeader", label: "Signature header", placeholder: "X-Signature" },
};

async function readError(response: Response): Promise<never> {
  const payload = (await response.json().catch(() => ({}))) as { error?: string };
  throw new Error(payload.error ?? `Request failed (${response.status}).`);
}

function draftFrom(api: CustomApiIntegration): Draft {
  const setting = SCHEME_SETTING[api.authScheme];
  return {
    id: api.id,
    name: api.name,
    baseUrl: api.baseUrl,
    authScheme: api.authScheme,
    setting: setting ? (api.authConfig[setting.field] ?? "") : "",
    credential: "",
    operations: JSON.stringify(api.operations.map(({ key, method, pathTemplate, description, paramsSchema }) =>
      ({ key, method, pathTemplate, description, paramsSchema })), null, 2),
  };
}

interface TestState {
  apiId: string;
  operationId: string;
  args: string;
  preview?: CustomApiRequestPreview;
  confirm?: string;
  result?: string;
}

/**
 * Custom REST APIs registered by a workspace admin. Each operation becomes an
 * employee tool with its own Ask/Auto/Off level; writes always wait for the
 * person who started the session to approve the exact request. The credential
 * is write-only here: the Worker stores it encrypted and adds it at call time.
 */
export function CustomApisView({ workspaceId }: { workspaceId?: string }): JSX.Element {
  const [snapshot, setSnapshot] = useState<CustomApiSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [openApi, setOpenApi] = useState("");
  const [skipped, setSkipped] = useState<CustomApiImportResult["skipped"]>([]);
  const [test, setTest] = useState<TestState | null>(null);
  const [employees, setEmployees] = useState<Array<{ id: string; name: string }>>([]);
  const [employeeId, setEmployeeId] = useState("");
  const [levels, setLevels] = useState<CustomApiLevelRow[]>([]);
  const generation = useRef(0);
  const headers = useCallback((json: boolean) => ({ ...teamWorkspaceHeaders(workspaceId), ...(json ? { "Content-Type": "application/json" } : {}) }), [workspaceId]);

  const call = useCallback(async <T,>(path: string, method = "GET", body?: unknown): Promise<T> => {
    const response = await fetch(path, { method, cache: "no-store", credentials: "same-origin", headers: headers(body !== undefined),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    if (!response.ok) await readError(response);
    return (await response.json()) as T;
  }, [headers]);

  const reload = useCallback(() => {
    const ticket = ++generation.current;
    void call<CustomApiSnapshot>("/api/custom-apis")
      .then((body) => {
        if (ticket !== generation.current) return;
        if (!body || !Array.isArray(body.apis)) throw new Error("Custom APIs returned an invalid response.");
        setSnapshot(body);
        setError(null);
      })
      .catch((err: unknown) => {
        if (ticket !== generation.current) return;
        setError(err instanceof Error ? err.message : String(err));
      });
  }, [call]);

  useEffect(() => { reload(); }, [reload]);

  useEffect(() => {
    if (!snapshot?.enabled) return;
    void call<{ agents?: Array<{ id?: unknown; name?: unknown; config?: { name?: unknown } }> }>("/api/custom-agents")
      .then((body) => setEmployees((body.agents ?? []).flatMap((agent) => typeof agent.id === "string"
        ? [{ id: agent.id, name: typeof agent.config?.name === "string" ? agent.config.name : typeof agent.name === "string" ? agent.name : agent.id }] : [])))
      .catch(() => setEmployees([]));
  }, [call, snapshot?.enabled]);

  useEffect(() => {
    if (!employeeId) { setLevels([]); return; }
    let live = true;
    void call<{ levels: CustomApiLevelRow[] }>(`/api/custom-apis/levels?employeeId=${encodeURIComponent(employeeId)}`)
      .then((body) => { if (live) setLevels(body.levels); })
      .catch((err: unknown) => { if (live) setError(err instanceof Error ? err.message : String(err)); });
    return () => { live = false; };
  }, [call, employeeId, snapshot]);

  const run = useCallback(async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try { await work(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(false); }
  }, []);

  const save = () => run(async () => {
    if (!draft) return;
    let operations: unknown;
    try { operations = JSON.parse(draft.operations); } catch { throw new Error("Operations must be a JSON array."); }
    const setting = SCHEME_SETTING[draft.authScheme];
    const body = {
      name: draft.name, baseUrl: draft.baseUrl, authScheme: draft.authScheme,
      authConfig: setting && draft.setting.trim() ? { [setting.field]: draft.setting.trim() } : {},
      operations,
      ...(draft.credential.trim() ? { credential: draft.credential.trim() } : {}),
    };
    await call(draft.id ? `/api/custom-apis/${draft.id}` : "/api/custom-apis", draft.id ? "PATCH" : "POST", body);
    setDraft(null);
    setSkipped([]);
    setNotice(draft.id ? "API updated. Approvals waiting on the old address or credential no longer apply." : "API added. Each operation starts at Ask for every employee.");
    reload();
  });

  const importDocument = () => run(async () => {
    const result = await call<CustomApiImportResult>("/api/custom-apis/import", "POST", { document: openApi });
    setDraft((current) => {
      const base = current ?? EMPTY_DRAFT;
      return { ...base, name: base.name || result.title || "", baseUrl: base.baseUrl || result.baseUrl || "",
        operations: JSON.stringify(result.operations, null, 2) };
    });
    setSkipped(result.skipped);
    setNotice(`Found ${result.operations.length} operation${result.operations.length === 1 ? "" : "s"}. Review them, then save.`);
  });

  const remove = (api: CustomApiIntegration) => run(async () => {
    if (typeof window !== "undefined" && !window.confirm(`Remove ${api.name}? Its credential and every employee level for it are deleted.`)) return;
    await call(`/api/custom-apis/${api.id}`, "DELETE");
    reload();
  });

  const previewTest = () => run(async () => {
    if (!test) return;
    let args: unknown;
    try { args = test.args.trim() ? JSON.parse(test.args) : {}; } catch { throw new Error("Arguments must be a JSON object."); }
    const body = await call<{ request: CustomApiRequestPreview; confirm: string }>(`/api/custom-apis/${test.apiId}/test`, "POST", { operationId: test.operationId, args });
    setTest({ ...test, preview: body.request, confirm: body.confirm });
  });

  const sendTest = () => run(async () => {
    if (!test?.confirm) return;
    const args: unknown = test.args.trim() ? JSON.parse(test.args) : {};
    const response = await fetch(`/api/custom-apis/${test.apiId}/test`, { method: "POST", cache: "no-store", credentials: "same-origin", headers: headers(true),
      body: JSON.stringify({ operationId: test.operationId, args, confirm: test.confirm }) });
    const body = (await response.json().catch(() => ({}))) as { error?: string; result?: { status: number; truncated: boolean; body: { untrusted: string } } };
    if (!body.result) throw new Error(body.error ?? `The test request failed (${response.status}).`);
    setTest({ ...test, result: `HTTP ${body.result.status}${body.result.truncated ? " (cut at 64 KB)" : ""}\n${body.result.body.untrusted}` });
  });

  const setLevel = (row: CustomApiLevelRow, level: string) => run(async () => {
    const body = await call<{ levels: CustomApiLevelRow[] }>("/api/custom-apis/levels", "PUT", { employeeId, capabilityId: row.capabilityId, level });
    setLevels(body.levels);
  });

  if (snapshot && !snapshot.enabled) {
    return <section className="p-4 lg:px-8" data-testid="custom-apis-disabled">
      <StatusNotice tone="info">Custom APIs are off on this deployment. An operator turns them on with SHIBA_CUSTOM_API=1.</StatusNotice>
    </section>;
  }
  const canManage = snapshot?.canManage === true;
  const setting = draft ? SCHEME_SETTING[draft.authScheme] : undefined;
  const testApi = test ? snapshot?.apis.find((api) => api.id === test.apiId) : undefined;
  const apiFor = (apiId: string) => snapshot?.apis.find((api) => api.id === apiId);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 lg:px-8">
      <section className="mx-auto flex max-w-5xl flex-col gap-4" data-testid="custom-apis-section">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="max-w-3xl text-[13px] leading-5 text-(--muted-foreground-2)">
            Register a REST API once and each operation becomes a tool your employees can call. Shiba adds the credential when it
            sends the request, so employees and the model never see it. Every operation starts at Ask; requests that change
            something always wait for approval of the exact request.
          </p>
          {canManage && !draft ? <button type="button" className={PRIMARY} onClick={() => { setDraft(EMPTY_DRAFT); setSkipped([]); }}>Add an API</button> : null}
        </div>
        {error ? <StatusNotice tone="err">{error}</StatusNotice> : null}
        {notice ? <StatusNotice tone="ok">{notice}</StatusNotice> : null}

        {draft ? (
          <form className="flex flex-col gap-3 rounded-lg border border-(--border-1) bg-(--card) p-4" data-testid="custom-api-form"
            onSubmit={(event) => { event.preventDefault(); void save(); }}>
            <h3 className="text-sm font-semibold">{draft.id ? `Edit ${draft.name}` : "Add an API"}</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block"><span className={LABEL}>Name</span>
                <input className={INPUT} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Billing API" /></label>
              <label className="block"><span className={LABEL}>Base URL</span>
                <input className={INPUT} value={draft.baseUrl} onChange={(event) => setDraft({ ...draft, baseUrl: event.target.value })} placeholder="https://api.example.com/v1" inputMode="url" /></label>
              <label className="block"><span className={LABEL}>Authentication</span>
                <select className={INPUT} value={draft.authScheme} onChange={(event) => setDraft({ ...draft, authScheme: event.target.value as CustomApiAuthScheme, setting: "" })}>
                  {CUSTOM_API_AUTH_SCHEMES.map((scheme) => <option key={scheme} value={scheme}>{SCHEME_LABELS[scheme]}</option>)}
                </select></label>
              {setting ? <label className="block"><span className={LABEL}>{setting.label}</span>
                <input className={INPUT} value={draft.setting} onChange={(event) => setDraft({ ...draft, setting: event.target.value })} placeholder={setting.placeholder} /></label> : null}
              {draft.authScheme !== "none" ? <label className="block sm:col-span-2"><span className={LABEL}>{draft.authScheme === "basic" ? "Password" : draft.authScheme === "hmac_body" ? "Signing secret" : "Token or key"}</span>
                <input className={INPUT} type="password" autoComplete="off" value={draft.credential} onChange={(event) => setDraft({ ...draft, credential: event.target.value })}
                  placeholder={draft.id ? "Leave blank to keep the saved credential" : "Stored encrypted; never shown again"} /></label> : null}
            </div>
            <label className="block"><span className={LABEL}>Import from OpenAPI 3 (JSON)</span>
              <textarea className={CODE} rows={4} value={openApi} onChange={(event) => setOpenApi(event.target.value)} placeholder='{"openapi": "3.0.0", "paths": { … }}' /></label>
            <div><button type="button" className={SECONDARY} disabled={busy || !openApi.trim()} onClick={() => void importDocument()}>Read operations</button></div>
            {skipped.length ? <ul className="text-[12px] text-(--muted-foreground-2)" aria-label="Skipped operations">
              {skipped.map((item) => <li key={`${item.method} ${item.path}`}>Skipped {item.method} {item.path}: {item.reason}.</li>)}
            </ul> : null}
            <label className="block"><span className={LABEL}>Operations</span>
              <textarea className={CODE} rows={10} value={draft.operations} onChange={(event) => setDraft({ ...draft, operations: event.target.value })} /></label>
            <p className="text-[12px] text-(--muted-foreground-2)">Each operation needs key, method (GET, POST, PUT, PATCH or DELETE), pathTemplate such as /orders/{"{id}"}, description and paramsSchema (JSON Schema). Write operations take their JSON body in a "body" parameter.</p>
            <div className="flex gap-2">
              <button type="submit" className={PRIMARY} disabled={busy}>{draft.id ? "Save changes" : "Save API"}</button>
              <button type="button" className={SECONDARY} onClick={() => { setDraft(null); setSkipped([]); }}>Cancel</button>
            </div>
          </form>
        ) : null}

        {snapshot && snapshot.apis.length === 0 && !draft ? <p className="text-xs text-(--muted-foreground-2)">No custom APIs yet.</p> : null}
        <ul className="flex flex-col gap-3">
          {snapshot?.apis.map((api) => (
            <li key={api.id} data-testid={`custom-api-${api.id}`} className="rounded-lg border border-(--border-1) bg-(--card) p-4">
              <header className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="truncate text-[13px] font-semibold">{api.name}</h3>
                  <p className="font-mono text-[12px] text-(--muted-foreground-2)">{api.baseUrl}</p>
                  <p className="text-[12px] text-(--muted-foreground-2)">{SCHEME_LABELS[api.authScheme]}{api.credential.configured ? ` · credential ending ${api.credential.last4 ?? "····"}` : api.authScheme === "none" ? "" : " · no credential saved"}</p>
                </div>
                {canManage ? <div className="flex gap-2">
                  <button type="button" className={SECONDARY} disabled={busy} onClick={() => { setDraft(draftFrom(api)); setSkipped([]); }}>Edit</button>
                  <button type="button" className={SECONDARY} disabled={busy} onClick={() => void remove(api)}>Remove</button>
                </div> : null}
              </header>
              <table className="mt-3 w-full text-left text-[12px]">
                <thead className="text-(--muted-foreground-2)"><tr><th className="py-1 pr-2 font-medium">Operation</th><th className="py-1 pr-2 font-medium">Request</th><th className="py-1 font-medium"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {api.operations.map((operation) => (
                    <tr key={operation.id} className="border-t border-(--border-1) align-top">
                      <td className="py-1.5 pr-2"><span className="font-medium">{operation.key}</span>{operation.description ? <span className="block text-(--muted-foreground-2)">{operation.description}</span> : null}</td>
                      <td className="py-1.5 pr-2 font-mono">{operation.method} {operation.pathTemplate}</td>
                      <td className="py-1.5 text-right">{canManage && operation.method === "GET"
                        ? <button type="button" className={SECONDARY} disabled={busy} onClick={() => setTest({ apiId: api.id, operationId: operation.id, args: "{}" })}>Test</button> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </li>
          ))}
        </ul>

        {test && testApi ? (
          <section className="flex flex-col gap-3 rounded-lg border border-(--border-1) bg-(--card) p-4" aria-label="Test request">
            <h3 className="text-sm font-semibold">Test {testApi.operations.find((operation) => operation.id === test.operationId)?.key} on {testApi.name}</h3>
            <label className="block"><span className={LABEL}>Arguments (JSON)</span>
              <textarea className={CODE} rows={3} value={test.args} onChange={(event) => setTest({ apiId: test.apiId, operationId: test.operationId, args: event.target.value })} /></label>
            {test.preview ? <div className="rounded-md border border-(--border-1) bg-(--panel) p-3 text-[12px]" data-testid="custom-api-preview">
              <p className="font-mono break-all">{test.preview.method} {test.preview.url}</p>
              <p className="mt-1 text-(--muted-foreground-2)">{test.preview.auth}</p>
            </div> : null}
            <div className="flex gap-2">
              <button type="button" className={SECONDARY} disabled={busy} onClick={() => void previewTest()}>Show the request</button>
              <button type="button" className={PRIMARY} disabled={busy || !test.confirm} onClick={() => void sendTest()}>Send this request</button>
              <button type="button" className={SECONDARY} onClick={() => setTest(null)}>Close</button>
            </div>
            {test.result ? <pre className="max-h-64 overflow-auto rounded-md bg-(--panel) p-3 text-[12px] whitespace-pre-wrap" data-testid="custom-api-result">{test.result}</pre> : null}
          </section>
        ) : null}

        {snapshot && snapshot.apis.length > 0 ? (
          <section className="flex flex-col gap-3 rounded-lg border border-(--border-1) bg-(--card) p-4" aria-label="Employee levels">
            <h3 className="text-sm font-semibold">Levels per employee</h3>
            <p className="text-[12px] text-(--muted-foreground-2)">Ask waits for approval of each exact request. Auto runs GET requests without asking. Off hides the tool. Write operations cannot run on Auto.</p>
            <label className="block max-w-sm"><span className={LABEL}>Employee</span>
              <select className={INPUT} value={employeeId} onChange={(event) => setEmployeeId(event.target.value)}>
                <option value="">Choose an employee</option>
                {employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
              </select></label>
            {employeeId && levels.length ? <table className="w-full text-left text-[12px]">
              <tbody>
                {levels.map((row) => {
                  const operation = apiFor(row.apiId)?.operations.find((item) => item.id === row.operationId);
                  return <tr key={row.capabilityId} className="border-t border-(--border-1)">
                    <td className="py-1.5 pr-2">{apiFor(row.apiId)?.name} · {operation?.key ?? row.toolName}</td>
                    <td className="py-1.5 text-right">
                      <select aria-label={`Level for ${operation?.key ?? row.toolName}`} className={`${INPUT} mt-0 w-28`} value={row.level} disabled={busy || !canManage}
                        onChange={(event) => void setLevel(row, event.target.value)}>
                        {row.allowedLevels.map((level) => <option key={level} value={level}>{LEVEL_LABELS[level]}</option>)}
                      </select>
                    </td>
                  </tr>;
                })}
              </tbody>
            </table> : null}
          </section>
        ) : null}
      </section>
    </div>
  );
}
