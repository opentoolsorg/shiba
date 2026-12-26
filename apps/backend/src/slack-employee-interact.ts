/**
 * Clicks on an approval card in Slack.
 *
 * Slack's signature proves the app and the Slack user, and not who that is in
 * the dashboard. So each click asks Slack for the person's confirmed email,
 * finds the one verified account with it, and then does the checks of the
 * dashboard: the owner of a personal account, or a workspace owner or admin
 * for a shared one. Everyone else in the channel can click and gets a refusal.
 */
import { IMPORTANT_ACTION_LABELS } from "@shiba/shared";
import { z } from "zod";
import { teamWorkspaceFromOrgId } from "./billing-subject.js";
import { allowableAppKinds, allowAppKinds, decideEmployeeApproval, openEmployeeApproval, type ApprovalDecider } from "./employee-tool-routes.js";
import type { Env } from "./env.js";
import { fetchNoRedirect } from "./no-redirect-fetch.js";
import { log } from "./obs/log.js";
import { isAccessConfigured } from "./request-auth.js";
import { redactSecrets } from "./security.js";
import { isSlackResponseUrl } from "./slack-approval.js";
import {
  ALWAYS_ACTION_ID, APPROVE_ACTION_ID, DECLINE_ACTION_ID, REASON_ID, REVIEW_ACTION_ID, appAction, approvalPointerSchema, decidedCard, reviewMessage,
  type ApprovalPointer, type WaitingAction,
} from "./slack-employee-approvals.js";
import { ack, queueForEmployee, readSlackBody, refuseUnsigned, reply } from "./slack-employee-events.js";
import { SLACK_EMPLOYEE_INTERACT_PATH } from "./slack-employee-manifest.js";
import { slackReplyTarget } from "./slack-employee-reply.js";
import { getSlackConnection, type SlackEmployeeConnectionRow } from "./slack-employee-store.js";
import { getTeamWorkspaceMembership } from "./team-workspaces-store.js";
import { decideWorkspaceAction, readWorkspaceActionForDecision } from "./workspace-integration-actions.js";
import { WorkspaceIntegrationError } from "./workspace-integrations-store.js";
import { nativeAccountIdForEmail } from "./workspace-native-authority.js";

const slackId = z.string().regex(/^[A-Z0-9]{2,32}$/);
const clickSchema = z.object({
  type: z.literal("block_actions"),
  api_app_id: slackId,
  team: z.object({ id: slackId }),
  user: z.object({ id: slackId }),
  channel: z.object({ id: slackId }),
  container: z.object({ message_ts: z.string().regex(/^\d{1,12}\.\d{1,12}$/) }),
  response_url: z.string().refine(isSlackResponseUrl),
  actions: z.array(z.object({ action_id: z.enum([REVIEW_ACTION_ID, APPROVE_ACTION_ID, DECLINE_ACTION_ID, ALWAYS_ACTION_ID]), value: z.string().max(2000) })).length(1),
  /** What the person typed. A message without it still decides. */
  state: z.object({ values: z.object({ [REASON_ID]: z.object({ [REASON_ID]: z.object({ value: z.string().nullish() }) }).optional() }) }).optional().catch(undefined),
});
type Click = z.infer<typeof clickSchema>;

const NOT_YOURS = "You cannot approve this. Only the person who owns the connected account can.";
const ADMIN_ONLY = "You cannot approve this. Only a workspace owner or admin can.";
const UNKNOWN_PERSON = "I cannot find your dashboard account from your Slack email. Approve this in the dashboard.";
const CLOSED = "This request is already decided, or its time ran out. Ask again to get a new one.";
const UNAVAILABLE = "I could not do this now. Try again in a minute, or use the dashboard.";

/** A refusal that the person who clicked can read. */
class Refusal extends Error {}

function parseClick(raw: string): { click: Click; pointer: ApprovalPointer } | null {
  try {
    const click = clickSchema.parse(JSON.parse(new URLSearchParams(raw).get("payload") ?? ""));
    return { click, pointer: approvalPointerSchema.parse(JSON.parse(click.actions[0]!.value)) };
  } catch {
    return null;
  }
}

