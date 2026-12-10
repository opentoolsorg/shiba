import type { JSX, ReactNode } from "react";
import { LoadErrorState } from "../LoadErrorState";
import { SkeletonLines } from "../surface";
import type { SettingsReadState } from "./settings-read";

export const settingsActionClass =
  "inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-[var(--border-1)] bg-[var(--button)] px-3.5 text-xs font-semibold text-[var(--fg)] hover:bg-[var(--button-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]";

export function SettingsPageFrame({ title, description, children }: { title: string; description: string; children: ReactNode }): JSX.Element {
  return (
    <section aria-labelledby="settings-page-title" className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
      <header className="flex flex-col gap-1">
        <h2 id="settings-page-title" className="text-lg font-semibold text-[var(--fg)]">{title}</h2>
        <p className="max-w-2xl text-[13px] leading-5 text-[var(--muted-foreground-2)]">{description}</p>
      </header>
      {children}
    </section>
  );
}

export function SettingsCard({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }): JSX.Element {
  return (
    <section className="overflow-hidden rounded-xl border border-[var(--border-1)] bg-[var(--card)]">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-1)] px-4 py-3">
        <h3 className="text-xs font-semibold text-[var(--fg)]">{title}</h3>
        {aside}
      </header>
      {children}
    </section>
  );
}

export function SettingsFacts({ facts }: { facts: readonly { label: string; value: ReactNode }[] }): JSX.Element {
  return (
    <dl className="m-0 grid grid-cols-1 gap-x-6 gap-y-3 px-4 py-4 sm:grid-cols-2">
      {facts.map((fact) => (
        <div key={fact.label} className="min-w-0">
          <dt className="text-[12px] text-[var(--muted-foreground-2)]">{fact.label}</dt>
          <dd className="m-0 mt-0.5 break-words text-sm tabular-nums text-[var(--fg)]">{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function SettingsNote({ children }: { children: ReactNode }): JSX.Element {
  return (
    <p role="note" className="rounded-lg border border-[var(--border-1)] bg-[var(--secondary)] px-3.5 py-3 text-xs leading-5 text-[var(--muted-foreground-1)]">
      {children}
    </p>
  );
}

export function UnavailableState({ title, reason, action }: { title: string; reason: string; action?: ReactNode }): JSX.Element {
  return (
    <div role="status" data-state="unavailable" className="flex flex-col items-start gap-2 rounded-xl border border-dashed border-[var(--border-2)] bg-[var(--card)] px-4 py-5">
      <h3 className="text-sm font-semibold text-[var(--fg)]">{title}</h3>
      <p className="max-w-xl text-xs leading-5 text-[var(--muted-foreground-1)]">{reason}</p>
      {action}
    </div>
  );
}

const SERVICE_UNAVAILABLE = new Set([501, 503]);
const ACCESS_CHANGED = new Set([401, 403, 404]);

export function ReadBoundary<T>({
  state,
  onRetry,
  what,
  children,
}: {
  state: SettingsReadState<T>;
  onRetry: () => void;
  what: string;
  children: (data: T) => ReactNode;
}): JSX.Element {
  if (state.kind === "loading")
    return (
      <div role="status" aria-busy="true" aria-label={`Loading ${what}`}>
        <SkeletonLines rows={4} />
      </div>
    );
  if (state.kind === "error") {
    if (state.status !== null && SERVICE_UNAVAILABLE.has(state.status))
      return <UnavailableState title={`${what} unavailable`} reason={state.reason ?? "This deployment does not serve this information right now. Nothing is shown rather than a guess."} />;
    if (state.status !== null && ACCESS_CHANGED.has(state.status))
      return <UnavailableState title={`${what} not available to you`} reason={state.reason ?? "Your access to this workspace or this information is missing or changed. Choose another workspace or sign in again."} />;
    return <LoadErrorState message={`${what} could not be loaded. ${state.message}`} onRetry={onRetry} />;
  }
  return <>{children(state.data)}</>;
}
