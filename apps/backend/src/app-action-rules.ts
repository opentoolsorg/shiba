/**
 * What the name and the input of a connected-app action say about it.
 *
 * Composio does not tell Shiba if an action reads, writes or moves money. These
 * rules read the action name; unknown writes and free-form commands wait by default.
 * They may add an approval. They never remove one that the employee's level asks for.
 */
import { importantActionReasonSchema, type ImportantActionReason } from "@shiba/shared";

const READ_VERBS = /^(GET|LIST|SEARCH|FETCH|FIND|COUNT|RETRIEVE)(_|$)/;
const WRITE_WORDS = /(^|_)(AND|OR|ADD|CREATE|UPDATE|UPSERT|SET|REPLACE|SEND|DELETE|REMOVE)(_|$)/;

const word = (words: string) => new RegExp(`(^|_)(${words})(_|$)`);
/** The most serious kind comes first, because a card shows only one. */
const IMPORTANT_WORDS: ReadonlyArray<readonly [ImportantActionReason, RegExp]> = [
  ["money", word("REFUNDS?|PAYOUTS?|PAY|PURCHASES?|PAYMENTS?|PAYMENTINTENTS?|CHARGES?|CAPTURES?|TRANSFERS?|TRANSACTIONS?|CREDITS?|DISPUTES?|GIFT|DISCOUNTS?|COUPONS?|PRICES?|BUDGETS?|CAMPAIGNS?")],
  ["delete", word("DELETES?|DELETION|DESTROY|ERASE|PURGE|WIPE|TRUNCATE|DROP|REDACT|REDACTION|TRASH|CANCELS?|VOIDS?|MERGE|DISCONNECT|REVOKE|UNINSTALL")],
  ["bulk", word("BULK|BATCH|MANY|MASS|BROADCAST")],
  ["access", word("PERMISSIONS?|ROLES?|ACCESS|INVITES?|INVITATIONS?|PASSWORDS?|COLLABORATORS?|MEMBERSHIPS?|WEBHOOKS?|FILTERS?|SEND_AS")],
  ["free_form", word("MUTATION|WRITE_OPERATIONS")],
  ["message", word("SENDS?|REPLY|REPLIES|FORWARD|MESSAGES?|OUTBOUND|NOTIFY|CREATE_TICKET|CREATE_CONVERSATION|CREATE_ZENDESK_TICKET")],
];
/** These actions run text that the AI wrote, so a refund can hide in the text. */
const FREE_FORM_NAME = word("GRAPH_QL|GRAPHQL|SQL|QUERY|EXECUTE|SCRIPT|PROXY|REQUEST");
/** Explicit known ordinary write; everything unclassified waits by default. */
const SAFE_ORDINARY_WRITES = new Set(["GITHUB_CREATE_ISSUE"]);
/** A ticket update can carry a reply to the customer. */
const TICKET_NAME = word("TICKETS?|CONVERSATIONS?");
/** An inferred reply is not a license to update every ticket attribute. Only
 * a known reply envelope and routing/visibility fields can run as a message;
 * anything else (including status, assignment or author changes) also holds
 * as an unclassified write. The provider may support many more update fields. */
const REPLY_CONTAINER = /^(comment|message|reply)$/i;
const REPLY_TEXT = /^(body|body_text|body_html|html_body|plain_body|comment_text|message_text|reply_text)$/i;
const TICKET_CONTAINER = /^(ticket|conversation)$/i;
const TICKET_ROUTE = /^(id|ticket_id|ticketId|conversation_id|conversationId|updated_stamp)$/i;
function ticketReplyPayload(value: unknown, inReply = false): { reply: boolean; extra: boolean } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { reply: false, extra: true };
  let reply = false, extra = false;
  for (const [key, child] of Object.entries(value)) {
    if (REPLY_TEXT.test(key) || REPLY_CONTAINER.test(key) && typeof child === "string") {
      if (typeof child === "string") reply = true;
      else extra = true;
    } else if (REPLY_CONTAINER.test(key) || !inReply && TICKET_CONTAINER.test(key)) {
      const nested = ticketReplyPayload(child, inReply || REPLY_CONTAINER.test(key));
      reply ||= nested.reply;
      extra ||= nested.extra;
    } else if (key === "public" || key === "safe_update" && !inReply) {
      extra ||= typeof child !== "boolean";
    } else if (!inReply && TICKET_ROUTE.test(key)) {
      extra ||= typeof child !== "string" && typeof child !== "number";
    } else if (inReply && key === "uploads") {
      extra ||= !Array.isArray(child) || child.some((item) => typeof item !== "string");
    } else extra = true;
  }
  return { reply, extra };
}
/** Lookup-like operations lack a reliable read-only contract and are held by default. */
const LOOKUP_VERBS = /^(QUERY|CALCULATE|SHOW|RETRIEVES|SEARCHES)(_|$)/;

