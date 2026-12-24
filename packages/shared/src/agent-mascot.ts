/**
 * The look of an AI employee: one member of the Shiba crew. Part choices travel
 * with a custom agent, so the ids are frozen. They are older than the crew art,
 * and some of them name an earlier drawing.
 * - `color` is the coat.
 * - `eyes` are the eyes on the visor.
 * - `acc` is the thing to wear, for example `megaphone` is a red beret.
 * - `shape` is a small mark, for example `round` is a collar with a bell.
 * The dashboard draws the parts (`apps/frontend/src/components/AgentMascot.tsx`)
 * and gives each one a label that says what a person sees.
 */
import { COATS } from "./crew-art.js";

export const AGENT_MASCOT_SHAPES = [
  "round", "bean", "pointed", "cloud", "hex", "squircle", "pebble", "egg", "capsule",
] as const;
export type AgentMascotShape = (typeof AGENT_MASCOT_SHAPES)[number];

export const AGENT_MASCOT_EYES = [
  "pill", "big", "happy", "wink", "surprised", "squint", "sleepy", "heart", "star", "code",
] as const;
export type AgentMascotEyes = (typeof AGENT_MASCOT_EYES)[number];

/** Resting faces used for shuffle and automatic assignment — friendly by default. */
export const AGENT_MASCOT_FRIENDLY_EYES = [
  "pill", "big", "happy", "wink", "surprised", "heart", "star",
] as const satisfies readonly AgentMascotEyes[];

export const AGENT_MASCOT_ACCS = [
  "none", "pen", "wrench", "coffee", "loupe", "megaphone", "clipboard", "compass", "headset", "chart",
  "list", "bag", "check",
] as const;
export type AgentMascotAcc = (typeof AGENT_MASCOT_ACCS)[number];

/** The coats of the crew on the website, then natural and dyed coats. Stored as hex. */
export const AGENT_MASCOT_FURS = [
  { id: "orange", label: "Orange", hex: COATS.main },
  { id: "honey", label: "Honey", hex: COATS.marketing },
  { id: "leaf", label: "Leaf", hex: COATS.operations },
  { id: "lilac", label: "Lilac", hex: COATS.research },
  { id: "blue", label: "Blue", hex: COATS.engineering },
  { id: "rose", label: "Rose", hex: COATS.sales },
  { id: "teal", label: "Teal", hex: COATS.support },
  { id: "cream", label: "Cream", hex: "#f4e2c4" },
  { id: "sesame", label: "Sesame", hex: "#c4a574" },
  { id: "red", label: "Red", hex: "#a65a3a" },
  { id: "cocoa", label: "Cocoa", hex: "#6b4a32" },
  { id: "white", label: "White", hex: "#f7f1e6" },
  { id: "black", label: "Black", hex: "#3a342e" },
  { id: "coral", label: "Coral", hex: "#e07a5f" },
  { id: "moss", label: "Moss", hex: "#6e8b6a" },
  { id: "dusk", label: "Dusk", hex: "#6e7ca8" },
  { id: "ink", label: "Ink", hex: "#2a3138" },
  { id: "sky", label: "Sky", hex: "#7ec8e3" },
  { id: "navy", label: "Navy", hex: "#2c3e6b" },
  { id: "pink", label: "Pink", hex: "#e8a0bf" },
  { id: "wine", label: "Wine", hex: "#7a3b52" },
  { id: "sand", label: "Sand", hex: "#ddc9a3" },
  { id: "gray", label: "Gray", hex: "#9a948c" },
  { id: "lime", label: "Lime", hex: "#b5d86a" },
  { id: "indigo", label: "Indigo", hex: "#5c6bc0" },
] as const;
export type AgentMascotFurId = (typeof AGENT_MASCOT_FURS)[number]["id"];

/** Coats for an agent when nobody chose a look. Orange is not here: it is the coat of Shiba itself. */
export const AGENT_MASCOT_BRAND_FURS = [
  "honey", "leaf", "lilac", "blue", "rose", "teal", "cream", "sesame", "sand", "gray", "sky", "pink",
  "red", "cocoa", "moss", "dusk",
] as const satisfies readonly AgentMascotFurId[];

export const CUSTOM_AGENT_MASCOT_PRESETS = ["hero", "climbing", "riding", "sleeping", "sunglasses"] as const;
export type CustomAgentMascotPreset = (typeof CUSTOM_AGENT_MASCOT_PRESETS)[number];

export interface AgentMascotLook {
  shape: AgentMascotShape;
  /** Coat color as `#rrggbb`. */
  color: string;
  eyes: AgentMascotEyes;
  acc: AgentMascotAcc;
}

