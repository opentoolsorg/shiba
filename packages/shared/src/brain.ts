/**
 * Company brain wire contracts: entities, dated claims, tools and the extraction
 * queue message. Claims are data taken from workspace sources; they never carry
 * instructions, approvals or tool access.
 *
 * Trust: a claim an extraction job finds is `pending` until a person accepts it,
 * or until it is accepted automatically because an owner or admin trusts its source.
 * A claim a person states (dashboard or chat) is confirmed at once. A dismissed
 * claim's fingerprint keeps it from coming back, and extraction never changes a
 * confirmed claim.
 */
import { z } from "zod";
import { knowledgeScopeSchema } from "./knowledge.js";

export const brainEntityKindSchema = z.enum(["person", "project", "customer", "team", "other"]);
export type BrainEntityKind = z.infer<typeof brainEntityKindSchema>;

export const brainEntityStatusSchema = z.enum(["active", "merged", "archived"]);
export type BrainEntityStatus = z.infer<typeof brainEntityStatusSchema>;

export const brainClaimStatusSchema = z.enum([
  "pending",
  "current",
  "history",
  "conflict",
  "unresolved",
  "rejected",
]);
export type BrainClaimStatus = z.infer<typeof brainClaimStatusSchema>;

/**
 * Where a claim came from. `file`, `note` and `room` keep their source's access check;
 * `person` is a fact a person stated, visible to that person (personal) or the workspace.
 */
export const brainSourceKindSchema = z.enum(["file", "note", "room", "person"]);
/** Sources an extraction job reads. */
export const brainExtractSourceKindSchema = z.enum(["file", "note", "room"]);
export type BrainSourceKind = z.infer<typeof brainSourceKindSchema>;

/** Predicates whose subject has at most one current value; a newer statement replaces the older one. */
export const BRAIN_SINGLE_VALUE_PREDICATES = [
  "role",
  "team",
  "reports_to",
  "status",
  "deadline",
] as const;
/** Predicates that link two entities. */
export const BRAIN_LINK_PREDICATES = ["works_on", "owns", "reports_to", "customer_of"] as const;

export const brainPredicateSchema = z.enum([
  "role",
  "team",
  "works_on",
  "owns",
  "reports_to",
  "customer_of",
  "status",
  "deadline",
  "decision",
  "contact",
  "note",
]);
export type BrainPredicate = z.infer<typeof brainPredicateSchema>;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How long a current fact stays trusted after a person last checked it. After that it is
 * "due for a check": readers still see it, marked as possibly out of date, and the review
 * list asks someone to confirm it. Status and deadline move fastest (30 days). Role, team,
 * reporting line and who works on or owns what change a few times a year (90 days). Customer
 * links and contact details last longer (180 days). A decision or a note records what was
 * said at its date, so it does not go stale and has no age.
 */
export const BRAIN_CHECK_AGE_MS: Partial<Record<BrainPredicate, number>> = {
  status: 30 * DAY_MS,
  deadline: 30 * DAY_MS,
  role: 90 * DAY_MS,
  team: 90 * DAY_MS,
  reports_to: 90 * DAY_MS,
  works_on: 90 * DAY_MS,
  owns: 90 * DAY_MS,
  customer_of: 180 * DAY_MS,
  contact: 180 * DAY_MS,
};

/** A current fact whose last check is older than its predicate's age. */
export function brainClaimDueForCheck(
  claim: { predicate: BrainPredicate; status: BrainClaimStatus; checkedAt: number | null },
  now: number,
): boolean {
  const age = BRAIN_CHECK_AGE_MS[claim.predicate];
  return (
    claim.status === "current" &&
    age !== undefined &&
    claim.checkedAt !== null &&
    now - claim.checkedAt > age
  );
}

