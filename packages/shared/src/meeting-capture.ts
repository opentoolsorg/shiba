import { z } from "zod";

/** Meeting-capture wire contracts shared by the Worker API and clients. */
export const MEETING_TRANSCRIPT_MAX_BYTES = 128 * 1024;
export const MEETING_TITLE_MAX_CHARS = 200;
export const MEETING_POST_TEXT_MAX_CHARS = 3500;

export const meetingTranscriptSourceSchema = z.object({
  kind: z.enum(["manual", "teams", "meet"]).default("manual"),
  meetingId: z.string().trim().min(1).max(256).optional(),
  organizer: z.string().trim().min(1).max(200).optional(),
  startedAt: z.string().datetime({ offset: true }).optional(),
}).strict();
export type MeetingTranscriptSource = z.infer<typeof meetingTranscriptSourceSchema>;

export const meetingDeliveryDestinationSchema = z.object({
  channel: z.enum(["slack", "teams", "discord", "telegram"]),
  placeId: z.string().trim().min(1).max(256),
  threadId: z.string().trim().min(1).max(256).optional(),
}).strict();
export type MeetingDeliveryDestination = z.infer<typeof meetingDeliveryDestinationSchema>;

export const meetingDecisionSchema = z.object({
  decision: z.string().trim().min(1).max(1000),
  owner: z.string().trim().min(1).max(200).optional(),
}).strict();
export const meetingActionItemSchema = z.object({
  task: z.string().trim().min(1).max(1000),
  owner: z.string().trim().min(1).max(200).optional(),
  dueDate: z.string().trim().min(1).max(80).optional(),
}).strict();

export const meetingSummarySchema = z.object({
  overview: z.string().trim().min(1).max(4000),
  decisions: z.array(meetingDecisionSchema).max(25).default([]),
  actionItems: z.array(meetingActionItemSchema).max(50).default([]),
  openQuestions: z.array(z.string().trim().min(1).max(1000)).max(25).default([]),
}).strict();
export type MeetingSummary = z.infer<typeof meetingSummarySchema>;

export const meetingCaptureIntakeSchema = z.object({
  title: z.string().trim().min(1).max(MEETING_TITLE_MAX_CHARS),
  transcript: z.string().min(1),
  source: meetingTranscriptSourceSchema.default({ kind: "manual" }),
  delivery: meetingDeliveryDestinationSchema.optional(),
  idempotencyKey: z.string().trim().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/).optional(),
}).strict();
export type MeetingCaptureIntake = z.infer<typeof meetingCaptureIntakeSchema>;

export interface MeetingSummaryArtifact {
  version: 1;
  meetingId: string;
  title: string;
  source: MeetingTranscriptSource;
  transcriptSha256: string;
  summary: MeetingSummary;
  generatedAt: number;
  model: string;
}

export interface MeetingCaptureStatus {
  version: 1;
  meetingId: string;
  ownerId: string;
  title: string;
  source: MeetingTranscriptSource;
  transcriptSha256: string;
  inputHash: string;
  status: "queued" | "summarizing" | "draft_ready" | "failed";
  createdAt: number;
  updatedAt: number;
  error?: string;
  workflowInstanceId?: string;
  summary?: {
    sha256: string;
    bytes: number;
    markdownSha256: string;
    markdownBytes: number;
    generatedAt: number;
    model: string;
  };
  delivery?:
    | { state: "not_requested" }
    | { state: "pending_approval"; destination: MeetingDeliveryDestination; approvalId: string }
    | { state: "not_requested" };
}
