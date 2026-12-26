// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { linkedTeam } from "../linked-team";
import { AuthScreen } from "./AuthScreen";

const signIn = vi.fn();
const signInSocial = vi.fn();
const signUp = vi.fn();

vi.mock("../auth-client", () => ({
  authClient: {
    signIn: { email: (...args: unknown[]) => signIn(...args), social: (...args: unknown[]) => signInSocial(...args) },
    signUp: { email: (...args: unknown[]) => signUp(...args) },
  },
}));

afterEach(() => {
  cleanup();
  signIn.mockReset();
  signInSocial.mockReset();
  signUp.mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});

function fillSignIn(): void {
  fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "owner@example.com" } });
  fireEvent.change(screen.getByLabelText(/^password/i), { target: { value: "password-123" } });
}

describe("AuthScreen", () => {
  function policies(enabled = true, restricted = false, bootstrap = { ownerExists: false, requiresToken: false, requiresOwnerEmail: false, locked: false }) {
    const fetcher = vi.fn(async (url: string) => ({ ok: true,
      json: async () => url.endsWith("invitation-policy") ? { enabled, reason: enabled ? undefined : "You cannot create an account yet, because this Shiba cannot send the email that confirms your address. Ask the person who invited you to set up email. If you already have an account, sign in to join." }
        : url.endsWith("social-providers") ? { providers: { google: true, slack: true } }
        : url.endsWith("enrollment-status") ? { restricted, emailVerified: !restricted }
        : bootstrap }));
    vi.stubGlobal("fetch", fetcher);
    return fetcher;
  }

  it("tells the first account to check its email when no session starts", async () => {
    policies(); signUp.mockResolvedValue({ data: { token: null, user: { emailVerified: false } } });
    const onSignedIn = vi.fn(); render(<AuthScreen onSignedIn={onSignedIn} />);
    fireEvent.click(await screen.findByRole("button", { name: "Create account" })); fillSignIn();
    fireEvent.click(screen.getAllByRole("button", { name: "Create account" })[0]!);
    expect(await screen.findByRole("heading", { name: "Check your email" })).toBeTruthy();
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it.each([["", "Your email address is confirmed. Sign in to continue.", "status"], ["&error=TOKEN_EXPIRED", "That email link did not work. It can be old or used already. Sign in to get a new one.", "alert"]])("says what the email link did%s", (query, text, role) => {
    policies(); window.history.replaceState(null, "", `/app/?email_verified=1${query}`);
    render(<AuthScreen onSignedIn={vi.fn()} />);
    expect(screen.getByRole(role).textContent).toBe(text);
  });

  it("forgets the signed-in account, so the next page load asks only for the session", () => {
    localStorage.setItem("shiba:signed-in-account", "owner@example.com");
    policies();
    render(<AuthScreen onSignedIn={vi.fn()} />);
    expect(localStorage.getItem("shiba:signed-in-account")).toBeNull();
  });

  it("requests a reset through the mounted route and keeps the email response generic", async () => {
    window.history.replaceState(null, "", "/auth/forgot");
    const fetcher = policies();
    render(<AuthScreen onSignedIn={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "unknown@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(await screen.findByText("If the address exists, a reset link is on its way.")).toBeTruthy();
    expect(fetcher).toHaveBeenCalledWith("/api/auth/request-password-reset", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ email: "unknown@example.test", redirectTo: "/auth/reset" }),
    }));
  });

  it("uses the emailed token without requiring an email and returns to sign-in after resetting", async () => {
    window.history.replaceState(null, "", "/auth/reset?token=reset-test-token");
    const fetcher = policies();
    const onSignedIn = vi.fn();
    render(<AuthScreen onSignedIn={onSignedIn} />);
    expect(screen.queryByLabelText(/email/i)).toBeNull();
    fireEvent.change(screen.getByLabelText(/^password/i), { target: { value: "new-password-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect(await screen.findByText("Password updated. Sign in with your new password.")).toBeTruthy();
    expect(fetcher).toHaveBeenCalledWith("/api/auth/reset-password", expect.objectContaining({
      method: "POST", body: JSON.stringify({ newPassword: "new-password-123", token: "reset-test-token" }),
    }));
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
    expect((screen.getByLabelText(/^password/i) as HTMLInputElement).value).toBe("");
    expect(screen.queryByLabelText(/reset token/i)).toBeNull();
    expect(window.location.pathname).toBe("/app/");
    expect(window.location.search).toBe("");
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it("offers another reset request when a token is expired or already used", async () => {
    window.history.replaceState(null, "", "/auth/reset?token=expired-test-token");
    const fetcher = policies();
    const implementation = fetcher.getMockImplementation();
    if (!implementation) throw new Error("Missing policy fixture");
    fetcher.mockImplementation(async (url) => url.endsWith("reset-password")
      ? { ok: false, json: async () => ({}) } as Awaited<ReturnType<typeof implementation>>
      : implementation(url));
    const onSignedIn = vi.fn();
    render(<AuthScreen onSignedIn={onSignedIn} />);
    fireEvent.change(screen.getByLabelText(/^password/i), { target: { value: "new-password-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect((await screen.findByRole("alert")).textContent).toContain("This reset link is invalid or has expired.");
    expect(screen.getByRole("link", { name: "Request a new reset link" }).getAttribute("href")).toBe("/auth/forgot");
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it("uses a captured invitation only in the signup header and waits for independent email verification", async () => {
    const fetcher = policies(); signUp.mockResolvedValue({ data: { user: { emailVerified: false } } });
    const onSignedIn = vi.fn(), token = "b".repeat(64);
    render(<AuthScreen onSignedIn={onSignedIn} invitationToken={token} />);
    await act(async () => {});
    // The link holds the token, so the form does not ask for it.
    expect(screen.queryByLabelText(/invitation link/i)).toBeNull();
    fillSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Create team account" }));
    expect(await screen.findByRole("heading", { name: "Check your email" })).toBeTruthy();
    expect(screen.getByText("owner@example.com").parentElement!.textContent).toContain("your workspace opens. The link works for one hour.");
    expect(screen.queryByRole("button", { name: "Create team account" })).toBeNull();
    expect(signUp).toHaveBeenCalledWith(expect.objectContaining({ email: "owner@example.com", callbackURL: "/app/?email_verified=1" }),
      expect.objectContaining({ headers: { "x-shiba-workspace-invitation": token } }));
    expect(JSON.stringify(fetcher.mock.calls)).not.toContain(token);
    expect(onSignedIn).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Resend verification email" }));
    await act(async () => {});
    expect(fetcher).toHaveBeenCalledWith("/api/auth/send-verification-email", expect.objectContaining({ method: "POST" }));
    fireEvent.click(screen.getByRole("button", { name: "Use another email address" }));
    expect((screen.getByLabelText(/email/i) as HTMLInputElement).value).toBe("owner@example.com");
    expect(screen.getByRole("button", { name: "Create team account" })).toBeTruthy();
    cleanup();
    // The email link opens the sign-in form with the address in it.
    window.history.replaceState(null, "", "/app/?email_verified=1");
    render(<AuthScreen onSignedIn={vi.fn()} />);
    await act(async () => {});
    expect((screen.getByLabelText(/email/i) as HTMLInputElement).value).toBe("owner@example.com");
  });

  async function refusedSignUp(code: string) {
    policies(true, false, { ownerExists: true, requiresToken: true, requiresOwnerEmail: false, locked: false });
    signUp.mockResolvedValue({ error: { code, message: "Text for operators", status: 403 } });
    render(<AuthScreen onSignedIn={vi.fn()} invitationToken={"b".repeat(64)} />);
    await act(async () => {});
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Ana" } });
    fillSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Create team account" }));
    return (await screen.findByRole("alert")).textContent;
  }

  it("says why an invitation link does not work, and opens the request form with what the person typed", async () => {
    expect(await refusedSignUp("INVITATION_UNAVAILABLE")).toContain("This link does not work with this email address.");
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Ana");
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("owner@example.com");
    expect((screen.getByLabelText(/^password/i) as HTMLInputElement).value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Ask for a new link" }));
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Ask for access" }));
    expect((screen.getByLabelText("Work email") as HTMLInputElement).value).toBe("owner@example.com");
    expect((screen.getByLabelText("Your name (optional)") as HTMLInputElement).value).toBe("Ana");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("sends a person who has an account to sign-in", async () => {
    expect(await refusedSignUp("USER_ALREADY_EXISTS")).toContain("There is an account with this email address.");
    expect(screen.queryByRole("button", { name: "Ask for a new link" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.getByRole("heading", { name: "Sign in to continue" })).toBeTruthy();
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("owner@example.com");
  });

  it("explains a confirmation link that was refused because the invitation ended", () => {
    policies(); window.history.replaceState(null, "", "/app/?email_verified=1&error=INVITATION_ENDED");
    render(<AuthScreen onSignedIn={vi.fn()} />);
    expect(screen.getByRole("alert").textContent).toContain("Your email address is not confirmed, because your invitation ended or a newer one replaced it.");
    fireEvent.click(screen.getByRole("button", { name: "Ask for a new link" }));
    expect(screen.getByLabelText("Work email")).toBeTruthy();
  });

  it("takes the whole pasted invitation link, and refuses a part of it", async () => {
    policies(); signUp.mockResolvedValue({ data: { user: { emailVerified: false } } });
    render(<AuthScreen onSignedIn={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Have a team invitation?" }));
    await act(async () => {});
    fillSignIn();
    const link = `https://team.example.test/app/?view=team&invite=1#invite=${"e".repeat(64)}`;
    fireEvent.change(screen.getByLabelText(/invitation link/i), { target: { value: link.slice(0, -4) } });
    fireEvent.click(screen.getByRole("button", { name: "Create team account" }));
    expect((await screen.findByRole("alert")).textContent).toContain("This is not a whole invitation link.");
    fireEvent.change(screen.getByLabelText(/invitation link/i), { target: { value: ` ${link} ` } });
    fireEvent.click(screen.getByRole("button", { name: "Create team account" }));
    await screen.findByRole("heading", { name: "Check your email" });
    expect(signUp).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.objectContaining({ headers: { "x-shiba-workspace-invitation": "e".repeat(64) } }));
  });

  it("offers a rate-limited resend when sign-in is refused for an unverified email", async () => {
    const fetcher = policies(); signIn.mockResolvedValue({ error: { code: "EMAIL_NOT_VERIFIED", message: "Email not verified" } });
    const onSignedIn = vi.fn();
    render(<AuthScreen onSignedIn={onSignedIn} />);
    fillSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Email not verified");
    expect(screen.getByText(/open the verification link, then return here and sign in/i).textContent).not.toContain("invitation");
    fireEvent.click(screen.getByRole("button", { name: "Resend verification email" }));
    await act(async () => {});
    expect(fetcher).toHaveBeenCalledWith("/api/auth/send-verification-email", expect.objectContaining({
      method: "POST", body: JSON.stringify({ email: "owner@example.com", callbackURL: "/app/?email_verified=1" }) }));
    // The server answers the same when no email goes out, so the person reads the possible reason and the way on.
    expect(screen.getByText(/an email is on its way/i).textContent).toContain("your invitation can be over");
    expect(screen.getByRole("button", { name: "Ask for a new link" })).toBeTruthy();
    fetcher.mockImplementation(async () => ({ ok: false, status: 429, json: async () => ({}) }) as never);
    fireEvent.click(screen.getByRole("button", { name: "Resend verification email" }));
    await act(async () => {});
    expect((await screen.findByRole("alert")).textContent).toContain("Wait a minute");
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it("does not offer verification resend for an ordinary bad password", async () => {
    policies(); signIn.mockResolvedValue({ error: { code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" } });
    render(<AuthScreen onSignedIn={vi.fn()} />);
    fillSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByRole("alert");
    expect(screen.queryByRole("button", { name: "Resend verification email" })).toBeNull();
  });

  it.each([
    [/^email$/i, "another@example.com"],
    [/^password$/i, "another-password"],
  ])("clears verification resend when editing %s before a failed sign-in", async (field, value) => {
    policies();
    signIn
      .mockResolvedValueOnce({ error: { code: "EMAIL_NOT_VERIFIED", message: "Email not verified" } })
      .mockResolvedValueOnce({ error: { code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" } });
    render(<AuthScreen onSignedIn={vi.fn()} />);
    fillSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    fireEvent.click(await screen.findByRole("button", { name: "Resend verification email" }));
    await screen.findByText(/an email is on its way/i);

    fireEvent.change(screen.getByLabelText(field), { target: { value } });
    expect(screen.queryByRole("button", { name: "Resend verification email" })).toBeNull();
    expect(screen.queryByText(/an email is on its way/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByText("Invalid email or password");
    expect(screen.queryByRole("button", { name: "Resend verification email" })).toBeNull();
  });

  it("keeps invitation signup disabled when verified email enrollment is unavailable", async () => {
    policies(false);
    render(<AuthScreen onSignedIn={vi.fn()} invitationToken={"c".repeat(64)} />);
    expect(await screen.findByText(/Ask the person who invited you to set up email/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Create team account" }) as HTMLButtonElement).disabled).toBe(true);
    expect(signUp).not.toHaveBeenCalled();
  });

  it("offers configured social sign-in only on the existing-account path and disables social signup", async () => {
    policies();
    signInSocial.mockResolvedValue({ data: { url: "https://accounts.google.com/" } });
    render(<AuthScreen onSignedIn={vi.fn()} />);
    expect(await screen.findByRole("button", { name: /Continue with Google/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Slack" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Continue with Google/ }));
    await act(async () => {});
    expect(signInSocial).toHaveBeenCalledWith(expect.objectContaining({ provider: "google", requestSignUp: false }));
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(screen.queryByRole("button", { name: /Continue with Google/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Slack" })).toBeNull();
  });

  it("shows the company SSO name and starts its OIDC sign-in", async () => {
    signInSocial.mockResolvedValue({ data: { url: "https://login.company.test/authorize" } });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true,
      json: async () => ({ sso: { enabled: true, displayName: "Company" } }) })));
    render(<AuthScreen onSignedIn={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue with Company" }));
    await act(async () => {});
    expect(signInSocial).toHaveBeenCalledWith({
      provider: "sso", callbackURL: "/app/", errorCallbackURL: "/app/?auth_error=1", requestSignUp: false,
    });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(screen.queryByRole("button", { name: "Continue with Company" })).toBeNull();
  });

  it("shows a fixed message for an SSO domain rejection without displaying provider text", async () => {
    policies();
    window.history.replaceState(null, "", "/app/?auth_error=1&error=sso_domain_not_allowed&error_description=untrusted-provider-text");
    render(<AuthScreen onSignedIn={vi.fn()} />);
    expect((await screen.findByRole("alert")).textContent).toBe("Your email domain is not allowed to sign in with SSO.");
    expect(screen.queryByText("untrusted-provider-text")).toBeNull();
  });

  it.each([undefined, { enabled: false, displayName: "Company" }])("hides SSO when unavailable: %j", async (sso) => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true,
      json: async () => ({ providers: { slack: true }, sso }) })));
    render(<AuthScreen onSignedIn={vi.fn()} />);
    await screen.findByRole("button", { name: "Slack" });
    expect(screen.queryByRole("button", { name: /Continue with Company/ })).toBeNull();
  });

  it.each([true, false])("offers the request form, and no setup token, when an owner exists (locked: %s)", async (locked) => {
    const fetcher = policies(true, false, { ownerExists: true, requiresToken: true, requiresOwnerEmail: false, locked });
    render(<AuthScreen onSignedIn={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Ask for access" }));
    expect(screen.queryByRole("button", { name: "Create account" })).toBeNull();
    expect(screen.queryByLabelText(/setup token/i)).toBeNull();
    expect(screen.queryByLabelText(/password/i)).toBeNull();
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "ana@acme.test" } });
    fireEvent.change(screen.getByLabelText("Company name"), { target: { value: "Acme" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask for access" }));
    expect((await screen.findByRole("status")).textContent).toContain("We have your request. If it is accepted, an invitation comes to ana@acme.test.");
    expect(fetcher).toHaveBeenCalledWith("/api/access-requests", expect.objectContaining({
      method: "POST", body: JSON.stringify({ email: "ana@acme.test", company: "Acme", name: "", note: "", website: "" }),
    }));
    expect(signUp).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Have an account? Sign in" }));
    expect(screen.getByLabelText(/^password/i)).toBeTruthy();
  });

  it("asks where a person heard of Shiba, and puts the answer into the note", async () => {
    const fetcher = policies(true, false, { ownerExists: true, requiresToken: true, requiresOwnerEmail: false, locked: false });
    render(<AuthScreen onSignedIn={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Ask for access" }));
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "ana@acme.test" } });
    fireEvent.change(screen.getByLabelText("Company name"), { target: { value: "Acme" } });
    fireEvent.change(screen.getByLabelText(/What should Shiba do/), { target: { value: "Answer quotes" } });
    const heard = screen.getByLabelText(/How did you hear about Shiba/) as HTMLSelectElement;
    const choices = [...heard.options].map((option) => option.value);
    expect(choices).toEqual(expect.arrayContaining(["Product Hunt", "Hacker News"]));
    expect(choices.at(-1)).toBe("Something else");
    fireEvent.change(heard, { target: { value: "Product Hunt" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask for access" }));
    await screen.findByRole("status");
    expect(fetcher).toHaveBeenCalledWith("/api/access-requests", expect.objectContaining({
      body: JSON.stringify({ email: "ana@acme.test", company: "Acme", name: "", note: "Heard from: Product Hunt. Answer quotes", website: "" }),
    }));
  });

  it("names the team of the link in the form and in the request, and keeps it for after the sign-in", async () => {
    window.history.replaceState(null, "", "/app/?access=request&team=agencies");
    const fetcher = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetcher);
    render(<AuthScreen onSignedIn={vi.fn()} />);
    screen.getByText(/^You chose the team “Agency or studio”/);
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "ana@acme.test" } });
    fireEvent.change(screen.getByLabelText("Company name"), { target: { value: "Acme" } });
    fireEvent.change(screen.getByLabelText(/What should Shiba do/), { target: { value: "Write reports" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask for access" }));
    expect((await screen.findByRole("status")).textContent).toMatch(/Open it in this browser, and the setup starts with “Agency or studio”\.$/);
    expect(fetcher).toHaveBeenCalledWith("/api/access-requests", expect.objectContaining({
      body: JSON.stringify({ email: "ana@acme.test", company: "Acme", name: "", note: "Team: Agency or studio. Write reports", website: "" }),
    }));
    expect(linkedTeam()).toBe("agencies");
    localStorage.clear();
  });

  it.each(["unknown", "local-business", ""])("ignores a team that the setup does not offer: %j", async (team) => {
    window.history.replaceState(null, "", `/app/?access=request&team=${team}`);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
    render(<AuthScreen onSignedIn={vi.fn()} />);
    expect(screen.queryByText(/^You chose the team/)).toBeNull();
    expect(linkedTeam()).toBeUndefined();
  });

  it("opens the request form from a link, keeps the answers and shows a refusal", async () => {
    window.history.replaceState(null, "", "/app/?access=request");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Too many people asked today. Try again tomorrow." }, { status: 429 })));
    render(<AuthScreen onSignedIn={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "ana@acme.test" } });
    fireEvent.change(screen.getByLabelText("Company name"), { target: { value: "Acme" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask for access" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Too many people asked today. Try again tomorrow.");
    expect((screen.getByLabelText("Company name") as HTMLInputElement).value).toBe("Acme");
  });

  it.each([
    { requiresToken: true, locked: false },
    { requiresToken: false, locked: true },
  ])("shows the setup token for first-owner setup: %j", async ({ requiresToken, locked }) => {
    policies(true, false, { ownerExists: false, requiresToken, requiresOwnerEmail: false, locked });
    render(<AuthScreen onSignedIn={vi.fn()} />);
    await screen.findByRole("button", { name: /Continue with Google/ });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(screen.getByLabelText(/setup token/i)).toBeTruthy();
  });

  it("hides the setup token while the bootstrap policy is loading", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(<AuthScreen onSignedIn={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(screen.queryByLabelText(/setup token/i)).toBeNull();
  });

  it("hides the setup token when first-owner setup does not require one", async () => {
    policies();
    render(<AuthScreen onSignedIn={vi.fn()} />);
    await screen.findByRole("button", { name: /Continue with Google/ });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(screen.queryByLabelText(/setup token/i)).toBeNull();
  });

  it("places Google above the email form with the four-colour logo", async () => {
    policies();
    render(<AuthScreen onSignedIn={vi.fn()} />);
    const google = await screen.findByRole("button", { name: /Continue with Google/ });
    expect(google.compareDocumentPosition(screen.getByLabelText(/email/i)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("or")).toBeTruthy();
    expect(Array.from(google.querySelectorAll("svg path"), (path) => path.getAttribute("fill")))
      .toEqual(["#4285F4", "#34A853", "#FBBC05", "#EA4335"]);
  });

  it("hides Google when the provider is disabled", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ providers: { google: false, slack: true } }) })));
    render(<AuthScreen onSignedIn={vi.fn()} />);
    await screen.findByRole("button", { name: "Slack" });
    expect(screen.queryByRole("button", { name: /Continue with Google/ })).toBeNull();
    expect(screen.queryByText("or")).toBeNull();
  });

  it("shows the provider error reason and keeps linking guidance as a fallback", async () => {
    policies();
    signInSocial.mockResolvedValueOnce({ error: { message: "OAuth provider is not configured" } });
    render(<AuthScreen onSignedIn={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Continue with Google/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("OAuth provider is not configured");

    signInSocial.mockResolvedValueOnce({ error: { message: "  " } });
    fireEvent.click(screen.getByRole("button", { name: /Continue with Google/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("sign in with email first, then link it in Settings");
  });

  it("does not enter the dashboard with a successful but unverified invited session", async () => {
    policies(true, true); signIn.mockResolvedValue({ data: {} }); const onSignedIn = vi.fn();
    render(<AuthScreen onSignedIn={onSignedIn} />); fillSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText(/check your email and open/i)).toBeTruthy();
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it("consumes an invite fragment into memory and removes it from browser history", async () => {
    policies(); const token = "d".repeat(64); window.history.replaceState(null, "", `/#invite=${token}`);
    render(<AuthScreen onSignedIn={vi.fn()} />); await act(async () => {});
    expect(window.location.hash).toBe("");
    expect(screen.getByRole("heading", { name: "Join your team" })).toBeTruthy();
    expect(screen.queryByLabelText(/invitation link/i)).toBeNull();
    signUp.mockResolvedValue({ data: { user: { emailVerified: false } } });
    fillSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Create team account" }));
    await screen.findByRole("heading", { name: "Check your email" });
    expect(signUp).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ headers: { "x-shiba-workspace-invitation": token } }));
  });

  it("shows the server error and re-enables the button", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => ({ ownerExists: false, requiresToken: false, requiresOwnerEmail: false, locked: false }) })),
    );
    signIn.mockResolvedValue({ error: { message: "Invalid email or password" } });
    render(<AuthScreen onSignedIn={vi.fn()} />);
    fillSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Invalid email or password");
    expect((screen.getByRole("button", { name: "Sign in" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("stops Working and shows a timeout when sign-in never returns", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => ({ ownerExists: false, requiresToken: false, requiresOwnerEmail: false, locked: false }) })),
    );
    signIn.mockReturnValue(new Promise(() => {}));
    render(<AuthScreen onSignedIn={vi.fn()} />);
    fillSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect((screen.getByRole("button", { name: "Working…" }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(screen.getByRole("alert").textContent).toMatch(/did not answer in time/i);
    expect((screen.getByRole("button", { name: "Sign in" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