export const BRAIN_MAX_VALUE_CHARS = 400;
export const BRAIN_MAX_NAME_CHARS = 120;
/** Claims read from one model answer. A long source is read in parts, one answer each. */
export const BRAIN_MAX_CLAIMS_PER_ANSWER = 60;
/** Questions about a changed owner that the review list shows at once. */
export const BRAIN_HANDOVER_LIST_LIMIT = 20;
/** Facts due for a check that the review list shows at once. */
export const BRAIN_DUE_LIST_LIMIT = 20;

/**
 * One claim as the extraction model must return it. Anything else is dropped. A date or an alias
 * list in a wrong form is left out, and the fact stays.
 */
export const brainExtractedClaimSchema = z.object({
  subject: z.string().trim().min(1).max(BRAIN_MAX_NAME_CHARS),
  subjectKind: brainEntityKindSchema,
  predicate: brainPredicateSchema,
  value: z.string().trim().min(1).max(BRAIN_MAX_VALUE_CHARS),
  object: z.string().trim().min(1).max(BRAIN_MAX_NAME_CHARS).optional(),
  objectKind: brainEntityKindSchema.optional(),
  /** ISO date (YYYY-MM-DD) the source states, when it states one. */
  statedOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .catch(undefined),
  /** Emails or handles the source shows for the subject. */
  aliases: z.array(z.string().trim().min(1).max(BRAIN_MAX_NAME_CHARS)).max(5).optional().catch(undefined),
});
export type BrainExtractedClaim = z.infer<typeof brainExtractedClaimSchema>;

/** Payload bound as `INGEST_QUEUE` for brain extraction. `type` separates it from knowledge ingestion messages. */
export const brainExtractMessageSchema = z
  .object({
    type: z.literal("brain-extract"),
    workspaceId: z.string().min(1).max(200),
    sourceKind: brainExtractSourceKindSchema,
    sourceId: z.string().min(1).max(200),
    version: z.number().int().positive(),
    /** Rooms only: the ids of the messages the job reads. */
    messageIds: z.array(z.string().min(1).max(200)).min(1).max(200).optional(),
  })
  .strict();
export type BrainExtractMessage = z.infer<typeof brainExtractMessageSchema>;

export const brainClaimSchema = z.object({
  id: z.string(),
  entityId: z.string().nullable(),
  predicate: brainPredicateSchema,
  value: z.string(),
  objectEntityId: z.string().nullable(),
  objectName: z.string().nullable().optional(),
  status: brainClaimStatusSchema,
  sourceKind: brainSourceKindSchema,
  sourceId: z.string(),
  sourceName: z.string().nullable().optional(),
  sourceScope: knowledgeScopeSchema,
  statedAt: z.number().int(),
  invalidAt: z.number().int().nullable(),
  confirmedAt: z.number().int().nullable(),
  /** When a person last confirmed the fact is still true (accept, edit, state or "Still true"). */
  checkedAt: z.number().int().nullable(),
  /** A current fact whose last check is older than its predicate's age; it may be out of date. */
  dueForCheck: z.boolean(),
  /** Accepted automatically because an owner or admin trusts its source; a person can undo it. */
  autoAccepted: z.boolean().optional(),
  createdAt: z.number().int(),
});
export type BrainClaim = z.infer<typeof brainClaimSchema>;

export const brainEntitySchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  kind: brainEntityKindSchema,
  name: z.string(),
  status: brainEntityStatusSchema,
  mergedInto: z.string().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type BrainEntity = z.infer<typeof brainEntitySchema>;

export const brainEntityDetailSchema = z.object({
  entity: brainEntitySchema,
  aliases: z.array(z.object({ kind: z.string(), value: z.string() })),
  claims: z.array(brainClaimSchema),
  links: z.array(
    z.object({
      entityId: z.string(),
      name: z.string(),
      kind: brainEntityKindSchema,
      predicate: brainPredicateSchema,
      direction: z.enum(["out", "in"]),
    }),
  ),
});
export type BrainEntityDetail = z.infer<typeof brainEntityDetailSchema>;

