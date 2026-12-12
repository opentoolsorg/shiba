import { createFileRoute, useLocation } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useState } from "react";
import { universalLinkTarget } from "../universal-links";
import { App } from "../app";
import { AuthScreen } from "../components/AuthScreen";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { ThemeProvider, useTheme } from "../components/ThemeProvider";
import { ConfirmHost } from "../components/ui/ConfirmDialog";
import { BootstrapVerificationCallback } from "../components/BootstrapVerificationPanel";

const LazyToaster = lazy(() => import("sonner").then((module) => ({ default: module.Toaster })));
const QuickPanel = lazy(() => import("../components/QuickPanel").then((module) => ({ default: module.QuickPanel })));
const SlackRunCanvas = lazy(() => import("../components/SlackRunCanvas").then((module) => ({ default: module.SlackRunCanvas })));

export const Route = createFileRoute("/$")({
  component: DashboardRoute,
});

function DashboardRoute() {
  const location = useLocation();
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <DashboardContent pathname={location.pathname} search={location.searchStr} />
        <ThemedToaster />
        <ConfirmHost />
      </ThemeProvider>
    </ErrorBoundary>
  );
}

function UniversalLinkRedirect({ target }: { target: string }) {
  useEffect(() => {
    window.location.replace(target);
  }, [target]);
  return <main className="grid min-h-dvh place-items-center bg-(--bg) px-4 text-sm text-(--fg)">Opening Shiba…</main>;
}

export function DashboardContent({ pathname, search }: { pathname: string; search: string }) {
  const universalTarget = universalLinkTarget(pathname);
  if (universalTarget) return <UniversalLinkRedirect target={universalTarget} />;
  if (/^\/auth\/(?:forgot|reset)\/?$/.test(pathname)) {
    return <AuthScreen key={pathname} onSignedIn={() => window.location.assign("/app/")} />;
  }
  if ((pathname === "/app" || pathname === "/app/") && new URLSearchParams(search).get("verify") === "bootstrap") {
    return <BootstrapVerificationCallback />;
  }
  if (pathname === "/quick-panel" || pathname === "/quick-panel/") return <Suspense fallback={null}><QuickPanel /></Suspense>;
  return pathname === "/slack-canvas" || pathname === "/slack-canvas/"
    ? <Suspense fallback={null}><SlackRunCanvas search={search} /></Suspense>
    : <App />;
}

function ThemedToaster() {
  const { resolvedTheme } = useTheme();
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    const requestIdle = window.requestIdleCallback as typeof window.requestIdleCallback | undefined;
    if (requestIdle) {
      const id = requestIdle(() => setEnabled(true));
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(() => setEnabled(true), 1500);
    return () => window.clearTimeout(id);
  }, []);
  if (!enabled) return null;
  return (
    <Suspense fallback={null}>
      <LazyToaster
        theme={resolvedTheme === "dark" ? "dark" : "light"}
        // Keep transient notifications away from the task composer submit
        // control, which is anchored at the bottom-right of the viewport.
        position="top-right"
        richColors
      />
    </Suspense>
  );
}