/** Who this email address is in the dashboard. A Cloudflare Access sign-in has no such link, so it is refused. */
async function dashboardPerson(env: Env, row: SlackEmployeeConnectionRow, email: string) {
  const accountId = isAccessConfigured(env) ? null : await nativeAccountIdForEmail(env, email);
  const workspaceId = teamWorkspaceFromOrgId(row.org_id);
  const member = workspaceId ? await getTeamWorkspaceMembership(env, workspaceId, email) : null;
  if (!accountId || (workspaceId && !member)) throw new Refusal(UNKNOWN_PERSON);
  return { accountId, workspaceId, member, userId: member?.userId ?? email };
}

/** The request, and how to decide it, after every check of the person. */
async function openRequest(env: Env, row: SlackEmployeeConnectionRow, pointer: ApprovalPointer, email: string) {
  const person = await dashboardPerson(env, row, email);
  const who: ApprovalDecider = { orgId: row.org_id, workspaceId: person.workspaceId, userId: person.userId, accountId: JSON.stringify(["better-auth", person.accountId]) };
  // The admins of a Slack workspace can change the emails there. So a Shiba owner or admin must have chosen that Slack workspace.
  const connectedBy = person.workspaceId ? await getTeamWorkspaceMembership(env, person.workspaceId, row.created_by) : null;
  const trusted = !person.workspaceId || (connectedBy !== null && connectedBy.role !== "member");
  const kinds = ({ action, args }: WaitingAction) => trusted ? allowableAppKinds(env, who, row.employee_id, action, args) : Promise.resolve([]);
  if (pointer.s === "workspace") {
    const { member, accountId, workspaceId } = person;
    if (!member || !workspaceId || member.role === "member") throw new Refusal(ADMIN_ONLY);
    if (!trusted) throw new Refusal("A workspace owner or admin must connect this Slack app before shared accounts can be approved here. Use the dashboard now.");
    const native = { ...member, accountId };
    const request = await readWorkspaceActionForDecision(env, native, pointer.id);
    if (request.employeeId !== row.employee_id) throw new Refusal(CLOSED);
    const waiting: WaitingAction = { source: "workspace", id: pointer.id, action: request.action, args: request.arguments };
    return { who, waiting, kinds: await kinds(waiting), pending: request.pending, decide: async (approved: boolean) => { await decideWorkspaceAction(env, native, pointer.id, approved); } };
  }
  // The same rule for a personal account: its owner chose this Slack workspace.
  if (row.tool_actor_id !== person.userId) throw new Refusal(NOT_YOURS);
  const ref = { employeeId: row.employee_id, approvalId: pointer.id };
  const record = await openEmployeeApproval(env, who, ref);
  if (record instanceof Response) throw new Refusal(record.status === 403 ? NOT_YOURS : CLOSED);
  const waiting: WaitingAction = { source: "person", id: pointer.id, ...appAction(record.action, record.payload) };
  return { who, waiting, kinds: record.action === "integrations.execute" ? await kinds(waiting) : [], pending: record.status === "pending", decide: async (approved: boolean) => {
    if (!(await decideEmployeeApproval(env, who, ref, { approved })).ok) throw new Refusal(CLOSED);
  } };
}

/** Changes the private message of the click, or adds one below the card. */
async function answerClick(click: Click, text: string, replace: boolean): Promise<void> {
  const response = await fetchNoRedirect(fetch, click.response_url, {
    method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({ ...(replace ? {} : { response_type: "ephemeral" }), replace_original: replace, text }),
  });
  if (!response.ok) throw new Error(`Slack refused an answer to a click (${response.status}).`);
}

