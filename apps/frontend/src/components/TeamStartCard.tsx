/**
 * The first steps of a workspace, on Home. Owners and admins get the setup in
 * order; a member gets the places to begin. A step is done when the server
 * finds the record behind it, never because somebody clicked.
 */
import { type AgentJobKind, BUSINESS_KITS, type BusinessType, type FirstWorkId, STARTER_PACKS, type TeamStartStatus, type TeamWorkspaceRole } from "@shiba/shared";
import { Check } from "lucide-react";
import { type JSX, type RefObject, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { lazyView } from "../lazy-view";
import { forgetLinkedTeam, linkedTeam } from "../linked-team";
import { isTeamStartAsked, TEAM_START_SHOWN, teamStartKey } from "../team-start-saved";
import { teamWorkspaceHeaders, teamWorkspaceRequest } from "../team-workspaces-client";
import { BusinessSetup } from "./BusinessSetup";
import { FIRST_WORK, fitsBusiness, SETUP_STEPS } from "./first-work";
import { primaryButtonClass, viewButtonClass } from "./ui/button-classes";

/** The steps that do not fit every business. */
const OPTIONAL_STEPS = ["app", "invite"];
interface Saved {
  first?: FirstWorkId;
  hidden?: true;
  later?: true;
  business?: BusinessType;
  skipped?: string[];
  /** The last answer had nothing left to show, so Home does not wait for the next one. */
  done?: true;
}
/** A slow answer does not hold Home longer than this. */
const MAX_WAIT_MS = 2_000;
function readSaved(key: string): Saved {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "{}") as Saved | null;
    return {
      ...(value?.first && Object.hasOwn(FIRST_WORK, value.first) ? { first: value.first } : {}),
      ...(value?.hidden === true ? { hidden: true } : {}),
      ...(value?.later === true ? { later: true } : {}),
      ...(value?.done === true ? { done: true } : {}),
      ...(value?.business && Object.hasOwn(STARTER_PACKS, value.business) ? { business: value.business } : {}),
      ...(Array.isArray(value?.skipped) ? { skipped: OPTIONAL_STEPS.filter((id) => value.skipped?.includes(id)) } : {}),
    };
  } catch {
    return {};
  }
}

interface Step { id: string; title: string; detail: string; done: boolean; skipped?: boolean; action?: { label: string; run: () => void } }

/** What the card shows now. Home has one main button and never offers the same jobs twice. */
export interface TeamStartShown {
  /** The card has the main button of the page. */
  main: boolean;
  /** The card asks what to do first, with the ready-made jobs as answers. */
  jobs: boolean;
  /** The card adds the first employees. */
  hires: boolean;
}
export const NOTHING_SHOWN: TeamStartShown = { main: false, jobs: false, hires: false };

export interface TeamStartCardProps {
  workspaceId: string;
  workspaceName: string;
  actorId: string;
  viewerRole: TeamWorkspaceRole;
  onOpenAiSettings: () => void;
  onOpenJob: (kind: AgentJobKind) => void;
  onOpenApps: () => void;
  onHireEmployee: () => void;
  onOpenInvitations: () => void;
  onOpenGroupChats: () => void;
  onEmployeesAdded: () => void;
  /** Absent while the workspace has no employee to talk to. */
  onChatWithEmployee?: () => void;
  /** Another button on Home is the main one now, so the card keeps its own quiet. */
  quiet?: boolean;
  onShown?: (shown: TeamStartShown) => void;
  /** The card has its place, or has nothing to show. Before that, it would push down what is below it. */
  onReady?: (ready: boolean) => void;
  onBusiness?: (type: BusinessType | undefined) => void;
}

