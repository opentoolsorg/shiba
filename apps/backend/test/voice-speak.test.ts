import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { isAuthorizedRequest } from "../src/request-auth.js";
import { handleVoiceRoutes } from "../src/voice-routes.js";
import {
  CLOUDFLARE_TTS_MODEL,
  DEFAULT_TTS_VOICE,
  MAX_TTS_CHARACTERS,
  resolveTtsProvider,
  voiceSpeakCacheKey,
} from "../src/voice-tts.js";

vi.mock("../src/request-auth.js", async (original) => ({
  ...await original<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: vi.fn(async () => true),
}));

function bytes(values: number[]): ArrayBuffer {
  return new Uint8Array(values).buffer;
}

function bucketFixture() {
  const objects = new Map<string, { audio: ArrayBuffer; options?: unknown }>();
  const bucket = {
    get: vi.fn(async (key: string) => {
      const object = objects.get(key);
      if (!object) return null;
      return { arrayBuffer: async () => object.audio.slice(0) };
    }),
    put: vi.fn(async (key: string, audio: ArrayBuffer, options?: unknown) => {
      objects.set(key, { audio: audio.slice(0), options });
      return {};
    }),
  } as unknown as R2Bucket;
  return { bucket, objects };
}

function fixture(provider: string | null = "cloudflare") {
  const { bucket, objects } = bucketFixture();
  const run = vi.fn(async () => new Response(bytes([1, 2, 3, 4]), {
    headers: { "content-type": "audio/mpeg" },
  }));
  const env = {
    AI: { run },
    FILES: bucket,
    ...(provider === null ? {} : { TTS_PROVIDER: provider }),
  } as unknown as Env;
  return { env, run, bucket, objects };
}

