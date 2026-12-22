/**
 * `/api/jobs`: ready-made jobs a person starts by hand. Each job is private to its creator and
 * returns a draft. Nothing here sends, posts or writes to a connected app.
 */
import {
  AGENT_JOB_TITLE_MAX_CHARS,
  type AgentJobKind,
  type AgentJobResult,
  adReportInputSchema,
  callFollowupInputSchema,
  contentDraftInputSchema,
  dataQuestionInputSchema,
  MEETING_INVITE_MAX_CHARS,
  MEETING_NOTES_MAX_CHARS,
  meetingPrepInputSchema,
  SEO_PHRASE_MAX_CHARS,
  seoBriefInputSchema,
  seoRefreshInputSchema,
} from "@shiba/shared";
import type { Env } from "../env.js";
import { getFile } from "../files/files-store.js";
import { assertKnowledgeRead, KnowledgeAccessError } from "../knowledge/knowledge-access.js";
import { log } from "../obs/log.js";
import { resolveOrgForApiRequest } from "../org-request-auth.js";
import {
  requireApplicationJson,
  requireSameOriginBrowserMutation,
  resolveRequestIdentity,
} from "../request-auth.js";
import { runWebSearch, webSearchConfigured } from "../tools/web-search.js";
import { loadWorkspaceBehaviourPrompt } from "../workspace-behaviour-store.js";
import { callTranscript, runCallFollowup } from "./call-followup.js";
import { runContentDraft } from "./content-draft.js";
import { runAdReport } from "./data/ad-report.js";
import { assertQuestionFile, hideContacts, runDataQuestion } from "./data/data-question.js";
import { JobError, type JobModel, resolveJobModel } from "./job-model.js";
import { JobsStore } from "./jobs-store.js";
import { runMeetingPrep } from "./meeting-prep.js";
import { publicPageUrl, readPage } from "./seo/page-reader.js";
import { runSeoBrief } from "./seo/seo-brief.js";
import { runSeoRefresh } from "./seo/seo-refresh.js";

/** Model calls per organization over 24 hours. It limits what one company can spend by mistake. */
const DAILY_CALL_LIMIT = 100;

const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });

const LIMIT_REACHED = "This workspace used all its jobs for today. Try again tomorrow.";

/** `runJob` counts the first call. This counts each later one. */
function countLaterCalls(store: JobsStore, model: JobModel): JobModel {
  let first = true;
  return async (prompt) => {
    if (!first && !(await store.spendCall(DAILY_CALL_LIMIT))) throw new JobError(LIMIT_REACHED, 429);
    first = false;
    return model(prompt);
  };
}

/** The file and its storage key, when this person may read it now. */
async function readableFile(env: Env, orgId: string, userId: string, fileId: string) {
  const workspaceId = orgId.replace(/^team:/, "");
  const file = await getFile(env, fileId);
  if (!file || file.workspaceId !== workspaceId || file.archivedAt) throw new JobError("File not found.", 404);
  try {
    await assertKnowledgeRead(env, userId, {
      workspaceId, scope: file.scope, createdBy: file.createdBy, resourceId: file.id, resourceKind: "file",
    });
  } catch (error) {
    if (error instanceof KnowledgeAccessError) throw new JobError("File not found.", 404);
    throw error;
  }
  const row = await env.AGENT_AUDIT!.prepare("SELECT r2_key FROM files WHERE id=?").bind(file.id).first<{ r2_key: string }>();
  if (!row) throw new JobError("File not found.", 404);
  return { file, r2Key: row.r2_key };
}

