import type { JSX } from "react";
import { ShibaFigure } from "./ShibaMark";

/** The sign-in page of a dashboard behind Cloudflare Access, or what to set up when Access is missing. */
export function AccessSignIn({ accessUnconfigured }: { accessUnconfigured: boolean }): JSX.Element {
  return (
    <div className="h-dvh bg-(--bg) text-(--fg) font-sans flex items-center justify-center p-6 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div className="bg-(--card) border border-(--border-1) rounded-(--radius-button) max-w-sm w-full p-6 shadow-overlay flex flex-col items-center text-center gap-3">
        <ShibaFigure className="size-28" />
        <h1 className="text-xl text-(--fg)">
          {accessUnconfigured ? "Dashboard access isn't configured" : "Sign in to continue"}
        </h1>
        <p className="text-sm text-(--muted-foreground-2) leading-relaxed">
          {accessUnconfigured
            ? "This deployment has no Cloudflare Access application, so the dashboard is locked. Set ACCESS_EMAILS and WORKERS_SUBDOMAIN and redeploy, or set ACCESS_AUD to an existing Access app's AUD tag."
            : "Your Cloudflare Access session has expired or you are not signed in yet."}
        </p>
        {accessUnconfigured ? (
          <a
            href="/docs/deployment/"
            className="mt-1 w-full min-h-11 flex items-center justify-center rounded-(--radius-button) bg-(--primary) hover:bg-(--button-primary-hover) text-(--primary-text) text-sm font-semibold transition-colors shadow-card"
          >
            Deployment documentation
          </a>
        ) : (
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-1 w-full min-h-11 rounded-(--radius-button) bg-(--primary) hover:bg-(--button-primary-hover) text-(--primary-text) text-sm font-semibold transition-colors shadow-card active:scale-[0.98]"
          >
            Sign in
          </button>
        )}
      </div>
    </div>
  );
}