export function TeamStartCard(props: TeamStartCardProps): JSX.Element | null {
  const { workspaceId, actorId, onReady, onBusiness } = props;
  const key = teamStartKey(workspaceId, actorId);
  const [saved, setSaved] = useState(() => readSaved(key));
  const [status, setStatus] = useState<TeamStartStatus | null>(null);
  const [gaveUp, setGaveUp] = useState(false);
  const [asked, setAsked] = useState(() => isTeamStartAsked(key));
  const { hidden } = saved;
  useEffect(() => {
    if (hidden) return;
    const abort = new AbortController();
    const read = () => {
      void teamWorkspaceRequest<{ start: TeamStartStatus }>(`/api/workspaces/${workspaceId}/start`, {
        signal: abort.signal,
        headers: teamWorkspaceHeaders(workspaceId),
      }).then(({ start }) => {
        if (!abort.signal.aborted) setStatus(start);
      }).catch(() => {
        // Home works without this card, so a failed read shows nothing.
        if (!abort.signal.aborted) setGaveUp(true);
      });
    };
    read();
    const timer = window.setTimeout(() => setGaveUp(true), MAX_WAIT_MS);
    // A key or an app is often connected in another tab.
    window.addEventListener("focus", read);
    return () => {
      abort.abort();
      window.clearTimeout(timer);
      window.removeEventListener("focus", read);
    };
  }, [workspaceId, hidden]);
  const ready = Boolean(hidden || (saved.done && !asked) || status || gaveUp);
  // Before the paint, so the card and the rest of Home show together.
  useLayoutEffect(() => onReady?.(ready), [onReady, ready]);
  useEffect(() => {
    const show = () => {
      setSaved(({ hidden: _hidden, ...rest }) => rest);
      setAsked(true);
      // Home is open already. A new wait would remove the message box and the text in it.
      setGaveUp(true);
    };
    window.addEventListener(TEAM_START_SHOWN, show);
    return () => window.removeEventListener(TEAM_START_SHOWN, show);
  }, []);
  // A hidden card reads nothing, so it remembers the type of business.
  const business = status ? status.business?.type : saved.business;
  useLayoutEffect(() => onBusiness?.(business), [onBusiness, business]);
  const save = (next: Saved) => {
    setSaved(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Storage is optional: the choice then lasts for this visit.
    }
  };
  if (hidden || !status) return null;
  // The pressed button goes away with the card, so the keyboard goes on from the page title.
  const hide = () => {
    document.getElementById("dashboard-title")?.focus();
    save({ ...saved, hidden: true, ...(business ? { business } : {}) });
    toast('You find this again under "Get started" in the account menu.', { duration: 10_000 });
  };
  return props.viewerRole === "member"
    ? <MemberStart {...props} status={status} onHide={hide} />
    : <ManagerStart
        {...props}
        status={status}
        saved={saved}
        asked={asked}
        onSave={(change) => save({ ...saved, ...change })}
        onStatus={setStatus}
        onHide={hide}
      />;
}

const quietClass = "min-h-11 rounded-full px-2 text-[13px] font-medium text-(--muted-foreground-1) hover:text-(--fg) focus-visible:outline-2 focus-visible:outline-(--ring)";

function StartFrame({ title, detail, onHide, headingRef, children }: { title: string; detail: string; onHide: () => void; headingRef?: RefObject<HTMLHeadingElement | null>; children: JSX.Element }): JSX.Element {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="rounded-(--radius-card) border border-(--border-1) bg-(--card)">
      <header className="flex items-start justify-between gap-3 px-4 pb-3 pt-4 sm:px-5">
        <div className="min-w-0">
          <h2 id={titleId} ref={headingRef} tabIndex={-1} className="outline-hidden text-lg font-semibold text-balance text-(--fg)">{title}</h2>
          <p className="mt-1 text-[13px] text-(--muted-foreground-1)">{detail}</p>
        </div>
        <button type="button" onClick={onHide}
          className={`${quietClass} shrink-0`}>
          Hide
        </button>
      </header>
      {children}
    </section>
  );
}

const linkClass = "min-h-11 font-medium text-(--text-link) hover:underline focus-visible:outline-2 focus-visible:outline-(--ring)";

const ExampleResult = lazyView(() => import("./ExampleResult").then((m) => ({ default: m.ExampleResult })), {
  failed: () => <p role="status" className="w-full text-[13px] text-(--fg) sm:pl-9">The example did not load. Reload the page to try again.</p>,
});

