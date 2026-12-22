import { z } from "zod";

/**
 * Ready-made jobs a person starts from the dashboard's Jobs page. A job reads what the
 * person supplies and returns a draft. It never sends, posts or changes anything.
 */
export const AGENT_JOB_KINDS = ["call_followup", "data_question", "content_draft", "ad_report"] as const;
export type AgentJobKind = (typeof AGENT_JOB_KINDS)[number];

export const AGENT_JOB_TITLE_MAX_CHARS = 200;
export const CALL_TRANSCRIPT_MAX_BYTES = 128 * 1024;

export const callFollowupInputSchema = z.object({
  title: z.string().trim().min(1).max(AGENT_JOB_TITLE_MAX_CHARS),
  transcript: z.string().min(1),
}).strict();
export type CallFollowupInput = z.infer<typeof callFollowupInputSchema>;

/** `quote` is an exact line from the transcript, or null when the server could not find one. */
const quote = z.string().nullable();
export const callFollowupResultSchema = z.object({
  kind: z.literal("call_followup"),
  recap: z.string(),
  decisions: z.array(z.object({ text: z.string(), quote })),
  promises: z.array(z.object({
    text: z.string(),
    owner: z.string().nullable(),
    due: z.string().nullable(),
    quote,
  })),
  openQuestions: z.array(z.string()),
  email: z.object({ subject: z.string(), body: z.string() }),
});
export type CallFollowupResult = z.infer<typeof callFollowupResultSchema>;

export const dataQuestionInputSchema = z.object({
  fileId: z.string().min(1).max(100),
  question: z.string().trim().min(1).max(500),
}).strict();
export type DataQuestionInput = z.infer<typeof dataQuestionInputSchema>;

const cells = z.array(z.array(z.union([z.string(), z.number(), z.null()])));
export const dataQuestionResultSchema = z.object({
  kind: z.literal("data_question"),
  file: z.object({ id: z.string(), name: z.string(), rowCount: z.number(), uploadedAt: z.number() }),
  /** Why the file cannot answer. The fields below are empty then. */
  cannotTell: z.string().nullable(),
  /** The result in words, or null when a number in the words was not in the result. */
  answer: z.string().nullable(),
  /** How the question was understood. */
  reading: z.string().nullable(),
  filter: z.string(),
  query: z.string(),
  columns: z.array(z.string()),
  rows: cells,
  moreRows: z.boolean(),
  /** The rows of the file behind the answer, with a short sample. */
  usedRowCount: z.number(),
  usedColumns: z.array(z.string()),
  usedRows: cells,
  /** What the file has that can change the answer. */
  notes: z.array(z.string()),
});
export type DataQuestionResult = z.infer<typeof dataQuestionResultSchema>;

export const CONTENT_FORMATS = ["social_post", "article", "newsletter"] as const;
export type ContentFormat = (typeof CONTENT_FORMATS)[number];
export const CONTENT_BRIEF_MAX_CHARS = 8_000;
export const CONTENT_EXAMPLES_MAX_CHARS = 20_000;
export const contentDraftInputSchema = z.object({
  format: z.enum(CONTENT_FORMATS),
  brief: z.string().trim().min(1).max(CONTENT_BRIEF_MAX_CHARS),
  /** Earlier pieces that show how the company writes. They are not a source of facts. */
  examples: z.string().trim().max(CONTENT_EXAMPLES_MAX_CHARS),
}).strict();
export type ContentDraftInput = z.infer<typeof contentDraftInputSchema>;

export const contentDraftResultSchema = z.object({
  kind: z.literal("content_draft"),
  format: z.enum(CONTENT_FORMATS),
  title: z.string(),
  body: z.string(),
  /** Lines with a number, a link or a quote that is not in the brief. */
  toCheck: z.array(z.string()),
});
export type ContentDraftResult = z.infer<typeof contentDraftResultSchema>;

export const AD_REPORT_DAYS = [7, 14, 30] as const;
export const adReportInputSchema = z.object({
  fileId: z.string().min(1).max(100),
  days: z.union([z.literal(7), z.literal(14), z.literal(30)]),
}).strict();
export type AdReportInput = z.infer<typeof adReportInputSchema>;

/** A metric is null when the export has no column for it. */
const adMetricsSchema = z.object({
  spend: z.number(),
  impressions: z.number().nullable(),
  clicks: z.number().nullable(),
  results: z.number().nullable(),
  revenue: z.number().nullable(),
});
export type AdMetrics = z.infer<typeof adMetricsSchema>;
const adChangeSchema = z.object({ now: adMetricsSchema, before: adMetricsSchema.nullable() });
const dayRange = z.object({ from: z.string(), to: z.string() });
export const adReportResultSchema = z.object({
  kind: z.literal("ad_report"),
  file: z.object({ id: z.string(), name: z.string(), rowCount: z.number(), uploadedAt: z.number() }),
  currency: z.string().nullable(),
  period: dayRange,
  /** The same number of days before the period, or null when the file does not go back that far. */
  previous: dayRange.nullable(),
  total: adChangeSchema,
  campaigns: z.array(adChangeSchema.extend({ name: z.string() })),
  /** Null when a number in the words was not in the report. */
  summary: z.string().nullable(),
  notes: z.array(z.string()),
});
export type AdReportResult = z.infer<typeof adReportResultSchema>;

export const agentJobResultSchema = z.discriminatedUnion("kind", [
  callFollowupResultSchema,
  dataQuestionResultSchema,
  contentDraftResultSchema,
  adReportResultSchema,
]);
export type AgentJobResult = z.infer<typeof agentJobResultSchema>;

export interface AgentJob {
  id: string;
  kind: AgentJobKind;
  title: string;
  status: "running" | "ready" | "failed";
  /** Plain words for the person, set only when the job failed. */
  error: string | null;
  createdAt: number;
  updatedAt: number;
  result: AgentJobResult | null;
}
export type AgentJobSummary = Omit<AgentJob, "result">;
