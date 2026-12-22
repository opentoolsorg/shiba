import { z } from "zod";

/**
 * Ready-made jobs a person starts from the dashboard's Jobs page. A job reads what the
 * person supplies and returns a draft. It never sends, posts or changes anything.
 */
export const AGENT_JOB_KINDS = ["call_followup", "data_question"] as const;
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

export const agentJobResultSchema = z.discriminatedUnion("kind", [callFollowupResultSchema, dataQuestionResultSchema]);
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
