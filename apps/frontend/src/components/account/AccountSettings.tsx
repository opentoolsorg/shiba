import { useCallback, useEffect, useState, type JSX } from "react";
import { authClient } from "../../auth-client";
import { AUTH_CLIENT_TIMEOUT_MS, withAuthTimeout } from "../../auth-timeout";
import { unsubscribeFromWebPush } from "../../webpush";
import type { WhoamiWire } from "../../live-status";
import { LoadErrorState } from "../LoadErrorState";
import { Card } from "../settings-ui";

type SocialProvider = "google" | "slack";

export function AccountSettings({
  identity,
  onSignOut,
}: {
  identity: WhoamiWire;
  onSignOut?: () => Promise<void>;
}): JSX.Element {
  // Null until the saved name is known or the person types. Never the email: Save would write it as the name.
  const [name, setName] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordNotice, setPasswordNotice] = useState<string | null>(null);
  const [sessions, setSessions] = useState<Array<{ token: string; userAgent?: string | null; ipAddress?: string | null }>>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [socialProviders, setSocialProviders] = useState<SocialProvider[]>([]);
  const [linking, setLinking] = useState<SocialProvider | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [verification, setVerification] = useState<"idle" | "sending" | "sent" | "failed">("idle");

  const loadSessions = useCallback(async () => {
    setSessionsLoading(true);
    setSessionsError(null);
    try {
      const result = await withAuthTimeout(authClient.listSessions(), AUTH_CLIENT_TIMEOUT_MS);
      if (result.error) {
        setSessionsError(result.error.message ?? "Could not load sessions.");
        return;
      }
      setSessions((result.data ?? []).map((row) => ({
        token: row.token,
        userAgent: row.userAgent,
        ipAddress: row.ipAddress,
      })));
    } catch {
      setSessionsError("Could not load sessions.");
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (identity.auth !== "better-auth") return;
    void loadSessions();
    let cancelled = false;
    void withAuthTimeout(authClient.getSession({ query: { disableCookieCache: true } }), AUTH_CLIENT_TIMEOUT_MS)
      .then(({ data }) => {
        const saved = data?.user.name.trim() ?? "";
        if (!cancelled) setName((typed) => typed ?? (saved.toLowerCase() === data?.user.email.toLowerCase() ? "" : saved));
      })
      .catch(() => {});
    void fetch("/api/auth/social-providers", { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => response.ok ? await response.json() as { providers?: { google?: boolean; slack?: boolean } } : null)
      .then((result) => {
        if (!cancelled && result?.providers) {
          setSocialProviders((["google", "slack"] as const).filter((provider) => result.providers?.[provider] === true));
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [identity.auth, loadSessions]);

  const saveProfile = async () => {
    if (!name?.trim()) return;
    setSavingProfile(true);
    setProfileNotice(null);
    try {
      const result = await withAuthTimeout(authClient.updateUser({ name: name.trim() }), AUTH_CLIENT_TIMEOUT_MS);
      if (result.error) setProfileNotice(result.error.message ?? "Profile could not be saved.");
      else setProfileNotice("Saved.");
    } catch {
      setProfileNotice("Profile could not be saved.");
    } finally {
      setSavingProfile(false);
    }
  };

  const changePassword = async () => {
    setChangingPassword(true);
    setPasswordNotice(null);
    try {
      const result = await withAuthTimeout(authClient.changePassword({
        currentPassword,
        newPassword,
        revokeOtherSessions: false,
      }), AUTH_CLIENT_TIMEOUT_MS);
      if (result.error) setPasswordNotice(result.error.message ?? "Password could not be changed.");
      else {
        setPasswordNotice("Password updated.");
        setCurrentPassword("");
        setNewPassword("");
        await loadSessions();
      }
    } catch {
      setPasswordNotice("Password could not be changed.");
    } finally {
      setChangingPassword(false);
    }
  };

  const revokeSession = async (sessionToken: string) => {
    setRevoking(sessionToken);
    try {
      await withAuthTimeout(authClient.revokeSession({ token: sessionToken }), AUTH_CLIENT_TIMEOUT_MS);
      await loadSessions();
    } finally {
      setRevoking(null);
    }
  };

  const linkSocial = async (provider: SocialProvider) => {
    setLinking(provider);
    setLinkError(null);
    try {
      const result = await authClient.linkSocial({ provider, callbackURL: "/app/?auth_linked=1", errorCallbackURL: "/app/?auth_link_error=1" });
      if (result.error) setLinkError("The account could not be linked. Use the provider with the same verified email as this account.");
    } catch {
      setLinkError("The account link could not be confirmed.");
    } finally {
      setLinking(null);
    }
  };

  const resendVerification = async () => {
    setVerification("sending");
    try {
      const response = await withAuthTimeout(fetch("/api/auth/send-verification-email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: identity.agent, callbackURL: "/app/?email_verified=1" }),
      }));
      setVerification(response.ok ? "sent" : "failed");
    } catch {
      setVerification("failed");
    }
  };

  const signOut = async () => {
    setSigningOut(true);
    try {
      if (onSignOut) await onSignOut();
      else {
        await unsubscribeFromWebPush().catch(() => {});
        await authClient.signOut().catch(() => {});
        window.location.reload();
      }
    } finally {
      setSigningOut(false);
    }
  };

  if (identity.auth !== "better-auth") {
    return (
      <Card>
        <div className="px-4 py-4 text-xs text-(--muted-foreground-2)">
          Built-in account controls are available only on the Better Auth dashboard lane.
        </div>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <div className="border-b border-(--border-1) px-4 py-3 text-xs font-semibold text-(--fg)">Profile</div>
        <div className="flex flex-col gap-2 px-4 py-3">
          <label className="text-[12px] font-semibold text-(--muted-foreground-2)">
            Display name
            <input value={name ?? ""} placeholder="Your name" autoComplete="name" onChange={(event) => setName(event.target.value)}
              className="mt-1 w-full min-h-11 rounded-button border border-(--border-1) bg-(--input) px-3 text-sm font-normal normal-case tracking-normal text-(--fg)" />
          </label>
          <button type="button" disabled={savingProfile || !name?.trim()} onClick={() => void saveProfile()}
            className="self-start min-h-11 rounded-button border border-(--border-1) px-3 text-xs font-semibold disabled:opacity-60">
            {savingProfile ? "Saving…" : "Save profile"}
          </button>
          {profileNotice ? <p className="text-xs text-(--muted-foreground-2)">{profileNotice}</p> : null}
        </div>
      </Card>

      <Card>
        <div className="border-b border-(--border-1) px-4 py-3 text-xs font-semibold text-(--fg)">Password</div>
        <div className="flex flex-col gap-2 px-4 py-3">
          <input type="password" autoComplete="current-password" placeholder="Current password" aria-label="Current password" value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
            className="w-full min-h-11 rounded-button border border-(--border-1) bg-(--input) px-3 text-sm" />
          <input type="password" autoComplete="new-password" placeholder="New password" aria-label="New password" value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            className="w-full min-h-11 rounded-button border border-(--border-1) bg-(--input) px-3 text-sm" />
          <button type="button" disabled={changingPassword || !currentPassword || newPassword.length < 8}
            onClick={() => void changePassword()}
            className="self-start min-h-11 rounded-button border border-(--border-1) px-3 text-xs font-semibold disabled:opacity-60">
            {changingPassword ? "Updating…" : "Change password"}
          </button>
          {passwordNotice ? <p className="text-xs text-(--muted-foreground-2)">{passwordNotice}</p> : null}
        </div>
      </Card>

      <Card>
        <div className="border-b border-(--border-1) px-4 py-3 text-xs font-semibold text-(--fg)">Active sessions</div>
        {sessionsLoading ? <p className="px-4 py-3 text-xs text-(--muted-foreground-2)">Loading sessions…</p> : null}
        {sessionsError ? <div className="px-4 py-3"><LoadErrorState message={sessionsError} onRetry={() => void loadSessions()} /></div> : null}
        {!sessionsLoading && !sessionsError ? (
          <ul className="divide-y divide-(--border-1)">
            {sessions.map((session) => (
              <li key={session.token} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                <div className="min-w-0">
                  <div className="truncate font-mono text-[12px] text-(--fg)">{session.userAgent ?? "Unknown browser"}</div>
                  <div className="truncate text-[12px] text-(--muted-foreground-2)">{session.ipAddress ?? "Unknown network"}</div>
                </div>
                <button type="button" disabled={revoking === session.token} onClick={() => void revokeSession(session.token)}
                  className="shrink-0 min-h-9 rounded-button border border-(--border-1) px-2 text-[12px] font-semibold disabled:opacity-60">
                  {revoking === session.token ? "Revoking…" : "Revoke"}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </Card>

      <Card>
        <div className="border-b border-(--border-1) px-4 py-3 text-xs font-semibold text-(--fg)">Linked sign-in methods</div>
        {socialProviders.length > 0 ? (
          <div className="flex flex-wrap gap-2 px-4 py-3">
            {socialProviders.map((provider) => (
              <button key={provider} type="button" disabled={linking !== null} onClick={() => void linkSocial(provider)}
                className="min-h-11 rounded-button border border-(--border-1) px-3 text-xs font-semibold disabled:opacity-60">
                {linking === provider ? "Opening…" : `Link ${provider === "google" ? "Google" : "Slack"}`}
              </button>
            ))}
          </div>
        ) : (
          <p className="px-4 py-3 text-xs text-(--muted-foreground-2)">
            No linked sign-in providers. Google and Slack sign-in appear here when your operator enables them.
          </p>
        )}
        {linkError ? <p role="alert" className="px-4 pb-3 text-xs text-(--destructive)">{linkError}</p> : null}
        <p className="px-4 pb-3 text-[12px] text-(--muted-foreground-2)">
          Account linking signs you in with an existing verified email. Shiba does not install a Slack app for dashboard login unless your operator enabled the Slack provider.
        </p>
      </Card>

      <Card>
        <div className="border-b border-(--border-1) px-4 py-3 text-xs font-semibold text-(--fg)">Email verification</div>
        <div className="flex flex-col gap-2 px-4 py-3">
          <p className="text-xs text-(--muted-foreground-2)">
            Verification status is shown after you open the link in the email. A verified sender must be configured before a verification email can be sent.
          </p>
          <button type="button" disabled={verification === "sending" || !identity.agent.includes("@")} onClick={() => void resendVerification()}
            className="self-start min-h-11 rounded-button border border-(--border-1) px-3 text-xs font-semibold disabled:opacity-60">
            {verification === "sending" ? "Sending…" : "Resend verification email"}
          </button>
          {verification === "sent" ? <p role="status" className="text-xs text-(--muted-foreground-2)">Verification email requested. Check your inbox and open the link.</p> : null}
          {verification === "failed" ? <p role="alert" className="text-xs text-(--destructive)">Verification email could not be sent. Try again, or ask your workspace owner to check the email setup.</p> : null}
        </div>
      </Card>

      <Card>
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="text-xs text-(--muted-foreground-2)">Sign out of this dashboard session.</div>
          <button type="button" onClick={() => void signOut()} disabled={signingOut}
            className="shrink-0 rounded-button border border-[color-mix(in_oklch,var(--destructive)_50%,transparent)] bg-(--destructive-soft) px-3 py-1.5 text-[12px] font-semibold text-(--destructive) disabled:opacity-60">
            {signingOut ? "Signing out…" : "Sign out"}
          </button>
        </div>
      </Card>
    </div>
  );
}