/**
 * Slack notification destinations post through the deployment bot token, so
 * registration must prove the registrant can already read the target channel —
 * otherwise any user could aim bot authority at channels they cannot post to.
 * Verification chain, every step fail-closed:
 *   1. the registrant principal is an email identity;
 *   2. Slack users.lookupByEmail resolves that exact email to a workspace user;
 *   3. the target is a channel where that user is a member, or an IM owned by them.
 * Required bot scopes: users:read.email, channels:read, groups:read, im:read
 * (plus chat:write for delivery itself).
 */

export type SlackVerification =
  | { ok: true; slackUserId: string }
  | { ok: false; error: string };

interface SlackApiEnv {
  SLACK_BOT_TOKEN?: string;
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MEMBER_PAGE_CAP = 10;

async function slackCall(
  token: string,
  method: string,
  params: Record<string, string>,
  fetchImpl: typeof fetch,
): Promise<Record<string, unknown> | null> {
  try {
    const url = new URL("https://slack.com/api/" + method);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const response = await fetchImpl(url.toString(), {
      headers: { authorization: "Bearer " + token },
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !body || body.ok !== true) return null;
    return body;
  } catch {
    return null;
  }
}

async function slackUserForEmail(
  token: string,
  email: string,
  fetchImpl: typeof fetch,
): Promise<string | null> {
  const body = await slackCall(token, "users.lookupByEmail", { email }, fetchImpl);
  const user = body?.user as { id?: unknown; deleted?: unknown } | undefined;
  return typeof user?.id === "string" && user.deleted !== true ? user.id : null;
}

async function isChannelMember(
  token: string,
  channelId: string,
  slackUserId: string,
  fetchImpl: typeof fetch,
): Promise<boolean | null> {
  let cursor = "";
  for (let page = 0; page < MEMBER_PAGE_CAP; page++) {
    const params: Record<string, string> = { channel: channelId, limit: "1000" };
    if (cursor) params.cursor = cursor;
    const body = await slackCall(token, "conversations.members", params, fetchImpl);
    if (body === null) return null;
    const members = Array.isArray(body.members) ? (body.members as unknown[]) : [];
    if (members.includes(slackUserId)) return true;
    const next = (body.response_metadata as { next_cursor?: unknown } | undefined)?.next_cursor;
    if (typeof next !== "string" || next === "") return false;
    cursor = next;
  }
  // Membership undecidable inside the page cap: fail closed.
  return null;
}

async function ownsImChannel(
  token: string,
  channelId: string,
  slackUserId: string,
  fetchImpl: typeof fetch,
): Promise<boolean | null> {
  const body = await slackCall(token, "conversations.info", { channel: channelId }, fetchImpl);
  if (body === null) return null;
  const channel = body.channel as { is_im?: unknown; user?: unknown } | undefined;
  if (channel?.is_im !== true) return false;
  return channel.user === slackUserId;
}

/**
 * Verify that the owner of `email` may receive deployment-bot notifications in
 * `channelId`. Any missing token, scope, lookup failure, or undecidable answer
 * fails closed — registration is refused rather than best-effort.
 */
export async function verifySlackDestinationAuthority(
  env: SlackApiEnv,
  principalEmail: string,
  channelId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SlackVerification> {
  const token = env.SLACK_BOT_TOKEN?.trim();
  if (!token) return { ok: false, error: "slack_verification_unavailable" };
  const email = principalEmail.trim().toLowerCase();
  if (!EMAIL_SHAPE.test(email)) return { ok: false, error: "slack_identity_not_email" };
  const slackUserId = await slackUserForEmail(token, email, fetchImpl);
  if (!slackUserId) return { ok: false, error: "slack_user_not_found" };
  const verdict = channelId.startsWith("D")
    ? await ownsImChannel(token, channelId, slackUserId, fetchImpl)
    : channelId.startsWith("C") || channelId.startsWith("G")
      ? await isChannelMember(token, channelId, slackUserId, fetchImpl)
      : null;
  if (verdict === true) return { ok: true, slackUserId };
  if (verdict === false) return { ok: false, error: "slack_destination_not_member" };
  return { ok: false, error: "slack_verification_unavailable" };
}