/** Shiba itself: the main character of the website, with the orange coat. */
export const SHIBA_MASCOT_LOOK: AgentMascotLook = { shape: "pointed", color: COATS.main, eyes: "pill", acc: "none" };

/** One-click avatar recipes in the agent editor (OpenBot-style starters). */
export const AGENT_MASCOT_STARTER_LOOKS: ReadonlyArray<{ id: string; label: string; look: AgentMascotLook }> = [
  { id: "classic", label: "Classic", look: { shape: "squircle", color: "#c4a574", eyes: "happy", acc: "none" } },
  { id: "coder", label: "Coder", look: { shape: "hex", color: COATS.engineering, eyes: "code", acc: "wrench" } },
  { id: "cheer", label: "Cheerful", look: { shape: "round", color: COATS.sales, eyes: "big", acc: "none" } },
  { id: "researcher", label: "Scout", look: { shape: "cloud", color: COATS.research, eyes: "surprised", acc: "loupe" } },
  { id: "host", label: "Host", look: { shape: "bean", color: "#f4e2c4", eyes: "wink", acc: "chart" } },
  { id: "lead", label: "Lead", look: { shape: "squircle", color: COATS.support, eyes: "star", acc: "clipboard" } },
  { id: "pebble-sky", label: "Sky", look: { shape: "pebble", color: "#7ec8e3", eyes: "pill", acc: "compass" } },
  { id: "egg-lime", label: "Bright", look: { shape: "egg", color: COATS.operations, eyes: "heart", acc: "pen" } },
];

const HEX = /^#[0-9a-f]{6}$/;

/** The coats of the roles that the website does not show. */
const APP_COATS = {
  product: "#8fa0e8", design: "#f3a9cf", qa: "#c9ab7c", custom: "#cbbfb2", gtm: "#b8b47c", hr: "#f3dcbc", finance: "#a7b0b8",
} as const;

/** A template has the coat of its job, so it looks like that job on the website. */
const TEMPLATE_LOOKS: Record<string, AgentMascotLook> = {
  "coding-coworker": { shape: "pointed", color: COATS.engineering, eyes: "happy", acc: "wrench" },
  "slack-digester": { shape: "round", color: COATS.operations, eyes: "sleepy", acc: "coffee" },
  "pr-reviewer": { shape: "hex", color: COATS.engineering, eyes: "squint", acc: "loupe" },
  "standup-summarizer": { shape: "bean", color: COATS.operations, eyes: "happy", acc: "clipboard" },
  "product-spec-writer": { shape: "squircle", color: APP_COATS.product, eyes: "squint", acc: "list" },
  "sales-report": { shape: "bean", color: COATS.sales, eyes: "happy", acc: "chart" },
  "prototype-builder": { shape: "cloud", color: APP_COATS.design, eyes: "big", acc: "check" },
  "competitor-watch": { shape: "hex", color: COATS.research, eyes: "surprised", acc: "loupe" },
  "support-triage": { shape: "egg", color: COATS.support, eyes: "happy", acc: "headset" },
  "slack-coworker": { shape: "squircle", color: "#f4e2c4", eyes: "wink", acc: "none" },
  "roster-manager": { shape: "bean", color: APP_COATS.hr, eyes: "pill", acc: "clipboard" },
  "reason-engineering-lead": { shape: "capsule", color: COATS.engineering, eyes: "code", acc: "compass" },
  "client-report-writer": { shape: "capsule", color: COATS.marketing, eyes: "happy", acc: "chart" },
  "proposal-writer": { shape: "round", color: COATS.sales, eyes: "squint", acc: "pen" },
  "intake-brief-writer": { shape: "egg", color: COATS.operations, eyes: "big", acc: "list" },
  "product-copywriter": { shape: "cloud", color: COATS.marketing, eyes: "wink", acc: "pen" },
  "customer-reply-writer": { shape: "round", color: COATS.support, eyes: "big", acc: "headset" },
  "review-reply-writer": { shape: "bean", color: COATS.support, eyes: "star", acc: "check" },
  "quote-follow-up-writer": { shape: "hex", color: COATS.sales, eyes: "pill", acc: "clipboard" },
  "social-post-writer": { shape: "squircle", color: COATS.marketing, eyes: "star", acc: "megaphone" },
  "enquiry-reply-writer": { shape: "round", color: COATS.sales, eyes: "happy", acc: "headset" },
  "estimate-writer": { shape: "hex", color: APP_COATS.finance, eyes: "squint", acc: "list" },
  "payment-reminder-writer": { shape: "bean", color: APP_COATS.finance, eyes: "pill", acc: "clipboard" },
  "client-update-writer": { shape: "capsule", color: COATS.operations, eyes: "happy", acc: "pen" },
  "document-request-writer": { shape: "squircle", color: COATS.operations, eyes: "pill", acc: "list" },
  "listing-writer": { shape: "pebble", color: COATS.marketing, eyes: "big", acc: "pen" },
  "viewing-notes-writer": { shape: "egg", color: COATS.sales, eyes: "wink", acc: "clipboard" },
  "front-desk-writer": { shape: "cloud", color: COATS.support, eyes: "happy", acc: "headset" },
  "notice-writer": { shape: "pebble", color: COATS.operations, eyes: "big", acc: "megaphone" },
  "procedure-writer": { shape: "hex", color: COATS.operations, eyes: "squint", acc: "check" },
  "lesson-planner": { shape: "egg", color: APP_COATS.product, eyes: "star", acc: "pen" },
  "itinerary-writer": { shape: "pebble", color: COATS.support, eyes: "wink", acc: "compass" },
  "supplier-message-writer": { shape: "bean", color: COATS.operations, eyes: "wink", acc: "list" },
  "job-ad-writer": { shape: "round", color: APP_COATS.hr, eyes: "happy", acc: "pen" },
  "notes-to-tasks-writer": { shape: "squircle", color: COATS.operations, eyes: "squint", acc: "check" },
};

