import { departmentForRoleTemplate, EMPLOYEE_GENERAL_RULES, type HireDraft, sanitizeCustomAgentSlug, type CustomAgentConfig } from "@shiba/shared";
import type { CustomAgentWire } from "./components/CustomAgentsView";
import { EMPLOYEE_TEMPLATES, type EmployeeTemplate } from "./employee-templates";
import { teamWorkspaceHeaders } from "./team-workspaces-client";

export type HireRole = EmployeeTemplate["id"] | "";

/**
 * The words that point to a role. The match is on purpose simple: whole words, the role with the most
 * different words wins, and the first role in this order wins when two are equal. So the same answer
 * always gives the same role, and a person can see why.
 */
const ROLE_WORDS: ReadonlyArray<readonly [EmployeeTemplate["id"], readonly string[]]> = [
  ["sales", ["sales", "sell", "lead", "prospect", "outreach", "deal", "crm", "pipeline", "quote", "proposal", "follow up", "follow-up", "cold email", "demo"]],
  ["marketing", ["marketing", "campaign", "newsletter", "social media", "post", "blog", "content", "ad", "ads", "seo", "copy", "launch", "linkedin", "instagram"]],
  ["support", ["support", "ticket", "customer", "help desk", "refund", "complaint", "faq", "question", "live chat"]],
  ["operations", ["operation", "process", "schedule", "scheduling", "inventory", "stock", "order", "supplier", "checklist", "logistics", "shipping", "data entry", "meeting", "admin"]],
  ["finance", ["finance", "invoice", "expense", "budget", "bookkeeping", "accounting", "payroll", "reconcile", "reconciliation", "cash flow", "tax", "receipt", "payment", "forecast"]],
  ["hr", ["hr", "hiring", "recruit", "recruiting", "candidate", "interview", "onboarding", "job description", "applicant"]],
  ["research", ["research", "competitor", "market study", "source", "compare", "comparison"]],
  ["engineering", ["code", "coding", "bug", "deploy", "pull request", "software", "api", "repository", "engineering"]],
  ["qa", ["qa", "test", "testing", "regression", "quality check"]],
  ["product", ["roadmap", "spec", "requirement", "user story", "feature request", "backlog", "product feedback"]],
  ["design", ["design", "wireframe", "mockup", "ux", "ui"]],
  ["gtm", ["go to market", "go-to-market", "gtm", "positioning"]],
];

const hasWord = (text: string, word: string) => new RegExp(`(?:^|[^a-z])${word}(?:s|es)?(?![a-z])`).test(text);

/** The role for an answer to "What takes your time every week?", or "" when no word points to one. */
export function suggestRole(answer: string): HireRole {
  const text = answer.toLowerCase().replace(/\s+/g, " ");
  let best: HireRole = "";
  let most = 0;
  for (const [role, words] of ROLE_WORDS) {
    const count = words.filter((word) => hasWord(text, word)).length;
    if (count > most) [best, most] = [role, count];
  }
  return best;
}

const JOB_INTRO = "Your main job is this work, which takes time every week:";

/** The instructions of a new employee: the person's own words first, then the rules of the role. */
export function hireInstructions(answer: string, role: HireRole): string {
  const template = EMPLOYEE_TEMPLATES.find((item) => item.id === role);
  return `${JOB_INTRO}
${answer.trim()}

Start with this work. Ask one short question when a detail is missing.

${template?.config.instructions ?? EMPLOYEE_GENERAL_RULES}`;
}

/** The job in the person's own few words, for an employee that the short form made. Null for other instructions. */
export function hiredJob(instructions: string | undefined): string | null {
  const [intro, answer = ""] = instructions?.split("\n", 2) ?? [];
  const words = answer.trim().split(/\s+/).filter(Boolean);
  if (intro !== JOB_INTRO || words.length === 0) return null;
  return words.length > 8 ? `${words.slice(0, 8).join(" ")}…` : words.join(" ").replace(/\.$/, "");
}

export interface NewHire {
  name: string;
  answer: string;
  role: HireRole;
  /** True when the person picked the role. Otherwise it is a guess from their words. */
  rolePicked?: boolean;
}

/** What the short form saves. It sets a role label and words only: no tool, app, model or access. */
export function hireConfig({ name, answer, role }: NewHire): CustomAgentConfig {
  const template = EMPLOYEE_TEMPLATES.find((item) => item.id === role);
  return {
    name: name.trim(),
    instructions: hireInstructions(answer, role),
    ...(template ? {
      roleTemplateId: template.id,
      department: departmentForRoleTemplate(template.id),
      ...(template.config.emoji ? { emoji: template.config.emoji } : {}),
      ...(template.config.expectedDeliverables?.length ? { expectedDeliverables: template.config.expectedDeliverables } : {}),
    } : {}),
  };
}

/** What a drafted employee saves. The person read this text and could change it. */
export function draftedConfig({ name, title, instructions, roleTemplateId }: Pick<HireDraft, "name" | "title" | "instructions" | "roleTemplateId">): CustomAgentConfig {
  const template = EMPLOYEE_TEMPLATES.find((item) => item.id === roleTemplateId);
  return {
    name: name.trim(),
    instructions: instructions.trim(),
    ...(title.trim() ? { title: title.trim() } : {}),
    ...(template ? {
      roleTemplateId: template.id,
      department: departmentForRoleTemplate(template.id),
      ...(template.config.emoji ? { emoji: template.config.emoji } : {}),
    } : {}),
  };
}

/** Saves a new employee. A person never sees the slug here, so a name that is in use gets a free one. */
export async function hireEmployee(config: CustomAgentConfig, workspaceId?: string): Promise<CustomAgentWire> {
  const free = () => crypto.randomUUID().slice(0, 8);
  const slug = sanitizeCustomAgentSlug(config.name.slice(0, 48));
  const send = async (value: string) => {
    const response = await fetch("/api/custom-agents", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...teamWorkspaceHeaders(workspaceId) },
      body: JSON.stringify({ slug: value, config }),
    });
    const body = await response.json().catch(() => ({})) as { error?: string; agent?: CustomAgentWire };
    return { agent: response.ok ? body.agent : undefined, error: body.error ?? `The employee could not be saved (${response.status}).` };
  };
  let answer = await send(slug ?? `employee-${free()}`);
  if (!answer.agent && slug && /slug|unique/i.test(answer.error)) answer = await send(`${slug.slice(0, 39)}-${free()}`);
  if (!answer.agent) throw new Error(answer.error);
  return answer.agent;
}
