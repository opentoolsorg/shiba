import { useEffect, useRef, useState, type JSX } from "react";
import type { FounderStripeGrant, FounderStripeReceipt } from "@shiba/shared";
import { FounderStripeClient } from "../founder-stripe-client";
import { FounderStripeAutomaticSlack } from "./FounderStripeAutomaticSlack";
import { fieldClass, viewButtonClass } from "./ui/button-classes";

const BUTTON = viewButtonClass;
const FIELD = `mt-1 ${fieldClass}`;
type Props = { workspaceId: string; actorId: string; onClose: () => void };
type Detail = { grant: FounderStripeGrant; receipts: FounderStripeReceipt[] };
export function FounderStripeReads(props: Props): JSX.Element { return <StripeContent key={`${props.workspaceId}:${props.actorId}`} {...props} />; }
function StripeContent({ workspaceId, actorId, onClose }: Props): JSX.Element {
  const [client] = useState(() => new FounderStripeClient(workspaceId, actorId));
  const [grants, setGrants] = useState<FounderStripeGrant[] | null>(null), [available, setAvailable] = useState(false), [detail, setDetail] = useState<Detail | null>(null);
  const [report, setReport] = useState<{ text: string; digest: string; expiresAt: number; receiptId: string } | null>(null);
  const [showSlack, setShowSlack] = useState(false);
  const [accountId, setAccountId] = useState(""), [mode, setMode] = useState<"" | "test" | "live">(""), [kind, setKind] = useState<"" | "invoices" | "balance_transactions">("");
  const [start, setStart] = useState(""), [end, setEnd] = useState(""), [expiry, setExpiry] = useState(""), [limit, setLimit] = useState(""), [calls, setCalls] = useState("");
  const [attested, setAttested] = useState(false), [review, setReview] = useState(""), [quota, setQuota] = useState(""), [busy, setBusy] = useState(false), [uncertain, setUncertain] = useState(false), [error, setError] = useState<string | null>(null), [notice, setNotice] = useState<string | null>(null);
  const keyField = useRef<HTMLInputElement>(null), controller = useRef<AbortController | null>(null), pending = useRef<AbortSignal | null>(null);
  const active = (signal: AbortSignal) => controller.current?.signal === signal && !signal.aborted;
  const clearPrivate = () => { setReport(null); setShowSlack(false); setReview(""); setQuota(""); };
  const perform = async (work: (signal: AbortSignal) => Promise<void>) => { const signal = controller.current?.signal; if (!signal || !active(signal) || pending.current) return;
    pending.current = signal; setBusy(true); setError(null); setNotice(null);
    try { await work(signal); } catch (cause) { if (active(signal)) { clearPrivate(); setDetail(null); setUncertain(true); setError(cause instanceof Error ? cause.message : "Stripe state could not be confirmed."); } }
    finally { if (pending.current === signal) { pending.current = null; if (active(signal)) setBusy(false); } }
  };
  const refresh = async (signal: AbortSignal) => { const next = await client.list(signal); if (active(signal)) { setGrants(next.grants); setAvailable(next.available); setDetail(null); clearPrivate(); setUncertain(false); } };
  useEffect(() => { const c = new AbortController(); controller.current = c; void perform(refresh); return () => { c.abort(); if (pending.current === c.signal) pending.current = null; if (keyField.current) keyField.current.value = ""; };
  }, []);
  useEffect(() => { if (!report) return; const timer = window.setTimeout(() => setReport(null), Math.max(0, report.expiresAt - Date.now())); return () => window.clearTimeout(timer); }, [report]);
  const show = (id: string) => { clearPrivate(); void perform(async (signal) => { const value = await client.detail(id, signal); if (active(signal)) setDetail(value); }); };
  const makeDraft = () => {
    const restrictedKey = keyField.current?.value ?? ""; if (keyField.current) keyField.current.value = "";
    if (!attested || !mode || !kind) { setError("Select the account, mode, fixed read and read-only key attestation."); return; }
    const selection = { kind, createdGte: Math.floor(new Date(start).getTime() / 1000), createdLt: Math.floor(new Date(end).getTime() / 1000), limit: Number(limit) };
    const expiresAt = new Date(expiry).getTime(), maxCalls = Number(calls);
    if (!restrictedKey || !Number.isSafeInteger(selection.createdGte) || !Number.isSafeInteger(selection.createdLt) || selection.createdGte >= selection.createdLt || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() || expiresAt > Date.now() + 28 * 86400000 || !Number.isInteger(selection.limit) || selection.limit < 1 || selection.limit > 25 || !Number.isInteger(maxCalls) || maxCalls < 2 || maxCalls > 8) { setError("Choose a valid fixed interval, expiry within 28 days, page limit and call cap. Re-enter the key to submit."); return; }
    clearPrivate(); setAttested(false);
    void perform(async (signal) => { const value = await client.draft({ accountId, mode, restrictedKey, expiresAt, maxCalls, selection, readOnlyAttestation: "restricted-key-read-only-for-selected-resources" }, signal); if (active(signal)) { setDetail(value); setNotice("Private draft saved. Verify the account before enabling the schedule."); } });
  };
  const grant = detail?.grant, reviewKey = grant ? JSON.stringify([grant.id, grant.revision, grant.digest, grant.fingerprint]) : "";
  const act = (action: "verify" | "enable" | "revoke") => { if (!grant || uncertain || (action === "enable" && (review !== reviewKey || quota !== reviewKey))) return;
    clearPrivate(); void perform(async (signal) => { const value = await client.decide(grant, action, signal); if (active(signal)) { setDetail({ grant: value, receipts: [] }); setNotice(action === "verify" ? "The account verification returned. Review the exact grant before enabling." : action === "enable" ? "The exact scheduled read grant is enabled." : "The grant is revoked."); } });
  };
  const openReport = (receipt: FounderStripeReceipt) => { if (!grant || uncertain) return; clearPrivate(); void perform(async (signal) => { const value = await client.report(grant, receipt, signal); if (active(signal)) setReport({ text: JSON.stringify(value.report, null, 2), digest: value.digest, expiresAt: Math.min(receipt.expiresAt, grant.expiresAt), receiptId: receipt.id }); }); };
  return <section aria-label="Private Stripe scheduled reads" className="mt-3 min-w-0 rounded-(--radius-card) border border-(--line) bg-(--card) p-4 text-xs">
    <header className="flex flex-wrap justify-between gap-2"><h4 className="font-semibold">Private Stripe scheduled reads</h4><button className={BUTTON} type="button" disabled={busy} onClick={onClose}>Close Stripe reads</button></header>
    <p className="mt-3">A restricted read-only key authorizes one fixed Stripe account and selection. Verification consumes a call. The fixed UTC interval repeats daily until expiry or the call cap. Provider requests can consume quota or incur charges.</p>
    <p className="mt-2">Reports are private bounded captures; completeness, revenue and reconciliation are not established. No payment, write, sharing, model or Slack authority is granted.</p>
    <button type="button" className={`${BUTTON} mt-3`} disabled={busy} onClick={() => { void perform(refresh); }}>Refresh Stripe access</button>
    {error && <p role="alert" className="mt-3 text-(--danger-fg)">{error}</p>}{notice && <p role="status" className="mt-3">{notice}</p>}{uncertain && <p className="mt-2">Refresh current state before another action. An uncertain request is never automatically retried.</p>}
    {grants && !available && <p className="mt-3">Stripe reads are disabled or unavailable. Existing grants can still be reviewed and revoked.</p>}
    {grants && available && !uncertain && <details className="mt-3 rounded-lg border border-(--line) p-3"><summary className="min-h-11 cursor-pointer py-3">Prepare a private Stripe draft</summary>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2"><label>Stripe account ID<input className={FIELD} value={accountId} disabled={busy} onChange={(e) => setAccountId(e.target.value)} /></label><label>Mode<select className={FIELD} value={mode} disabled={busy} onChange={(e) => setMode(e.target.value as typeof mode)}><option value="">Select mode</option><option value="test">Test</option><option value="live">Live</option></select></label>
      <label>Restricted read-only key<input ref={keyField} type="password" autoComplete="off" className={FIELD} disabled={busy} /></label><label>Selected resource<select className={FIELD} value={kind} disabled={busy} onChange={(e) => setKind(e.target.value as typeof kind)}><option value="">Choose a resource</option><option value="invoices">Invoices</option><option value="balance_transactions">Balance transactions</option></select></label>
      <label>Created from (local time)<input className={FIELD} type="datetime-local" value={start} disabled={busy} onChange={(e) => setStart(e.target.value)} /></label><label>Created before (local time)<input className={FIELD} type="datetime-local" value={end} disabled={busy} onChange={(e) => setEnd(e.target.value)} /></label>
      <label>Grant expiry (local time)<input className={FIELD} type="datetime-local" value={expiry} disabled={busy} onChange={(e) => setExpiry(e.target.value)} /></label><label>Maximum records per capture<input className={FIELD} type="number" min="1" max="25" value={limit} disabled={busy} onChange={(e) => setLimit(e.target.value)} /></label><label>Maximum provider calls, including verification<input className={FIELD} type="number" min="2" max="8" value={calls} disabled={busy} onChange={(e) => setCalls(e.target.value)} /></label></div>
      <label className="mt-3 flex min-h-11 gap-2"><input type="checkbox" checked={attested} disabled={busy} onChange={(e) => setAttested(e.target.checked)} />I confirm this is a restricted key with read-only permissions for the selected resource.</label><button className={BUTTON} type="button" disabled={busy || !attested} onClick={makeDraft}>Prepare private draft</button>
    </details>}
    {grants && <ul className="mt-3 grid gap-2">{grants.map((g) => <li className="rounded-lg border border-(--line) p-3" key={g.id}><span>{g.accountId} · {g.mode} · {g.state}</span><button type="button" className={`${BUTTON} ml-2`} disabled={busy || uncertain} onClick={() => show(g.id)}>Review grant</button></li>)}</ul>}
    {grant && <article className="mt-3 border-t border-(--line) pt-3"><h5 className="font-semibold">Grant: {grant.state}</h5><p className="mt-2 break-all">Account {grant.accountId} · {grant.mode} · key fingerprint {grant.fingerprint} · digest {grant.digest}</p><p className="mt-2">{grant.selection.kind} · fixed interval {new Date(grant.selection.createdGte * 1000).toISOString()} to {new Date(grant.selection.createdLt * 1000).toISOString()} · up to {grant.selection.limit} records · {grant.usedCalls}/{grant.maxCalls} calls used · expires {new Date(grant.expiresAt).toISOString()}</p><p className="mt-2">API {grant.apiVersion} · executor {grant.executorDigest} · {grant.schedule} · {grant.maxPages} page · {grant.maxBytes.toLocaleString()} bytes and {grant.maxDurationMs.toLocaleString()} ms per read.</p>
      {available && grant.state === "draft" && <button type="button" className={`${BUTTON} mt-3`} disabled={busy || uncertain || grant.expiresAt <= Date.now()} onClick={() => act("verify")}>Verify exact Stripe account</button>}
      {available && grant.state === "verified" && <><label className="mt-3 flex min-h-11 gap-2"><input type="checkbox" checked={review === reviewKey} disabled={busy} onChange={(e) => setReview(e.target.checked ? reviewKey : "")} />I reviewed this exact account, restricted read-only key fingerprint, resource, fixed interval, expiry and limits.</label><label className="flex min-h-11 gap-2"><input type="checkbox" checked={quota === reviewKey} disabled={busy} onChange={(e) => setQuota(e.target.checked ? reviewKey : "")} />I authorize the exact daily reads and provider quota or charges within this call cap.</label><button type="button" className={BUTTON} disabled={busy || uncertain || review !== reviewKey || quota !== reviewKey || grant.expiresAt <= Date.now()} onClick={() => act("enable")}>Enable exact Stripe reads</button></>}
      {grant.state !== "revoked" && <button type="button" className={`${BUTTON} mt-3`} disabled={busy || uncertain} onClick={() => act("revoke")}>Revoke Stripe grant</button>}
      <ul className="mt-3 grid gap-2">{detail.receipts.map((r) => <li className="rounded-lg border border-(--line) p-3" key={r.id}>{r.state} · {new Date(r.createdAt).toISOString()} {available && r.state === "completed" && r.expiresAt > Date.now() && <button type="button" className={BUTTON} disabled={busy || uncertain} onClick={() => openReport(r)}>Read private report</button>}</li>)}</ul>
    </article>}
    {report && grant && <div className="mt-3 border-t border-(--line) pt-3"><p className="break-all">Private report digest {report.digest} · expires {new Date(report.expiresAt).toISOString()}</p><pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap wrap-break-word">{report.text}</pre><button type="button" className={`${BUTTON} mt-3`} disabled={busy||uncertain||report.expiresAt<=Date.now()} onClick={()=>setShowSlack(value=>!value)}>{showSlack?"Close future Stripe Slack review":"Review future Stripe Slack delivery"}</button>{showSlack&&<FounderStripeAutomaticSlack workspaceId={workspaceId} actorId={actorId} sample={{grantId:grant.id,grantRevision:grant.revision,grantDigest:grant.digest,sampleReceiptId:report.receiptId,sampleDigest:report.digest,expiresAt:report.expiresAt,grantExpiresAt:grant.expiresAt}} onClose={()=>setShowSlack(false)}/>}</div>}
  </section>;
}