/** Runs one job from start to end. A failed job keeps its row, with plain words on why. */
async function runJob(
  store: JobsStore,
  kind: AgentJobKind,
  title: string,
  work: () => Promise<AgentJobResult>,
): Promise<Response> {
  if (!(await store.spendCall(DAILY_CALL_LIMIT)))
    return json({ error: LIMIT_REACHED }, 429);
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

  if (pathname === "/api/jobs/content-draft") {
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
    const notJson = requireApplicationJson(request);
    if (notJson) return notJson;
    const input = contentDraftInputSchema.safeParse(await request.json().catch(() => null));
    if (!input.success)
      return json({ error: "Add a brief of up to 8,000 characters. Examples can have up to 20,000." }, 400);
    const { data } = input;
    try {
      const model = await resolveJobModel(env, org.orgId);
      const guidance = await loadWorkspaceBehaviourPrompt(env, org.orgId);
      const title = data.brief.replace(/\s+/g, " ").slice(0, 80);
      return await runJob(store, "content_draft", title, () => runContentDraft(data, model, guidance));
    } catch (error) {
      if (error instanceof JobError) return json({ error: error.message }, error.status);
      throw error;
    }
  }

  if (pathname === "/api/jobs/ad-report") {
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
    const notJson = requireApplicationJson(request);
    if (notJson) return notJson;
    const input = adReportInputSchema.safeParse(await request.json().catch(() => null));
    if (!input.success) return json({ error: "Choose a file and a period of 7, 14 or 30 days." }, 400);
    const { fileId, days } = input.data;
    try {
      const { file, r2Key } = await readableFile(env, org.orgId, userId, fileId);
      assertQuestionFile(file);
      const model = await resolveJobModel(env, org.orgId);
      const workspaceGuidance = await loadWorkspaceBehaviourPrompt(env, org.orgId);
      return await runJob(store, "ad_report", `${file.name}, last ${days} days`.slice(0, AGENT_JOB_TITLE_MAX_CHARS), () =>
        runAdReport({ env, file, r2Key, days, model, workspaceGuidance }),
      );
    } catch (error) {
      if (error instanceof JobError) return json({ error: error.message }, error.status);
      throw error;
    }
  }

  if (pathname === "/api/jobs/seo-refresh") {
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
    const notJson = requireApplicationJson(request);
    if (notJson) return notJson;
    const input = seoRefreshInputSchema.safeParse(await request.json().catch(() => null));
    if (!input.success) return json({ error: "Choose a file." }, 400);
    try {
      const { file, r2Key } = await readableFile(env, org.orgId, userId, input.data.fileId);
      assertQuestionFile(file);
      return await runJob(store, "seo_refresh", `Pages to refresh, ${file.name}`.slice(0, AGENT_JOB_TITLE_MAX_CHARS), () =>
        runSeoRefresh({ env, file, r2Key }),
      );
    } catch (error) {
      if (error instanceof JobError) return json({ error: error.message }, error.status);
      throw error;
    }
  }

  if (pathname === "/api/jobs/seo-brief") {
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
    const notJson = requireApplicationJson(request);
    if (notJson) return notJson;
    const input = seoBriefInputSchema.safeParse(await request.json().catch(() => null));
    if (!input.success)
      return json({ error: `Add a search phrase of up to ${SEO_PHRASE_MAX_CHARS} characters.` }, 400);
    const { phrase } = input.data;
    try {
      const address = input.data.url && publicPageUrl(input.data.url).href;
      const search = webSearchConfigured(env) ? (query: Parameters<typeof runWebSearch>[1]) => runWebSearch(env, query) : null;
      if (!address && !search)
        throw new JobError("Web search is not set up on this deployment, so Shiba needs the address of a page.", 409);
      const model = await resolveJobModel(env, org.orgId);
      const workspaceGuidance = await loadWorkspaceBehaviourPrompt(env, org.orgId);
      return await runJob(store, "seo_brief", `Brief: ${phrase}`, async () =>
        runSeoBrief(input.data, { page: address ? await readPage(address) : null, search, model, workspaceGuidance }),
      );
    } catch (error) {
      if (error instanceof JobError) return json({ error: error.message }, error.status);
      throw error;
    }
  }

  if (pathname === "/api/jobs/meeting-prep") {
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
    const notJson = requireApplicationJson(request);
    if (notJson) return notJson;
    const input = meetingPrepInputSchema.safeParse(await request.json().catch(() => null));
    if (!input.success)
      return json({
        error: `Add the invite, up to ${MEETING_INVITE_MAX_CHARS.toLocaleString("en-US")} characters. Notes can have up to ${MEETING_NOTES_MAX_CHARS.toLocaleString("en-US")}.`,
      }, 400);
    const { data } = input;
    try {
      const website = data.website && publicPageUrl(data.website).href;
      const call = data.callJobId ? (await store.get(data.callJobId))?.result : null;
      if (data.callJobId && call?.kind !== "call_followup") throw new JobError("This earlier call is gone. Choose another one.", 404);
      const model = await resolveJobModel(env, org.orgId);
      const workspaceGuidance = await loadWorkspaceBehaviourPrompt(env, org.orgId);
      const title = `Prep: ${hideContacts(data.invite.split("\n")[0]!.trim())}`.slice(0, 100);
      return await runJob(store, "meeting_prep", title, () =>
        runMeetingPrep(data, {
          call: call?.kind === "call_followup" ? call : null,
          readWebsite: website ? () => readPage(website) : null,
          search: webSearchConfigured(env) ? (query) => runWebSearch(env, query) : null,
          model,
          workspaceGuidance,
        }),
      );
    } catch (error) {
      if (error instanceof JobError) return json({ error: error.message }, error.status);
      throw error;
    }
  }

  if (pathname === "/api/jobs/data-question") {
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
    const notJson = requireApplicationJson(request);
    if (notJson) return notJson;
    const input = dataQuestionInputSchema.safeParse(await request.json().catch(() => null));
    if (!input.success) return json({ error: "Choose a file and ask a question of up to 500 characters." }, 400);
    const { fileId, question } = input.data;
    try {
      const { file, r2Key } = await readableFile(env, org.orgId, userId, fileId);
      assertQuestionFile(file);
      const model = countLaterCalls(store, await resolveJobModel(env, org.orgId));
      const workspaceGuidance = await loadWorkspaceBehaviourPrompt(env, org.orgId);
      return await runJob(store, "data_question", question.slice(0, AGENT_JOB_TITLE_MAX_CHARS), () =>
        runDataQuestion({ env, file, r2Key, question, model, workspaceGuidance }),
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
