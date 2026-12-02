/** Manual meeting-transcript intake and draft-artifact reads. */
import {
  MEETING_TRANSCRIPT_MAX_BYTES,
  meetingCaptureIntakeSchema,
  type MeetingCaptureStatus,
  type MeetingDeliveryDestination,
} from "@shiba/shared";
import type { Env } from "./env.js";
import { isBetterAuthConfigured } from "./better-auth.js";
import {
  isAuthorizedRequest,
  isAccessConfigured,
  isLoopbackRequest,
  resolveUserId,
} from "./request-auth.js";
import {
  meetingKey,
  normalizeTranscriptText,
  sha256Hex,
} from "./meeting-capture.js";
import type { MeetingSummaryWorkflowInput } from "./meeting-capture.js";

function jsonError(error: string, status: number): Response {
  return Response.json({ error }, { status });
}

async function meetingOwner(
  request: Request,
  env: Env,
): Promise<string | null> {
  const userId = await resolveUserId(request, env);
  if (userId) return userId.trim().toLowerCase();
  const localAnonymous =
    !isAccessConfigured(env) &&
    !isBetterAuthConfigured(env) &&
    isLoopbackRequest(request);
  return localAnonymous ? "default" : null;
}

async function parseIntake(
  request: Request,
): Promise<Record<string, unknown> | { error: string }> {
  const type = request.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const body = await request.json().catch(() => null);
    return typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : { error: "Request body must be a JSON object." };
  }
  if (!type.includes("multipart/form-data"))
    return { error: "Use application/json or multipart/form-data." };
  const form = await request.formData().catch(() => null);
  if (!form) return { error: "Invalid multipart form data." };
  const field = (name: string) =>
    typeof form.get(name) === "string" ? String(form.get(name)) : undefined;
  const transcriptField = form.get("transcript");
  let transcript = field("transcript");
  if (
    transcript === undefined &&
    transcriptField &&
    typeof transcriptField === "object" &&
    "text" in transcriptField
  ) {
    transcript = await (transcriptField as { text(): Promise<string> }).text();
  }
  const parseOptionalJson = (name: string) => {
    const value = field(name);
    if (value === undefined || value === "") return undefined;
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return { invalid: name };
    }
  };
  const source = parseOptionalJson("source");
  const delivery = parseOptionalJson("delivery");
  if (
    (typeof source === "object" && source !== null && "invalid" in source) ||
    (typeof delivery === "object" && delivery !== null && "invalid" in delivery)
  ) {
    return { error: "source and delivery must be valid JSON objects." };
  }
  return {
    title: field("title"),
    transcript,
    ...(source !== undefined ? { source } : {}),
    ...(delivery !== undefined ? { delivery } : {}),
    ...(field("idempotencyKey")
      ? { idempotencyKey: field("idempotencyKey") }
      : {}),
  };
}

function canonicalIntake(input: {
  title: string;
  transcript: string;
  source: unknown;
  delivery?: unknown;
}): string {
  return JSON.stringify({
    title: input.title,
    transcript: input.transcript,
    source: input.source,
    delivery: input.delivery ?? null,
  });
}

