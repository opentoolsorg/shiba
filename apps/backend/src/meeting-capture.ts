/**
 * Meeting capture: transcript normalization, structured summarization, and
 * R2-backed draft artifacts. The workflow class is a thin orchestration shell;
 * this module keeps the behavior unit-testable without cloudflare:workers.
 */
import {
  MEETING_POST_TEXT_MAX_CHARS,
  meetingSummarySchema,
  type MeetingCaptureStatus,
  type MeetingDeliveryDestination,
  type MeetingSummary,
  type MeetingSummaryArtifact,
} from "@shiba/shared";
import type { Env } from "./env.js";
import { DEFAULT_ORCHESTRATOR_MODEL } from "./session-distill.js";

export const MEETING_CAPTURE_PREFIX = "meeting-capture";
export interface MeetingSummaryWorkflowInput {
  meetingId: string;
  ownerId: string;
  delivery?: MeetingDeliveryDestination;
}

export function meetingKey(meetingId: string, leaf: string): string {
  return `${MEETING_CAPTURE_PREFIX}/${encodeURIComponent(meetingId)}/${leaf}`;
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes =
    typeof input === "string" ? new TextEncoder().encode(input) : input;
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** Normalize pasted plain text or a WebVTT transcript without losing speaker turns. */
export function normalizeTranscriptText(input: string): string {
  const lines = input.replace(/\r\n?/g, "\n").split("\n");
  const output: string[] = [];
  let inNote = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^(WEBVTT|STYLE|REGION)\b/.test(trimmed)) continue;
    if (/^NOTE\b/.test(trimmed)) {
      inNote = true;
      continue;
    }
    if (inNote) {
      if (trimmed === "") inNote = false;
      continue;
    }
    if (/^\d+$/.test(trimmed)) continue;
    if (
      /^(?:\d{1,2}:)?\d{2}:\d{2}[.,]\d{3}\s+-->\s+(?:\d{1,2}:)?\d{2}:\d{2}[.,]\d{3}(?:\s+.*)?$/.test(
        trimmed,
      )
    )
      continue;
    if (/<\/?(c|v)(?:\.[^>]*)?>/i.test(trimmed)) {
      output.push(trimmed.replace(/<\/?(c|v)(?:\.[^>]*)?>/gi, ""));
      continue;
    }
    output.push(line);
  }
  return output
    .join("\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractJsonObject(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced?.[1] ?? text).trim();
  const first = candidate.indexOf("{");
  const last = candidate.lastIndexOf("}");
  if (first < 0 || last <= first)
    throw new Error("Model output did not contain a JSON object.");
  return candidate.slice(first, last + 1);
}

