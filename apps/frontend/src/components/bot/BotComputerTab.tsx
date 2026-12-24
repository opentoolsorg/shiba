import type { ComputerDisplay, RunStatus } from "@shiba/shared";
import { EmployeeBrowserPanel } from "../BrowserPanel";
import { useEmployeeAccessLevel } from "../employees/useEmployeeAccessLevel";
import { RunComputerPanel } from "../RunComputerPanel";
import { BotSectionState, botRunsScopeNote, type BotRunsScope } from "./BotPanel";
import { EmployeeFiles } from "./EmployeeFiles";
import { TabsPanel } from "../ui/Tabs";

export interface BotPairedComputer {
  machineId: string;
  hostname?: string;
  state: "ready" | "busy" | "offline" | "incompatible";
}

export interface BotRuntimeInfo {
  harness?: string;
  sandboxProvider?: string;
  /** Whether this workspace can run the bot on a paired computer right now. */
  localAvailable: boolean;
  /** Paired computers, including ones that are busy, offline or unable to run this harness. */
  paired: readonly BotPairedComputer[];
  loading: boolean;
  error: string | null;
}

const PAIRED_STATE_LABEL: Record<BotPairedComputer["state"], string> = {
  ready: "Ready",
  busy: "In use",
  offline: "Offline",
  incompatible: "Can't run this coding tool",
};

export interface BotRunRow {
  runId: string;
  status: RunStatus;
  task: string;
  createdAt: number;
  updatedAt: number;
  /** This run was approved with a cloud computer. */
  computer?: boolean;
  computerDisplay?: ComputerDisplay;
  /** The conversation that owns the run; the screen route needs it. */
  sessionId?: string;
}

const RUN_TONE: Partial<Record<RunStatus, string>> = {
  completed: "text-(--fg)",
  running: "text-(--text-link)",
  pending: "text-(--muted-foreground-1)",
  error: "text-(--destructive)",
  unknown: "text-(--muted-foreground-2)",
};

const relative = (timestamp: number): string => {
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
};

/** What this employee has on screen now: its own browser, and the desktop of a running task. */
function LiveScreen({ employee, workspaceId, run }: { employee: { id: string; name: string }; workspaceId?: string; run?: BotRunRow }) {
  const [access] = useEmployeeAccessLevel(employee.id, workspaceId, undefined);
  const canControlBrowser = !workspaceId || (access.status === "ready" && access.level === "manage");
  return (
    <section aria-labelledby="bot-computer-live" className="flex flex-col gap-2">
      <h3 id="bot-computer-live" className="text-xs font-medium text-(--muted-foreground-2)">Live screen</h3>
      <p className="text-[12px] leading-relaxed text-(--muted-foreground-2)">
        {canControlBrowser
          ? `The browser and desktop show here while ${employee.name} uses them. Take control to sign in or to help, then hand back.`
          : `The desktop shows here while ${employee.name} uses it. Only people who manage this employee can see its browser.`}
      </p>
      {canControlBrowser ? <EmployeeBrowserPanel employeeId={employee.id} name={employee.name} workspaceId={workspaceId} /> : null}
      {run ? <RunComputerPanel runId={run.runId} sessionId={run.sessionId} status={run.status} display={run.computerDisplay} /> : null}
    </section>
  );
}

