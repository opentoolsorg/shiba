import type { Env } from "./env.js";

export const CLOUDFLARE_TTS_MODEL = "@cf/deepgram/aura-2-en";
export const DEFAULT_TTS_VOICE = "luna";
export const MAX_TTS_CHARACTERS = 4000;
export const TTS_PROVIDER_IDS = ["cloudflare"] as const;
export const CLOUDFLARE_TTS_VOICES = [
  "amalthea", "andromeda", "apollo", "arcas", "aries", "asteria", "athena", "atlas", "aurora",
  "callista", "cora", "cordelia", "delia", "draco", "electra", "harmonia", "helena", "hera",
  "hermes", "hyperion", "iris", "janus", "juno", "jupiter", "luna", "mars", "minerva", "neptune",
  "odysseus", "ophelia", "orion", "orpheus", "pandora", "phoebe", "pluto", "saturn", "thalia",
  "theia", "vesta", "zeus",
] as const;

export type TtsProviderId = (typeof TTS_PROVIDER_IDS)[number];

/** One speech synthesis adapter. The returned bytes are always MP3 (`audio/mpeg`). */
export interface TtsProvider {
  readonly id: TtsProviderId;
  speak(text: string, voiceId: string): Promise<ArrayBuffer>;
}

export class TtsConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TtsConfigurationError";
  }
}

export class TtsInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TtsInputError";
  }
}

async function workersAiAudioBytes(result: unknown): Promise<ArrayBuffer> {
  if (result instanceof Response) {
    if (!result.ok) throw new Error(`Cloudflare Workers AI speech synthesis failed (${result.status}).`);
    return result.arrayBuffer();
  }
  if (result instanceof ReadableStream) return new Response(result).arrayBuffer();
  if (result instanceof ArrayBuffer) return result;
  if (result instanceof Uint8Array) return new Uint8Array(result).buffer;
  if (result && typeof result === "object" && "audio" in result && typeof result.audio === "string") {
    return Uint8Array.from(atob(result.audio), (char) => char.charCodeAt(0)).buffer;
  }
  throw new Error("Cloudflare Workers AI speech synthesis returned no audio.");
}

export class CloudflareWorkersAiTtsProvider implements TtsProvider {
  readonly id = "cloudflare" as const;

  constructor(private readonly env: Pick<Env, "AI">) {}

  async speak(text: string, voiceId: string): Promise<ArrayBuffer> {
    const speaker = CLOUDFLARE_TTS_VOICES.find((voice) => voice === voiceId);
    if (!speaker) {
      throw new TtsInputError("Choose a valid voice id.");
    }
    const result: unknown = await this.env.AI.run(
      CLOUDFLARE_TTS_MODEL,
      { text, speaker, encoding: "mp3" },
      { returnRawResponse: true },
    );
    const audio = await workersAiAudioBytes(result);
    if (audio.byteLength === 0) throw new Error("Cloudflare Workers AI speech synthesis returned empty audio.");
    return audio;
  }
}

/**
 * Selects the deployment's speech adapter. Unset/`none` means speech synthesis
 * is not configured; an unknown id is a deployment error, never a fallback.
 */
export function resolveTtsProvider(env: Pick<Env, "AI" | "TTS_PROVIDER">): TtsProvider | null {
  const id = env.TTS_PROVIDER?.trim().toLowerCase();
  if (!id || id === "none") return null;
  if (id === "cloudflare") return new CloudflareWorkersAiTtsProvider(env);
  throw new TtsConfigurationError(
    `Unknown TTS_PROVIDER "${id}". Supported providers: ${TTS_PROVIDER_IDS.join(", ")}.`,
  );
}

/** Exact cache identity: the input text and selected voice, encoded unambiguously before hashing. */
export async function voiceSpeakCacheKey(text: string, voiceId: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify({ text, voiceId })),
  );
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `voice-tts/${hex}.mp3`;
}