function ManagerStart({ status, saved, asked, onSave, onStatus, onHide, quiet = false, onShown, ...props }: TeamStartCardProps & {
  status: TeamStartStatus;
  saved: Saved;
  /** The person asked for the card, so it shows also when nothing is left to do. */
  asked: boolean;
  onSave: (change: Saved) => void;
  onStatus: (status: TeamStartStatus) => void;
  onHide: () => void;
}): JSX.Element | null {
  const heading = useRef<HTMLHeadingElement>(null);
  const { business } = status;
  // A new workspace starts with this question. One that already works gets it as a step.
  // A team that the person chose on the website opens it too.
  const [linked, setLinked] = useState(() => (business === undefined ? undefined : linkedTeam()));
  const [asking, setAsking] = useState(Boolean(linked) || (business === null && !saved.later && !status.firstResult && !status.employeeAnswered));
  const [choosing, setChoosing] = useState(false);
  const [picked, setPicked] = useState<string>();
  const [listed, setListed] = useState(false);
  const [example, setExample] = useState(false);
  const listId = useId();
  const pack = business ? STARTER_PACKS[business.type] : undefined;
  const first = choosing ? undefined : (saved.first ?? business?.firstWork);
  // Each choice removes the button that was pressed.
  const choose = (next: FirstWorkId | undefined) => {
    heading.current?.focus();
    setChoosing(!next);
    if (next) onSave({ first: next });
  };
  const showSetup = (open: boolean) => {
    heading.current?.focus();
    setAsking(open);
  };
  // The person saved, closed or changed it, so the team from the website does not open again.
  const answerLinked = () => {
    forgetLinkedTeam();
    setLinked(undefined);
  };
  const employee = props.onChatWithEmployee
    ? { label: "Chat with an employee", run: props.onChatWithEmployee }
    : { label: "Hire an employee", run: props.onHireEmployee };
  // Without a choice there is nothing to start yet, and without a key every start would be refused.
  const result = !first || !status.aiReady ? undefined
    : first === "chat" ? employee : { label: "Start the job", run: () => props.onOpenJob(first) };
  const all: Step[] = [
    ...(business === undefined ? [] : [{ id: "business", title: SETUP_STEPS.business, detail: "Get AI employees and rules for your type of business.", done: business !== null,
      action: { label: "Start", run: () => showSetup(true) } }]),
    { id: "ai", title: SETUP_STEPS.ai, detail: "The key lets AI employees answer. It comes from your company's account at Anthropic, OpenAI or another AI provider.", done: status.aiReady,
      action: { label: "Connect a key", run: props.onOpenAiSettings } },
    { id: "result", title: SETUP_STEPS.result, detail: first ? `${FIRST_WORK[first].result}${status.aiReady ? "" : " Connect the AI key first."}` : "What should Shiba do first?",
      done: status.firstResult || (first === "chat" && status.employeeAnswered), ...(result ? { action: result } : {}) },
    { id: "app", title: SETUP_STEPS.app, detail: `Start with ${pack?.firstApp ?? "the app that holds the work"}.`, done: status.appConnected,
      action: { label: "Open apps", run: props.onOpenApps } },
    // The first result already comes from a chat, so the same step does not show twice.
    ...(first === "chat" ? [] : [{ id: "test", title: SETUP_STEPS.test, detail: "Give it one small task, and check the answer yourself.", done: status.hasEmployee && status.employeeAnswered,
      action: employee }]),
    { id: "invite", title: SETUP_STEPS.invite, detail: "Each person gets their own private chat with every employee.", done: status.invited,
      action: { label: "Invite people", run: props.onOpenInvitations } },
  ];
  // A record on the server wins over "Not for me".
  const steps = all.map((step) => ({ ...step, skipped: !step.done && Boolean(saved.skipped?.includes(step.id)) }));
  const done = steps.filter((step) => step.done).length;
  const skipped = steps.filter((step) => step.skipped).length;
  // The question about the business does not bring the card back to a workspace that finished the rest.
  const finished = steps.every((step) => step.done || step.skipped || step.id === "business");
  // One step is open: the one that a person pressed, or the next one. A person who said "Not now" goes on with the rest.
  const waiting = steps.filter((step) => !step.done);
  const open = waiting.find((step) => step.id === picked) ?? waiting.find((step) => !step.skipped && (step.id !== "business" || !saved.later));
  const skip = (id: string) => {
    // The last open step takes the card away with it.
    const last = !asked && waiting.every((step) => step.id === id || step.skipped || step.id === "business");
    (last ? document.getElementById("dashboard-title") : heading.current)?.focus();
    setPicked(undefined);
    onSave({ skipped: [...new Set([...(saved.skipped ?? []), id])] });
  };
  const asksJob = open?.id === "result" && !first;
  const gone = finished && !asked;
  const main = asking || (!gone && Boolean(open?.action));
  const jobs = !asking && !gone && asksJob;
  // Before the paint, so Home never shows two main buttons.
  useLayoutEffect(() => {
    onShown?.({ main, jobs, hires: asking });
    return () => onShown?.(NOTHING_SHOWN);
  }, [onShown, main, jobs, asking]);
  const nothingLeft = finished && !asking;
  useEffect(() => {
    if (nothingLeft !== Boolean(saved.done)) onSave({ done: nothingLeft || undefined });
  }, [nothingLeft, saved.done, onSave]);
  const mainClass = quiet ? viewButtonClass : primaryButtonClass;
  if (asking)
    return (
      <StartFrame title={`Set up ${props.workspaceName}`} detail={!linked ? "Say what kind of business it is. Shiba prepares AI employees for it."
        : `You chose “${STARTER_PACKS[linked].name}” on the website.${business && business.type !== linked ? ` This workspace is set up for “${STARTER_PACKS[business.type].name}” now. Its rules change when you save.` : " Nothing is added before you save."}`}
        onHide={() => { answerLinked(); onHide(); }} headingRef={heading}>
        <BusinessSetup
          workspaceId={props.workspaceId}
          actorId={props.actorId}
          status={status}
          primaryClass={mainClass}
          onOtherType={answerLinked}
          onLater={() => {
            answerLinked();
            showSetup(false);
            onSave({ later: true });
          }}
          onSaved={(start, employeesAdded) => {
            answerLinked();
            showSetup(false);
            onSave({ first: undefined });
            onStatus(start);
            if (employeesAdded) props.onEmployeesAdded();
          }}
        />
      </StartFrame>
    );
  if (gone) return null;
  const progress = done === steps.length ? "All steps are done." : `${done} of ${steps.length} steps done${skipped ? `, ${skipped} skipped` : ""}`;
  const kinds = Object.keys(FIRST_WORK) as FirstWorkId[];
  const choices = pack ? [...pack.jobs, ...kinds.filter((id) => !pack.jobs.some((job) => job === id) && fitsBusiness(id, business?.type))] : kinds;
  return (
    <StartFrame title={`Set up ${props.workspaceName}`} detail={progress} onHide={onHide} headingRef={heading}>
      <>
        <ol id={listId} className="border-t border-(--border-1) py-1">
          {steps.map((step, index) => {
            if (step !== open && open && !listed) return null;
            const mark = (
              <span aria-hidden="true" className={`flex size-6 shrink-0 items-center justify-center rounded-full border text-[12px] tabular-nums ${step.done ? "border-transparent text-(--success-fg)" : "border-(--border-1) text-(--muted-foreground-1)"}`}>
                {step.done ? <Check className="size-3.5" strokeWidth={3} /> : index + 1}
              </span>
            );
            if (step.done)
              return (
                <li key={step.id} className="flex min-h-9 items-center gap-3 px-4 text-[13px] text-(--muted-foreground-2) sm:px-5">
                  {mark}<span>{step.title}<span className="sr-only"> (done)</span></span>
                </li>
              );
            if (step !== open)
              return (
                <li key={step.id}>
                  <button type="button" onClick={() => { heading.current?.focus(); setPicked(step.id); setListed(false); }}
                    className="flex min-h-11 w-full items-center gap-3 px-4 text-left text-[13px] text-(--muted-foreground-1) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--ring) sm:px-5">
                    {mark}{step.title}{step.skipped ? <span className="ml-auto">Skipped</span> : null}
                  </button>
                </li>
              );
            return (
              <li key={step.id} aria-current="step" className="flex flex-wrap items-center gap-x-3 gap-y-3 px-4 py-3 sm:px-5">
                {mark}
                <span className="min-w-48 flex-1">
                  <span className="block text-sm font-medium text-(--fg)">{step.title}</span>
                  <span className="block text-[13px] text-(--muted-foreground-1)">{step.detail}</span>
                  {step.id === "result" && first ? <span className="block text-[13px] text-(--muted-foreground-1)">First job: {FIRST_WORK[first].choice}. <button type="button" className={linkClass} onClick={() => choose(undefined)}>Change</button></span> : null}
                </span>
                {step.action ? (
                  <span className="flex flex-wrap gap-2 max-sm:ml-9">
                    <button type="button" className={mainClass} onClick={step.action.run}>{step.action.label}</button>
                    {step.id === "ai" ? <button type="button" aria-expanded={example} className={viewButtonClass} onClick={() => setExample(!example)}>{example ? "Close the example" : "See an example first"}</button> : null}
                    {OPTIONAL_STEPS.includes(step.id) ? <button type="button" className={quietClass} onClick={() => skip(step.id)}>Not for me</button> : null}
                  </span>
                ) : null}
                {step.id === "ai" && example ? <ExampleResult type={business?.type ?? "other"} /> : null}
                {asksJob ? (
                  <div role="group" aria-label="What should Shiba do first?" className="flex w-full flex-wrap gap-2 sm:pl-9">
                    {choices.map((id) => (
                      <button key={id} type="button" className={viewButtonClass} onClick={() => choose(id)}>{FIRST_WORK[id].choice}</button>
                    ))}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
        <div className="flex flex-wrap items-center gap-x-5 border-t border-(--border-1) px-4 py-1 text-[13px] text-(--muted-foreground-1) sm:px-5">
          {open ? <button type="button" aria-expanded={listed} aria-controls={listId} className={linkClass} onClick={() => setListed(!listed)}>{listed ? "Show only the next step" : `Show all ${steps.length} steps`}</button> : null}
          {pack ? <p>Type of business: {pack.name}. <button type="button" aria-label="Change the type of business" className={linkClass} onClick={() => showSetup(true)}>Change</button></p> : null}
        </div>
      </>
    </StartFrame>
  );
}

function MemberStart({ status, onHide, ...props }: TeamStartCardProps & { status: TeamStartStatus; onHide: () => void }): JSX.Element {
  const { type, firstWork: work } = status.business ?? {};
  const job = work && work !== "chat" ? work : ((type && STARTER_PACKS[type].jobs[0]) ?? "call_followup");
  const keepOut = type && BUSINESS_KITS[type].keepOut;
  const places = [
    ...(props.onChatWithEmployee ? [{ title: "Chat with an AI employee", detail: "Only you can see this chat.", label: "Start a chat", run: props.onChatWithEmployee }] : []),
    { title: "Try a ready-made job", detail: FIRST_WORK[job].result, label: "Open jobs", run: () => props.onOpenJob(job) },
    { title: "Say hello to your team", detail: "Group chats are for the people here.", label: "Open group chats", run: props.onOpenGroupChats },
  ];
  return (
    <StartFrame title={`Welcome to ${props.workspaceName}`} detail="Good places to begin." onHide={onHide}>
      <>
        {status.aiReady ? null : (
          <p role="status" className="border-t border-(--border-1) bg-(--secondary) px-4 py-3 text-[13px] text-(--fg) sm:px-5">
            AI does not answer here yet. {status.managers.length ? `Ask ${status.managers.join(" or ")}` : "Ask an owner or admin"} to connect the company's AI key.
          </p>
        )}
        {/* Only the person who did the setup saw this note there. */}
        {keepOut ? <p role="note" className="border-t border-(--border-1) px-4 py-3 text-[13px] text-(--fg) sm:px-5">{keepOut}</p> : null}
        <ul className="divide-y divide-(--border-1) border-t border-(--border-1)">
          {places.map((place) => (
            <li key={place.title} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-5">
              <span className="min-w-48 flex-1">
                <span className="block text-sm font-medium text-(--fg)">{place.title}</span>
                <span className="block text-[13px] text-(--muted-foreground-1)">{place.detail}</span>
              </span>
              <button type="button" className={viewButtonClass} onClick={place.run}>{place.label}</button>
            </li>
          ))}
        </ul>
      </>
    </StartFrame>
  );
}
