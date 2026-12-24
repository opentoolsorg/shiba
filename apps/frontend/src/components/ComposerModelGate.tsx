import { createContext, type JSX, useContext } from "react";

/**
 * Whether chat composers may send. `blocked` is true only when the server has
 * answered that no usable model is connected (`modelRoute.ready === false` on
 * GET /api/setup/status). An unknown answer never blocks: the send itself
 * reports a failure.
 */
export interface ComposerModelGateValue {
  blocked: boolean;
  /** The server has not answered yet, so a message that would go out by itself waits. */
  checking?: boolean;
  /** Blocked by the daily limit of replies, and not by a missing key. */
  dailyLimit?: true;
  /** Opens the place to connect a model. */
  onConnect?: () => void;
  /** What the notice and its button say, when that is not "connect a model". */
  notice?: string;
  action?: string;
}

const ComposerModelGateContext = createContext<ComposerModelGateValue>({ blocked: false });

export const ComposerModelGateProvider = ComposerModelGateContext.Provider;

export function useComposerModelGate(): ComposerModelGateValue {
  return useContext(ComposerModelGateContext);
}

export const CONNECT_MODEL_NOTICE = "Connect a model to send messages.";
export const MODEL_SEND_FAILED_MESSAGE = "Message not sent. Connect a model in Settings → Providers, then try again.";

/** Send failures caused by a missing model, provider or connection; these get the plain message above. */
export function isModelConnectionFailure(message: string): boolean {
  return /\b(model|provider|orchestrator|agent identity|gateway|connect(ed|ing|ion)?|disconnected)\b/i.test(message);
}

/**
 * The "Connect a model" notice shown above a chat composer. The status region
 * stays mounted, empty, while sending is allowed, so its text is announced once
 * when sending becomes blocked. `id` names the reason that the Send button's
 * `aria-describedby` points at; `className` spaces the notice when shown.
 */
export function ComposerModelNotice({ id, className = "" }: { id: string; className?: string }): JSX.Element {
  const { blocked, onConnect, notice = CONNECT_MODEL_NOTICE, action = "Connect a model" } = useComposerModelGate();
  return (
    <div
      data-testid="composer-model-notice"
      className={blocked ? `${className} flex flex-wrap items-center gap-x-3 gap-y-2 rounded-(--radius-panel) border border-[color-mix(in_oklch,var(--warning)_40%,transparent)] bg-(--warning-subtle) px-3 py-2` : "contents"}
    >
      <p id={id} role="status" className={blocked ? "min-w-0 flex-1 text-[13px] leading-5 text-(--fg)" : "sr-only"}>
        {blocked ? notice : ""}
      </p>
      {blocked && onConnect ? (
        <button
          type="button"
          onClick={onConnect}
          className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-full bg-(--primary) px-4 text-[13px] font-medium text-(--primary-text) transition hover:opacity-90 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
        >
          {action}
        </button>
      ) : null}
    </div>
  );
}