export async function handleMeetingRequest(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response | null> {
  if (!url.pathname.startsWith("/api/meetings")) return null;
  if (!(await isAuthorizedRequest(request, env)))
    return jsonError("Unauthorized.", 401);
  const ownerId = await meetingOwner(request, env);
  if (!ownerId) return jsonError("Authentication required.", 401);

  if (
    url.pathname === "/api/meetings/transcripts" &&
    request.method === "POST"
  ) {
    if (!env.ATTACHMENTS)
      return jsonError("Attachment storage is not configured.", 503);
    const parsedBody = await parseIntake(request);
    if ("error" in parsedBody) return jsonError(String(parsedBody.error), 400);
    const parsed = meetingCaptureIntakeSchema.safeParse(parsedBody);
    if (!parsed.success)
      return jsonError(
        parsed.error.issues[0]?.message ?? "Invalid meeting transcript intake.",
        400,
      );
    const transcript = normalizeTranscriptText(parsed.data.transcript);
    if (!transcript)
      return jsonError("transcript must contain meeting text.", 400);
    const transcriptBytes = new TextEncoder().encode(transcript);
    if (transcriptBytes.byteLength > MEETING_TRANSCRIPT_MAX_BYTES) {
      return jsonError(
        `transcript exceeds the ${MEETING_TRANSCRIPT_MAX_BYTES}-byte limit.`,
        413,
      );
    }
    const transcriptSha256 = await sha256Hex(transcriptBytes);
    const canonical = canonicalIntake({ ...parsed.data, transcript });
    const inputHash = await sha256Hex(`${ownerId}\n${canonical}`);
    const meetingSeed = parsed.data.idempotencyKey
      ? `${ownerId}\n${parsed.data.idempotencyKey}`
      : `${ownerId}\n${crypto.randomUUID()}`;
    const meetingId = `mtg_${(await sha256Hex(meetingSeed)).slice(0, 32)}`;
    const statusKey = meetingKey(meetingId, "status.json");
    const existingObject = await env.ATTACHMENTS.get(statusKey);
    if (existingObject) {
      const existing = JSON.parse(
        await existingObject.text(),
      ) as MeetingCaptureStatus;
      if (existing.inputHash !== inputHash)
        return jsonError(
          "idempotencyKey was already used for a different meeting intake.",
          409,
        );
      return Response.json(
        { ok: true, meetingId, status: existing.status, reused: true },
        { status: 202 },
      );
    }

    const now = Date.now();
    const status: MeetingCaptureStatus = {
      version: 1,
      meetingId,
      ownerId,
      title: parsed.data.title,
      source: parsed.data.source,
      transcriptSha256,
      inputHash,
      status: "queued",
      createdAt: now,
      updatedAt: now,
      delivery: { state: "not_requested" },
    };
    await env.ATTACHMENTS.put(
      meetingKey(meetingId, "transcript.txt"),
      transcript,
      {
        httpMetadata: { contentType: "text/plain; charset=utf-8" },
        customMetadata: { sha256: transcriptSha256 },
      },
    );
    const claimed = await env.ATTACHMENTS.put(
      statusKey,
      JSON.stringify(status),
      {
        onlyIf: { etagDoesNotMatch: "*" },
        httpMetadata: { contentType: "application/json" },
      },
    );
    if (claimed === null)
      return jsonError(
        "Meeting intake conflicted with a concurrent request; retry with the same idempotency key.",
        409,
      );

    if (!env.MEETING_SUMMARY_WORKFLOW) {
      await env.ATTACHMENTS.put(
        statusKey,
        JSON.stringify({
          ...status,
          status: "failed",
          error: "Meeting summary workflow is not configured.",
          updatedAt: Date.now(),
        }),
      );
      return jsonError("Meeting summary workflow is not configured.", 503);
    }
    const workflowInput: MeetingSummaryWorkflowInput = {
      meetingId,
      ownerId,
      ...(parsed.data.delivery
        ? { delivery: parsed.data.delivery as MeetingDeliveryDestination }
        : {}),
    };
    const instance = await env.MEETING_SUMMARY_WORKFLOW.create({
      id: meetingId,
      params: workflowInput,
    });
    const workflowInstanceId =
      typeof (instance as { id?: unknown }).id === "string"
        ? (instance as { id: string }).id
        : meetingId;
    await env.ATTACHMENTS.put(
      statusKey,
      JSON.stringify({ ...status, workflowInstanceId, updatedAt: Date.now() }),
      {
        httpMetadata: { contentType: "application/json" },
      },
    );
    return Response.json(
      { ok: true, meetingId, workflowInstanceId, status: "queued" },
      { status: 202 },
    );
  }

  const detail = url.pathname.match(
    /^\/api\/meetings\/(mtg_[a-f0-9]{32})(\/(summary(?:\.md)?))?$/,
  );
  if (detail && request.method === "GET") {
    if (!env.ATTACHMENTS)
      return jsonError("Attachment storage is not configured.", 503);
    const meetingId = detail[1]!;
    const statusObject = await env.ATTACHMENTS.get(
      meetingKey(meetingId, "status.json"),
    );
    if (!statusObject) return jsonError("Meeting not found.", 404);
    const status = JSON.parse(
      await statusObject.text(),
    ) as MeetingCaptureStatus;
    if (status.ownerId !== ownerId) return jsonError("Meeting not found.", 404);
    const leaf = detail[3];
    if (!leaf) return Response.json({ meeting: status });
    if (!status.summary)
      return jsonError("Meeting summary draft is not ready.", 409);
    const objectKey =
      leaf === "summary.md" ? "summary-draft.md" : "summary-draft.json";
    const object = await env.ATTACHMENTS.get(meetingKey(meetingId, objectKey));
    if (!object) return jsonError("Meeting summary artifact is missing.", 404);
    const bytes = await object.arrayBuffer();
    return new Response(bytes, {
      headers: {
        "Content-Type":
          leaf === "summary.md"
            ? "text/markdown; charset=utf-8"
            : "application/json",
        "Cache-Control": "no-store",
      },
    });
  }

  if (url.pathname.startsWith("/api/meetings/"))
    return jsonError("Meeting not found.", 404);
  return jsonError("Method not allowed.", 405);
}
