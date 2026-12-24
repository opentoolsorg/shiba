import { createFileRoute, useLocation } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useState } from "react";
import { universalLinkTarget } from "../universal-links";
import { DashboardStart } from "../dashboard-start";
import { AuthScreen } from "../components/AuthScreen";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { ThemeProvider } from "../components/ThemeProvider";
import { BootstrapVerificationCallback } from "../components/BootstrapVerificationPanel";
import { connectLinkTokenFromHash } from "@shiba/shared";

const QuickPanel = lazy(() => import("../components/QuickPanel").then((module) => ({ default: module.QuickPanel })));
const ConnectLinkPage = lazy(() => import("../components/ConnectLinkPage").then((module) => ({ default: module.ConnectLinkPage })));
const GuestPage = lazy(() => import("../components/GuestPage").then((module) => ({ default: module.GuestPage })));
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
      </ThemeProvider>
    </ErrorBoundary>
  );
}

function RouteLoading({ label }: { label: string }) {
  return <main role="status" className="grid min-h-dvh place-items-center bg-(--bg) px-4 text-sm text-(--fg)">{label}</main>;
}

function UniversalLinkRedirect({ target }: { target: string }) {
  useEffect(() => {
    window.location.replace(target);
  }, [target]);
  return <main className="grid min-h-dvh place-items-center bg-(--bg) px-4 text-sm text-(--fg)">Opening Shiba…</main>;
}

export function DashboardContent({ pathname, search }: { pathname: string; search: string }) {
  // Read once: the page clears the fragment after redeeming, and must stay mounted.
  const [connectLinkToken] = useState(() => (pathname === "/integrations" || pathname === "/integrations/") && typeof window !== "undefined"
    ? connectLinkTokenFromHash(window.location.hash)
    : null);
  const universalTarget = universalLinkTarget(pathname);
  if (universalTarget) return <UniversalLinkRedirect target={universalTarget} />;
  if (/^\/auth\/(?:forgot|reset)\/?$/.test(pathname)) {
    return <AuthScreen key={pathname} onSignedIn={() => window.location.assign("/app/")} />;
  }
  if ((pathname === "/app" || pathname === "/app/") && new URLSearchParams(search).get("verify") === "bootstrap") {
    return <BootstrapVerificationCallback />;
  }
  if (connectLinkToken) return <Suspense fallback={null}><ConnectLinkPage token={connectLinkToken} /></Suspense>;
  if (/^\/guest\/?$/.test(pathname)) return <Suspense fallback={<RouteLoading label="Opening the link…" />}><GuestPage /></Suspense>;
  if (pathname === "/quick-panel" || pathname === "/quick-panel/") return <Suspense fallback={<RouteLoading label="Loading quick panel…" />}><QuickPanel /></Suspense>;
  return pathname === "/slack-canvas" || pathname === "/slack-canvas/"
    ? <Suspense fallback={<RouteLoading label="Loading Slack canvas…" />}><SlackRunCanvas search={search} /></Suspense>
    : <DashboardStart />;
}
