import type { JSX } from "react";
import type { SetupStatus } from "../live-status";

const CARD = "border border-[color-mix(in_oklch,var(--warning)_40%,transparent)] bg-[var(--warning-subtle)] px-4 py-3 text-left text-xs text-[var(--fg)]";
const LINK = "underline focus-visible:outline-2 focus-visible:outline-[var(--ring)]";

export const MODEL_ROUTE_CARD_TITLE = "Connect ChatGPT or Claude to run tasks";

/** Shown while the workspace has no usable model route; null once ready or unknown. */
export function ModelRouteCard({ modelRoute, onConnect }: { modelRoute: SetupStatus["modelRoute"]; onConnect?: () => void }): JSX.Element | null {
  if (!modelRoute || modelRoute.ready) return null;
  const href = modelRoute.fix?.href ?? "/settings/?section=providers";
  return (
    <div role="status" data-testid="model-route-card" className={CARD}>
      <p className="font-medium">{MODEL_ROUTE_CARD_TITLE}</p>
      <p className="mt-1 text-[var(--muted-foreground-1)]">Tasks can't start until a provider is linked. It takes a minute.</p>
      {onConnect
        ? <button type="button" onClick={onConnect} className={`mt-2 min-h-11 ${LINK}`}>Connect</button>
        : <a href={href} className={`mt-2 inline-flex min-h-11 items-center ${LINK}`}>Connect</a>}
    </div>
  );
}

const SLACK_STEPS = [
  "Create a Slack app from the manifest included with Shiba.",
  "Copy the app's signing secret and bot token into your deployment's secret store.",
  "Install the app in your Slack workspace, then invite it to a channel.",
];

/** Three-step Slack setup; replaces error banners when Slack isn't installed yet. */
export function SlackSetupCard(): JSX.Element {
  return (
    <section aria-label="Set up Slack" data-testid="slack-setup-card" className={CARD}>
      <p className="font-medium">Connect your Slack workspace</p>
      <p className="mt-1 text-[var(--muted-foreground-1)]">Slack setup takes three steps:</p>
      <ol className="mt-1 list-decimal space-y-1 pl-4 text-[var(--muted-foreground-1)]">
        {SLACK_STEPS.map((step) => <li key={step}>{step}</li>)}
      </ol>
      <p className="mt-2 text-[var(--muted-foreground-1)]">These values must come from the real Slack app you install. Saving them only shows local setup; it does not prove Slack can reach this deployment.</p>
      <details className="mt-2 text-[var(--muted-foreground-1)]">
        <summary className="flex min-h-11 cursor-pointer items-center font-medium text-[var(--text-link)]">Technical details for operators</summary>
        <div className="space-y-1 border-l-2 border-[var(--border-1)] py-1 pl-3">
          <p>The deployment expects the secret names <code className="font-mono">SLACK_SIGNING_SECRET</code> and <code className="font-mono">SLACK_BOT_TOKEN</code>.</p>
          <p>The app manifest is <code className="font-mono">slack-app-manifest.yaml</code>. Workspace-owner installation also uses the Slack OAuth configuration and encrypted keyring described in the guide.</p>
        </div>
      </details>
      <a href="/docs/slack-setup/" className={`mt-2 inline-flex min-h-11 items-center ${LINK}`}>Slack setup guide</a>
    </section>
  );
}

/** Web search, image and browser tools with a "Needs setup" chip naming the missing env. */
export function ToolSetupList({ tools }: { tools: SetupStatus["toolSetup"] }): JSX.Element | null {
  if (!tools?.length) return null;
  return (
    <section aria-label="Agent tool setup" className="space-y-2 text-xs">
      <h3 className="text-sm font-semibold">Search, image and browser tools</h3>
      <ul className="space-y-1">
        {tools.map((tool) => (
          <li key={tool.id} className="flex flex-wrap items-center gap-2">
            <span>{tool.label}</span>
            {tool.ready
              ? <span className="border border-[var(--border-1)] px-1.5 py-0.5 font-mono text-[12px]">Ready</span>
              : <span className="border border-[var(--warning-fg)] bg-[var(--warning-subtle)] px-1.5 py-0.5 font-mono text-[12px] text-[var(--warning-fg)]">Needs setup</span>}
            {!tool.ready ? (
              <details className="w-full text-[12px] text-[var(--muted-foreground-2)]">
                <summary className="cursor-pointer font-medium text-[var(--text-link)]">Technical details for operators</summary>
                <code className="mt-1 block font-mono">{tool.env}</code>
              </details>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