/**
 * One look for each role. The six roles that the website shows have the same
 * coat, eyes and headwear there (`COATS` and `CREW_WEAR` in `crew-art.ts`), so
 * one job looks the same in both places. The other roles are in the app only.
 */
export const AGENT_MASCOT_ROLE_LOOKS: Record<string, AgentMascotLook> = {
  engineering: { shape: "pointed", color: COATS.engineering, eyes: "pill", acc: "wrench" },
  marketing: { shape: "pointed", color: COATS.marketing, eyes: "pill", acc: "megaphone" },
  sales: { shape: "pointed", color: COATS.sales, eyes: "pill", acc: "none" },
  research: { shape: "pointed", color: COATS.research, eyes: "pill", acc: "loupe" },
  operations: { shape: "pointed", color: COATS.operations, eyes: "pill", acc: "coffee" },
  support: { shape: "pointed", color: COATS.support, eyes: "pill", acc: "headset" },
  product: { shape: "pointed", color: APP_COATS.product, eyes: "pill", acc: "list" },
  design: { shape: "pointed", color: APP_COATS.design, eyes: "star", acc: "pen" },
  qa: { shape: "pointed", color: APP_COATS.qa, eyes: "pill", acc: "check" },
  custom: { shape: "pointed", color: APP_COATS.custom, eyes: "wink", acc: "none" },
  gtm: { shape: "pointed", color: APP_COATS.gtm, eyes: "happy", acc: "compass" },
  hr: { shape: "pointed", color: APP_COATS.hr, eyes: "happy", acc: "bag" },
  finance: { shape: "pointed", color: APP_COATS.finance, eyes: "pill", acc: "chart" },
};

const ROLE_LOOKS = AGENT_MASCOT_ROLE_LOOKS;

/** Each saved sticker preset has its own look. */
export const MASCOT_PRESET_LOOKS: Record<CustomAgentMascotPreset, AgentMascotLook> = {
  hero: TEMPLATE_LOOKS["coding-coworker"]!,
  climbing: TEMPLATE_LOOKS["product-spec-writer"]!,
  riding: TEMPLATE_LOOKS["prototype-builder"]!,
  sleeping: TEMPLATE_LOOKS["slack-digester"]!,
  sunglasses: TEMPLATE_LOOKS["pr-reviewer"]!,
};

const NAMED_LOOKS: Record<string, AgentMascotLook> = {
  ...TEMPLATE_LOOKS,
  shiba: SHIBA_MASCOT_LOOK,
  "workspace-chief": SHIBA_MASCOT_LOOK,
};

function oneOf<T extends string>(values: readonly T[], input: unknown): T | undefined {
  return typeof input === "string" && (values as readonly string[]).includes(input) ? input as T : undefined;
}

export function normalizeMascotColor(input: unknown): string | undefined {
  if (typeof input !== "string") return undefined;
  const value = input.trim().toLowerCase();
  const named = AGENT_MASCOT_FURS.find((fur) => fur.id === value || fur.hex === value);
  if (named) return named.hex;
  return HEX.test(value) ? value : undefined;
}

