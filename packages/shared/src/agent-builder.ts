/**
 * Agent builder wire contracts: repeated work found in a workspace, the agent
 * proposals drafted from it, replay cases that test a draft on past work, and
 * owner edits kept as learning examples.
 *
 * A proposal is a request, never authority. The backend maps it to a custom
 * agent and a paused routine through its own validation, and every run still
 * waits for a human approval.
 */
import { z } from "zod";
import { expectedDeliverablesSchema } from "./deliverables.js";

export const WORK_PATTERN_CADENCES = ["daily", "weekly", "monthly", "irregular"] as const;
export type WorkPatternCadence = (typeof WORK_PATTERN_CADENCES)[number];

export const WORK_EVENT_SOURCE_KINDS = ["run", "learning_turn", "brain_claim"] as const;
export type WorkEventSourceKind = (typeof WORK_EVENT_SOURCE_KINDS)[number];

export const WORK_PATTERN_STATUSES = ["open", "proposed", "dismissed"] as const;
export type WorkPatternStatus = (typeof WORK_PATTERN_STATUSES)[number];

export const AGENT_PROPOSAL_STATUSES = ["proposed", "testing", "tested", "approved", "dismissed"] as const;
export type AgentProposalStatus = (typeof AGENT_PROPOSAL_STATUSES)[number];

export const REPLAY_CASE_STATUSES = ["pending", "queued", "done", "skipped"] as const;
export type ReplayCaseStatus = (typeof REPLAY_CASE_STATUSES)[number];

export const REPLAY_RATINGS = ["as_good", "better", "worse"] as const;
export type ReplayRating = (typeof REPLAY_RATINGS)[number];

export const EDIT_SOURCES = ["email_draft", "deliverable", "slack_post", "replay_case", "manual"] as const;
export type EditSource = (typeof EDIT_SOURCES)[number];

/** Limits both sides agree on. */
export const AGENT_BUILDER_LIMITS = {
  scanWindowDays: 28,
  minEventsPerPattern: 3,
  minWeeksPerPattern: 2,
  maxPatternsPerScan: 10,
  maxProposalsPerScan: 3,
  replayCases: 5,
  replayWindowDays: 14,
  excerptChars: 240,
  editTextChars: 8_000,
  rescanAfterMs: 7 * 24 * 60 * 60_000,
  dismissForMs: 30 * 24 * 60 * 60_000,
} as const;

const text = (max: number) => z.string().trim().min(1).max(max);
const id = z.string().regex(/^[A-Za-z0-9_:.-]{1,128}$/);

export const workEvidenceSchema = z.object({
  sourceKind: z.enum(WORK_EVENT_SOURCE_KINDS),
  sourceId: id,
  at: z.number().int().nonnegative(),
  excerpt: z.string().max(AGENT_BUILDER_LIMITS.excerptChars),
}).strict();
export type WorkEvidence = z.infer<typeof workEvidenceSchema>;

