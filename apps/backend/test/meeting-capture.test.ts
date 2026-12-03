import { describe, expect, it, vi } from "vitest";
import type { PendingApproval } from "@shiba/shared";
import type { Env } from "../src/env.js";
import {
  executeMeetingSummaryWorkflow,
  normalizeTranscriptText,
  parseMeetingSummaryModelOutput,
  renderMeetingSummaryPost,
  sha256Hex,
} from "../src/meeting-capture.js";
import { executeMeetingSummaryPostApproval, parseMeetingSummaryPostPayload } from "../src/meeting-publication.js";

function memoryBucket() {
  const stored = new Map<string, { bytes: Uint8Array; etag: string }>();
  let version = 0;
  return {
    stored,
    put: vi.fn(async (key: string, value: string | Uint8Array, options?: R2PutOptions) => {
      if ((options?.onlyIf as R2Conditional | undefined)?.etagDoesNotMatch === "*" && stored.has(key)) return null;
      const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value.slice();
      const etag = String(++version);
      stored.set(key, { bytes, etag });
      return { key, size: bytes.byteLength, etag };
    }),
    get: vi.fn(async (key: string) => {
      const object = stored.get(key);
      return object ? {
        size: object.bytes.byteLength,
        arrayBuffer: async () => object.bytes.slice().buffer,
        text: async () => new TextDecoder().decode(object.bytes),
      } : null;
    }),
  } as unknown as R2Bucket & { stored: Map<string, { bytes: Uint8Array; etag: string }> };
}

const fixtureVtt = `WEBVTT

1
00:00:01.000 --> 00:00:04.000
Maya: We will ship the transcript upload first.

2
00:00:05.000 --> 00:00:09.000
Lee: I own the Teams webhook investigation by Friday.

3
00:00:10.000 --> 00:00:13.000
Maya: Open question: can Graph expose existing transcripts?
`;

const modelJson = JSON.stringify({
  overview: "The team decided to ship transcript upload first and investigate Teams transcript access.",
  decisions: [{ decision: "Ship the transcript upload first", owner: "Maya" }],
  actionItems: [{ task: "Investigate Teams webhook transcript access", owner: "Lee", dueDate: "Friday" }],
  openQuestions: ["Can Graph expose existing transcripts?"],
});

describe("meeting transcript normalization and summary shape", () => {
  it("normalizes a WebVTT fixture and parses the structured summary contract", () => {
    const normalized = normalizeTranscriptText(fixtureVtt);
    expect(normalized).toContain("Maya: We will ship the transcript upload first.");
    expect(normalized).not.toContain("-->");
    const summary = parseMeetingSummaryModelOutput(`\`\`\`json\n${modelJson}\n\`\`\``);
    expect(summary.decisions).toEqual([{ decision: "Ship the transcript upload first", owner: "Maya" }]);
    expect(summary.actionItems[0]).toMatchObject({ owner: "Lee", dueDate: "Friday" });
    expect(summary.openQuestions).toHaveLength(1);
  });

  it("writes a draft artifact and queues exact publication approval without posting", async () => {
    const bucket = memoryBucket();
    const meetingId = "mtg_0123456789abcdef0123456789abcdef";
    const transcript = normalizeTranscriptText(fixtureVtt);
    const transcriptSha256 = await sha256Hex(transcript);
    await bucket.put(`meeting-capture/${meetingId}/transcript.txt`, transcript);
    await bucket.put(`meeting-capture/${meetingId}/status.json`, JSON.stringify({
      version: 1,
      meetingId,
      ownerId: "owner@example.com",
      title: "Weekly sync",
      source: { kind: "manual" },
      transcriptSha256,
      inputHash: "input",
      status: "queued",
      createdAt: 1,
      updatedAt: 1,
      delivery: { state: "not_requested" },
    }));
    const queued: unknown[] = [];
    const status = await executeMeetingSummaryWorkflow({
      ATTACHMENTS: bucket,
    } as unknown as Env, {
      meetingId,
      ownerId: "owner@example.com",
      delivery: { channel: "teams", placeId: "19:thread@thread.tacv2" },
    }, {
      summarize: async () => ({ summary: parseMeetingSummaryModelOutput(modelJson), model: "test-model" }),
      queuePublication: async (_env, input) => { queued.push(input); return { approvalId: "approval-1" }; },
    });
    expect(status.status).toBe("draft_ready");
    expect(status.delivery).toMatchObject({ state: "pending_approval", approvalId: "approval-1" });
    expect(queued).toHaveLength(1);
    const approvalInput = queued[0] as { artifactSha256: string; text: string; textSha256: string; destination: { channel: string } };
    expect(approvalInput.destination.channel).toBe("teams");
    expect(await sha256Hex(approvalInput.text)).toBe(approvalInput.textSha256);
    const artifactObject = await bucket.get(`meeting-capture/${meetingId}/summary-draft.json`);
    expect(artifactObject).not.toBeNull();
    const artifactBytes = new Uint8Array(await artifactObject!.arrayBuffer());
    expect(await sha256Hex(artifactBytes)).toBe(approvalInput.artifactSha256);
    const artifact = JSON.parse(await artifactObject!.text()) as { summary: { actionItems: Array<{ owner?: string }> }; model: string };
    expect(artifact.model).toBe("test-model");
    expect(artifact.summary.actionItems[0]?.owner).toBe("Lee");
  });
});

