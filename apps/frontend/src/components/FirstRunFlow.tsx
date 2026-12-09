/**
 * The first-run flow's screens. Steps 1 and 2 (pick an employee, connect a
 * model) take over the chat area; steps 3 and 4 (send a first task, approve
 * and see the result) sit inside the real chat thread above the composer.
 *
 * Each step has one heading that takes focus when the step changes, and the
 * heading is described by the "Step n of 4" line so the position is announced.
 * Nothing here sends a message or approves work: a starter task only fills
 * the composer, and approval stays on the task card's own button.
 */
import { type FormEvent, type JSX, type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";
import { EMPLOYEE_TEMPLATES, type EmployeeRole } from "../employee-templates";
import { FIRST_RUN_STEPS, type FirstRunStep, firstRunStepNumber } from "../first-run-flow";
import { AgentAvatar } from "./AgentAvatar";
import { primaryButtonClass, viewButtonClass } from "./ui/button-classes";

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]";
const QUIET = `inline-flex min-h-11 items-center justify-center rounded-md px-3 text-[13px] font-medium text-[var(--muted-foreground-1)] transition-colors hover:bg-[var(--secondary)] hover:text-[var(--fg)] ${FOCUS}`;
const HEADING = "text-xl font-semibold leading-tight text-[var(--fg)] outline-none";
/** Roles shown before "Show more roles". */
const FEATURED_ROLES = ["engineering", "marketing", "sales", "support", "research", "operations"] as const;

function stepLabel(step: FirstRunStep): string {
  return `Step ${firstRunStepNumber(step)} of ${FIRST_RUN_STEPS.length}`;
}

/** Moves focus to the step heading whenever the step changes, so the new step is read out. */
function useStepHeading(step: string) {
  const ref = useRef<HTMLHeadingElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the step change is the trigger.
  useEffect(() => {
    ref.current?.focus({ preventScroll: false });
  }, [step]);
  return ref;
}

export interface FirstRunEmployeeChoice {
  id: string;
  name: string;
  role: EmployeeRole;
}

export interface FirstRunModelState {
  pending: boolean;
  error: boolean;
  ready: boolean;
  label: string | null;
}

export interface FirstRunSetupProps {
  step: "employee" | "model";
  /** Employees the account already has; offered before the role list. */
  employees: readonly FirstRunEmployeeChoice[];
  onCreateEmployee: (templateId: (typeof EMPLOYEE_TEMPLATES)[number]["id"]) => Promise<void>;
  onUseEmployee: (employeeId: string) => Promise<void>;
  /** The chosen employee's name, for the model step. */
  employeeName: string;
  model: FirstRunModelState;
  /** The connect panel; a later phase can swap it without touching the flow. */
  connectPanel: ReactNode;
  onRecheckModel: () => void;
  onConnectLater: () => Promise<void>;
  onSkip: () => void;
}

/** Steps 1 and 2: a focused setup screen with one primary action and a visible "Skip setup". */
export function FirstRunSetup(props: FirstRunSetupProps): JSX.Element {
  const headingRef = useStepHeading(props.step);
  const progressId = useId();
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex min-h-0 flex-1 flex-col bg-[var(--bg)]">
      <header className="shrink-0 border-b border-[var(--border-1)] bg-[var(--card)] py-2">
        <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3 pl-4 pr-1">
          <p id={progressId} className="text-[13px] font-medium text-[var(--muted-foreground-2)]">
            {stepLabel(props.step)}
          </p>
          <button type="button" onClick={props.onSkip} className={QUIET}>
            Skip setup
          </button>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-2xl px-4 py-8">
          {props.step === "employee" ? (
            <EmployeeStep {...props} headingRef={headingRef} headingId={headingId} progressId={progressId} />
          ) : (
            <ModelStep {...props} headingRef={headingRef} headingId={headingId} progressId={progressId} />
          )}
        </div>
      </div>
    </section>
  );
}

type StepProps = FirstRunSetupProps & {
  headingRef: RefObject<HTMLHeadingElement | null>;
  headingId: string;
  progressId: string;
};

