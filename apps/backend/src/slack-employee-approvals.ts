/**
 * What an approval looks like in Slack.
 *
 * Everyone in the thread sees the card, so it names the action and the reason
 * and never the details. The details go only to a person who may decide.
 */
import { IMPORTANT_ACTION_LABELS, importantActionCopy, type ImportantActionReason } from "@shiba/shared";
import { z } from "zod";
import { importantActionKinds } from "./app-action-rules.js";
import { teamWorkspaceFromOrgId } from "./billing-subject.js";
import { waitingTurnApprovals } from "./employee-tool-store.js";
import type { Env } from "./env.js";
import { redactSecrets } from "./security.js";
import type { SlackEmployeeConnectionRow } from "./slack-employee-store.js";
import { waitingSharedAppCalls } from "./workspace-shared-app-tools.js";

export const REVIEW_ACTION_ID = "employee_action_review";
export const APPROVE_ACTION_ID = "employee_action_approve";
export const DECLINE_ACTION_ID = "employee_action_decline";
/** Approves this request and lets its kinds run from now on. */
export const ALWAYS_ACTION_ID = "employee_action_always";
export const REASON_ID = "employee_action_reason";

const slackTs = z.string().regex(/^\d{1,12}\.\d{1,12}$/);

/**
 * What a button points at. It is only an address and gives no right: each click
 * finds the request again and checks the person again.
 */
export const approvalPointerSchema = z.object({
  /** Whose app account the action uses: a person's own, or the workspace's shared one. */
  s: z.enum(["person", "workspace"]),
  id: z.string().regex(/^(?:eap-[a-f0-9]{32}|wca_[a-f0-9]{32})$/),
  /** The first message of the thread. A direct message can have none. */
  t: slackTs.nullable(),
  d: z.boolean(),
  /** The card in the thread. Only the private buttons need it. */
  c: slackTs.optional(),
}).strict();
export type ApprovalPointer = z.infer<typeof approvalPointerSchema>;

export interface WaitingAction { source: ApprovalPointer["s"]; id: string; action: string; args: Record<string, unknown> }

/** An app action as its name and its input. Other tools keep their own name. */
export function appAction(action: string, payload: Record<string, unknown>): Pick<WaitingAction, "action" | "args"> {
  return action === "integrations.execute" && typeof payload.toolSlug === "string" && typeof payload.arguments === "object" && payload.arguments !== null
    ? { action: payload.toolSlug, args: payload.arguments as Record<string, unknown> }
    : { action, args: payload };
}

export async function waitingActions(env: Env, row: SlackEmployeeConnectionRow, turn: { id: string; startedAt: number }): Promise<WaitingAction[]> {
  const workspaceId = teamWorkspaceFromOrgId(row.org_id);
  const [own, shared] = await Promise.all([
    waitingTurnApprovals(env, { orgId: row.org_id, employeeId: row.employee_id, executionId: turn.id, since: turn.startedAt }),
    workspaceId ? waitingSharedAppCalls(env, workspaceId, turn.id) : [],
  ]);
  return [
    ...own.map(({ approvalId, action, payload }): WaitingAction => ({ source: "person", id: approvalId, ...appAction(action, payload) })),
    ...shared.map((call): WaitingAction => ({ source: "workspace", ...call })),
  ];
}

/** `shopify.create_refund` as "shopify: create refund". */
function actionTitle(action: string): string {
  const dot = action.indexOf(".");
  const words = (text: string) => text.replace(/[_-]+/g, " ").trim();
  return (dot > 0 ? `${words(action.slice(0, dot))}: ${words(action.slice(dot + 1))}` : words(action)).slice(0, 200);
}

/** Plain text only, so that no name or value can add a link, a mention or a format. */
const plain = (text: string) => ({ type: "section", text: { type: "plain_text", text, emoji: false } });
const button = (label: string, actionId: string, pointer: ApprovalPointer, style?: "primary" | "danger") =>
  ({ type: "button", text: { type: "plain_text", text: label }, action_id: actionId, value: JSON.stringify(pointer), ...(style ? { style } : {}) });

function cardText({ action, args }: Pick<WaitingAction, "action" | "args">): string {
  const reason = importantActionKinds(action.split(".", 1)[0] ?? "", action, args)[0];
  return `Approval needed: ${actionTitle(action)}\n${reason ? importantActionCopy(reason) : "A person must approve it."}`;
}

export function approvalCard(waiting: WaitingAction, thread: Pick<ApprovalPointer, "t" | "d">) {
  const text = cardText(waiting);
  return { text, blocks: [plain(text), {
    type: "actions", elements: [button("Review", REVIEW_ACTION_ID, { s: waiting.source, id: waiting.id, ...thread }, "primary")],
  }] };
}

/** The card after the decision. It has no buttons any more. */
export function decidedCard(action: string, approved: boolean, slackUserId: string) {
  const word = approved ? "Approved" : "Declined";
  return { text: `${word}: ${actionTitle(action)}`, blocks: [
    plain(`${word}: ${actionTitle(action)}`),
    { type: "context", elements: [{ type: "mrkdwn", text: `By <@${slackUserId}>` }] },
  ] };
}

/** Slack allows 3,000 characters in one block. */
const MAX_DETAIL = 2800;

/** The exact input. Marks that can change the order of the shown text are written as codes. */
function exactInput(args: Record<string, unknown>): string {
  return redactSecrets(JSON.stringify(args, null, 2))
    .replace(/[\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, (mark) => `\\u${mark.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/** What the deciding person sees. Nobody can approve here what does not fit here. `kinds` are the ones that this person may let run from now on. */
export function reviewMessage(waiting: WaitingAction, pointer: ApprovalPointer, employeeName: string, kinds: ImportantActionReason[]) {
  const text = cardText(waiting);
  const detail = exactInput(waiting.args);
  const account = waiting.source === "workspace" ? "It uses the shared account of the workspace." : "It uses your connected account.";
  if (detail.length > MAX_DETAIL) return { text, blocks: [plain(`${text}\n${account}`), plain("The details are too long to show here. Review this request in the dashboard.")] };
  const words = (value: string) => ({ type: "plain_text", text: value });
  const always = kinds.length ? [{ ...button("Always allow", ALWAYS_ACTION_ID, pointer), confirm: {
    title: words("Always allow this kind?"), confirm: words("Always allow"), deny: words("Go back"), style: "danger",
    text: words(`${employeeName.slice(0, 80)} does this action now. From now on it does actions of this kind without asking: ${kinds.map((kind) => IMPORTANT_ACTION_LABELS[kind]).join(", ")}.`),
  } }] : [];
  return { text, blocks: [plain(`${text}\n${account}`), plain(detail),
    { type: "input", block_id: REASON_ID, optional: true, label: words("Reason, if you decline"), hint: words(`${employeeName.slice(0, 80)} reads it and can answer in the thread.`),
      element: { type: "plain_text_input", action_id: REASON_ID, max_length: 500 } },
    { type: "actions", elements: [button("Approve", APPROVE_ACTION_ID, pointer, "primary"), button("Decline", DECLINE_ACTION_ID, pointer, "danger"), ...always] },
  ] };
}
