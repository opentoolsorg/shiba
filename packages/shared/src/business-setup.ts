import { z } from "zod";
import { AGENT_JOB_KINDS } from "./agent-jobs.js";
import { WORKSPACE_BRAND_VOICE_MAX_LENGTH } from "./workspace-behaviour.js";

/**
 * The first setup of a team workspace: what kind of business it is, and what it gets for that.
 * A pack names first jobs and employees that already exist. It connects no app and grants no tool.
 */
export const BUSINESS_TYPES = [
  "agencies",
  "e-commerce",
  "consulting-coaching",
  "local-business",
  "engineering-teams",
  "other",
] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];

/** A ready-made job, or a plain chat with an employee. "seo_refresh" needs an export first, so it is not a first step. */
export const FIRST_WORK_IDS = [...AGENT_JOB_KINDS.filter((kind) => kind !== "seo_refresh"), "chat"] as const;
export type FirstWorkId = Exclude<(typeof AGENT_JOB_KINDS)[number], "seo_refresh"> | "chat";

export interface StarterPack {
  name: string;
  example: string;
  /** First jobs, the most useful one first. */
  jobs: readonly Exclude<FirstWorkId, "chat">[];
  /** Ids in AGENT_TEMPLATES. */
  employees: readonly string[];
  /** The app that most often holds this kind of work. */
  firstApp: string;
}

export const STARTER_PACKS: Record<BusinessType, StarterPack> = {
  agencies: {
    name: "Agency",
    example: "Client work, reports and campaigns",
    jobs: ["call_followup", "ad_report", "meeting_prep"],
    employees: ["client-report-writer", "proposal-writer", "slack-digester"],
    firstApp: "Slack or Google Drive",
  },
  "e-commerce": {
    name: "Online shop",
    example: "Products, orders and customers",
    jobs: ["content_draft", "data_question", "ad_report"],
    employees: ["product-copywriter", "customer-reply-writer", "competitor-watch"],
    firstApp: "Gmail or Google Drive",
  },
  "consulting-coaching": {
    name: "Consultant or coach",
    example: "Clients, calls and proposals",
    jobs: ["meeting_prep", "call_followup", "content_draft"],
    employees: ["intake-brief-writer", "proposal-writer"],
    firstApp: "Google Calendar or Gmail",
  },
  "local-business": {
    name: "Local business",
    example: "Bookings, quotes and reviews",
    jobs: ["content_draft", "seo_brief", "data_question"],
    employees: ["review-reply-writer", "quote-follow-up-writer"],
    firstApp: "Gmail or Google Calendar",
  },
  "engineering-teams": {
    name: "Software company",
    example: "Product, code and support",
    jobs: ["meeting_prep", "data_question", "content_draft"],
    employees: ["pr-reviewer", "standup-summarizer", "support-triage"],
    firstApp: "GitHub or Slack",
  },
  other: {
    name: "Something else",
    example: "A mix, or not in this list",
    jobs: ["call_followup", "content_draft", "data_question"],
    employees: ["customer-reply-writer", "slack-digester"],
    firstApp: "the app that holds the work",
  },
};

export const BUSINESS_ABOUT_MAX_CHARS = 1_500;
export const BUSINESS_WEBSITE_MAX_CHARS = 2_000;

export const businessDraftInputSchema = z.object({ website: z.string().trim().min(1).max(BUSINESS_WEBSITE_MAX_CHARS) }).strict();

/** Text that a person can correct before anything is saved. */
export interface BusinessDraft {
  about: string;
  voice: string;
  /** Why a field is empty, or null. */
  note: string | null;
}

export const businessSetupInputSchema = z
  .object({
    type: z.enum(BUSINESS_TYPES),
    website: z.string().trim().max(BUSINESS_WEBSITE_MAX_CHARS).default(""),
    firstWork: z.enum(FIRST_WORK_IDS as unknown as readonly [FirstWorkId, ...FirstWorkId[]]),
    about: z.string().trim().max(BUSINESS_ABOUT_MAX_CHARS).default(""),
    voice: z.string().trim().max(WORKSPACE_BRAND_VOICE_MAX_LENGTH).default(""),
    employees: z.array(z.string().max(80)).max(6).default([]),
  })
  .strict();
export type BusinessSetupInput = z.infer<typeof businessSetupInputSchema>;

export interface WorkspaceBusiness {
  type: BusinessType;
  website: string;
  firstWork: FirstWorkId;
}