function actionName(toolkitSlug: string, toolSlug: string): string {
  const plain = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  const prefix = `${plain(toolkitSlug)}_`, name = plain(toolSlug);
  return name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

/** The name says that this action only reads, so it may repeat in one turn. A name that is not clear counts as a write. */
export function isRepeatableAppRead(toolkitSlug: string, toolSlug: string): boolean {
  const name = actionName(toolkitSlug, toolSlug);
  return READ_VERBS.test(name) && !WRITE_WORDS.test(name) && !FREE_FORM_NAME.test(name);
}

/** Every kind that this action belongs to. The kind that matters most comes first. */
export function importantActionKinds(toolkitSlug: string, toolSlug: string, args: unknown): ImportantActionReason[] {
  const name = actionName(toolkitSlug, toolSlug);
  const kinds = new Set<ImportantActionReason>();
  if (isRepeatableAppRead(toolkitSlug, toolSlug)) return [];
  if (LOOKUP_VERBS.test(name) && !WRITE_WORDS.test(name)) return ["free_form"];
  for (const [kind, words] of IMPORTANT_WORDS) if (words.test(name)) kinds.add(kind);
  if (TICKET_NAME.test(name) && !kinds.has("message")) {
    const payload = ticketReplyPayload(args);
    if (payload.reply) {
      if (payload.extra) kinds.add("free_form");
      kinds.add("message");
    }
  }
  if (FREE_FORM_NAME.test(name) || (!kinds.size && !SAFE_ORDINARY_WRITES.has(`${toolkitSlug.toUpperCase()}_${name}`))) kinds.add("free_form");
  return [...kinds];
}

export type AppActionRules = Record<ImportantActionReason, "ask" | "auto">;
/** What waits on Auto until a person changes it. Messages run, so an employee can answer customers without a wait. */
export const DEFAULT_APP_ACTION_RULES: AppActionRules = { money: "ask", delete: "ask", bulk: "ask", access: "ask", free_form: "ask", message: "auto" };
const RULE_PREFIX = "mcp:shiba:integrations.execute:";

/** A rule is one more row in the employee's levels, so it has the same write and conflict checks. */
export function appRuleCapabilityId(kind: ImportantActionReason): string {
  return `${RULE_PREFIX}${kind}`;
}
export function appRuleKind(capabilityId: string): ImportantActionReason | null {
  const kind = capabilityId.startsWith(RULE_PREFIX) ? importantActionReasonSchema.safeParse(capabilityId.slice(RULE_PREFIX.length)) : null;
  return kind?.success ? kind.data : null;
}
/** A stored value that Shiba cannot read counts as Ask. */
export function resolveAppActionRules(stored: ReadonlyArray<{ capabilityId: string; level: string }>): AppActionRules {
  const rules = { ...DEFAULT_APP_ACTION_RULES };
  for (const { capabilityId, level } of stored) {
    const kind = appRuleKind(capabilityId);
    if (kind) rules[kind] = level === "auto" ? "auto" : "ask";
  }
  return rules;
}
/** The rules as level rows, so a colleague that does delegated work gets them together with the other levels. */
export function appRuleLevels(rules: AppActionRules): Record<string, "ask" | "auto"> {
  return Object.fromEntries(importantActionReasonSchema.options.map((kind) => [appRuleCapabilityId(kind), rules[kind]]));
}
/** The kind that makes this action wait. One kind on Ask is enough, also when the action has other kinds. */
export function heldActionKind(rules: AppActionRules, toolkitSlug: string, toolSlug: string, args: unknown): ImportantActionReason | null {
  return importantActionKinds(toolkitSlug, toolSlug, args).find((kind) => rules[kind] === "ask") ?? null;
}

/** Catalog entries have no payload yet. Compare both possible reply-field cases
 * so a ticket action with argument-dependent rules cannot claim it always runs or always waits. */
export function appActionCatalogEffect(rules: AppActionRules, toolkitSlug: string, toolSlug: string): "runs_now" | "approval_required" | "depends_on_arguments" {
  const plain = Boolean(heldActionKind(rules, toolkitSlug, toolSlug, null));
  const withReply = Boolean(heldActionKind(rules, toolkitSlug, toolSlug, { comment: "" }));
  return plain !== withReply ? "depends_on_arguments" : plain ? "approval_required" : "runs_now";
}
