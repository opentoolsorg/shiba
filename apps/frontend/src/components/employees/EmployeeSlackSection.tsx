import { useEffect, useState, type FormEvent, type JSX } from "react";
import type { SlackEmployeeAppSetup, SlackEmployeeConnection, SlackEmployeeReplyMode, SlackEmployeeState } from "@shiba/shared";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";
import { ACTION, FIELD, MUTED, PRIMARY } from "./employee-styles";
import { TeamEmployeeAppLevel } from "./EmployeeAppAssignments";
import { EmployeeSlackConversations } from "./EmployeeSlackConversations";

export interface EmployeeSlackSectionProps {
  employeeId: string;
  employeeName: string;
  workspaceId?: string;
  /** An archived employee answers nobody. Its connections can only be removed. */
  archived?: boolean;
}

const CARD = "flex flex-col gap-3 rounded-button border border-(--border-1) p-4";
const LABEL = "flex flex-col gap-1 text-xs font-medium";
const REPLY_LABEL: Record<SlackEmployeeReplyMode, string> = {
  mentions: "Only when somebody mentions it",
  all: "To every new message in the channel",
};
const NEW_CHANNEL: { id: string; picture: string; replyMode: SlackEmployeeReplyMode } = { id: "", picture: "", replyMode: "mentions" };
const NO_KEYS = { botToken: "", signingSecret: "" };
const time = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function connectionTitle(connection: SlackEmployeeConnection): string {
  if (connection.kind === "app") return `Own Slack app in ${connection.teamName ?? "Slack"}`;
  return `Channel ${connection.channelName ?? connection.channelId}`;
}

function connectionStatus(connection: SlackEmployeeConnection, name: string): string {
  if (connection.lastProblem) return connection.lastProblem;
  if (connection.lastMessageAt) return `Last answer: ${time.format(connection.lastMessageAt)}.`;
  return connection.kind === "app"
    ? `Connected. Send ${name} a direct message in Slack to test it. No answer means that the signing secret is wrong.`
    : `Ready. Mention the shared app in the channel to test it.`;
}

function ReplyMode({ value, disabled, onChange }: { value: SlackEmployeeReplyMode; disabled: boolean; onChange: (value: SlackEmployeeReplyMode) => void }): JSX.Element {
  return <label className={LABEL}>Answers in channels
    <select className={`${FIELD} min-h-11`} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value as SlackEmployeeReplyMode)}>
      {(Object.keys(REPLY_LABEL) as SlackEmployeeReplyMode[]).map((mode) => <option key={mode} value={mode}>{REPLY_LABEL[mode]}</option>)}
    </select>
  </label>;
}

function SlackKeys({ value, onChange }: { value: typeof NO_KEYS; onChange: (value: typeof NO_KEYS) => void }): JSX.Element {
  return <>
    <label className={LABEL}>Bot User OAuth Token
      <input type="password" autoComplete="off" required className={`${FIELD} min-h-11`} placeholder="xoxb-…" value={value.botToken} onChange={(event) => onChange({ ...value, botToken: event.target.value })} />
      <span className={`font-normal ${MUTED}`}>In Slack: Install App</span></label>
    <label className={LABEL}>Signing Secret
      <input type="password" autoComplete="off" required className={`${FIELD} min-h-11`} value={value.signingSecret} onChange={(event) => onChange({ ...value, signingSecret: event.target.value })} />
      <span className={`font-normal ${MUTED}`}>In Slack: Basic Information, App Credentials</span></label>
  </>;
}

