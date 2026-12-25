import type { Env } from "./env.js";
import { enqueueTransactionalEmail } from "./email/outbox.js";
import { readInvitationSource, validatePendingTeamInvitation } from "./team-workspaces-store.js";

/** With a mail queue the row is still pending here. The queue owns the send and its retries. */
async function requireAccepted(env: Env, outboxId: string | null): Promise<void> {
  if (env.SHIBA_EMAIL_DRY_RUN === "1") return;
  if (!outboxId || !env.AGENT_AUDIT) throw new Error("Transactional email delivery failed.");
  const row = await env.AGENT_AUDIT.prepare("SELECT status FROM email_outbox WHERE outbox_id = ?")
    .bind(outboxId)
    .first<{ status: string }>();
  if (row?.status !== "sent" && !(row?.status === "pending" && env.EMAIL_QUEUE)) throw new Error("Transactional email delivery failed.");
}

/** Dedicated transactional sender. Employee draft send authority is not reused. */
export function nativeEnrollmentEmailConfiguration(env: Env): { from: string; origin: string } | null {
  const from = env.BETTER_AUTH_VERIFICATION_FROM?.trim() ?? "";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Rejects control bytes in untrusted identity or portable text input.
  if (!/^[^\s@\x00-\x1f<>]+@[^\s@\x00-\x1f<>]+\.[^\s@\x00-\x1f<>]+$/.test(from) || (!env.SEND_EMAIL && env.SHIBA_EMAIL_DRY_RUN !== "1")) return null;
  try {
    const url = new URL(env.BETTER_AUTH_URL ?? "");
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
    return { from, origin: url.origin };
  } catch { return null; }
}

export async function sendNativeEnrollmentVerification(env: Env, input: { email: string; url: string; invitationId: string | null }): Promise<void> {
  const config = nativeEnrollmentEmailConfiguration(env);
  if (!config) throw new Error("Invitation enrollment requires a verified sender, SEND_EMAIL, and an HTTPS BETTER_AUTH_URL.");
  const url = new URL(input.url);
  if (url.origin !== config.origin || url.pathname !== "/api/auth/verify-email" || url.username || url.password) {
    throw new Error("Invalid email verification destination.");
  }
  await enqueueTransactionalEmail(env, {
    kind: "verification",
    to: input.email,
    meta: { url: url.href, ...(input.invitationId ? await readInvitationSource(env, input.invitationId) : {}) },
  });
}

/** Explicit owner request only. The token is a fragment, never an HTTP query. */
export async function sendNativeBootstrapVerification(env: Env, input: { email: string; url: string }): Promise<void> {
  const config = nativeEnrollmentEmailConfiguration(env);
  if (!config) throw new Error("Bootstrap verification requires a configured verified email sender.");
  const url = new URL(input.url), fragment = new URLSearchParams(url.hash.slice(1));
  if (url.origin !== config.origin || url.pathname !== "/app/" || url.search !== "?verify=bootstrap" || url.username || url.password ||
    [...fragment.keys()].length !== 1 || !fragment.get("bootstrapVerification")) throw new Error("Invalid bootstrap verification destination.");
  const outboxId = await enqueueTransactionalEmail(env, {
    kind: "bootstrap_verification",
    to: input.email,
    meta: { url: url.href },
  });
  await requireAccepted(env, outboxId);
}

export async function sendNativePasswordReset(env: Env, input: { email: string; url: string }): Promise<void> {
  const config = nativeEnrollmentEmailConfiguration(env);
  if (!config) throw new Error("Password reset requires a verified sender, SEND_EMAIL, and an HTTPS BETTER_AUTH_URL.");
  const url = new URL(input.url);
  if (url.origin !== config.origin || url.pathname !== "/auth/reset" || !url.searchParams.get("token") || url.username || url.password) {
    throw new Error("Invalid password reset destination.");
  }
  await enqueueTransactionalEmail(env, {
    kind: "password_reset",
    to: input.email,
    meta: { url: url.href },
  });
}

/** True when the mail was sent or a queue owns it. False means the inviter has to share the link. */
export async function sendWorkspaceInvitationEmail(
  env: Env,
  input: { email: string; token: string; workspaceName: string },
): Promise<boolean> {
  const config = nativeEnrollmentEmailConfiguration(env);
  if (!config) return false;
  // The team view shows the Join button, also to a person who is already signed in.
  const url = new URL("/app/?view=team&invite=1", config.origin);
  url.hash = `invite=${input.token}`;
  const inviter = (await validatePendingTeamInvitation(env, input.token, input.email))?.issuerUserId;
  const outboxId = await enqueueTransactionalEmail(env, {
    kind: "workspace_invitation",
    to: input.email,
    meta: { url: url.href, workspaceName: input.workspaceName, ...(inviter ? { inviter } : {}) },
  });
  await requireAccepted(env, outboxId);
  return true;
}

/** True when the mail was sent or a queue owns it. False means the inviter has to share the link. */
export async function sendGuestInvitationEmail(
  env: Env,
  input: { email: string; token: string; inviter: string; itemName: string },
): Promise<boolean> {
  const config = nativeEnrollmentEmailConfiguration(env);
  if (!config) return false;
  // The name goes into the subject, and a mail service refuses a subject that is long or has a line break.
  const itemName = [...input.itemName.replace(/\s+/g, " ").trim()].slice(0, 100).join("");
  const outboxId = await enqueueTransactionalEmail(env, {
    kind: "guest_invitation",
    to: input.email,
    meta: { url: `${config.origin}/guest/#${input.token}`, inviter: input.inviter, itemName },
  });
  await requireAccepted(env, outboxId);
  return true;
}
