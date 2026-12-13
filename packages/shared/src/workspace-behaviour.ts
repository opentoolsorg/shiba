import { z } from "zod";

/**
 * Workspace-level behaviour settings for AI employees: shared instructions,
 * a response style preset and a brand kit. Owners and admins edit them;
 * members read them. They shape how employees write; they never grant tools,
 * permissions or approval.
 */

export const WORKSPACE_INSTRUCTIONS_MAX_LENGTH = 4000;
export const WORKSPACE_BRAND_VOICE_MAX_LENGTH = 500;
export const WORKSPACE_BRAND_FONT_MAX_LENGTH = 80;
/** A logo is inlined into generated pages, so it stays small. */
export const WORKSPACE_BRAND_LOGO_MAX_BYTES = 64 * 1024;
export const WORKSPACE_BRAND_LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type WorkspaceBrandLogoType = (typeof WORKSPACE_BRAND_LOGO_TYPES)[number];

export const RESPONSE_STYLE_PRESETS = ["direct", "balanced", "friendly"] as const;
export type ResponseStylePreset = (typeof RESPONSE_STYLE_PRESETS)[number];
export const DEFAULT_RESPONSE_STYLE: ResponseStylePreset = "balanced";
export const isResponseStylePreset = (value: unknown): value is ResponseStylePreset =>
  typeof value === "string" && (RESPONSE_STYLE_PRESETS as readonly string[]).includes(value);

/** Label, one-line description for the picker, and the guidance employees receive. */
export const RESPONSE_STYLE_GUIDANCE: Record<ResponseStylePreset, { label: string; description: string; guidance: string }> = {
  direct: {
    label: "Direct",
    description: "Short answers, the conclusion first, no small talk.",
    guidance: "Lead with the answer or decision. Keep replies short and concrete. Skip greetings, filler and restating the question. Use lists only when they make the answer faster to scan.",
  },
  balanced: {
    label: "Balanced",
    description: "Clear and complete, with brief context where it helps.",
    guidance: "Answer clearly, then add only the context a reader needs to act. Use a neutral, professional tone and plain words.",
  },
  friendly: {
    label: "Friendly",
    description: "Warm and conversational, still clear about next steps.",
    guidance: "Write in a warm, conversational tone and acknowledge the person's situation briefly. Stay clear and accurate, and end with a concrete next step when there is one.",
  },
};

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
/** Font family names are inlined into CSS, so only plain name characters pass. */
const FONT_FAMILY = /^[A-Za-z0-9][A-Za-z0-9 -]*$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: Rejects control bytes in operator-entered text.
const CONTROL_EXCEPT_NEWLINE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;

export interface WorkspaceBrandLogo {
  mime: WorkspaceBrandLogoType;
  bytes: number;
  sha256: string;
  uploadedAt: number;
}

export interface WorkspaceBrandKit {
  primaryColor?: string;
  accentColor?: string;
  fontFamily?: string;
  voice?: string;
  logo?: WorkspaceBrandLogo;
}

export interface WorkspaceBehaviourSettings {
  instructions: string;
  responseStyle: ResponseStylePreset;
  brand: WorkspaceBrandKit;
  /** 0 until the first save. Writes must send the version they read. */
  version: number;
  updatedAt: number | null;
  updatedBy: string | null;
}

export interface WorkspaceBehaviourResponse {
  settings: WorkspaceBehaviourSettings;
  /** True for workspace owners/admins and the personal workspace operator. */
  canEdit: boolean;
}

const optionalText = (max: number, pattern?: RegExp, message?: string) =>
  z.string().trim().max(max).refine((value) => !pattern || value === "" || pattern.test(value), message ?? "Invalid value.");

export const workspaceBehaviourUpdateSchema = z.object({
  expectedVersion: z.number().int().min(0),
  instructions: z.string().max(WORKSPACE_INSTRUCTIONS_MAX_LENGTH, `Workspace instructions must be at most ${WORKSPACE_INSTRUCTIONS_MAX_LENGTH} characters.`)
    .refine((value) => !CONTROL_EXCEPT_NEWLINE.test(value), "Workspace instructions contain control characters."),
  responseStyle: z.enum(RESPONSE_STYLE_PRESETS),
  brand: z.object({
    primaryColor: optionalText(7, HEX_COLOR, "Brand colors must be 6-digit hex values like #1a2b3c."),
    accentColor: optionalText(7, HEX_COLOR, "Brand colors must be 6-digit hex values like #1a2b3c."),
    fontFamily: optionalText(WORKSPACE_BRAND_FONT_MAX_LENGTH, FONT_FAMILY, "Use a plain font family name: letters, digits, spaces and hyphens."),
    voice: z.string().trim().max(WORKSPACE_BRAND_VOICE_MAX_LENGTH, `The voice note must be at most ${WORKSPACE_BRAND_VOICE_MAX_LENGTH} characters.`)
      .refine((value) => !CONTROL_EXCEPT_NEWLINE.test(value), "The voice note contains control characters."),
  }).strict(),
}).strict();
export type WorkspaceBehaviourUpdate = z.infer<typeof workspaceBehaviourUpdateSchema>;

/** Memory export formats offered to the memory owner. */
export const MEMORY_EXPORT_FORMATS = ["json", "markdown"] as const;
export type MemoryExportFormat = (typeof MEMORY_EXPORT_FORMATS)[number];
/** The exact phrase the dashboard asks the owner to type before a wipe. */
export const MEMORY_WIPE_CONFIRMATION = "wipe my memory";