/** Where people reach an employee in Slack. It needs manage access, and the Worker checks that again. */
export function EmployeeSlackSection({ employeeId, employeeName, workspaceId, archived = false }: EmployeeSlackSectionProps): JSX.Element {
  const [state, setState] = useState<SlackEmployeeState | null>(null);
  const [setup, setSetup] = useState<SlackEmployeeAppSetup | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [replacing, setReplacing] = useState<string | null>(null);
  const [keys, setKeys] = useState(NO_KEYS);
  const [channel, setChannel] = useState(NEW_CHANNEL);
  const endpoint = `/api/custom-agents/${encodeURIComponent(employeeId)}/slack`;

  async function call<T>(path: string, method: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    const response = await fetch(`${endpoint}${path}`, {
      method, credentials: "same-origin", cache: "no-store", ...(signal ? { signal } : {}),
      headers: { ...teamWorkspaceHeaders(workspaceId), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const result = await response.json().catch(() => ({})) as T & { error?: string };
    if (!response.ok) throw new Error(result.error ?? "Slack settings are not available. Try again.");
    return result;
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: `call` is made from exactly these two values.
  useEffect(() => {
    const controller = new AbortController();
    setState(null); setSetup(null); setError(null);
    call<SlackEmployeeState>("", "GET", undefined, controller.signal)
      .then((loaded) => { if (!controller.signal.aborted) setState(loaded); })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Slack settings are not available."); });
    return () => controller.abort();
  }, [endpoint, workspaceId]);

  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError(null); setNotice(null);
    try { await work(); } catch (cause) { setError(cause instanceof Error ? cause.message : "That did not work. Try again."); } finally { setBusy(false); }
  }

  const connect = (event: FormEvent, connectionId: string) => {
    event.preventDefault();
    void run(async () => {
      setState(await call<SlackEmployeeState>(`/${connectionId}/connect`, "POST", { botToken: keys.botToken.trim(), signingSecret: keys.signingSecret.trim() }));
      setSetup(null); setReplacing(null); setKeys(NO_KEYS);
      setNotice(`${employeeName} is connected. Send it a direct message in Slack.`);
    });
  };
  const addChannel = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      setState(await call<SlackEmployeeState>("/channel", "POST", { channelId: channel.id.trim().toUpperCase(), replyMode: channel.replyMode, ...(channel.picture.trim() ? { iconUrl: channel.picture.trim() } : {}) }));
      setChannel(NEW_CHANNEL);
      setNotice(`${employeeName} now answers this channel.`);
    });
  };
  const change = (connection: SlackEmployeeConnection, patch: object) => void run(async () => {
    setState(await call<SlackEmployeeState>(`/${connection.id}`, "PATCH", patch));
  });
  const remove = (connection: SlackEmployeeConnection) => void run(async () => {
    setState(await call<SlackEmployeeState>(`/${connection.id}`, "DELETE"));
    setRemoving(null);
    setNotice("Removed. The saved Slack keys are erased.");
  });

  const active = state?.connections.filter((connection) => connection.state === "active") ?? [];
  const hasApp = active.some((connection) => connection.kind === "app");
  return <div className="flex max-w-3xl flex-col gap-5 text-sm">
    <div>
      <h2 className="text-sm font-semibold text-(--fg)">{employeeName} in Slack</h2>
      <p className={`mt-1 text-xs ${MUTED}`}>{archived ? `${employeeName} is archived, so it does not answer in Slack. You can remove its connections here.` : `People in your Slack workspace can ask ${employeeName} for help. Guests and channels shared with another company get no answer.`}</p>
    </div>
    {error ? <p role="alert" className="text-xs text-(--danger-fg)">{error}</p> : null}
    {notice ? <p role="status" className="text-xs text-(--success-fg)">{notice}</p> : null}
    {!state && !error ? <p role="status" className={`text-xs ${MUTED}`}>Loading Slack settings…</p> : null}

    {active.length > 0 ? <ul aria-label="Slack connections" className="flex flex-col gap-3">{active.map((connection) => <li key={connection.id} className={CARD}>
      <div>
        <h3 className="text-sm font-medium text-(--fg)">{connectionTitle(connection)}</h3>
        <p className={`mt-1 text-xs ${connection.lastProblem ? "text-(--warning-fg)" : MUTED}`}>{connectionStatus(connection, employeeName)}</p>
      </div>
      {archived ? null : <><ReplyMode value={connection.replyMode} disabled={busy} onChange={(replyMode) => change(connection, { replyMode })} />
      <label className="flex min-h-11 items-start gap-2 text-xs">
        <input type="checkbox" className="mt-0.5 size-4" checked={connection.toolActorId !== null} disabled={busy} onChange={(event) => change(connection, { useMyApps: event.target.checked })} />
        <span>
          <span className="font-medium">{connection.toolActorId ? `Uses the connected apps of ${connection.toolActorId}` : `Let ${employeeName} use my connected apps`}</span>
          <span className={`mt-1 block ${MUTED}`}>Every full member of this Slack workspace can then ask {employeeName} to read, change or send things with your accounts. Its App actions settings decide what waits for approval. Actions start on Ask. Eligible actions can run without separate approval only after an authorized person explicitly enables Auto (a workspace owner or admin for a team). On Auto, refunds, deletes and other held kinds still wait by default. {connection.kind === "app" ? "You get an approval card in the thread." : "You approve it in the dashboard."} Your files and notes in Shiba stay private.</span>
        </span>
      </label></>}
      {connection.interactUrl && !archived ? <details className="text-xs"><summary className={MUTED}>No approval buttons in Slack?</summary>
        <ol className="mt-2 flex list-decimal flex-col gap-2 pl-5">
          <li>Open this app in Slack. Under <b>OAuth &amp; Permissions</b>, add the bot permission <b>users:read.email</b>.</li>
          <li>Under <b>Interactivity &amp; Shortcuts</b>, turn it on and use the address below.</li>
          <li>Install the app again.</li>
        </ol>
        <input readOnly aria-label={`Button address for ${connectionTitle(connection)}`} className={`${FIELD} mt-2 min-h-11 w-full font-mono`} value={connection.interactUrl} onFocus={(event) => event.target.select()} /></details> : null}
      {removing === connection.id
        ? <div className="flex flex-wrap items-center gap-2 text-xs"><span>Remove this and erase its keys?</span>
          <button type="button" className={ACTION} disabled={busy} onClick={() => remove(connection)}>Yes, remove</button>
          <button type="button" className={ACTION} disabled={busy} onClick={() => setRemoving(null)}>Keep it</button></div>
        : replacing === connection.id
        ? <form className="flex flex-col gap-3" aria-label={`New keys for ${connectionTitle(connection)}`} onSubmit={(event) => connect(event, connection.id)}>
          <SlackKeys value={keys} onChange={setKeys} />
          <div className="flex flex-wrap gap-2"><button type="submit" className={PRIMARY} disabled={busy}>{busy ? "Checking with Slack…" : "Save new keys"}</button>
            <button type="button" className={ACTION} disabled={busy} onClick={() => setReplacing(null)}>Cancel</button></div></form>
        : <div className="flex flex-wrap gap-2">
          {connection.kind === "app" && !archived ? <button type="button" className={ACTION} disabled={busy} onClick={() => { setReplacing(connection.id); setSetup(null); setKeys(NO_KEYS); }}>Replace keys</button> : null}
          <button type="button" className={ACTION} disabled={busy} onClick={() => setRemoving(connection.id)}>Remove<span className="sr-only"> {connectionTitle(connection)}</span></button></div>}
    </li>)}</ul> : null}

    {workspaceId && active.length > 0 && !archived ? <TeamEmployeeAppLevel employeeId={employeeId} workspaceId={workspaceId} canManage /> : null}

    {active.length > 0 ? <EmployeeSlackConversations employeeId={employeeId} employeeName={employeeName} workspaceId={workspaceId} /> : null}

    {state && !archived ? <section aria-labelledby="slack-own-app" className={CARD}>
      <div>
        <h3 id="slack-own-app" className="text-sm font-medium text-(--fg)">{hasApp ? `Add ${employeeName} to another Slack workspace` : `Give ${employeeName} its own Slack app`}</h3>
        <p className={`mt-1 text-xs ${MUTED}`}>{hasApp ? "Each Slack workspace needs its own app. The app that is connected now stays." : "It gets its own name, picture and @mention, and people can send it direct messages."} A Slack admin needs about ten minutes.</p>
      </div>
      {!state.storage.available ? <p className="text-xs text-(--warning-fg)">This installation cannot store Slack keys yet. Set MODEL_CREDENTIAL_KEY first.</p>
        : !setup ? <div><button type="button" className={PRIMARY} disabled={busy} onClick={() => void run(async () => { setSetup(await call<SlackEmployeeAppSetup>("/app", "POST", {})); setReplacing(null); setKeys(NO_KEYS); })}>{hasApp ? "Set up another Slack app" : "Set up its Slack app"}</button></div>
          : <form className="flex flex-col gap-4" onSubmit={(event) => connect(event, setup.connection.id)}>
            <ol className="flex list-decimal flex-col gap-3 pl-5 text-xs">
              <li><a className="font-medium underline" href={setup.createUrl} target="_blank" rel="noreferrer">Open Slack with the app filled in</a>. Choose your workspace, then select <b>Create</b>.
                <details className="mt-2"><summary className={MUTED}>Slack shows an empty form? Paste this app description.</summary>
                  <textarea readOnly aria-label="App description" className={`${FIELD} mt-2 h-40 font-mono`} value={setup.manifest} onFocus={(event) => event.target.select()} /></details></li>
              <li>In Slack, select <b>Install App</b> and allow it. To add a picture, open <b>Basic Information</b>, then <b>Display Information</b>.</li>
              <li>Copy the two keys from Slack to here. Invite the app to a channel when you want it there.</li>
            </ol>
            <details className="text-xs"><summary className={MUTED}>Do you use a Slack app that you made before?</summary>
              <p className="mt-2">In that app, open <b>Event Subscriptions</b> and change the Request URL to this address. Otherwise its messages do not arrive.</p>
              <input readOnly aria-label="Request URL" className={`${FIELD} mt-2 min-h-11 w-full font-mono`} value={setup.eventsUrl} onFocus={(event) => event.target.select()} />
              <p className="mt-2">For the approval buttons, open <b>Interactivity &amp; Shortcuts</b>, turn it on and use this address. Then add the bot permission <b>users:read.email</b> and install the app again.</p>
              <input readOnly aria-label="Interactivity Request URL" className={`${FIELD} mt-2 min-h-11 w-full font-mono`} value={setup.interactUrl} onFocus={(event) => event.target.select()} /></details>
            <SlackKeys value={keys} onChange={setKeys} />
            <div className="flex flex-wrap gap-2"><button type="submit" className={PRIMARY} disabled={busy}>{busy ? "Checking with Slack…" : "Connect"}</button>
              <button type="button" className={ACTION} disabled={busy} onClick={() => setSetup(null)}>Cancel</button></div>
          </form>}
    </section> : null}

    {state && !archived ? <section aria-labelledby="slack-channel" className={CARD}>
      <div>
        <h3 id="slack-channel" className="text-sm font-medium text-(--fg)">Let {employeeName} answer a channel of the shared app</h3>
        <p className={`mt-1 text-xs ${MUTED}`}>This is quicker. Answers show the name of {employeeName}, but people mention the shared app. One channel has one employee.</p>
      </div>
      {state.sharedApp.available ? <form className="flex flex-col gap-3" onSubmit={addChannel}>
        <label className={LABEL}>Channel ID
          <input required className={`${FIELD} min-h-11`} placeholder="C0123ABCDEF" value={channel.id} onChange={(event) => { const { value } = event.target; setChannel((current) => ({ ...current, id: value })); }} />
          <span className={`font-normal ${MUTED}`}>In Slack: open the channel details. The ID is at the bottom.</span></label>
        <label className={LABEL}>Picture address (optional)
          <input type="url" className={`${FIELD} min-h-11`} placeholder="https://" value={channel.picture} onChange={(event) => { const { value } = event.target; setChannel((current) => ({ ...current, picture: value })); }} />
          <span className={`font-normal ${MUTED}`}>A public square picture. Without it, Slack shows the emoji of {employeeName}.</span></label>
        <ReplyMode value={channel.replyMode} disabled={busy} onChange={(replyMode) => setChannel((current) => ({ ...current, replyMode }))} />
        <div><button type="submit" className={ACTION} disabled={busy}>Add channel</button></div>
      </form> : <p className={`text-xs ${MUTED}`}>{state.sharedApp.reason}</p>}
    </section> : null}
  </div>;
}
