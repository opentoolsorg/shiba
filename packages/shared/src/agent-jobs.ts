import { z } from "zod";

/**
 * Ready-made jobs a person starts from the dashboard's Jobs page. A job reads what the
 * person supplies and returns a draft. It never sends, posts or changes anything.
 */
export const AGENT_JOB_KINDS = ["call_followup", "data_question", "content_draft", "ad_report", "seo_refresh", "seo_brief", "meeting_prep"] as const;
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

const fileSchema = z.object({ id: z.string(), name: z.string(), rowCount: z.number(), uploadedAt: z.number() });
const cells = z.array(z.array(z.union([z.string(), z.number(), z.null()])));
export const dataQuestionResultSchema = z.object({
  kind: z.literal("data_question"),
  file: fileSchema,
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
  file: fileSchema,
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

export const seoRefreshInputSchema = z.object({ fileId: z.string().min(1).max(100) }).strict();
export type SeoRefreshInput = z.infer<typeof seoRefreshInputSchema>;

/** `position` is the average place in the results, so a higher number is a lower place. */
const searchNumbersSchema = z.object({ clicks: z.number(), impressions: z.number().nullable(), position: z.number().nullable() });
export type SearchNumbers = z.infer<typeof searchNumbersSchema>;
export const seoRefreshResultSchema = z.object({
  kind: z.literal("seo_refresh"),
  file: fileSchema,
  /** The names of the two periods, when the export has two. The pages are then the ones that lost clicks. */
  periods: z.object({ now: z.string(), before: z.string() }).nullable(),
  pages: z.array(z.object({ url: z.string(), now: searchNumbersSchema, before: searchNumbersSchema.nullable() })),
  notes: z.array(z.string()),
});
export type SeoRefreshResult = z.infer<typeof seoRefreshResultSchema>;

export const SEO_PHRASE_MAX_CHARS = 120;
export const seoBriefInputSchema = z.object({
  /** Empty for a page that does not exist yet. */
  url: z.string().trim().max(2_000),
  phrase: z.string().trim().min(1).max(SEO_PHRASE_MAX_CHARS),
}).strict();
export type SeoBriefInput = z.infer<typeof seoBriefInputSchema>;

const webPage = z.object({ title: z.string(), url: z.string() });
export const seoBriefResultSchema = z.object({
  kind: z.literal("seo_brief"),
  phrase: z.string(),
  /** What Shiba read on the page, or null for a new page. */
  page: z.object({
    url: z.string(),
    title: z.string().nullable(),
    description: z.string().nullable(),
    words: z.number(),
    checks: z.array(z.object({ name: z.string(), state: z.enum(["fine", "look", "fix"]), detail: z.string() })),
  }).nullable(),
  /** Pages that the search service returned for the phrase. This is not a rank. */
  results: z.array(webPage),
  question: z.string(),
  title: z.string(),
  description: z.string(),
  outline: z.array(z.object({ heading: z.string(), points: z.array(z.string()) })),
  /** What a reader still misses. `source` is the search result that has it, or null. */
  missing: z.array(z.object({ text: z.string(), source: webPage.nullable() })),
  /** Pages on the same site to link with this one. Each one came from the search. */
  links: z.array(webPage.extend({ why: z.string() })),
  /** Lines with a number, a link or a quote that is not on the page or in the search results. */
  toCheck: z.array(z.string()),
  notes: z.array(z.string()),
});
export type SeoBriefResult = z.infer<typeof seoBriefResultSchema>;

export const MEETING_INVITE_MAX_CHARS = 5_000;
export const MEETING_NOTES_MAX_CHARS = 30_000;
export const meetingPrepInputSchema = z.object({
  /** The invite as text: title, time and people. */
  invite: z.string().trim().min(1).max(MEETING_INVITE_MAX_CHARS),
  notes: z.string().trim().max(MEETING_NOTES_MAX_CHARS),
  /** A finished "Call follow-up" of the same person, or empty. */
  callJobId: z.string().max(100),
  /** Shiba searches the web for this name. */
  company: z.string().trim().max(120),
  website: z.string().trim().max(2_000),
}).strict();
export type MeetingPrepInput = z.infer<typeof meetingPrepInputSchema>;

/** A line that the text really holds, and which text holds it. Null when no text does. */
const meetingProof = z.object({ from: z.enum(["invite", "notes", "call"]), quote: z.string() }).nullable();
export const meetingPrepResultSchema = z.object({
  kind: z.literal("meeting_prep"),
  purpose: z.string(),
  /** Only names that the invite, the notes, the earlier call or the website holds. */
  people: z.array(z.object({ name: z.string(), about: z.string().nullable() })),
  history: z.array(z.object({ text: z.string(), proof: meetingProof })),
  open: z.array(z.object({ text: z.string(), owner: z.string().nullable(), due: z.string().nullable(), proof: meetingProof })),
  /** Each fact has the page it came from. */
  company: z.array(z.object({ text: z.string(), source: webPage })),
  questions: z.array(z.string()),
  /** Lines with a number, a link or a quote that no source has. */
  toCheck: z.array(z.string()),
  notes: z.array(z.string()),
});
export type MeetingPrepResult = z.infer<typeof meetingPrepResultSchema>;

export const agentJobResultSchema = z.discriminatedUnion("kind", [
  callFollowupResultSchema,
  dataQuestionResultSchema,
  contentDraftResultSchema,
  adReportResultSchema,
  seoRefreshResultSchema,
  seoBriefResultSchema,
  meetingPrepResultSchema,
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
