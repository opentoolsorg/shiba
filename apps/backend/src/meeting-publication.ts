/** Exact approval payload and guarded executor for meeting-summary channel posts. */
import { getAgentByName } from "agents/routing";
import {
  MEETING_POST_TEXT_MAX_CHARS,
  meetingDeliveryDestinationSchema,
  type MeetingDeliveryDestination,
  type PendingApproval,
} from "@shiba/shared";
import type { Env } from "./env.js";
import { meetingKey, sha256Hex } from "./meeting-capture.js";
import { createChannelAdapter } from "./ports/channel/registry.js";
import type { ChannelId, ChannelMessageRef } from "./ports/channel/index.js";

const HEX64 = /^[a-f0-9]{64}$/;
const MEETING_ID = /^mtg_[a-f0-9]{32}$/;

export interface MeetingSummaryPostPayload {
  operation: "meeting_summary_post";
  meetingId: string;
  artifactSha256: string;
  textSha256: string;
  text: string;
  channel: MeetingDeliveryDestination["channel"];
  placeId: string;
  threadId?: string;
  account: "deployment-channel-adapter";
}

export function parseMeetingSummaryPostPayload(
  value: unknown,
): MeetingSummaryPostPayload | null {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return null;
  const row = value as Record<string, unknown>;
  if (
    row.operation !== "meeting_summary_post" ||
    row.account !== "deployment-channel-adapter"
  )
    return null;
  if (typeof row.meetingId !== "string" || !MEETING_ID.test(row.meetingId))
    return null;
  if (typeof row.artifactSha256 !== "string" || !HEX64.test(row.artifactSha256))
    return null;
  if (typeof row.textSha256 !== "string" || !HEX64.test(row.textSha256))
    return null;
  if (
    typeof row.text !== "string" ||
    row.text.trim() === "" ||
    row.text.length > MEETING_POST_TEXT_MAX_CHARS
  )
    return null;
  const destination = meetingDeliveryDestinationSchema.safeParse({
    channel: row.channel,
    placeId: row.placeId,
    ...(typeof row.threadId === "string" ? { threadId: row.threadId } : {}),
  });
  if (!destination.success) return null;
  return {
    operation: "meeting_summary_post",
    meetingId: row.meetingId,
    artifactSha256: row.artifactSha256,
    textSha256: row.textSha256,
    text: row.text,
    channel: destination.data.channel,
    placeId: destination.data.placeId,
    ...(destination.data.threadId
      ? { threadId: destination.data.threadId }
      : {}),
    account: "deployment-channel-adapter",
  };
}

/** Queue the exact-post approval on the owner's standard orchestrator approval lane. */
export async function queueMeetingPublicationApproval(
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
): Promise<{ approvalId: string }> {
  const payload: MeetingSummaryPostPayload = {
    operation: "meeting_summary_post",
    meetingId: input.meetingId,
    artifactSha256: input.artifactSha256,
    textSha256: input.textSha256,
    text: input.text,
    channel: input.destination.channel,
    placeId: input.destination.placeId,
    ...(input.destination.threadId
      ? { threadId: input.destination.threadId }
      : {}),
    account: "deployment-channel-adapter",
  };
  const stub = await getAgentByName(env.CodingOrchestrator, input.ownerId);
  const response = await stub.fetch("https://internal/api/runs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      kind: "meeting_summary_post",
      threadKey: input.ownerId,
      payload,
      task: `meeting summary post to ${input.destination.channel}: ${input.title}`,
    }),
  });
  const body = (await response.json().catch(() => null)) as {
    approvalId?: string;
    error?: string;
  } | null;
  if (!response.ok || typeof body?.approvalId !== "string") {
    throw new Error(
      body?.error ??
        `Could not queue meeting publication approval (${response.status}).`,
    );
  }
  return { approvalId: body.approvalId };
}

type ReceiptState = "attempting" | "posted" | "not_confirmed";
interface MeetingPostReceipt {
  state: ReceiptState;
  approvalId: string;
  channel: string;
  placeId: string;
  textSha256: string;
  postedAt?: number;
  ref?: ChannelMessageRef;
  error?: string;
}

export type MeetingPostExecution =
  | { status: "executed"; ref?: ChannelMessageRef }
  | { status: "failed"; error: string }
  | { status: "unknown"; error: string };

function receiptKey(approvalId: string): string {
  return `meeting-capture/publication-receipts/${encodeURIComponent(approvalId)}.json`;
}