export const workPatternSchema = z.object({
  id,
  workspaceId: id,
  title: text(160),
  cadence: z.enum(WORK_PATTERN_CADENCES),
  eventCount: z.number().int().nonnegative(),
  weeks: z.number().int().nonnegative(),
  actorCount: z.number().int().nonnegative(),
  perWeek: z.number().nonnegative(),
  minutesEach: z.number().nonnegative(),
  hoursPerWeek: z.number().nonnegative(),
  /** Plain words that say how the hours were estimated. Always shown. */
  basis: text(240),
  evidence: z.array(workEvidenceSchema).max(20),
  status: z.enum(WORK_PATTERN_STATUSES),
  dismissedUntil: z.number().int().optional(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
}).strict();
export type WorkPattern = z.infer<typeof workPatternSchema>;

/** Schedule only: artifact-workspace routines accept schedule triggers only. */
export const proposalTriggerSchema = z.object({
  kind: z.literal("schedule"),
  cron: z.string().regex(/^\S+ \S+ \S+ \S+ \S+$/),
  timezone: z.string().min(1).max(64),
}).strict();
export type ProposalTrigger = z.infer<typeof proposalTriggerSchema>;

export const proposalToolRequestSchema = z.object({
  capabilityId: z.string().regex(/^mcp:shiba:[a-z][a-z0-9._-]{0,88}$/),
  why: text(240),
}).strict();
export type ProposalToolRequest = z.infer<typeof proposalToolRequestSchema>;

export const proposalEstimateSchema = z.object({
  perWeek: z.number().nonnegative(),
  minutesEach: z.number().nonnegative(),
  hoursPerWeek: z.number().nonnegative(),
  basis: text(240),
}).strict();

export const agentProposalSchema = z.object({
  id,
  workspaceId: id,
  patternId: id,
  job: z.object({
    title: text(120),
    result: text(240),
    doneWhen: text(240),
  }).strict(),
  context: z.object({
    /** Searches the agent runs before it starts. Never claim text. */
    brainQueries: z.array(text(160)).max(5),
    libraryFileIds: z.array(id).max(8),
  }).strict(),
  /** Tools the owner may grant after hire. Never granted by the proposal. */
  requestedTools: z.array(proposalToolRequestSchema).max(8),
  trigger: proposalTriggerSchema,
  deliverables: expectedDeliverablesSchema,
  estimate: proposalEstimateSchema,
  baseTemplateId: z.string().regex(/^[a-z0-9-]+$/).optional(),
  status: z.enum(AGENT_PROPOSAL_STATUSES),
  customAgentId: id.optional(),
  automationId: id.optional(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
}).strict();
export type AgentProposal = z.infer<typeof agentProposalSchema>;

export const replayJudgeSchema = z.object({
  score: z.number().int().min(0).max(100),
  covered: z.array(z.string().max(200)).max(10),
  missing: z.array(z.string().max(200)).max(10),
  wrong: z.array(z.string().max(200)).max(10),
  notes: z.string().max(500),
  method: z.enum(["model", "overlap"]),
}).strict();
export type ReplayJudge = z.infer<typeof replayJudgeSchema>;

export const replayCaseSchema = z.object({
  id,
  proposalId: id,
  sourceKind: z.enum(WORK_EVENT_SOURCE_KINDS),
  sourceId: id,
  asOf: z.number().int(),
  input: z.string().max(4_000),
  teamResult: z.string().max(AGENT_BUILDER_LIMITS.editTextChars).nullable(),
  agentOutput: z.string().max(AGENT_BUILDER_LIMITS.editTextChars).nullable(),
  approvalId: z.string().max(128).nullable(),
  judge: replayJudgeSchema.nullable(),
  rating: z.enum(REPLAY_RATINGS).nullable(),
  status: z.enum(REPLAY_CASE_STATUSES),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
}).strict();
export type ReplayCase = z.infer<typeof replayCaseSchema>;

export const replayRatingInputSchema = z.object({
  rating: z.enum(REPLAY_RATINGS),
}).strict();

export const replayOutputInputSchema = z.object({
  agentOutput: z.string().trim().min(1).max(AGENT_BUILDER_LIMITS.editTextChars),
}).strict();

export const editExampleInputSchema = z.object({
  employeeId: id,
  source: z.enum(EDIT_SOURCES),
  runId: id.optional(),
  before: z.string().min(1).max(AGENT_BUILDER_LIMITS.editTextChars),
  after: z.string().min(1).max(AGENT_BUILDER_LIMITS.editTextChars),
}).strict();
export type EditExampleInput = z.infer<typeof editExampleInputSchema>;

export interface EditExample extends EditExampleInput {
  id: string;
  workspaceId: string;
  ownerId: string;
  /** Share of the original text that changed, 0 to 1. */
  changedShare: number;
  summary: string;
  createdAt: number;
}

/** Proposal fields the owner may change before a test. */
export const proposalPatchSchema = z.object({
  job: z.object({ title: text(120), result: text(240), doneWhen: text(240) }).strict().optional(),
  trigger: proposalTriggerSchema.optional(),
  deliverables: expectedDeliverablesSchema.optional(),
}).strict();
export type ProposalPatch = z.infer<typeof proposalPatchSchema>;
