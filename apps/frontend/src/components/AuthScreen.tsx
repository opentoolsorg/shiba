/**
 * AuthScreen — the built-in dashboard login (better-auth lane). Rendered
 * for password recovery routes and when /api/whoami requires built-in
 * authentication with BETTER_AUTH_SECRET configured.
 *
 * Sign-in, first-owner bootstrap and explicitly enabled invitation enrollment
 * share the form. Invited users must independently verify their email before
 * any dashboard identity resolves; their invitation is accepted separately.
 */
import { useEffect, useRef, useState, type FormEvent, type JSX } from "react";
import { authClient } from "../auth-client";
import { invitationFromHash, signInReturnPath } from "../auth-next";
import { AUTH_CLIENT_TIMEOUT_MS, AuthTimeoutError, withAuthTimeout } from "../auth-timeout";
import { forgetSignedInAccount } from "../early-reads";
import { keepLinkedTeam } from "../linked-team";
import { AccessRequestForm } from "./AccessRequestForm";
import { ShibaFigure } from "./ShibaMark";

const BOOTSTRAP_HEADER = "x-shiba-bootstrap-token";
const INVITATION_HEADER = "x-shiba-workspace-invitation";

type AuthMode = "signin" | "signup" | "invite" | "request" | "forgot" | "reset";

function initialAuthMode(suppliedInvitation?: string): AuthMode {
  if (typeof window === "undefined") return "signin";
  if (/^\/auth\/forgot\/?$/.test(window.location.pathname)) return "forgot";
  if (/^\/auth\/reset\/?$/.test(window.location.pathname)) return "reset";
  if (suppliedInvitation && /^[a-f0-9]{64}$/.test(suppliedInvitation)) return "invite";
  if (invitationFromHash()) return "invite";
  // A link that opens the form directly: /app/?access=request
  if (new URLSearchParams(window.location.search).get("access") === "request") return "request";
  return "signin";
}

interface BootstrapPolicy {
  ownerExists: boolean;
  requiresToken: boolean;
  requiresOwnerEmail: boolean;
  locked: boolean;
}

type SocialProvider = "google" | "slack" | "sso";
type SocialProviderStatus = {
  providers?: Partial<Record<SocialProvider, boolean>>;
  sso?: { enabled: boolean; displayName: string };
};

export { SessionPending } from "./SessionPending";