function speakRequest(body: unknown, method = "POST"): Request {
  return new Request("https://app.example/api/voice/speak", {
    method,
    headers: { "content-type": "application/json" },
    ...(method === "GET" || method === "HEAD" ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}

beforeEach(() => {
  vi.mocked(isAuthorizedRequest).mockClear();
});

describe("voice speak provider adapter", () => {
  it("selects the Cloudflare Workers AI adapter and honors the speak contract", async () => {
    const { env, run } = fixture();
    const provider = resolveTtsProvider(env);
    expect(provider?.id).toBe("cloudflare");
    const audio = await provider!.speak("Hello there", "luna");
    expect(audio.byteLength).toBe(4);
    expect(run).toHaveBeenCalledWith(
      CLOUDFLARE_TTS_MODEL,
      { text: "Hello there", speaker: "luna", encoding: "mp3" },
      { returnRawResponse: true },
    );
  });

  it("returns no adapter when speech is unconfigured and rejects unknown providers honestly", () => {
    expect(resolveTtsProvider(fixture(null).env)).toBeNull();
    expect(resolveTtsProvider(fixture("none").env)).toBeNull();
    expect(() => resolveTtsProvider(fixture("elevenlabs").env)).toThrow(/Unknown TTS_PROVIDER.*cloudflare/);
  });

  it("hashes exactly text and voice into stable distinct cache keys", async () => {
    const first = await voiceSpeakCacheKey("hello", "luna");
    expect(first).toMatch(/^voice-tts\/[a-f0-9]{64}\.mp3$/);
    expect(await voiceSpeakCacheKey("hello", "luna")).toBe(first);
    expect(await voiceSpeakCacheKey("hello!", "luna")).not.toBe(first);
    expect(await voiceSpeakCacheKey("hello", "zeus")).not.toBe(first);
  });
});

describe("voice speak route", () => {
  it("returns audio/mpeg and stores a miss by the text/voice hash", async () => {
    const { env, run, objects } = fixture();
    const response = await handleVoiceRoutes(speakRequest({ text: "Hello there", voiceId: "luna" }), env);
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toBe("audio/mpeg");
    expect(response?.headers.get("x-shiba-tts-cache")).toBe("miss");
    expect(new Uint8Array(await response!.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]));
    const key = await voiceSpeakCacheKey("Hello there", "luna");
    expect(objects.has(key)).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("serves a repeat from R2 without calling the provider again", async () => {
    const { env, run } = fixture();
    const first = await handleVoiceRoutes(speakRequest({ text: "Cache me", voiceId: "luna" }), env);
    const second = await handleVoiceRoutes(speakRequest({ text: "Cache me", voiceId: "luna" }), env);
    expect(first?.headers.get("x-shiba-tts-cache")).toBe("miss");
    expect(second?.headers.get("x-shiba-tts-cache")).toBe("hit");
    expect(second?.status).toBe(200);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("keys the cache by voice as well as text", async () => {
    const { env, run } = fixture();
    await handleVoiceRoutes(speakRequest({ text: "Same text", voiceId: "luna" }), env);
    const other = await handleVoiceRoutes(speakRequest({ text: "Same text", voiceId: "zeus" }), env);
    expect(other?.headers.get("x-shiba-tts-cache")).toBe("miss");
    expect(run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenLastCalledWith(
      CLOUDFLARE_TTS_MODEL,
      { text: "Same text", speaker: "zeus", encoding: "mp3" },
      { returnRawResponse: true },
    );
  });

  it("rejects an unsupported provider voice before inference", async () => {
    const { env, run, bucket } = fixture();
    const response = await handleVoiceRoutes(speakRequest({ text: "hello", voiceId: "nova" }), env);
    expect(response?.status).toBe(400);
    expect(await response?.json()).toMatchObject({ ok: false, error: "Choose a valid voice id." });
    expect(run).not.toHaveBeenCalled();
    expect(vi.mocked(bucket.put)).not.toHaveBeenCalled();
  });

  it("uses the default voice when voiceId is omitted", async () => {
    const { env, run } = fixture();
    const response = await handleVoiceRoutes(speakRequest({ text: "Default voice" }), env);
    expect(response?.status).toBe(200);
    expect(run).toHaveBeenCalledWith(
      CLOUDFLARE_TTS_MODEL,
      { text: "Default voice", speaker: DEFAULT_TTS_VOICE, encoding: "mp3" },
      { returnRawResponse: true },
    );
  });

  it("returns an honest configuration error when no provider is configured", async () => {
    const { env, run, bucket } = fixture(null);
    const response = await handleVoiceRoutes(speakRequest({ text: "hello", voiceId: "luna" }), env);
    expect(response?.status).toBe(503);
    expect(await response?.json()).toMatchObject({ ok: false, error: expect.stringContaining("TTS_PROVIDER=cloudflare") });
    expect(run).not.toHaveBeenCalled();
    expect(vi.mocked(bucket.get)).not.toHaveBeenCalled();
  });

  it("returns an honest configuration error for an unknown provider", async () => {
    const { env, run } = fixture("unknown");
    const response = await handleVoiceRoutes(speakRequest({ text: "hello", voiceId: "luna" }), env);
    expect(response?.status).toBe(503);
    expect(await response?.json()).toMatchObject({ ok: false, error: expect.stringContaining("Unknown TTS_PROVIDER") });
    expect(run).not.toHaveBeenCalled();
  });

  it("returns an honest storage error when the R2 cache binding is unavailable", async () => {
    const { env, run } = fixture();
    delete (env as Partial<Env>).FILES;
    const response = await handleVoiceRoutes(speakRequest({ text: "hello", voiceId: "luna" }), env);
    expect(response?.status).toBe(503);
    expect(await response?.json()).toMatchObject({ ok: false, error: "Voice synthesis cache storage is not configured." });
    expect(run).not.toHaveBeenCalled();
  });

  it.each([
    ["invalid JSON", "not-json", 400],
    ["empty text", { text: "   ", voiceId: "luna" }, 400],
    ["invalid voice", { text: "hello", voiceId: "bad voice!" }, 400],
    ["too much text", { text: "x".repeat(MAX_TTS_CHARACTERS + 1), voiceId: "luna" }, 413],
  ])("rejects %s before synthesis", async (_label, body, status) => {
    const { env, run } = fixture();
    const response = await handleVoiceRoutes(speakRequest(body), env);
    expect(response?.status).toBe(status);
    expect(run).not.toHaveBeenCalled();
  });

  it("does not cache provider failures", async () => {
    const { env, run, bucket } = fixture();
    run.mockRejectedValueOnce(new Error("upstream exploded"));
    const response = await handleVoiceRoutes(speakRequest({ text: "hello", voiceId: "luna" }), env);
    expect(response?.status).toBe(502);
    expect(await response?.json()).toMatchObject({ ok: false, error: "upstream exploded" });
    expect(vi.mocked(bucket.put)).not.toHaveBeenCalled();
  });

  it("keeps POST-only shape", async () => {
    const { env, run } = fixture();
    const response = await handleVoiceRoutes(speakRequest({ text: "hello", voiceId: "luna" }, "GET"), env);
    expect(response?.status).toBe(405);
    expect(run).not.toHaveBeenCalled();
  });
});