export function BotComputerTab({
  employee,
  workspaceId,
  runtime,
  configuredHarness,
  configuredSandbox,
  connectionId,
  runs,
  runsScope,
  pendingApprovals = 0,
  onOpenRun,
  onOpenApprovals,
}: {
  employee?: { id: string; name: string };
  workspaceId?: string;
  runtime?: BotRuntimeInfo;
  configuredHarness?: string;
  configuredSandbox?: string;
  connectionId?: string;
  runs: readonly BotRunRow[];
  /** Which conversation these runs were read from, and whether the read landed. */
  runsScope?: BotRunsScope;
  /** Queued tasks for this bot that are waiting on a person, from the approval queue. */
  pendingApprovals?: number;
  onOpenRun?: (runId: string) => void;
  onOpenApprovals?: () => void;
}) {
  const paired = runtime?.paired ?? [];
  const cloudSandbox = runtime?.sandboxProvider ?? configuredSandbox;
  const waiting = pendingApprovals;
  return (
    <TabsPanel value="computer" id="agent-panel-computer" className="flex flex-col gap-4 pt-2">
      {employee ? (
        <LiveScreen employee={employee} workspaceId={workspaceId} run={runs.find((run) => run.computer && run.status === "running")} />
      ) : null}
      {employee && !workspaceId ? (
        <EmployeeFiles key={employee.id} employeeId={employee.id} name={employee.name}
          finishedRuns={runs.filter((run) => run.status !== "pending" && run.status !== "running").map((run) => run.runId).join()} />
      ) : null}
      <section aria-labelledby="bot-computer-where" className="flex flex-col gap-2">
        <h3 id="bot-computer-where" className="text-xs font-medium text-(--muted-foreground-2)">Where this employee runs</h3>
        <p className="text-[12px] leading-relaxed text-(--muted-foreground-2)">
          Nothing starts until a person approves the frozen task. Shiba creates the machine per approved run; an employee does
          not own a computer between runs.
        </p>
        <dl className="divide-y divide-(--border-1) rounded-md border border-(--border-1) bg-(--card) px-3">
          <div className="flex items-center justify-between gap-3 py-2">
            <dt className="text-xs text-(--muted-foreground-2)">Coding tool</dt>
            <dd className="min-w-0 truncate font-mono text-xs">{runtime?.harness || configuredHarness || "Workspace default"}</dd>
          </div>
          <div className="flex items-center justify-between gap-3 py-2">
            <dt className="text-xs text-(--muted-foreground-2)">Cloud sandbox</dt>
            <dd className="min-w-0 truncate text-right font-mono text-xs">{cloudSandbox ?? "Deployment default"}</dd>
          </div>
          <div className="flex items-center justify-between gap-3 py-2">
            <dt className="text-xs text-(--muted-foreground-2)">Paired computers</dt>
            <dd className="min-w-0 truncate text-right text-xs">
              {runtime?.loading
                ? "Checking…"
                : runtime?.error
                  ? "Unknown"
                  : paired.length > 0
                    ? `${paired.filter((computer) => computer.state === "ready").length} of ${paired.length} ready`
                    : "None paired"}
            </dd>
          </div>
          {connectionId ? (
            <div className="flex items-center justify-between gap-3 py-2">
              <dt className="text-xs text-(--muted-foreground-2)">Connection</dt>
              <dd className="min-w-0 truncate font-mono text-xs">{connectionId}</dd>
            </div>
          ) : null}
        </dl>
        {paired.length > 0 ? (
          <ul aria-label="Paired computer states" className="flex flex-col gap-1.5 rounded-md border border-(--border-1) bg-(--card) px-3 py-2 text-[12px]">
            {paired.map((computer) => (
              <li key={computer.machineId} className="flex items-center justify-between gap-3">
                <span className="min-w-0 truncate text-(--fg)">{computer.hostname || computer.machineId}</span>
                <span className={computer.state === "ready" ? "shrink-0 text-(--fg)" : "shrink-0 text-(--muted-foreground-2)"}>
                  {PAIRED_STATE_LABEL[computer.state]}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {runtime?.error ? (
          <p role="alert" className="text-[12px] text-(--destructive)">Paired computers could not be checked: {runtime.error}</p>
        ) : null}
        {runtime && !runtime.loading && !runtime.error && paired.length > 0 && !runtime.localAvailable ? (
          <p className="text-[12px] leading-relaxed text-(--muted-foreground-2)">
            {paired.every((computer) => computer.state === "incompatible")
              ? `Local execution cannot run ${runtime.harness || "this coding tool"} on a paired computer. Change the coding tool, or start the employee in the cloud sandbox.`
              : "No paired computer can start this employee right now. Free one up in Settings → Computers, or start it in the cloud sandbox."}
          </p>
        ) : null}
        {runtime && !runtime.loading && !runtime.error && paired.length === 0 ? (
          <p className="text-[12px] leading-relaxed text-(--muted-foreground-2)">
            No computer is paired with this workspace. Pair one in Settings → Computers, or start the employee in the cloud sandbox.
          </p>
        ) : null}
        <p className="text-[12px] leading-relaxed text-(--muted-foreground-2)">
          {cloudSandbox
            ? "A cloud run starts in this sandbox only after you approve the task."
            : "Without an override this employee runs in the deployment's sandbox: the workspace's provider, or the deployment's own fallback. Nothing starts until you approve the task."}
        </p>
        <BotSectionState>
          The machine itself ends with each run. Browser sign-ins stay with the employee.{" "}
          {workspaceId ? "Files end with the run, because team tasks run in shared rooms." : "Saved files stay too. Everything else on the desktop ends with the run."}
        </BotSectionState>
      </section>

      <section aria-labelledby="bot-computer-runs" className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-2">
          <h3 id="bot-computer-runs" className="text-xs font-medium text-(--muted-foreground-2)">Approved runs</h3>
          <p className="font-mono text-[12px] text-(--muted-foreground-2)">{runs.length} recent</p>
        </div>
        {runsScope?.threadName ? (
          <p className="text-[12px] text-(--muted-foreground-2)">Runs started in {runsScope.threadName}.</p>
        ) : null}
        {runs.length === 0 ? (
          <BotSectionState>
            {runsScope?.state === "loading"
              ? "Loading this employee's runs…"
              : runsScope?.state === "error"
                ? "This employee's runs could not be read just now. Reload to try again."
                : `No run from this employee${runsScope?.threadName ? ` in ${runsScope.threadName}` : ""} yet. Queue a task and it waits for approval before anything starts.`}
          </BotSectionState>
        ) : (
          <ul aria-label="Approved runs" className="flex flex-col gap-1.5">
            {runs.slice(0, 6).map((run) => (
              <li key={run.runId} className="rounded-md border border-(--border-1) bg-(--card) px-3 py-2">
                <div className="flex items-center gap-2">
                  <span className={`shrink-0 font-mono text-[12px] ${RUN_TONE[run.status] ?? "text-(--muted-foreground-2)"}`}>{run.status}</span>
                  <span className="min-w-0 flex-1 truncate text-[12px] text-(--fg)">{run.task || run.runId.slice(0, 12)}</span>
                  <time dateTime={new Date(run.updatedAt).toISOString()} className="shrink-0 text-[12px] text-(--muted-foreground-2)">{relative(run.updatedAt)}</time>
                </div>
                {onOpenRun ? (
                  <button type="button" onClick={() => onOpenRun(run.runId)} className="mt-1 text-[12px] text-(--text-link) underline">
                    Open this run
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {botRunsScopeNote(runsScope) ? <BotSectionState>{botRunsScopeNote(runsScope)}</BotSectionState> : null}
        {waiting > 0 ? (
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-(--muted-foreground-2)">
            <span>{waiting} task{waiting === 1 ? "" : "s"} waiting for approval.</span>
            {onOpenApprovals ? <button type="button" onClick={onOpenApprovals} className="text-(--text-link) underline">Open Needs you</button> : null}
          </div>
        ) : null}
      </section>
    </TabsPanel>
  );
}
