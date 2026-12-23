import { type JSX, useEffect, useState } from "react";
import { invitationFromHash } from "./auth-next";
import { AuthScreen } from "./components/AuthScreen";
import { SessionPending } from "./components/SessionPending";
import { peekWhoamiBootstrap, takeWhoamiBootstrap } from "./whoami-bootstrap";

type Dashboard = Awaited<ReturnType<typeof loadDashboard>>;
type Phase = { name: "checking" } | { name: "signed-out" } | { name: "dashboard"; dashboard: Dashboard } | { name: "failed"; error: unknown };

/** True when the early session check says that this browser must sign in here. */
async function needsSignIn(): Promise<boolean> {
  const response = await peekWhoamiBootstrap();
  if (response?.status !== 401) return false;
  const body = (await response.clone().json().catch(() => null)) as { code?: unknown } | null;
  return body?.code === "better_auth";
}

// Only the dashboard asks for confirmation, so the dialog code loads with it.
const loadDashboard = async () => {
  const [{ App }, { ConfirmHost }] = await Promise.all([import("./app"), import("./components/ui/ConfirmDialog")]);
  return { App, ConfirmHost };
};

/**
 * Keeps the dashboard code out of the sign-in screen. The dashboard and the
 * early session check load side by side, and the first answer decides: a
 * signed-out browser gets the form at once, and any other answer is left to
 * the dashboard, which owns retries and every other session problem.
 */
export function DashboardStart(): JSX.Element {
  const [phase, setPhase] = useState<Phase>({ name: "checking" });
  const [signIns, setSignIns] = useState(0);
  // The sign-in form clears the invitation from the address, and the dashboard needs it afterwards.
  const [invitationToken] = useState(invitationFromHash);

  useEffect(() => {
    let current = true;
    const settle = (next: Phase) => {
      if (!current) return;
      current = false;
      setPhase(next);
    };
    void loadDashboard().then(
      (dashboard) => settle({ name: "dashboard", dashboard }),
      (error: unknown) => settle({ name: "failed", error }),
    );
    // After a sign-in the early answer is out of date, so the dashboard asks again.
    if (signIns === 0) void needsSignIn().then((signedOut) => { if (signedOut) settle({ name: "signed-out" }); }, () => {});
    return () => { current = false; };
  }, [signIns]);

  // The error boundary shows its "Try again" page.
  if (phase.name === "failed") throw phase.error;
  if (phase.name === "dashboard") {
    const { App, ConfirmHost } = phase.dashboard;
    return <><App invitationToken={invitationToken} signedInHere={signIns > 0} /><ConfirmHost /></>;
  }
  if (phase.name === "signed-out") {
    return <AuthScreen invitationToken={invitationToken} onSignedIn={() => {
      void takeWhoamiBootstrap();
      setPhase({ name: "checking" });
      setSignIns((count) => count + 1);
    }} />;
  }
  return <SessionPending />;
}
