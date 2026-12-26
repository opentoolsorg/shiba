/**
 * Turns a person's own words into an AI employee, and lets them try it before it is saved.
 * Nothing here is saved, and nothing grants a tool, an app or access. A person saves the result
 * with the ordinary employee routes.
 */
import { z } from "zod";
import { CUSTOM_AGENT_ROLE_TEMPLATE_IDS, type CustomAgentRoleTemplateId } from "./custom-agents.js";
import { RESPONSE_STYLE_PRESETS } from "./workspace-behaviour.js";

export const EMPLOYEE_DESCRIPTION_MAX_CHARS = 2_000;
export const EMPLOYEE_ANSWER_MAX_CHARS = 500;
export const EMPLOYEE_CHANGE_MAX_CHARS = 1_000;
export const EMPLOYEE_TRIAL_MESSAGE_MAX_CHARS = 8_000;
/** The same limit as a saved employee. */
export const EMPLOYEE_INSTRUCTIONS_MAX_CHARS = 32_000;
export const EMPLOYEE_QUESTIONS_MAX = 2;

/** Every drafted employee gets these words. The model never writes them, so it cannot leave one out. */
export const EMPLOYEE_GENERAL_RULES =
  "Do the work in the connected apps that you may use. Without access, prepare a draft for a person to check. Never invent facts, numbers, sources or finished work. If a detail, a file or access is missing, say what you need. Say that you sent, posted, bought or changed something only when a tool result confirms it. If an action waits for approval, say so.";

/** Keeping this version for existing profiles prevents an instruction edit from silently dropping prior safety rules. */
export const EMPLOYEE_LEGACY_GENERAL_RULES =
  "Prepare drafts for a person to check. Never invent facts, numbers, sources or finished work. If a detail, a file or access is missing, say what you need. Do not say that you sent, posted, bought or changed something outside this chat. Each external action needs a connected app and an approval of the exact action.";

/** The apps that a draft may name, all from the integration catalog. A name only says what a person can connect later. */
export const EMPLOYEE_DRAFT_APPS: readonly string[] = [
  "Gmail", "Google Calendar", "Google Drive", "Google Sheets", "Outlook", "Slack", "Microsoft Teams", "Notion", "Airtable",
  "HubSpot", "Salesforce", "Pipedrive", "Shopify", "Stripe", "Square", "QuickBooks", "Xero", "Klaviyo", "Google Ads", "Meta Ads",
  "LinkedIn", "Calendly", "Zoom", "Asana", "ClickUp", "Trello", "Linear", "Jira", "GitHub", "Dropbox",
  "Zendesk", "Intercom", "Gorgias", "Triple Whale",
];

const text = (max: number) => z.string().trim().min(1).max(max);

export const hireDraftInputSchema = z
  .object({
    description: text(EMPLOYEE_DESCRIPTION_MAX_CHARS),
    /** The person's answers to the questions of the last draft. */
    answers: z
      .array(z.object({ question: text(300), answer: text(EMPLOYEE_ANSWER_MAX_CHARS) }).strict())
      .max(6)
      .default([]),
  })
  .strict();
export type HireDraftInput = z.input<typeof hireDraftInputSchema>;

export interface HireDraft {
  name: string;
  title: string;
  roleTemplateId: CustomAgentRoleTemplateId | null;
  instructions: string;
  /** What Shiba still wants to know. A person can answer them or leave them. */
  questions: string[];
  /** Messages to try the employee with. */
  examples: string[];
  /** Names from EMPLOYEE_DRAFT_APPS that this work uses. Nothing is connected. */
  apps: string[];
  /** Lines of the instructions with a number, a link or a quote that the person did not write. */
  toCheck: string[];
}

export const EMPLOYEE_IDEAS_MAX = 4;
/** What the business does, for a workspace whose settings do not say it. */
export const employeeIdeasInputSchema = z.object({ business: z.string().trim().max(EMPLOYEE_DESCRIPTION_MAX_CHARS).default("") }).strict();
export type EmployeeIdeasInput = z.infer<typeof employeeIdeasInputSchema>;

/** A job that an AI employee could do in this business. The person can send "work" to the draft. */
export interface EmployeeIdea {
  title: string;
  work: string;
}

export const employeeChangeInputSchema = z
  .object({
    instructions: text(EMPLOYEE_INSTRUCTIONS_MAX_CHARS),
    change: text(EMPLOYEE_CHANGE_MAX_CHARS),
    /** The saved employee that this text belongs to, if there is one. */
    employeeId: z.string().max(120).optional(),
  })
  .strict();
export type EmployeeChangeInput = z.infer<typeof employeeChangeInputSchema>;

export interface EmployeeChange {
  instructions: string;
  /** One sentence on what is different. */
  summary: string;
  /** New lines with a number, a link or a quote that the person did not write. */
  toCheck: string[];
}

export const employeeTrialInputSchema = z
  .object({
    employee: z
      .object({
        name: text(120),
        title: z.string().trim().max(120).optional(),
        instructions: text(EMPLOYEE_INSTRUCTIONS_MAX_CHARS),
        responseStyle: z.enum(RESPONSE_STYLE_PRESETS).optional(),
        model: z.string().trim().min(1).max(200).optional(),
      })
      .strict(),
    message: text(EMPLOYEE_TRIAL_MESSAGE_MAX_CHARS),
    employeeId: z.string().max(120).optional(),
  })
  .strict();
export type EmployeeTrialInput = z.infer<typeof employeeTrialInputSchema>;

export const isEmployeeRole = (value: unknown): value is CustomAgentRoleTemplateId =>
  (CUSTOM_AGENT_ROLE_TEMPLATE_IDS as readonly unknown[]).includes(value);

/** One saved version of an employee, newest first in a list. */
export interface EmployeeVersion {
  version: number;
  savedAt: number;
  name: string;
  title: string | null;
  instructions: string;
  responseStyle: string | null;
  expectedDeliverables: string[];
}
