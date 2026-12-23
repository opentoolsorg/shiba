import type { CustomAgentRoleTemplateId } from "@shiba/shared";

/**
 * The names of the employee roles. The first dashboard page needs these, so the
 * long instructions of each role are in employee-templates.ts, which loads later.
 */
export type EmployeeRole = CustomAgentRoleTemplateId | "custom";

export interface EmployeeRoleInfo {
  id: CustomAgentRoleTemplateId;
  label: string;
  description: string;
  slug: string;
}

export const EMPLOYEE_ROLES: readonly EmployeeRoleInfo[] = [
  { id: "engineering", label: "Engineering", description: "Implement a focused change with regression checks and a handoff.", slug: "engineering-bot" },
  { id: "marketing", label: "Marketing", description: "Draft a grounded brief and campaign assets for review.", slug: "marketing-bot" },
  { id: "sales", label: "Sales", description: "Draft evidence-based outreach and account briefs for review.", slug: "sales-bot" },
  { id: "product", label: "Product", description: "Turn evidence and requirements into a scoped product brief.", slug: "product-bot" },
  { id: "design", label: "Design", description: "Draft accessible flows and interface copy grounded in the product.", slug: "design-bot" },
  { id: "research", label: "Research", description: "Produce a sourced report with explicit gaps and uncertainty.", slug: "research-bot" },
  { id: "operations", label: "Operations", description: "Write an actionable runbook with checks and recovery steps.", slug: "operations-bot" },
  { id: "qa", label: "QA", description: "Verify repository test suites, audit coverage, and draft a test plan.", slug: "qa-bot" },
  { id: "gtm", label: "GTM", description: "Draft a sourced market strategy and a reviewable launch plan.", slug: "gtm-bot" },
  { id: "hr", label: "HR", description: "Draft people workflows using explicitly supplied, scoped information.", slug: "hr-bot" },
  { id: "support", label: "Support", description: "Triage incoming requests, draft replies for review, and escalate urgent ones.", slug: "support-bot" },
  { id: "finance", label: "Finance", description: "Prepare reproducible financial drafts with assumptions and checks.", slug: "finance-bot" },
];

export function employeeRole(slug?: string, roleTemplateId?: CustomAgentRoleTemplateId): EmployeeRole {
  if (roleTemplateId && EMPLOYEE_ROLES.some((item) => item.id === roleTemplateId)) return roleTemplateId;
  if (slug === "employee-qa") return "qa";
  return EMPLOYEE_ROLES.find((item) => item.slug === slug)?.id ?? "custom";
}

export function employeeRoleLabel(role: EmployeeRole): string {
  return EMPLOYEE_ROLES.find((item) => item.id === role)?.label ?? "AI employee";
}

/**
 * Two or three hand-written first tasks per role. They are fixed text, not
 * model output, so they show before any model is connected. Picking one only
 * fills the composer; the person still reviews and sends it.
 */
const STARTER_TASKS: Readonly<Record<CustomAgentRoleTemplateId, readonly string[]>> = {
  engineering: ["Fix a small bug and add a regression test", "Review this repository and suggest three focused improvements", "Explain how this project is organized for a new teammate"],
  marketing: ["Draft a launch brief from the product documentation", "Write three landing page headlines for review", "Draft a short product announcement email"],
  sales: ["Draft an account brief from my supplied notes", "Write a follow-up email draft for review", "List questions to ask on a first sales call"],
  product: ["Turn this feedback into a scoped product brief", "Write acceptance criteria for the next release", "Summarize the top three requests in this feedback"],
  design: ["Review this flow for accessibility gaps", "Draft empty and error states for this interface", "Suggest clearer button labels for this screen"],
  research: ["Research my top three competitors and write a one-page brief", "Summarize the evidence in my supplied research", "List the open questions this research does not answer"],
  operations: ["Write a release runbook with rollback steps", "Review our setup instructions for missing checks", "Draft a checklist for a new teammate's first week"],
  qa: ["Run the tests and summarize what fails", "Draft a test plan for the next release", "List the parts of this project that have no tests"],
  gtm: ["Draft a go-to-market plan from our supplied research", "Propose launch experiments and approval checkpoints", "Describe our ideal customer from these notes"],
  hr: ["Draft a new-hire onboarding checklist from our policies", "Prepare a job description draft for human review", "Write interview questions for a support role"],
  support: ["Draft a reply to this customer question", "Sort these support requests by urgency", "Turn this answer into a short help article"],
  finance: ["Analyze this supplied budget and document assumptions", "Reconcile these figures and flag missing evidence", "Draft a simple monthly budget template"],
};

/** The fixed first-task suggestions for a role; a custom employee has none. */
export function starterTasks(role: EmployeeRole): readonly string[] {
  return role === "custom" ? [] : STARTER_TASKS[role];
}
