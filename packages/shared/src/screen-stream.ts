import { z } from "zod";

/** Bounded SSE/MJPEG-over-JSON live desktop stream contract. */
export const SCREEN_STREAM_LIMITS = {
  durationMs: 25_000,
  fps: 5,
  maxFrames: 125,
  maxFrameBytes: 180_000,
  maxFrameBase64Chars: 240_000,
} as const;

export const screenStreamFrameSchema = z.object({
  type: z.literal("frame"),
  sequence: z.number().int().positive().max(SCREEN_STREAM_LIMITS.maxFrames),
  at: z.number().int().positive(),
  width: z.number().int().positive().max(4096),
  height: z.number().int().positive().max(4096),
  jpegBase64: z.string().min(8).max(SCREEN_STREAM_LIMITS.maxFrameBase64Chars).regex(/^\/9j\//),
}).strict();
export type ScreenStreamFrame = z.infer<typeof screenStreamFrameSchema>;

export const screenStreamEndSchema = z.object({
  type: z.literal("end"),
  reason: z.enum(["duration", "closed", "unavailable"]),
  sequence: z.number().int().nonnegative().max(SCREEN_STREAM_LIMITS.maxFrames),
}).strict();
export type ScreenStreamEnd = z.infer<typeof screenStreamEndSchema>;

export function parseScreenStreamLine(line: string): ScreenStreamFrame | ScreenStreamEnd | null {
  if (line.length > SCREEN_STREAM_LIMITS.maxFrameBase64Chars + 512) return null;
  try {
    const value = JSON.parse(line) as unknown;
    const frame = screenStreamFrameSchema.safeParse(value);
    if (frame.success) return frame.data;
    const end = screenStreamEndSchema.safeParse(value);
    return end.success ? end.data : null;
  } catch {
    return null;
  }
}
