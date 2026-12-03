import type { Env } from "./env.js";
import { isAuthorizedRequest } from "./request-auth.js";
import { redactSecrets } from "./security.js";
import {
  DEFAULT_TTS_VOICE,
  MAX_TTS_CHARACTERS,
  TtsConfigurationError,
  TtsInputError,
  resolveTtsProvider,
  voiceSpeakCacheKey,
} from "./voice-tts.js";

export const WHISPER_MODEL = "@cf/openai/whisper-large-v3-turbo";
export const MAX_VOICE_BYTES = 25 * 1024 * 1024;

function jsonError(error: string, status: number): Response {
  return Response.json({ ok: false, error }, { status });
}

function audioResponse(audio: ArrayBuffer, cache: "hit" | "miss"): Response {
  return new Response(audio, {
    headers: {
      "Content-Type": "audio/mpeg",
      "Content-Length": String(audio.byteLength),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Shiba-TTS-Cache": cache,
    },
  });
}

async function handleTranscribe(request: Request, env: Env): Promise<Response> {
  const contentType = request.headers.get("content-type") ?? "";
  let audio: ArrayBuffer;
  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData();
    const file = form.get("audio");
    if (!(file instanceof File)) {
      return jsonError("Missing audio file.", 400);
    }
    audio = await file.arrayBuffer();
  } else {
    audio = await request.arrayBuffer();
  }
  if (audio.byteLength === 0) {
    return jsonError("Audio body is empty.", 400);
  }
  if (audio.byteLength > MAX_VOICE_BYTES) {
    return jsonError("Audio must be at most 25 MB.", 413);
  }
  try {
    const bytes = new Uint8Array(audio);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    const result = await env.AI.run(WHISPER_MODEL, { audio: btoa(binary) });
    const text = typeof (result as { text?: string }).text === "string" ? (result as { text: string }).text : "";
    return Response.json({ ok: true, text: text.trim() });
  } catch (error) {
    return jsonError(redactSecrets(error instanceof Error ? error.message : String(error)), 502);
  }
}

async function parseSpeakInput(request: Request): Promise<{ text: string; voiceId: string } | Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Request body is not valid JSON.", 400);
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return jsonError("Request body must be a JSON object.", 400);
  }
  const input = body as { text?: unknown; voiceId?: unknown };
  if (typeof input.text !== "string") {
    return jsonError("Missing text to speak.", 400);
  }
  const text = input.text;
  if (text.trim().length === 0) {
    return jsonError("Text to speak is empty.", 400);
  }
  if (Array.from(text).length > MAX_TTS_CHARACTERS) {
    return jsonError(`Text must be at most ${MAX_TTS_CHARACTERS} characters.`, 413);
  }
  if (input.voiceId !== undefined && typeof input.voiceId !== "string") {
    return jsonError("voiceId must be a string.", 400);
  }
  const voiceId = (input.voiceId as string | undefined)?.trim().toLowerCase() || DEFAULT_TTS_VOICE;
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(voiceId)) {
    return jsonError("Choose a valid voice id.", 400);
  }
  return { text, voiceId };
}

async function handleSpeak(request: Request, env: Env): Promise<Response> {
  const input = await parseSpeakInput(request);
  if (input instanceof Response) return input;

  let provider: ReturnType<typeof resolveTtsProvider>;
  try {
    provider = resolveTtsProvider(env);
  } catch (error) {
    if (error instanceof TtsConfigurationError) return jsonError(error.message, 503);
    throw error;
  }
  if (!provider) {
    return jsonError("Voice synthesis is not configured on this deployment. Set TTS_PROVIDER=cloudflare.", 503);
  }
  if (!env.FILES) {
    return jsonError("Voice synthesis cache storage is not configured.", 503);
  }

  try {
    const key = await voiceSpeakCacheKey(input.text, input.voiceId);
    const cached = await env.FILES.get(key);
    if (cached) {
      const audio = await cached.arrayBuffer();
      if (audio.byteLength > 0) return audioResponse(audio, "hit");
    }

    const audio = await provider.speak(input.text, input.voiceId);
    if (audio.byteLength === 0) return jsonError("Speech synthesis returned no audio.", 502);
    await env.FILES.put(key, audio, {
      httpMetadata: { contentType: "audio/mpeg" },
      customMetadata: { kind: "voice-tts-cache", provider: provider.id, voiceId: input.voiceId },
    });
    return audioResponse(audio, "miss");
  } catch (error) {
    if (error instanceof TtsInputError) return jsonError(error.message, 400);
    return jsonError(redactSecrets(error instanceof Error ? error.message : String(error)), 502);
  }
}

export async function handleVoiceRoutes(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  const transcribe = url.pathname === "/api/voice/transcribe";
  const speak = url.pathname === "/api/voice/speak";
  if (!transcribe && !speak) return null;
  if (!(await isAuthorizedRequest(request, env))) {
    return Response.json({ error: "Authentication required." }, { status: 401 });
  }
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed." }, { status: 405 });
  }
  return transcribe ? handleTranscribe(request, env) : handleSpeak(request, env);
}