export const brainOpenItemsSchema = z.object({
  pending: z.array(brainClaimSchema.extend({ subject: z.string() })),
  unresolved: z.array(
    brainClaimSchema.extend({
      subject: z.string(),
      candidates: z.array(z.object({ entityId: z.string(), name: z.string() })),
    }),
  ),
  conflicts: z.array(brainClaimSchema.extend({ entityName: z.string() })),
  /** Current facts due for a check, oldest check first, capped at BRAIN_DUE_LIST_LIMIT. */
  dueForCheck: z.array(brainClaimSchema.extend({ entityName: z.string() })),
  /**
   * One thing with an older owner and a newer one. Two people can own one thing, so the newer
   * fact never ends the older one by itself: a person says if the older owner still owns it.
   */
  handovers: z.array(
    z.object({
      objectName: z.string(),
      older: brainClaimSchema.extend({ entityName: z.string() }),
      newer: brainClaimSchema.extend({ entityName: z.string() }),
    }),
  ),
});
export type BrainOpenItems = z.infer<typeof brainOpenItemsSchema>;

/** A fact a person states directly. Saved as confirmed. */
export const brainStatedFactSchema = z
  .object({
    subject: z.string().trim().min(1).max(BRAIN_MAX_NAME_CHARS),
    subjectKind: brainEntityKindSchema,
    predicate: brainPredicateSchema,
    value: z.string().trim().min(1).max(BRAIN_MAX_VALUE_CHARS),
    object: z.string().trim().min(1).max(BRAIN_MAX_NAME_CHARS).optional(),
    objectKind: brainEntityKindSchema.optional(),
    scope: z.enum(["personal", "workspace"]).optional(),
  })
  .strict();
export type BrainStatedFact = z.infer<typeof brainStatedFactSchema>;

export const brainCorrectionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("accept_claim"), claimId: z.string().min(1) }).strict(),
  z.object({ action: z.literal("dismiss_claim"), claimId: z.string().min(1) }).strict(),
  z
    .object({
      action: z.literal("merge"),
      entityId: z.string().min(1),
      intoEntityId: z.string().min(1),
    })
    .strict(),
  z
    .object({
      action: z.literal("resolve_claim"),
      claimId: z.string().min(1),
      entityId: z.string().min(1),
    })
    .strict(),
  z
    .object({
      action: z.literal("edit_claim"),
      claimId: z.string().min(1),
      value: z.string().trim().min(1).max(BRAIN_MAX_VALUE_CHARS),
      /** The value the person saw. A fact that changed since then is not overwritten (409). */
      expectedValue: z.string().max(BRAIN_MAX_VALUE_CHARS).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("add_alias"),
      entityId: z.string().min(1),
      alias: z.string().trim().min(1).max(BRAIN_MAX_NAME_CHARS),
    })
    .strict(),
  z.object({ action: z.literal("state_fact"), fact: brainStatedFactSchema }).strict(),
  /** A person confirms a current fact is still true. Its value and status do not change. */
  z.object({ action: z.literal("verify_claim"), claimId: z.string().min(1) }).strict(),
  /** The older owner no longer owns the thing: the fact ends on the date of the newer one. */
  z
    .object({
      action: z.enum(["end_ownership", "keep_ownership"]),
      claimId: z.string().min(1),
      newerClaimId: z.string().min(1),
    })
    .strict(),
  /** A fact accepted automatically from a trusted source goes back to review. */
  z.object({ action: z.literal("undo_auto_accept"), claimId: z.string().min(1) }).strict(),
]);
export type BrainCorrection = z.infer<typeof brainCorrectionSchema>;

/**
 * `confirmed_by` of a fact accepted automatically from a trusted source: this prefix, then the
 * user who trusted the source. A person who later edits the fact replaces it with their own id.
 */
export const BRAIN_AUTO_ACCEPT_ACTOR_PREFIX = "auto:";

/**
 * Sources an owner or admin can trust, so their facts skip review. Only sources the whole
 * workspace (or a shared room) reads: a workspace file or note, or a synced shared room. A
 * personal file or note, a DM or a private channel is never trusted. Facts a person states are
 * already accepted, so `person` is not here. Folders are not trusted: a folder would also
 * trust files people add later that the admin never saw.
 */
