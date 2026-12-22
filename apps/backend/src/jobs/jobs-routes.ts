/**
 * `/api/jobs`: ready-made jobs a person starts by hand. Each job is private to its creator and
 * returns a draft. Nothing here sends, posts or writes to a connected app.
 */
import {
  type AgentJobKind,
  type AgentJobResult,
  callFollowupInputSchema,
} from "@shiba/shared";
import type { Env } from "../env.js";
import { log } from "../obs/log.js";
import { resolveOrgForApiRequest } from "../org-request-auth.js";
import {
  requireApplicationJson,
  requireSameOriginBrowserMutation,
  resolveRequestIdentity,
} from "../request-auth.js";
import { loadWorkspaceBehaviourPrompt } from "../workspace-behaviour-store.js";
import { callTranscript, runCallFollowup } from "./call-followup.js";
import { JobError, resolveJobModel } from "./job-model.js";
import { JobsStore } from "./jobs-store.js";

/** Model calls per organization over 24 hours. It limits what one company can spend by mistake. */
const DAILY_CALL_LIMIT = 100;

const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });

/** Runs one job from start to end. A failed job keeps its row, with plain words on why. */
async function runJob(
  store: JobsStore,
  kind: AgentJobKind,
  title: string,
  work: () => Promise<AgentJobResult>,
): Promise<Response> {
  if (!(await store.spendCall(DAILY_CALL_LIMIT)))
    return json({ error: "This workspace used all its jobs for today. Try again tomorrow." }, 429);
  const id = await store.start(kind, title);
  try {
    await store.finish(id, await work());
    return json({ job: await store.get(id) }, 201);
  } catch (error) {
    const known = error instanceof JobError;
    if (!known)
      log.error("agent_job_failed", { kind, error: error instanceof Error ? error.name : "unknown" });
    const message = known ? error.message : "Something went wrong. Start the job again.";
    await store.fail(id, message);
    return json({ error: message, job: await store.get(id) }, known ? error.status : 500);
  }
}

export async function handleAgentJobs(request: Request, env: Env): Promise<Response | null> {
  const { pathname } = new URL(request.url);
  if (!/^\/api\/jobs(?:\/|$)/.test(pathname)) return null;
  if (!env.AGENT_AUDIT) return json({ error: "Job storage is unavailable." }, 503);
  const { userId, authorized } = await resolveRequestIdentity(request, env);
  if (!authorized || !userId) return json({ error: "Authentication required." }, 401);
  const org = await resolveOrgForApiRequest(request, env, { allowMemberWrite: true });
  if (org instanceof Response) return org;
  // Jobs hold a person's private drafts, so a scoped API key cannot read or start them.
  if (org.principal) return json({ error: "Jobs need a signed-in person." }, 403);
  const blocked = requireSameOriginBrowserMutation(request);
  if (blocked) return blocked;
  const store = new JobsStore(env.AGENT_AUDIT, { orgId: org.orgId, userId: userId.trim().toLowerCase() });

  if (pathname === "/api/jobs") {
    if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
    return json({ jobs: await store.list() });
  }

  if (pathname === "/api/jobs/call-followup") {
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
    const notJson = requireApplicationJson(request);
    if (notJson) return notJson;
    const input = callFollowupInputSchema.safeParse(await request.json().catch(() => null));
    if (!input.success) return json({ error: "Add a title and the text of the call." }, 400);
    try {
      // Refuse bad input and a missing key first, so neither one uses up a job.
      callTranscript(input.data);
      const model = await resolveJobModel(env, org.orgId);
      const guidance = await loadWorkspaceBehaviourPrompt(env, org.orgId);
      return await runJob(store, "call_followup", input.data.title, () =>
        runCallFollowup(input.data, model, guidance),
      );
    } catch (error) {
      if (error instanceof JobError) return json({ error: error.message }, error.status);
      throw error;
    }
  }

  const id = /^\/api\/jobs\/(job_[a-f0-9]{24})$/.exec(pathname)?.[1];
  if (!id) return json({ error: "Job not found." }, 404);
  if (request.method === "GET") {
    const job = await store.get(id);
    return job ? json({ job }) : json({ error: "Job not found." }, 404);
  }
  if (request.method === "DELETE")
    return (await store.remove(id)) ? json({ ok: true }) : json({ error: "Job not found." }, 404);
  return json({ error: "Method not allowed." }, 405);
}
