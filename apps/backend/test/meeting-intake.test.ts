import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { handleMeetingRequest } from "../src/meeting-routes.js";

function memoryBucket() {
  const stored = new Map<string, Uint8Array>();
  return {
    stored,
    put: vi.fn(async (key: string, value: string | Uint8Array, options?: R2PutOptions) => {
      if ((options?.onlyIf as R2Conditional | undefined)?.etagDoesNotMatch === "*" && stored.has(key)) return null;
      stored.set(key, typeof value === "string" ? new TextEncoder().encode(value) : value.slice());
      return { key };
    }),
    get: vi.fn(async (key: string) => {
      const bytes = stored.get(key);
      return bytes ? { arrayBuffer: async () => bytes.slice().buffer, text: async () => new TextDecoder().decode(bytes) } : null;
    }),
  } as unknown as R2Bucket & { stored: Map<string, Uint8Array> };
}

function fixture(overrides: Partial<Env> = {}) {
  const bucket = memoryBucket();
  const create = vi.fn(async ({ id }: { id: string }) => ({ id }));
  const env = {
    ATTACHMENTS: bucket,
    MEETING_SUMMARY_WORKFLOW: { create },
    ...overrides,
  } as unknown as Env;
  return { env, bucket, create };
}

function request(body: unknown, type = "application/json") {
  return new Request("http://localhost/api/meetings/transcripts", {
    method: "POST",
    headers: {
      ...(body instanceof FormData ? {} : { "content-type": type }),
      "CF-Access-Authenticated-User-Email": "owner@example.com",
    },
    body: typeof body === "string" || body instanceof FormData ? body : JSON.stringify(body),
  });
}

describe("meeting transcript intake", () => {
  it("accepts pasted JSON, stores a bounded transcript, and starts the workflow", async () => {
    const { env, bucket, create } = fixture();
    const response = await handleMeetingRequest(request({
      title: "Weekly sync",
      transcript: "Maya: We decided to ship upload first. Lee: I own webhook research.",
      source: { kind: "teams", meetingId: "19:meeting" },
      delivery: { channel: "teams", placeId: "19:thread@thread.tacv2" },
      idempotencyKey: "intake-key-1",
    }), env, new URL("http://localhost/api/meetings/transcripts"));
    expect(response?.status).toBe(202);
    const body = await response!.json() as { meetingId: string; workflowInstanceId: string };
    expect(body.meetingId).toMatch(/^mtg_[a-f0-9]{32}$/);
    expect(create).toHaveBeenCalledOnce();
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      id: body.meetingId,
      params: { meetingId: body.meetingId, ownerId: "owner@example.com", delivery: { channel: "teams" } },
    });
    expect(bucket.stored.has(`meeting-capture/${body.meetingId}/transcript.txt`)).toBe(true);
    const status = JSON.parse(new TextDecoder().decode(bucket.stored.get(`meeting-capture/${body.meetingId}/status.json`))) as { ownerId: string; status: string };
    expect(status).toMatchObject({ ownerId: "owner@example.com", status: "queued" });
  });

  it("accepts multipart upload and normalizes WebVTT", async () => {
    const { env, bucket } = fixture();
    const form = new FormData();
    form.set("title", "Uploaded sync");
    form.set("transcript", new File(["WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nMaya: hello"], "meeting.vtt", { type: "text/vtt" }));
    const response = await handleMeetingRequest(request(form, "multipart/form-data; boundary=test"), env, new URL("http://localhost/api/meetings/transcripts"));
    expect(response?.status).toBe(202);
    const body = await response!.json() as { meetingId: string };
    const transcript = new TextDecoder().decode(bucket.stored.get(`meeting-capture/${body.meetingId}/transcript.txt`));
    expect(transcript).toBe("Maya: hello");
  });

  it("rejects invalid payloads and does not create a workflow", async () => {
    const { env, create } = fixture();
    const response = await handleMeetingRequest(request({ title: "bad" }), env, new URL("http://localhost/api/meetings/transcripts"));
    expect(response?.status).toBe(400);
    expect(create).not.toHaveBeenCalled();
  });
});