/** Coerce a stored look. Invalid parts fall back; a non-object does not invent a face. */
export function normalizeAgentMascotLook(input: unknown): AgentMascotLook | undefined {
  if (!input || typeof input !== "object") return undefined;
  const raw = input as Record<string, unknown>;
  const shape = oneOf(AGENT_MASCOT_SHAPES, raw.shape);
  const eyes = oneOf(AGENT_MASCOT_EYES, raw.eyes);
  const acc = oneOf(AGENT_MASCOT_ACCS, raw.acc);
  const color = normalizeMascotColor(raw.color);
  if (!shape && !eyes && !acc && !color) return undefined;
  return {
    shape: shape ?? "round",
    color: color ?? "#f4e2c4",
    eyes: eyes ?? "pill",
    acc: acc ?? "none",
  };
}

function mix(seed: string, salt: number): number {
  let value = salt >>> 0;
  for (let index = 0; index < seed.length; index += 1) {
    value = (Math.imul(value, 33) + seed.charCodeAt(index) + salt) >>> 0;
  }
  return value;
}

function brandFur(index: number): (typeof AGENT_MASCOT_FURS)[number] {
  const id = AGENT_MASCOT_BRAND_FURS[index % AGENT_MASCOT_BRAND_FURS.length]!;
  return AGENT_MASCOT_FURS.find((fur) => fur.id === id)!;
}

function hashLook(id: string): AgentMascotLook {
  const fur = brandFur(mix(id, 1));
  return {
    shape: AGENT_MASCOT_SHAPES[mix(id, 3) % AGENT_MASCOT_SHAPES.length]!,
    color: fur.hex,
    eyes: AGENT_MASCOT_FRIENDLY_EYES[mix(id, 5) % AGENT_MASCOT_FRIENDLY_EYES.length]!,
    acc: AGENT_MASCOT_ACCS[mix(id, 9) % AGENT_MASCOT_ACCS.length]!,
  };
}

/** Template id wins, then employee role, then a stable hash so strangers do not share a face. */
export function defaultLookFor(id: string, role?: string): AgentMascotLook {
  const named = Object.hasOwn(NAMED_LOOKS, id) ? NAMED_LOOKS[id] : undefined;
  if (named) return named;
  const roleLook = role && role !== "custom" && Object.hasOwn(ROLE_LOOKS, role) ? ROLE_LOOKS[role] : undefined;
  if (roleLook) return roleLook;
  return hashLook(id);
}

export function mascotLookForPreset(preset: CustomAgentMascotPreset): AgentMascotLook {
  return MASCOT_PRESET_LOOKS[preset];
}

export function resolveAgentMascotLook(input: {
  id: string;
  role?: string;
  fallbackId?: string;
  preset?: CustomAgentMascotPreset | null;
  look?: unknown;
}): AgentMascotLook {
  if (input.look && typeof input.look === "object") {
    const raw = input.look as Record<string, unknown>;
    const shape = oneOf(AGENT_MASCOT_SHAPES, raw.shape);
    const color = normalizeMascotColor(raw.color);
    const eyes = oneOf(AGENT_MASCOT_EYES, raw.eyes);
    const acc = oneOf(AGENT_MASCOT_ACCS, raw.acc);
    if (shape && color && eyes && acc) return { shape, color, eyes, acc };
  }
  if (input.preset && (CUSTOM_AGENT_MASCOT_PRESETS as readonly string[]).includes(input.preset)) {
    return MASCOT_PRESET_LOOKS[input.preset];
  }
  const named = Object.hasOwn(NAMED_LOOKS, input.id) ? NAMED_LOOKS[input.id] : undefined;
  if (named) return named;
  const roleLook = input.role && input.role !== "custom" && Object.hasOwn(ROLE_LOOKS, input.role) ? ROLE_LOOKS[input.role] : undefined;
  if (roleLook) return roleLook;
  return hashLook(input.fallbackId ?? input.id);
}

export function formLook(shape: string, color: string, eyes: string, acc: string): AgentMascotLook | undefined {
  if (!shape && !color && !eyes && !acc) return undefined;
  return normalizeAgentMascotLook({ shape, color, eyes, acc });
}

/** Random friendly avatar; optional seed keeps choices stable for a given string. */
export function randomMascotLook(seed?: string): AgentMascotLook {
  const pick = <T,>(items: readonly T[], salt: number) => (
    seed ? items[mix(seed, salt) % items.length]! : items[Math.floor(Math.random() * items.length)]!
  );
  return {
    shape: pick(AGENT_MASCOT_SHAPES, 3),
    color: pick(AGENT_MASCOT_FURS.map((fur) => fur.hex), 1),
    eyes: pick(AGENT_MASCOT_FRIENDLY_EYES, 5),
    acc: pick(AGENT_MASCOT_ACCS, 9),
  };
}