async function runClick(env: Env, row: SlackEmployeeConnectionRow, click: Click, pointer: ApprovalPointer): Promise<void> {
  const action = click.actions[0]!.action_id;
  const review = action === REVIEW_ACTION_ID;
  const cardTs = review ? click.container.message_ts : pointer.c;
  if (!cardTs) return;
  try {
    const place = { connectionId: row.id, channelId: click.channel.id, threadTs: pointer.t, ts: cardTs, direct: pointer.d };
    const target = await slackReplyTarget(env, place);
    if (!target || target.problem !== undefined) throw new Refusal(target?.problem ?? UNAVAILABLE);
    const author = await target.adapter.person(target.teamId, click.user.id);
    if (!author.member) throw new Refusal("Only a full member of this Slack workspace can approve this.");
    if (!author.email) throw new Refusal(UNKNOWN_PERSON);
    const request = await openRequest(env, row, pointer, author.email);
    if (!request.pending) throw new Refusal(CLOSED);
    const { name } = target.agent.config;
    if (review) {
      const { text, blocks } = reviewMessage(request.waiting, { ...pointer, c: cardTs }, name, request.kinds);
      await target.adapter.postPrivate({ placeId: click.channel.id, ...(pointer.t ? { threadId: pointer.t } : {}), userId: click.user.id, text, blocks });
      return;
    }
    const approved = action !== DECLINE_ACTION_ID;
    const always = action === ALWAYS_ACTION_ID;
    if (always && request.kinds.length === 0) throw new Refusal("You cannot allow this kind for the future. Select Review again to approve only this request.");
    await request.decide(approved);
    const reason = approved ? "" : click.state?.values[REASON_ID]?.[REASON_ID].value?.trim().slice(0, 500) ?? "";
    let result = approved ? `Approved. ${name} goes on now.` : `Declined. The action does not run.${reason ? ` ${name} reads your reason.` : ""}`;
    if (always) {
      const allowed = request.kinds.map((kind) => IMPORTANT_ACTION_LABELS[kind]).join(", ");
      result = await allowAppKinds(env, request.who, row.employee_id, request.kinds).then(
        () => `Approved. ${name} goes on now, and no longer asks for: ${allowed}. You can change this in the dashboard.`,
        (error: unknown) => {
          log.error("Slack approval did not change the setting", redactSecrets(String(error)));
          return `Approved this request only. The setting for the future did not change. Use the dashboard for that.`;
        });
    }
    // The decision is saved. When the message is lost, the person can still write by hand.
    if (approved || reason) await queueForEmployee(env, row, {
      connectionId: row.id, eventId: `approval:${pointer.id}`, userId: click.user.id, text: approved ? "I approved the action that waits. Go on with it now."
        : `I declined the action that waits. Do not do it. My reason: ${reason}`,
      ts: cardTs, threadTs: pointer.t, channelId: click.channel.id, direct: pointer.d, addressed: true,
    }, true).catch((error: unknown) => {
      log.error("Slack approval not handed to the employee", redactSecrets(String(error)));
      result = approved ? `Approved, but ${name} did not get the news. Write "go on" to ${name} here.` : `Declined, but ${name} did not get your reason. Write it to ${name} here.`;
    });
    const card = decidedCard(request.waiting.action, approved, click.user.id);
    const shown = await Promise.allSettled([target.edit(cardTs, card.text, card.blocks), answerClick(click, result, true)]);
    for (const item of shown) if (item.status === "rejected") log.warn("Slack approval card not updated", { error: redactSecrets(String(item.reason)) });
  } catch (error) {
    const known = error instanceof Refusal ? error.message
      : error instanceof WorkspaceIntegrationError && error.code !== "workspace_account_requires_inspection" ? CLOSED : UNAVAILABLE;
    if (!(error instanceof Refusal)) log.error("Slack approval click failed", redactSecrets(String(error)));
    await answerClick(click, known, !review).catch((failure: unknown) => log.warn("Slack click not answered", { error: redactSecrets(String(failure)) }));
  }
}

/** POST /api/slack/employees/:id/interact. Slack wants its answer in three seconds, so the work goes on after it. */
export async function handleSlackEmployeeInteract(request: Request, env: Env, background?: Pick<ExecutionContext, "waitUntil">): Promise<Response | null> {
  const id = SLACK_EMPLOYEE_INTERACT_PATH.exec(new URL(request.url).pathname)?.[1];
  if (!id) return null;
  if (request.method !== "POST") return reply({ error: "Method not allowed." }, 405);
  if (!env.AGENT_AUDIT) return reply({ error: "Slack storage is unavailable." }, 503);
  const raw = await readSlackBody(request);
  if (raw === null) return reply({ error: "The Slack click is empty or too large." }, 413);
  const row = await getSlackConnection(env, id);
  if (!row || row.kind !== "app" || row.state !== "active") return reply({ error: "Not found." }, 404);
  const refused = await refuseUnsigned(env, row, raw, request.headers);
  if (refused) return refused;
  const parsed = parseClick(raw);
  if (!parsed || parsed.click.api_app_id !== row.app_id || parsed.click.team.id !== row.team_id) return ack();
  const work = runClick(env, row, parsed.click, parsed.pointer);
  if (background) background.waitUntil(work);
  else await work;
  return ack();
}