export const brainTrustedSourceKindSchema = z.enum(["file", "note", "room"]);
export type BrainTrustedSourceKind = z.infer<typeof brainTrustedSourceKindSchema>;

export const brainTrustedSourceSchema = z.object({
  kind: brainTrustedSourceKindSchema,
  id: z.string(),
  /** Null when the reader cannot open the source any more. */
  name: z.string().nullable(),
  addedBy: z.string(),
  addedAt: z.number().int(),
});
export type BrainTrustedSource = z.infer<typeof brainTrustedSourceSchema>;

export const brainTrustedSourcesSchema = z.object({
  sources: z.array(brainTrustedSourceSchema),
  /** Sources the reader may trust now (owners and admins only; empty for members). */
  candidates: z.array(
    z.object({ kind: brainTrustedSourceKindSchema, id: z.string(), name: z.string() }),
  ),
  canEdit: z.boolean(),
});
export type BrainTrustedSources = z.infer<typeof brainTrustedSourcesSchema>;

/** Trust a source, or stop trusting it. Stopping never changes facts already accepted. */
export const brainTrustedSourceChangeSchema = z
  .object({
    kind: brainTrustedSourceKindSchema,
    id: z.string().min(1).max(200),
    trusted: z.boolean(),
  })
  .strict();
export type BrainTrustedSourceChange = z.infer<typeof brainTrustedSourceChangeSchema>;

export const brainLookupToolArgsSchema = z
  .object({
    name: z.string().trim().min(1).max(BRAIN_MAX_NAME_CHARS),
    includeHistory: z.boolean().optional(),
  })
  .strict();
export type BrainLookupToolArgs = z.infer<typeof brainLookupToolArgsSchema>;

export const brainSearchToolArgsSchema = z
  .object({
    query: z.string().trim().min(1).max(2000),
    kind: brainEntityKindSchema.optional(),
    limit: z.number().int().min(1).max(20).optional(),
  })
  .strict();
export type BrainSearchToolArgs = z.infer<typeof brainSearchToolArgsSchema>;

export const brainRelatedToolArgsSchema = z
  .object({
    entityId: z.string().trim().min(1).max(200),
    predicate: brainPredicateSchema.optional(),
    depth: z.union([z.literal(1), z.literal(2)]).optional(),
  })
  .strict();
export type BrainRelatedToolArgs = z.infer<typeof brainRelatedToolArgsSchema>;

export const brainSameEntityToolArgsSchema = z
  .object({
    a: z.string().trim().min(1).max(BRAIN_MAX_NAME_CHARS),
    b: z.string().trim().min(1).max(BRAIN_MAX_NAME_CHARS),
  })
  .strict();
export type BrainSameEntityToolArgs = z.infer<typeof brainSameEntityToolArgsSchema>;

/** Chat tool: save a fact the person in this chat stated. */
export const brainRememberToolArgsSchema = brainStatedFactSchema;
export type BrainRememberToolArgs = BrainStatedFact;

export const BRAIN_LOOKUP_TOOL_NAME = "brain_lookup" as const;
export const BRAIN_SEARCH_TOOL_NAME = "brain_search" as const;
export const BRAIN_RELATED_TOOL_NAME = "brain_related" as const;
export const BRAIN_SAME_ENTITY_TOOL_NAME = "brain_same_entity" as const;
export const BRAIN_REMEMBER_TOOL_NAME = "brain_remember" as const;
/** Every brain tool a chat employee can get (each only when the flag is on and it is registered). */
export const BRAIN_CHAT_TOOL_NAMES = [
  BRAIN_LOOKUP_TOOL_NAME,
  BRAIN_SEARCH_TOOL_NAME,
  BRAIN_RELATED_TOOL_NAME,
  BRAIN_SAME_ENTITY_TOOL_NAME,
  BRAIN_REMEMBER_TOOL_NAME,
] as const;