export function parseMeetingSummaryModelOutput(text: string): MeetingSummary {
  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJsonObject(text));
  } catch (error) {
    throw new Error(
      `Meeting summary model returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const validated = meetingSummarySchema.safeParse(parsed);
  if (!validated.success)
    throw new Error(
      `Meeting summary model returned an invalid structure: ${validated.error.issues[0]?.message ?? "schema mismatch"}`,
    );
  return validated.data;
}

export async function summarizeMeetingTranscript(
  env: Pick<Env, "AI" | "ORCHESTRATOR_MODEL" | "MEETING_SUMMARY_MODEL">,
  transcript: string,
): Promise<{ summary: MeetingSummary; model: string }> {
  if (!env.AI) throw new Error("Workers AI binding is not configured.");
  const model =
    env.MEETING_SUMMARY_MODEL ||
    env.ORCHESTRATOR_MODEL ||
    DEFAULT_ORCHESTRATOR_MODEL;
  const clipped =
    transcript.length > 96_000
      ? `${transcript.slice(0, 96_000)}\n\n[Transcript truncated for summarization.]`
      : transcript;
  const result = await env.AI.run(model, {
    messages: [
      {
        role: "system",
        content: [
          "You convert meeting transcripts into operational records.",
          "Return only one JSON object with exactly these keys: overview, decisions, actionItems, openQuestions.",
          "overview is a concise string. decisions is an array of {decision, owner?}. actionItems is an array of {task, owner?, dueDate?}. openQuestions is an array of strings.",
          "Use only facts present in the transcript. Use empty arrays when absent. Do not invent owners, dates, or decisions.",
        ].join(" "),
      },
      { role: "user", content: clipped },
    ],
    max_tokens: 1800,
  });
  const response = result as unknown;
  const text =
    typeof response === "string"
      ? response
      : typeof response === "object" &&
          response !== null &&
          typeof (response as { response?: unknown }).response === "string"
        ? (response as { response: string }).response
        : typeof response === "object" &&
            response !== null &&
            typeof (response as { text?: unknown }).text === "string"
          ? (response as { text: string }).text
          : "";
  if (!text.trim()) throw new Error("Meeting summary model returned no text.");
  return { summary: parseMeetingSummaryModelOutput(text), model };
}

export function renderMeetingSummaryMarkdown(
  artifact: MeetingSummaryArtifact,
): string {
  const lines = [
    `# ${artifact.title}`,
    "",
    `Generated: ${new Date(artifact.generatedAt).toISOString()}`,
    "",
    "## Overview",
    "",
    artifact.summary.overview,
    "",
  ];
  lines.push("## Decisions", "");
  if (artifact.summary.decisions.length === 0) lines.push("- None recorded.");
  for (const item of artifact.summary.decisions)
    lines.push(
      `- ${item.decision}${item.owner ? ` (owner: ${item.owner})` : ""}`,
    );
  lines.push("", "## Action items", "");
  if (artifact.summary.actionItems.length === 0) lines.push("- None recorded.");
  for (const item of artifact.summary.actionItems) {
    const suffix = [
      item.owner ? `owner: ${item.owner}` : "",
      item.dueDate ? `due: ${item.dueDate}` : "",
    ]
      .filter(Boolean)
      .join(", ");
    lines.push(`- ${item.task}${suffix ? ` (${suffix})` : ""}`);
  }
  lines.push("", "## Open questions", "");
  if (artifact.summary.openQuestions.length === 0)
    lines.push("- None recorded.");
  for (const item of artifact.summary.openQuestions) lines.push(`- ${item}`);
  return `${lines.join("\n")}\n`;
}

export function renderMeetingSummaryPost(
  artifact: MeetingSummaryArtifact,
): string {
  const lines = [
    `Meeting summary draft: ${artifact.title}`,
    "",
    artifact.summary.overview,
    "",
  ];
  if (artifact.summary.decisions.length > 0) {
    lines.push("Decisions:");
    for (const item of artifact.summary.decisions.slice(0, 6))
      lines.push(
        `• ${item.decision}${item.owner ? ` (owner: ${item.owner})` : ""}`,
      );
    lines.push("");
  }
  if (artifact.summary.actionItems.length > 0) {
    lines.push("Action items:");
    for (const item of artifact.summary.actionItems.slice(0, 8)) {
      const suffix = [
        item.owner ? `owner: ${item.owner}` : "",
        item.dueDate ? `due: ${item.dueDate}` : "",
      ]
        .filter(Boolean)
        .join(", ");
      lines.push(`• ${item.task}${suffix ? ` (${suffix})` : ""}`);
    }
    lines.push("");
  }
  if (artifact.summary.openQuestions.length > 0) {
    lines.push("Open questions:");
    for (const item of artifact.summary.openQuestions.slice(0, 4))
      lines.push(`• ${item}`);
  }
  const text = lines.join("\n").trim();
  return text.length <= MEETING_POST_TEXT_MAX_CHARS
    ? text
    : `${text.slice(0, MEETING_POST_TEXT_MAX_CHARS - 1)}…`;
}

async function readJson<T>(bucket: R2Bucket, key: string): Promise<T | null> {
  const object = await bucket.get(key);
  if (!object) return null;
  return JSON.parse(await object.text()) as T;
}

async function writeStatus(
  bucket: R2Bucket,
  status: MeetingCaptureStatus,
): Promise<void> {
  await bucket.put(
    meetingKey(status.meetingId, "status.json"),
    JSON.stringify({ ...status, updatedAt: Date.now() }),
    {
      httpMetadata: { contentType: "application/json" },
    },
  );
}