function ChoiceCard({
  name,
  value,
  checked,
  onChange,
  title,
  detail,
  avatar,
}: {
  name: string;
  value: string;
  checked: boolean;
  onChange: (value: string) => void;
  title: string;
  detail?: string;
  avatar: ReactNode;
}): JSX.Element {
  return (
    <label
      className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--ring)] ${
        checked
          ? "border-[var(--primary)] bg-[var(--primary-soft)]"
          : "border-[var(--border-1)] bg-[var(--card)] hover:bg-[var(--secondary)]"
      }`}
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        onChange={() => onChange(value)}
        className="sr-only"
      />
      <span className="mt-0.5 shrink-0">{avatar}</span>
      <span className="min-w-0">
        <span className="block text-sm font-medium text-[var(--fg)]">{title}</span>
        {detail ? (
          <span className="mt-0.5 block text-[13px] leading-5 text-[var(--muted-foreground-2)]">{detail}</span>
        ) : null}
      </span>
    </label>
  );
}

function EmployeeStep({ employees, onCreateEmployee, onUseEmployee, headingRef, headingId, progressId }: StepProps): JSX.Element {
  const [choice, setChoice] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const groupName = useId();
  const featured = EMPLOYEE_TEMPLATES.filter((template) =>
    (FEATURED_ROLES as readonly string[]).includes(template.id),
  );
  const roles = showAll ? EMPLOYEE_TEMPLATES : featured;
  const chosenEmployee = choice?.startsWith("employee:")
    ? employees.find((employee) => `employee:${employee.id}` === choice)
    : undefined;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    if (!choice) {
      setError("Choose a role or an employee you have, then continue.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (choice.startsWith("employee:")) await onUseEmployee(choice.slice("employee:".length));
      else {
        const template = EMPLOYEE_TEMPLATES.find((item) => `template:${item.id}` === choice);
        if (template) await onCreateEmployee(template.id);
      }
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message
          ? `${cause.message} Try again, or skip setup for now.`
          : "Unable to save your employee. Try again, or skip setup for now.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} aria-describedby={error ? errorId : undefined} noValidate>
      <h1 ref={headingRef} id={headingId} tabIndex={-1} aria-describedby={progressId} className={HEADING}>
        What should your first AI employee help with?
      </h1>
      <p className="mt-2 text-sm leading-6 text-[var(--muted-foreground-2)]">
        Pick a role. You can rename it and change what it does later.
      </p>
      {employees.length > 0 ? (
        <fieldset className="mt-6">
          <legend className="text-[13px] font-medium text-[var(--fg)]">Use one you have</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {employees.map((employee) => (
              <ChoiceCard
                key={employee.id}
                name={groupName}
                value={`employee:${employee.id}`}
                checked={choice === `employee:${employee.id}`}
                onChange={setChoice}
                title={employee.name}
                avatar={<AgentAvatar id={employee.id} name={employee.name} role={employee.role} size={28} decorative />}
              />
            ))}
          </div>
        </fieldset>
      ) : null}
      <fieldset className="mt-6">
        <legend className="text-[13px] font-medium text-[var(--fg)]">
          {employees.length > 0 ? "Or start a new one" : "Roles"}
        </legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {roles.map((template) => (
            <ChoiceCard
              key={template.id}
              name={groupName}
              value={`template:${template.id}`}
              checked={choice === `template:${template.id}`}
              onChange={setChoice}
              title={template.label}
              detail={template.description}
              avatar={<AgentAvatar id={template.id} name={template.label} role={template.id} size={28} decorative />}
            />
          ))}
        </div>
        {!showAll ? (
          <button type="button" onClick={() => setShowAll(true)} className={`${QUIET} mt-2 -ml-3`}>
            Show more roles
          </button>
        ) : null}
      </fieldset>
      {error ? (
        <p id={errorId} role="alert" className="mt-4 text-[13px] text-[var(--destructive)]">
          {error}
        </p>
      ) : null}
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <button type="submit" disabled={busy} className={`${primaryButtonClass} px-4`}>
          {busy ? "Saving…" : chosenEmployee ? `Continue with ${chosenEmployee.name}` : "Create employee"}
        </button>
      </div>
    </form>
  );
}

function ModelStep({ employeeName, model, connectPanel, onRecheckModel, onConnectLater, headingRef, headingId, progressId }: StepProps): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const later = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConnectLater();
    } catch {
      setError("Unable to save your choice. Try again, or skip setup for now.");
    } finally {
      setBusy(false);
    }
  };
  // The connect panel shows "not connected" itself; this line only carries
  // what the panel does not: the check in progress, a failed check, success.
  const status = model.ready
    ? `Connected: ${model.label ?? "a model"}`
    : model.pending
      ? "Checking for a connected model…"
      : model.error
        ? "Unable to check your model connection."
        : "";
  return (
    <div>
      <h1 ref={headingRef} id={headingId} tabIndex={-1} aria-describedby={progressId} className={HEADING}>
        {employeeName} needs a model to think with
      </h1>
      <p className="mt-2 text-sm leading-6 text-[var(--muted-foreground-2)]">
        Sign in with an AI account or paste an API key. This page moves on by itself once a model is connected.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" disabled={busy} onClick={() => void later()} className={viewButtonClass}>
          Do this later
        </button>
        <p className="text-[13px] text-[var(--muted-foreground-2)]">
          {employeeName} can’t reply until a model is connected.
        </p>
      </div>
      {error ? (
        <p role="alert" className="mt-3 text-[13px] text-[var(--destructive)]">
          {error}
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <p role="status" className="text-[13px] font-medium text-[var(--fg)]">
          {status}
        </p>
        {model.error ? (
          <button type="button" onClick={onRecheckModel} className={viewButtonClass}>
            Check again
          </button>
        ) : null}
      </div>
      <div className="mt-4">{connectPanel}</div>
    </div>
  );
}

export interface FirstRunThreadGuideProps {
  step: "task" | "result";
  employeeName: string;
  starterTasks: readonly string[];
  /** Hidden while the composer already holds text, so a chip never overwrites a draft. */
  starterTasksHidden: boolean;
  onPickStarter: (task: string) => void;
  onSkip: () => void;
}

/** Steps 3 and 4, shown in the chat thread with the new employee. */
export function FirstRunThreadGuide({ step, employeeName, starterTasks, starterTasksHidden, onPickStarter, onSkip }: FirstRunThreadGuideProps): JSX.Element {
  const headingRef = useStepHeading(step);
  const progressId = useId();
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="mx-auto mb-3 w-full max-w-3xl rounded-lg border border-[var(--border-1)] bg-[var(--card)] p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <p id={progressId} className="text-[12px] font-medium text-[var(--muted-foreground-2)]">
            {stepLabel(step)}
          </p>
          <h2 ref={headingRef} id={headingId} tabIndex={-1} aria-describedby={progressId} className="mt-0.5 text-base font-semibold text-[var(--fg)] outline-none">
            {step === "task" ? `Give ${employeeName} a first task` : "Approve and see the result"}
          </h2>
        </div>
        <button type="button" onClick={onSkip} className={`${QUIET} -mr-2 -mt-2`}>
          Skip setup
        </button>
      </div>
      {step === "task" ? (
        <>
          <p className="mt-1 text-[13px] leading-5 text-[var(--muted-foreground-2)]">
            Pick a starter task to fill in the message, or write your own. Nothing is sent until you press Send.
          </p>
          {!starterTasksHidden && starterTasks.length > 0 ? (
            <ul aria-label="Starter tasks" className="mt-3 flex flex-wrap gap-2">
              {starterTasks.map((starter) => (
                <li key={starter} className="max-w-full">
                  <button
                    type="button"
                    onClick={() => onPickStarter(starter)}
                    className={`min-h-11 max-w-full rounded-lg border border-[var(--border-1)] bg-[var(--bg)] px-3 py-2 text-left text-[13px] leading-snug text-[var(--fg)] transition-colors hover:bg-[var(--secondary)] motion-reduce:transition-none ${FOCUS}`}
                  >
                    {starter}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : (
        <p className="mt-1 text-[13px] leading-5 text-[var(--muted-foreground-2)]">
          When {employeeName} suggests work, choose Turn into task. Nothing runs until you approve it, and the result shows up in this thread.
        </p>
      )}
    </section>
  );
}

/** One-time card after the first approved result. */
export function InviteTeamCard({ onInvite, onDismiss }: { onInvite: () => void; onDismiss: () => void }): JSX.Element {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="mx-auto mb-3 flex w-full max-w-3xl flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-1)] bg-[var(--card)] p-4"
    >
      <div className="min-w-0">
        <h2 id={headingId} className="text-base font-semibold text-[var(--fg)]">
          Invite your team
        </h2>
        <p className="mt-0.5 text-[13px] leading-5 text-[var(--muted-foreground-2)]">
          Your first result is ready. Bring teammates in to share employees and review work together.
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        <button type="button" onClick={onDismiss} className={QUIET}>
          Not now
        </button>
        <button type="button" onClick={onInvite} className={`${primaryButtonClass} px-4`}>
          Invite
        </button>
      </div>
    </section>
  );
}