export function SessionProblem({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): JSX.Element {
  return (
    <div className="h-dvh bg-(--bg) text-(--fg) font-sans flex items-center justify-center p-6">
      <div className="flex w-full max-w-sm flex-col items-center gap-3 rounded-(--radius-card-lg) border border-(--border-1) bg-(--card) p-7 text-center shadow-sheet">
        <h1 className="shiba-agent-display text-2xl font-normal leading-tight">Cannot reach the dashboard</h1>
        <p role="alert" className="text-sm text-(--muted-foreground-2) leading-relaxed">
          {message}
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="min-h-11 w-full rounded-full bg-(--primary) px-5 text-sm font-semibold text-(--primary-text) transition-colors hover:bg-(--button-primary-hover)"
        >
          Retry
        </button>
      </div>
    </div>
  );
}

/** The address of a new account, so the email link comes back to a filled sign-in form. The first sign-in removes it. */
const NEW_ACCOUNT_KEY = "shiba:new-account-email";
function newAccountEmail(change?: string | null): string {
  try {
    if (change === null) localStorage.removeItem(NEW_ACCOUNT_KEY);
    else if (change !== undefined) localStorage.setItem(NEW_ACCOUNT_KEY, change);
    return localStorage.getItem(NEW_ACCOUNT_KEY) ?? "";
  } catch {
    return "";
  }
}

const wayOutClass = "min-h-11 rounded-full border border-(--border-1) px-4 text-sm text-(--text-link) transition-colors hover:bg-(--secondary) disabled:opacity-60";

export function AuthScreen({ onSignedIn, invitationToken: suppliedInvitation }: { onSignedIn: () => void; invitationToken?: string }): JSX.Element {
  const initialInvitation = suppliedInvitation && /^[a-f0-9]{64}$/.test(suppliedInvitation) ? suppliedInvitation : invitationFromHash();
  const [mode, setMode] = useState<AuthMode>(() => initialAuthMode(suppliedInvitation));
  const [team] = useState(keepLinkedTeam);
  const [resetToken, setResetToken] = useState(() =>
    typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("token") ?? "",
  );
  const [resetSent, setResetSent] = useState(false);
  const [passwordUpdated, setPasswordUpdated] = useState(false);
  const [emailVerified] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("email_verified") === "1" && !new URLSearchParams(window.location.search).has("error"));
  const [name, setName] = useState("");
  const [email, setEmail] = useState(() => (emailVerified ? newAccountEmail() : ""));
  const [password, setPassword] = useState("");
  const [setupToken, setSetupToken] = useState("");
  const [policy, setPolicy] = useState<BootstrapPolicy | null>(null);
  // The server refuses to confirm an address when its invitation is over. A new email link does not help then.
  const [invitationEnded] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("error") === "INVITATION_ENDED");
  const [error, setError] = useState<string | null>(() =>
    typeof window !== "undefined" && new URLSearchParams(window.location.search).get("error") === "sso_domain_not_allowed"
      ? "Your email domain is not allowed to sign in with SSO."
      : invitationEnded
        ? "Your email address is not confirmed, because your invitation ended or a newer one replaced it. Open the newest invitation email, and make your account again."
      : typeof window !== "undefined" && new URLSearchParams(window.location.search).has("email_verified") && new URLSearchParams(window.location.search).has("error")
        ? "That email link did not work. It can be old or used already. Sign in to get a new one."
        : null,
  );
  const [pending, setPending] = useState(false);
  /** What a person can do when an invitation or a confirmation does not work. */
  const [wayOut, setWayOut] = useState<"request" | "signin" | null>(invitationEnded ? "request" : null);
  const [invitationToken, setInvitationToken] = useState(initialInvitation);
  // A link from the email holds the token. A person types it only without the link. The address loses it at once, so this is kept.
  const [asksToken] = useState(initialInvitation === "");
  const [invitationPolicy, setInvitationPolicy] = useState<{ enabled: boolean; reason?: string } | null>(null);
  const [verificationPending, setVerificationPending] = useState(false);
  const [verificationResent, setVerificationResent] = useState(false);
  const [socialProviders, setSocialProviders] = useState<SocialProvider[]>([]);
  const [socialPending, setSocialPending] = useState<SocialProvider | null>(null);
  const [sso, setSso] = useState<SocialProviderStatus["sso"]>();

  useEffect(() => {
    let cancelled = false;
    forgetSignedInAccount();
    if (invitationFromHash()) window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    void fetch("/api/auth/bootstrap", { cache: "no-store" })
      .then(async (response) => (response.ok ? ((await response.json()) as BootstrapPolicy) : null))
      .then((body) => {
        if (!cancelled && body && typeof body.locked === "boolean") setPolicy(body);
      })
      .catch(() => {});
    void fetch("/api/auth/invitation-policy", { cache: "no-store" })
      .then(async (response) => response.ok ? await response.json() as { enabled: boolean; reason?: string } : null)
      .then((body) => { if (!cancelled && body && typeof body.enabled === "boolean") setInvitationPolicy(body); })
      .catch(() => {});
    void fetch("/api/auth/social-providers", { cache: "no-store" })
      .then(async (response) => response.ok ? await response.json() as SocialProviderStatus : null)
      .then((body) => {
        if (cancelled) return;
        if (body?.providers) {
          setSocialProviders((["google", "slack"] as const).filter((provider) => body.providers?.[provider] === true));
        }
        if (body?.sso?.enabled === true && typeof body.sso.displayName === "string" && body.sso.displayName.trim()) {
          setSso(body.sso);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  async function signInSocial(provider: SocialProvider): Promise<void> {
    setError(null);
    setSocialPending(provider);
    const next = signInReturnPath(window.location.search, window.location.origin);
    try {
      const result = await withAuthTimeout(authClient.signIn.social({
        provider,
        callbackURL: next ?? "/app/",
        errorCallbackURL: "/app/?auth_error=1",
        requestSignUp: false,
      }), AUTH_CLIENT_TIMEOUT_MS);
      if (result.error) {
        setError(result.error.message?.trim() || "Provider sign-in failed. If this provider is not linked yet, sign in with email first, then link it in Settings → Account.");
      }
    } catch (caught) {
      setError(caught instanceof AuthTimeoutError ? caught.message : "Could not start provider sign-in. Try again.");
    } finally {
      setSocialPending(null);
    }
  }

  async function submitForgot(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      const response = await withAuthTimeout(fetch("/api/auth/request-password-reset", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim(), redirectTo: "/auth/reset" }),
      }), AUTH_CLIENT_TIMEOUT_MS);
      if (!response.ok) {
        setError("Could not send a reset email.");
        return;
      }
      setResetSent(true);
    } catch (caught) {
      setError(caught instanceof AuthTimeoutError ? caught.message : "Could not reach the auth service.");
    } finally {
      setPending(false);
    }
  }

  async function submitReset(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    setPending(true);
    const token = resetToken.trim();
    if (!token) {
      setError("This reset link is missing a token. Request a new reset email.");
      setPending(false);
      return;
    }
    try {
      const response = await withAuthTimeout(fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ newPassword: password, token }),
      }), AUTH_CLIENT_TIMEOUT_MS);
      if (!response.ok) {
        setError("This reset link is invalid or has expired. Request a new reset email.");
        return;
      }
      setPassword("");
      setResetToken("");
      setMode("signin");
      setPasswordUpdated(true);
      window.history.replaceState(null, "", "/app/");
    } catch (caught) {
      setError(caught instanceof AuthTimeoutError ? caught.message : "Could not reach the auth service.");
    } finally {
      setPending(false);
    }
  }

  // Another form took the place of this one, so the keyboard and the screen reader go on from its title.
  const title = useRef<HTMLHeadingElement>(null), shownMode = useRef(mode);
  useEffect(() => {
    if (shownMode.current === mode) return;
    shownMode.current = mode;
    title.current?.focus();
  }, [mode]);

  function openMode(next: AuthMode): void {
    setMode(next);
    setError(null);
    setWayOut(null);
    setVerificationPending(false);
    setVerificationResent(false);
  }

  function clearSignInVerification(): void {
    if (mode !== "signin") return;
    if (verificationPending) setError(null);
    setVerificationPending(false);
    setVerificationResent(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
  if (mode === "forgot") return submitForgot(event);
  if (mode === "reset") return submitReset(event);
    setError(null);
    setWayOut(null);
    if (mode === "signin") setVerificationPending(false);
    setVerificationResent(false);
    setPending(true);
    const headers: Record<string, string> = {};
    if (mode === "signup" && setupToken.trim() !== "") {
      headers[BOOTSTRAP_HEADER] = setupToken.trim();
    }
    if (mode === "invite") {
      // A person pastes the whole link. The token is its last part.
      const token = /(?:^|invite=)([a-f0-9]{64})$/.exec(invitationToken.trim())?.[1];
      if (!invitationPolicy?.enabled || !token) {
        setError(invitationPolicy?.reason ?? "This is not a whole invitation link. Copy the full link from the email, and paste it here.");
        setPending(false);
        return;
      }
      headers[INVITATION_HEADER] = token;
    }
    try {
      const result = await withAuthTimeout(
        mode !== "signin"
          ? authClient.signUp.email(
              {
                name: name.trim() || email.trim(),
                email: email.trim(),
                password,
                ...(mode === "invite" ? { callbackURL: "/app/?email_verified=1" } : {}),
              },
              { timeout: AUTH_CLIENT_TIMEOUT_MS, headers },
            )
          : authClient.signIn.email(
              {
                email: email.trim(),
                password,
              },
              { timeout: AUTH_CLIENT_TIMEOUT_MS },
            ),
      );
      if (result.error) {
        if (mode === "signin" && result.error.code === "EMAIL_NOT_VERIFIED") setVerificationPending(true);
        if (mode === "invite" && result.error.code === "INVITATION_UNAVAILABLE") {
          setPassword("");
          setWayOut("request");
          setError("This link does not work with this email address. The link is too old, replaced or used, or it was sent to another address. Check the address first. If you have an account, sign in.");
          return;
        }
        if (mode === "invite" && result.error.code === "USER_ALREADY_EXISTS") {
          setPassword("");
          setWayOut("signin");
          setError("There is an account with this email address. Sign in to go on. If you do not know the password, choose “Forgot password?” there.");
          return;
        }
        setError(
          result.error.message ??
            (mode === "signup"
              ? "Sign-up failed. An account may already exist."
              : "Sign-in failed. Check the email and password."),
        );
        return;
      }
      // No session token means that the address must be confirmed first.
      if (mode === "invite" || (mode === "signup" && result.data && "token" in result.data && !result.data.token)) {
        newAccountEmail(email.trim());
        setVerificationPending(true);
        return;
      }
      if (mode === "signin") {
        const statusResponse = await withAuthTimeout(fetch("/api/auth/enrollment-status", { cache: "no-store" }));
        if (!statusResponse.ok) { setError("Your session could not be verified. Please sign in again."); return; }
        const status = await statusResponse.json() as { restricted?: boolean; emailVerified?: boolean };
        if (status.restricted && !status.emailVerified) { setVerificationPending(true); return; }
      }
      newAccountEmail(null);
      // Back to the OAuth consent screen that sent us here, if any.
      const next = signInReturnPath(window.location.search, window.location.origin);
      if (next !== null) {
        window.location.assign(next);
        return;
      }
      onSignedIn();
    } catch (caught) {
      setError(
        caught instanceof AuthTimeoutError
          ? caught.message
          : "Could not reach the auth service. Try again.",
      );
    } finally {
      setPending(false);
    }
  }

  // The account is made, so the form gives way to the one thing that is left to do.
  const checkEmail = verificationPending && mode !== "signin";
  // The server never says that a resend did nothing, so the person hears here what the reason can be.
  const asksForLink = wayOut === "request" || (mode === "signin" && verificationPending && verificationResent);

  return (
    <div className="h-dvh overflow-y-auto bg-(--bg) text-(--fg) font-sans flex p-6 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div className="m-auto flex w-full max-w-104 flex-col items-center gap-4 rounded-(--radius-card-lg) border border-(--border-1) bg-(--card) p-7 text-center shadow-sheet sm:p-8">
        <ShibaFigure state={passwordUpdated ? "done" : "idle"} className="size-28" />
        <h1 ref={title} tabIndex={-1} className="shiba-agent-display text-[clamp(26px,6vw,32px)] font-normal leading-[1.15] outline-hidden">
          {checkEmail ? "Check your email"
            : mode === "invite" ? "Join your team"
            : mode === "request" ? "Ask for access"
            : mode === "signup" ? "Create account"
            : mode === "forgot" ? "Forgot your password?"
            : mode === "reset" ? "Choose a new password"
            : "Sign in to continue"}
        </h1>
        <p className="text-sm text-(--muted-foreground-2) leading-relaxed">
          {checkEmail
            ? <>We sent a link to <strong className="font-medium text-(--fg) wrap-anywhere">{email.trim()}</strong>. Open it, then sign in, and your workspace opens. The link works for one hour.</>
            : mode === "invite"
            ? "Make your account with the email address that got the invitation."
            : mode === "request"
            ? "Shiba is open by invitation. Tell us who you are."
            : mode === "signup"
            ? policy?.ownerExists
              ? "New members need a workspace invitation."
              : policy?.locked
              ? "Ask your operator to configure a setup token to create the first account."
              : "Create the first account to become the dashboard owner."
            : mode === "forgot"
            ? "Enter your dashboard email. If it exists, you will receive a reset link."
            : mode === "reset"
            ? "Set a new password. Other dashboard sessions will be signed out."
            : "Welcome back to Shiba."}
        </p>
        {mode === "signin" && sso?.enabled ? (
          <button type="button" disabled={pending || socialPending !== null}
            onClick={() => void signInSocial("sso")}
            className="w-full min-h-11 rounded-full border border-(--border-1) bg-(--panel) px-4 text-sm font-medium text-(--fg) transition-colors hover:bg-(--secondary) disabled:opacity-60">
            {socialPending === "sso" ? "Opening…" : `Continue with ${sso.displayName}`}
          </button>
        ) : null}
        {mode === "signin" && socialProviders.includes("google") ? (
          <>
            <button type="button" disabled={pending || socialPending !== null}
              onClick={() => void signInSocial("google")}
              className="flex min-h-11 w-full items-center justify-center gap-2.5 rounded-full border border-(--border-1) bg-(--panel) px-4 text-sm font-medium text-(--fg) transition-colors hover:bg-(--secondary) disabled:opacity-60">
              <svg aria-hidden="true" focusable="false" width="20" height="20" viewBox="0 0 18 18" className="shrink-0">
                <path fill="#4285F4" d="M17.64 9.20455c0-.63819-.0573-1.25182-.1636-1.84091H9v3.48186h4.8436c-.2086 1.125-.8427 2.0782-1.7959 2.7163v2.2582h2.9091c1.7018-1.5668 2.6832-3.8741 2.6832-6.61545Z" />
                <path fill="#34A853" d="M9 18c2.43 0 4.4673-.8059 5.9568-2.18l-2.9091-2.2582c-.8059.54-1.8368.8591-3.0477.8591-2.34409 0-4.32818-1.5832-5.03591-3.7105H.956727v2.3318C2.43818 15.9859 5.48182 18 9 18Z" />
                <path fill="#FBBC05" d="M3.96409 10.7104C3.78409 10.1704 3.68182 9.59318 3.68182 9s.10227-1.17045.28227-1.71045V4.95773H.956727C.347727 6.17273 0 7.54636 0 9s.347727 2.8273.956727 4.0423l3.007363-2.3319Z" />
                <path fill="#EA4335" d="M9 3.57955c1.3214 0 2.5077.45409 3.4405 1.34591l2.5813-2.58137C13.4632.891818 11.4259 0 9 0 5.48182 0 2.43818 2.01409.956727 4.95773L3.96409 7.28955C4.67182 5.16227 6.65591 3.57955 9 3.57955Z" />
              </svg>
              {socialPending === "google" ? "Opening…" : "Continue with Google"}
            </button>
            <div className="w-full flex items-center gap-3 text-xs text-(--ink-2)">
              <span className="flex-1 border-t border-(--line)" />
              <span>or</span>
              <span className="flex-1 border-t border-(--line)" />
            </div>
          </>
        ) : null}
        {mode === "request" ? <AccessRequestForm email={email.trim()} name={name.trim()} team={team} /> : <form onSubmit={submit} className="mt-1 flex w-full flex-col gap-3 text-left">
          {!checkEmail && mode !== "signin" && mode !== "forgot" && mode !== "reset" ? (
            <label className="flex flex-col gap-1 text-xs font-medium text-(--muted-foreground-2)">
              Name
              <input
                type="text"
                autoComplete="name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                className="w-full min-h-11 rounded-button border border-(--border-1) bg-(--input) px-3 text-sm font-normal normal-case tracking-normal text-(--fg) focus:outline-hidden focus:border-(--accent-border)"
              />
            </label>
          ) : null}
          {!checkEmail && mode !== "reset" ? <label className="flex flex-col gap-1 text-xs font-medium text-(--muted-foreground-2)">
            Email
            <input
              type="email"
              required
              disabled={mode === "signin" && pending}
              autoComplete="email"
              value={email}
              onChange={(event) => { setEmail(event.target.value); clearSignInVerification(); }}
              className="w-full min-h-11 rounded-button border border-(--border-1) bg-(--input) px-3 text-sm font-normal normal-case tracking-normal text-(--fg) focus:outline-hidden focus:border-(--accent-border)"
            />
          </label> : null}
          {mode === "reset" ? (
            <label className="flex flex-col gap-1 text-xs font-medium text-(--muted-foreground-2)">
              Reset token
              <input type="text" required value={resetToken} onChange={(event) => setResetToken(event.target.value)}
                className="w-full min-h-11 rounded-button border border-(--border-1) bg-(--input) px-3 text-sm font-normal normal-case tracking-normal text-(--fg) focus:outline-hidden focus:border-(--accent-border)" />
            </label>
          ) : null}
          {mode === "invite" && !checkEmail ? (
            <>
              {asksToken ? <label className="flex flex-col gap-1 text-xs font-medium text-(--muted-foreground-2)">
                Invitation link (paste the whole link)
                <input type="text" required autoComplete="off" spellCheck={false} value={invitationToken}
                  onChange={(event) => setInvitationToken(event.target.value)}
                  className="w-full min-h-11 rounded-button border border-(--border-1) bg-(--input) px-3 text-sm font-normal normal-case tracking-normal text-(--fg) focus:outline-hidden focus:border-(--accent-border)" />
              </label> : null}
              {!invitationPolicy?.enabled ? <p role="status" className="text-sm text-(--muted-foreground-2)">
                {invitationPolicy?.reason ?? "Checking invitation enrollment availability…"}
              </p> : null}
            </>
          ) : null}
          {!checkEmail && mode === "signup" && policy !== null && !policy.ownerExists && (policy.requiresToken || policy.locked) ? (
            <label className="flex flex-col gap-1 text-xs font-medium text-(--muted-foreground-2)">
              Setup token
              <input
                type="password"
                autoComplete="off"
                value={setupToken}
                onChange={(event) => setSetupToken(event.target.value)}
                className="w-full min-h-11 rounded-button border border-(--border-1) bg-(--input) px-3 text-sm font-normal normal-case tracking-normal text-(--fg) focus:outline-hidden focus:border-(--accent-border)"
              />
            </label>
          ) : null}
          {!checkEmail && mode !== "forgot" ? (
            <label className="flex flex-col gap-1 text-xs font-medium text-(--muted-foreground-2)">
              {mode === "signin" ? "Password" : "Password (at least 8 characters)"}
              <input
                type="password"
                required
                disabled={mode === "signin" && pending}
                minLength={8}
                autoComplete={mode !== "signin" ? "new-password" : "current-password"}
                value={password}
                onChange={(event) => { setPassword(event.target.value); clearSignInVerification(); }}
                className="w-full min-h-11 rounded-button border border-(--border-1) bg-(--input) px-3 text-sm font-normal normal-case tracking-normal text-(--fg) focus:outline-hidden focus:border-(--accent-border)"
              />
            </label>
          ) : null}
          {passwordUpdated ? <p role="status" className="text-sm text-(--muted-foreground-2)">Password updated. Sign in with your new password.</p> : null}
          {mode === "signin" && emailVerified && !verificationPending ? <p role="status" className="text-sm text-(--muted-foreground-2)">Your email address is confirmed. Sign in to continue.</p> : null}
          {resetSent ? <p role="status" className="text-sm text-(--muted-foreground-2)">If the address exists, a reset link is on its way.</p> : null}
          {error ? (
            <p role="alert" className="text-sm text-(--destructive) ">
              {error}
              {mode === "reset" ? <a href="/auth/forgot" className="block underline">Request a new reset link</a> : null}
            </p>
          ) : null}
          {verificationPending ? <p role="status" className="text-sm text-(--muted-foreground-2)">
            {mode === "signin"
              ? "Check your email and open the verification link, then return here and sign in. Use the button below if no email arrived."
              : "No email after a few minutes? Look in your spam folder, or send it again."}
          </p> : null}
          {verificationPending ? <button type="button" disabled={pending} className={wayOutClass}
            onClick={() => {
              setPending(true); setError(null); setVerificationResent(false);
              void withAuthTimeout(fetch("/api/auth/send-verification-email", { method: "POST",
                headers: { "content-type": "application/json" }, body: JSON.stringify({ email: email.trim(), callbackURL: "/app/?email_verified=1" }) }))
                .then((response) => { if (response.ok) setVerificationResent(true); else setError(response.status === 429 ? "Too many requests. Wait a minute before sending another verification email." : "Verification could not be sent. Ask your workspace owner to check the invitation and email setup."); })
                .catch(() => setError("The verification service did not answer. Try again."))
                .finally(() => setPending(false));
            }}>Resend verification email</button> : null}
          {verificationPending && verificationResent ? <p role="status" className="text-sm text-(--muted-foreground-2)">
            If this address needs verification, an email is on its way.
            {asksForLink ? " No email after a few minutes? Then your invitation can be over. Open the newest invitation email, or ask for a new link." : null}
          </p> : null}
          {asksForLink ? <>
            <button type="button" disabled={pending} className={wayOutClass} onClick={() => openMode("request")}>Ask for a new link</button>
            <p className="text-xs leading-relaxed text-(--muted-foreground-2)">Did a colleague invite you? Ask them for the new link.</p>
          </> : null}
          {wayOut === "signin" ? <button type="button" disabled={pending} className={wayOutClass} onClick={() => openMode("signin")}>Sign in</button> : null}
          {checkEmail ? <button type="button" disabled={pending} className="min-h-11 text-xs text-(--text-link) hover:underline"
            onClick={() => { setVerificationPending(false); setVerificationResent(false); setError(null); }}>Use another email address</button> : <button
            type="submit"
            disabled={pending || (mode === "signup" && policy?.locked === true) || (mode === "invite" && !invitationPolicy?.enabled) || (mode === "forgot" && resetSent)}
            className="w-full min-h-11 rounded-full bg-(--primary) px-5 text-sm font-semibold text-(--primary-text) shadow-card transition-colors hover:bg-(--button-primary-hover) active:scale-[0.99] disabled:opacity-60"
          >
            {pending
              ? "Working…"
              : mode === "invite" ? "Create team account"
              : mode === "signup" ? "Create account"
              : mode === "forgot" ? "Send reset link"
              : mode === "reset" ? "Update password"
              : "Sign in"}
          </button>}
        </form>}
        {mode === "signin" ? (
          <div className="flex flex-col gap-2 w-full">
            <a href="/auth/forgot" className="text-xs text-(--text-link) hover:underline">Forgot password?</a>
          </div>
        ) : null}
        {mode === "signin" && socialProviders.includes("slack") ? (
          <button type="button" disabled={pending || socialPending !== null}
            onClick={() => void signInSocial("slack")}
            className="w-full min-h-11 rounded-full border border-(--border-1) bg-(--panel) px-4 text-sm text-(--fg) transition-colors hover:bg-(--secondary) disabled:opacity-60">
            {socialPending === "slack" ? "Opening…" : "Slack"}
          </button>
        ) : null}
        {mode !== "forgot" && mode !== "reset" ? (
          <button
            type="button"
            // After the first account, only an invitation opens another one.
            onClick={() => openMode(mode !== "signin" ? "signin" : policy?.ownerExists ? "request" : "signup")}
            className="min-h-11 text-xs text-(--ink-2) hover:underline"
          >
            {mode !== "signin"
              ? "Have an account? Sign in"
              : policy?.ownerExists ? "Ask for access" : "Create account"}
          </button>
        ) : (
          <a href="/app/" className="text-xs text-(--text-link) hover:underline">Back to sign in</a>
        )}
        {mode !== "invite" ? <button type="button" className="min-h-11 text-xs text-(--text-link) hover:underline"
          onClick={() => openMode("invite")}>Have a team invitation?</button> : null}
      </div>
    </div>
  );
}