describe("meeting publication guard", () => {
  it("fails closed when the artifact digest differs from the approved payload", async () => {
    const bucket = memoryBucket();
    const meetingId = "mtg_0123456789abcdef0123456789abcdef";
    await bucket.put(`meeting-capture/${meetingId}/summary-draft.json`, "{}");
    const text = "approved exact post";
    const payload = parseMeetingSummaryPostPayload({
      operation: "meeting_summary_post",
      meetingId,
      artifactSha256: "0".repeat(64),
      textSha256: await sha256Hex(text),
      text,
      channel: "teams",
      placeId: "19:thread@thread.tacv2",
      account: "deployment-channel-adapter",
    });
    expect(payload).not.toBeNull();
    const result = await executeMeetingSummaryPostApproval({ ATTACHMENTS: bucket } as unknown as Env, {
      approvalId: "approval-1",
      threadKey: "owner@example.com",
      repoUrl: `meeting:${meetingId}`,
      task: "meeting summary post",
      kind: "meeting_summary_post",
      payload: payload as never,
      createdAt: Date.now(),
      status: "approved",
    } as PendingApproval);
    expect(result.status).toBe("failed");
    expect([...bucket.stored.keys()].some((key) => key.includes("publication-receipts"))).toBe(false);
  });

  it("does not publish while the approval record is still pending", async () => {
    const bucket = memoryBucket();
    const meetingId = "mtg_0123456789abcdef0123456789abcdef";
    const artifactText = "{}";
    await bucket.put(`meeting-capture/${meetingId}/summary-draft.json`, artifactText);
    const text = "approved exact post";
    const payload = parseMeetingSummaryPostPayload({
      operation: "meeting_summary_post",
      meetingId,
      artifactSha256: await sha256Hex(artifactText),
      textSha256: await sha256Hex(text),
      text,
      channel: "teams",
      placeId: "19:thread@thread.tacv2",
      account: "deployment-channel-adapter",
    });
    const result = await executeMeetingSummaryPostApproval({ ATTACHMENTS: bucket } as unknown as Env, {
      approvalId: "approval-pending",
      threadKey: "owner@example.com",
      repoUrl: `meeting:${meetingId}`,
      task: "meeting summary post",
      kind: "meeting_summary_post",
      payload: payload as never,
      createdAt: Date.now(),
      status: "pending",
    } as PendingApproval);
    expect(result).toMatchObject({ status: "failed" });
    expect([...bucket.stored.keys()].some((key) => key.includes("publication-receipts"))).toBe(false);
  });

  it("renders a bounded post with decisions, action items, owners, and open questions", () => {
    const summary = parseMeetingSummaryModelOutput(modelJson);
    const text = renderMeetingSummaryPost({
      version: 1,
      meetingId: "mtg_0123456789abcdef0123456789abcdef",
      title: "Weekly sync",
      source: { kind: "manual" },
      transcriptSha256: "0".repeat(64),
      summary,
      generatedAt: 0,
      model: "test-model",
    });
    expect(text).toContain("Ship the transcript upload first");
    expect(text).toContain("owner: Lee");
    expect(text.length).toBeLessThanOrEqual(3500);
  });
});
