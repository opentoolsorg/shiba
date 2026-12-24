/** Draft, change and try an AI employee before it is saved. Each request is one call to the workspace's own AI. */
import { employeeChangeInputSchema, employeeIdeasInputSchema, employeeTrialInputSchema, hireDraftInputSchema, withoutBusinessRules } from "@shiba/shared";
import type { z } from "zod";
import { getCustomAgentById } from "./custom-agents-store.js";
import { changeEmployeeInstructions, draftEmployee, suggestEmployeeWork, tryEmployee } from "./employee-builder.js";
import type { Env } from "./env.js";
import { resolveEmployeeAccess } from "./governance/employee-access.js";
import { JobError, type JobModel, resolveJobModel } from "./jobs/job-model.js";
import { DAILY_CALL_LIMIT, JobsStore } from "./jobs/jobs-store.js";
import { log } from "./obs/log.js";
import type { ResolvedOrgAuth } from "./org-request-auth.js";
import { resolveUserId } from "./request-auth.js";
import { getWorkspaceBehaviour, loadWorkspaceBehaviourPrompt } from "./workspace-behaviour-store.js";

export const EMPLOYEE_BUILDER_ROUTE = /^\/api\/custom-agents\/builder(?:\/|$)/;
/** The longest instructions, in a script with three bytes for each character, and the message. */
const BODY_LIMIT = 160 * 1024;

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/** The caller already checked the session, the origin and the content type. */
export async function handleEmployeeBuilder(request: Request, env: Env, auth: ResolvedOrgAuth): Promise<Response> {
  const action = /^\/api\/custom-agents\/builder\/(draft|change|try|ideas)\/?$/.exec(new URL(request.url).pathname)?.[1];
  if (!action) return json({ ok: false, error: "not_found" }, 404);
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  // The company pays for each call, so only a signed-in person may cause one.
  const userId = auth.principal ? null : await resolveUserId(request, env);
  if (auth.principal || !userId) return json({ ok: false, error: "Sign in to Shiba to use the agent builder." }, 403);
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > BODY_LIMIT) return json({ ok: false, error: "The text is too long." }, 413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ ok: false, error: "invalid_json" }, 400);
  }

  /** Who may create an employee may draft one. For a saved employee, the person must manage that one. */
  const allowed = async (employeeId?: string) =>
    !auth.workspace ||
    auth.workspace.role !== "member" ||
    // An access rule stays after its employee is archived or deleted, so the employee itself must be there too.
    (employeeId !== undefined && (await getCustomAgentById(env, auth.orgId, employeeId)) !== null && (await resolveEmployeeAccess(env, auth.workspace.workspaceId, employeeId, userId)) === "manage");
  const run = async <T extends { employeeId?: string }>(
    schema: z.ZodType<T>,
    problem: string,
    work: (input: T, model: JobModel) => Promise<Record<string, unknown>>,
    modelOf: (input: T) => string | undefined = () => undefined,
  ): Promise<Response> => {
    const input = schema.safeParse(body);
    if (!input.success) return json({ ok: false, error: problem }, 400);
    if (!(await allowed(input.data.employeeId))) return json({ ok: false, error: "Only an owner or admin of this workspace can do this." }, 403);
    // A missing key costs nothing, so it is checked before the call is counted.
    const model = await resolveJobModel(env, auth.orgId, modelOf(input.data));
    if (!(await new JobsStore(env.AGENT_AUDIT, { orgId: auth.orgId, userId }).spendCall(DAILY_CALL_LIMIT)))
      return json({ ok: false, error: "This workspace used all its jobs, drafts and tests for today. Try again tomorrow." }, 429);
    return json({ ok: true, ...(await work(input.data, model)) });
  };

  try {
    if (action === "draft")
      return await run(hireDraftInputSchema as z.ZodType<z.output<typeof hireDraftInputSchema> & { employeeId?: string }>, "Describe the work in a few words.", async (input, model) => ({
        draft: await draftEmployee(input, model, await loadWorkspaceBehaviourPrompt(env, auth.orgId)),
      }));
    if (action === "ideas") {
      const about = withoutBusinessRules((await getWorkspaceBehaviour(env, auth.orgId)).instructions);
      return await run(
        // Checked before the call is counted: without a word about the business, the ideas would fit any business.
        employeeIdeasInputSchema.refine(({ business }) => Boolean(business || about)) as z.ZodType<z.output<typeof employeeIdeasInputSchema> & { employeeId?: string }>,
        "Write what your business does first, for example: a bakery with two shops.",
        async ({ business }, model) => ({ ideas: await suggestEmployeeWork([about, business].filter(Boolean).join("\n"), model) }),
      );
    }
    if (action === "change")
      return await run(employeeChangeInputSchema, "Say what to change.", async (input, model) => ({ change: await changeEmployeeInstructions(input, model) }));
    return await run(
      employeeTrialInputSchema,
      "Write a message to test the employee. It needs a name and instructions too.",
      async (input, model) => ({ reply: await tryEmployee(input, model, await loadWorkspaceBehaviourPrompt(env, auth.orgId, input.employee.responseStyle)) }),
      (input) => input.employee.model,
    );
  } catch (error) {
    if (error instanceof JobError) return json({ ok: false, error: error.message }, error.status);
    log.error("employee_builder_failed", { action, error: error instanceof Error ? error.name : "unknown" });
    return json({ ok: false, error: "Something went wrong. Try again." }, 500);
  }
}
