import { z } from "zod";
import { AGENT_JOB_KINDS } from "./agent-jobs.js";
import { WORKSPACE_BRAND_VOICE_MAX_LENGTH } from "./workspace-behaviour.js";

/**
 * The first setup of a team workspace: what kind of business it is, and what it gets for that.
 * A pack names first jobs and employees that already exist. It connects no app and grants no tool.
 * The words that belong to a pack, such as its rules and its example messages, are in business-kits.ts.
 */
export const BUSINESS_TYPES = [
  "home-services",
  "e-commerce",
  "restaurants",
  "health-practices",
  "beauty-fitness",
  "real-estate",
  "accounting-finance",
  "law-offices",
  "education-childcare",
  "agencies",
  "consulting-coaching",
  "engineering-teams",
  "travel-events",
  "makers-wholesale",
  "local-business",
  "other",
] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];

/** The types that a new setup offers. "Local business" stays for the workspaces that already chose it. */
export const OFFERED_BUSINESS_TYPES: readonly BusinessType[] = BUSINESS_TYPES.filter((type) => type !== "local-business");

/** A ready-made job, or a plain chat with an employee. "seo_refresh" needs an export first, so it is not a first step. */
export const FIRST_WORK_IDS = [...AGENT_JOB_KINDS.filter((kind) => kind !== "seo_refresh"), "chat"] as const;
export type FirstWorkId = Exclude<(typeof AGENT_JOB_KINDS)[number], "seo_refresh"> | "chat";

export interface StarterPack {
  name: string;
  example: string;
  /** First jobs, the most useful one first. */
  jobs: readonly Exclude<FirstWorkId, "chat">[];
  /** Ids in AGENT_TEMPLATES, the most useful one first. */
  employees: readonly string[];
  /** The app that most often holds this kind of work. */
  firstApp: string;
}

export const STARTER_PACKS: Record<BusinessType, StarterPack> = {
  "home-services": {
    name: "Home services and trades",
    example: "Repairs, building, cleaning and gardens",
    jobs: ["content_draft", "data_question", "seo_brief"],
    employees: ["estimate-writer", "quote-follow-up-writer", "enquiry-reply-writer", "payment-reminder-writer"],
    firstApp: "Gmail or Google Calendar",
  },
  "e-commerce": {
    name: "Shop or online shop",
    example: "Products, orders and customers",
    jobs: ["content_draft", "data_question", "ad_report"],
    employees: ["customer-reply-writer", "product-copywriter", "social-post-writer"],
    firstApp: "Gmail or Google Drive",
  },
  restaurants: {
    name: "Restaurant, cafe or food",
    example: "Guests, menus and group bookings",
    jobs: ["content_draft", "data_question", "seo_brief"],
    employees: ["review-reply-writer", "social-post-writer", "enquiry-reply-writer"],
    firstApp: "Gmail or Google Calendar",
  },
  "health-practices": {
    name: "Clinic or health practice",
    example: "Front desk, notices and reviews",
    jobs: ["content_draft", "seo_brief", "data_question"],
    employees: ["front-desk-writer", "notice-writer", "review-reply-writer"],
    firstApp: "Google Drive",
  },
  "beauty-fitness": {
    name: "Salon, spa or gym",
    example: "Bookings, offers and classes",
    jobs: ["content_draft", "data_question", "seo_brief"],
    employees: ["enquiry-reply-writer", "social-post-writer", "review-reply-writer"],
    firstApp: "Google Calendar or Gmail",
  },
  "real-estate": {
    name: "Real estate and property",
    example: "Listings, viewings and tenants",
    jobs: ["content_draft", "call_followup", "meeting_prep"],
    employees: ["listing-writer", "enquiry-reply-writer", "viewing-notes-writer"],
    firstApp: "Gmail or Google Calendar",
  },
  "accounting-finance": {
    name: "Accounting, tax or insurance",
    example: "Missing papers, updates and deadlines",
    jobs: ["meeting_prep", "call_followup", "data_question"],
    employees: ["document-request-writer", "client-update-writer", "procedure-writer"],
    firstApp: "Google Drive or Gmail",
  },
  "law-offices": {
    name: "Law office",
    example: "New enquiries, updates and papers",
    jobs: ["meeting_prep", "call_followup", "content_draft"],
    employees: ["enquiry-reply-writer", "document-request-writer", "client-update-writer"],
    firstApp: "Google Drive or Gmail",
  },
  "education-childcare": {
    name: "School, tutoring or childcare",
    example: "Parents, lessons and enrolment",
    jobs: ["content_draft", "meeting_prep", "data_question"],
    employees: ["notice-writer", "front-desk-writer", "lesson-planner"],
    firstApp: "Google Drive or Gmail",
  },
  agencies: {
    name: "Agency or studio",
    example: "Client work, reports and campaigns",
    jobs: ["call_followup", "ad_report", "meeting_prep"],
    employees: ["client-report-writer", "proposal-writer", "notes-to-tasks-writer"],
    firstApp: "Slack or Google Drive",
  },
  "consulting-coaching": {
    name: "Consultant or coach",
    example: "Clients, calls and proposals",
    jobs: ["meeting_prep", "call_followup", "content_draft"],
    employees: ["intake-brief-writer", "proposal-writer", "client-update-writer"],
    firstApp: "Google Calendar or Gmail",
  },
  "engineering-teams": {
    name: "Software company",
    example: "Product, code and support",
    jobs: ["meeting_prep", "data_question", "content_draft"],
    employees: ["support-triage", "pr-reviewer", "standup-summarizer"],
    firstApp: "GitHub or Slack",
  },
  "travel-events": {
    name: "Hotel, travel or events",
    example: "Guests, trips and run sheets",
    jobs: ["content_draft", "meeting_prep", "data_question"],
    employees: ["enquiry-reply-writer", "itinerary-writer", "review-reply-writer"],
    firstApp: "Gmail or Google Calendar",
  },
  "makers-wholesale": {
    name: "Maker or wholesaler",
    example: "Quotes, suppliers and catalogues",
    jobs: ["data_question", "content_draft", "call_followup"],
    employees: ["estimate-writer", "supplier-message-writer", "product-copywriter"],
    firstApp: "Gmail or Google Drive",
  },
  "local-business": {
    name: "Local business",
    example: "Bookings, quotes and reviews",
    jobs: ["content_draft", "seo_brief", "data_question"],
    employees: ["review-reply-writer", "quote-follow-up-writer", "enquiry-reply-writer"],
    firstApp: "Gmail or Google Calendar",
  },
  other: {
    name: "Something else",
    example: "A mix, or not in this list",
    jobs: ["call_followup", "content_draft", "data_question"],
    employees: ["customer-reply-writer", "notes-to-tasks-writer", "social-post-writer"],
    firstApp: "the app that holds the work",
  },
};

export const BUSINESS_ABOUT_MAX_CHARS = 1_500;
/** One answer to a question of the type, such as the opening hours. */
export const BUSINESS_FACT_MAX_CHARS = 300;
export const BUSINESS_FACTS_MAX = 3;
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
    facts: z
      .array(z.object({ label: z.string().trim().min(1).max(60), value: z.string().trim().min(1).max(BUSINESS_FACT_MAX_CHARS) }).strict())
      .max(BUSINESS_FACTS_MAX)
      .default([]),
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