async function readReceipt(
  bucket: R2Bucket,
  key: string,
): Promise<MeetingPostReceipt | null> {
  const object = await bucket.get(key);
  if (!object) return null;
  try {
    return JSON.parse(await object.text()) as MeetingPostReceipt;
  } catch {
    return null;
  }
}

async function writeReceipt(
  bucket: R2Bucket,
  key: string,
  receipt: MeetingPostReceipt,
): Promise<void> {
  await bucket.put(key, JSON.stringify(receipt), {
    httpMetadata: { contentType: "application/json" },
  });
}

/**
 * Execute a frozen exact-post payload after approval. A pre-create receipt is
 * the idempotency fence: if a Worker lifetime dies after it exists, recovery
 * marks the outcome unknown rather than risking a duplicate channel post.
 */
export async function executeMeetingSummaryPostApproval(
  env: Env,
  record: PendingApproval,
): Promise<MeetingPostExecution> {
  if (record.status !== "approved") {
    return { status: "failed", error: "Meeting publication requires an approved exact-payload approval." };
  }
  const payload = parseMeetingSummaryPostPayload(record.payload);
  if (!payload || record.kind !== "meeting_summary_post") {
    return {
      status: "failed",
      error: "Meeting publication payload is invalid.",
    };
  }
  const bucket = env.ATTACHMENTS;
  if (!bucket)
    return { status: "failed", error: "Attachment storage is not configured." };

  const artifactObject = await bucket.get(
    meetingKey(payload.meetingId, "summary-draft.json"),
  );
  if (!artifactObject)
    return {
      status: "failed",
      error: "The approved meeting summary draft no longer exists.",
    };
  const artifactBytes = new Uint8Array(await artifactObject.arrayBuffer());
  if ((await sha256Hex(artifactBytes)) !== payload.artifactSha256) {
    return {
      status: "failed",
      error:
        "The meeting summary draft changed after approval. Request a new publication approval.",
    };
  }
  if ((await sha256Hex(payload.text)) !== payload.textSha256) {
    return {
      status: "failed",
      error: "The approved post text does not match its frozen digest.",
    };
  }

  const adapter = createChannelAdapter(env, payload.channel as ChannelId);
  if (!adapter || !adapter.capabilities.has("post")) {
    return {
      status: "failed",
      error: `${payload.channel} posting is not configured on this deployment.`,
    };
  }

  const key = receiptKey(record.approvalId);
  const existing = await readReceipt(bucket, key);
  if (existing?.state === "posted")
    return {
      status: "executed",
      ...(existing.ref ? { ref: existing.ref } : {}),
    };
  if (existing) {
    return {
      status: "unknown",
      error:
        "A previous publication attempt was interrupted. Inspect the destination before retrying.",
    };
  }

  const receipt: MeetingPostReceipt = {
    state: "attempting",
    approvalId: record.approvalId,
    channel: payload.channel,
    placeId: payload.placeId,
    textSha256: payload.textSha256,
  };
  const claimed = await bucket.put(key, JSON.stringify(receipt), {
    onlyIf: { etagDoesNotMatch: "*" },
    httpMetadata: { contentType: "application/json" },
  });
  if (claimed === null) {
    const raced = await readReceipt(bucket, key);
    return raced?.state === "posted"
      ? { status: "executed", ...(raced.ref ? { ref: raced.ref } : {}) }
      : {
          status: "unknown",
          error:
            "A concurrent publication attempt is in progress or was interrupted.",
        };
  }

  try {
    const ref = await adapter.post({
      placeId: payload.placeId,
      ...(payload.threadId ? { threadId: payload.threadId } : {}),
      text: payload.text,
    });
    if (ref.placeId !== payload.placeId)
      throw new Error(
        "Channel returned a destination different from the approved place.",
      );
    const posted: MeetingPostReceipt = {
      ...receipt,
      state: "posted",
      postedAt: Date.now(),
      ref,
    };
    await writeReceipt(bucket, key, posted);
    return { status: "executed", ref };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message.slice(0, 1000)
        : String(error).slice(0, 1000);
    await writeReceipt(bucket, key, {
      ...receipt,
      state: "not_confirmed",
      error: message,
    }).catch(() => undefined);
    return {
      status: "unknown",
      error: `Publication may have reached ${payload.channel}; inspect the destination before retrying. ${message}`,
    };
  }
}