export interface MeetingExecutionDeps {
  summarize?: typeof summarizeMeetingTranscript;
  queuePublication?: (
    env: Env,
    input: {
      ownerId: string;
      meetingId: string;
      title: string;
      destination: MeetingDeliveryDestination;
      artifactSha256: string;
      text: string;
      textSha256: string;
    },
  ) => Promise<{ approvalId: string }>;
}

/**
 * Generate and retain the draft artifact. When a destination was supplied at
 * intake, queue an exact publication approval; this function never posts.
 */
export async function executeMeetingSummaryWorkflow(
  env: Env,
  input: MeetingSummaryWorkflowInput,
  deps: MeetingExecutionDeps = {},
): Promise<MeetingCaptureStatus> {
  const bucket = env.ATTACHMENTS;
  if (!bucket) throw new Error("Attachment storage is not configured.");
  const status = await readJson<MeetingCaptureStatus>(
    bucket,
    meetingKey(input.meetingId, "status.json"),
  );
  const transcriptObject = await bucket.get(
    meetingKey(input.meetingId, "transcript.txt"),
  );
  if (!status || !transcriptObject)
    throw new Error("Meeting transcript intake is missing.");
  if (status.ownerId !== input.ownerId)
    throw new Error("Meeting owner does not match the workflow input.");
  if (status.status === "draft_ready") return status;

  const running: MeetingCaptureStatus = {
    ...status,
    status: "summarizing",
    error: undefined,
    updatedAt: Date.now(),
  };
  await writeStatus(bucket, running);
  try {
    const transcript = await transcriptObject.text();
    const summarize = deps.summarize ?? summarizeMeetingTranscript;
    const generated = await summarize(env, transcript);
    const artifact: MeetingSummaryArtifact = {
      version: 1,
      meetingId: input.meetingId,
      title: status.title,
      source: status.source,
      transcriptSha256: status.transcriptSha256,
      summary: generated.summary,
      generatedAt: Date.now(),
      model: generated.model,
    };
    const artifactText = JSON.stringify(artifact, null, 2);
    const markdown = renderMeetingSummaryMarkdown(artifact);
    const artifactBytes = new TextEncoder().encode(artifactText);
    const markdownBytes = new TextEncoder().encode(markdown);
    const artifactSha256 = await sha256Hex(artifactBytes);
    const markdownSha256 = await sha256Hex(markdownBytes);
    await bucket.put(
      meetingKey(input.meetingId, "summary-draft.json"),
      artifactText,
      {
        httpMetadata: { contentType: "application/json" },
        customMetadata: { sha256: artifactSha256 },
      },
    );
    await bucket.put(
      meetingKey(input.meetingId, "summary-draft.md"),
      markdown,
      {
        httpMetadata: { contentType: "text/markdown; charset=utf-8" },
        customMetadata: { sha256: markdownSha256 },
      },
    );

    let delivery: MeetingCaptureStatus["delivery"] = { state: "not_requested" };
    if (input.delivery) {
      if (!deps.queuePublication)
        throw new Error(
          "Meeting publication approval queue is not configured.",
        );
      const postText = renderMeetingSummaryPost(artifact);
      const textSha256 = await sha256Hex(postText);
      const approval = await deps.queuePublication(env, {
        ownerId: input.ownerId,
        meetingId: input.meetingId,
        title: status.title,
        destination: input.delivery,
        artifactSha256,
        text: postText,
        textSha256,
      });
      delivery = {
        state: "pending_approval",
        destination: input.delivery,
        approvalId: approval.approvalId,
      };
    }

    const complete: MeetingCaptureStatus = {
      ...running,
      status: "draft_ready",
      summary: {
        sha256: artifactSha256,
        bytes: artifactBytes.byteLength,
        markdownSha256,
        markdownBytes: markdownBytes.byteLength,
        generatedAt: artifact.generatedAt,
        model: artifact.model,
      },
      delivery,
      updatedAt: Date.now(),
    };
    await writeStatus(bucket, complete);
    return complete;
  } catch (error) {
    const failed: MeetingCaptureStatus = {
      ...running,
      status: "failed",
      error:
        error instanceof Error
          ? error.message.slice(0, 1000)
          : String(error).slice(0, 1000),
      updatedAt: Date.now(),
    };
    await writeStatus(bucket, failed);
    throw error;
  }
}
