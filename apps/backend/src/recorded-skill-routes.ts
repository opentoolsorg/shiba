/**
 * Compile a completed run's retained terminal events into a versioned skill
 * draft. This is a dashboard-only route: it verifies the same owner/session
 * target as `/api/runs`, never accepts a team workspace selector, and saves
 * only draft text. It grants no replay or execution authority.
 */
import type { DelegatedRun, RecordedSkillDraft } from "@shiba/shared";
import { getAgentByName } from "agents/routing";
import type { Env } from "./env.js";
import { signInternalRequest } from "./edge-identity.js";
import { compileRecordedSkillDraft, sanitizeRecordedSkillText } from "./recorded-skill-compile.js";
import {
  isAuthorizedRequest,
  rejectCrossSiteDashboardMutation,
  requireJsonContentType,
} from "./request-auth.js";
import { DASHBOARD_ORG_ID } from "./org-request-auth.js";
import { resolveRunStoreTarget } from "./runs-routes.js";
import { runRoomName, type RunRoomEvent } from "./run-room-events.js";
import { createSkill, type SkillRecord } from "./skills-store.js";
import { DEFAULT_SESSION_ID, parseSessionAgentName } from "./web-sessions.js";

const MAX_NAME = 100;
const MAX_INSTRUCTIONS = 16_000;
const MAX_EVENT_PAGES = 8;

interface CompileRequestBody {
  save: boolean;
  name?: string;
  instructions?: string;
}

function parseBody(value: unknown): CompileRequestBody | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (body.save !== undefined && typeof body.save !== "boolean") return null;
  if (body.name !== undefined && (typeof body.name !== "string" || body.name.trim().length === 0 || body.name.trim().length > MAX_NAME)) return null;
  if (body.instructions !== undefined && (typeof body.instructions !== "string" || body.instructions.trim().length === 0 || body.instructions.length > MAX_INSTRUCTIONS)) return null;
  return {
    save: body.save === true,
    ...(typeof body.name === "string" ? { name: body.name.trim() } : {}),
    ...(typeof body.instructions === "string" ? { instructions: body.instructions.trim() } : {}),
  };
}

function jsonError(error: string, status: number): Response {
  return Response.json({ ok: false, error }, { status, headers: { "cache-control": "no-store" } });
}

function publicSkill(skill: SkillRecord, ownerId: string) {
  return {
    id: skill.id,
    version: skill.version,
    status: skill.status,
    createdAt: skill.createdAt,
    updatedAt: skill.updatedAt,
    owned: skill.ownerId === ownerId,
    name: skill.content.name,
    instructions: skill.content.instructions,
  };
}

function terminalChunks(frames: Array<{ event: RunRoomEvent }>): Array<{ stream: string; data: string }> {
  return frames.flatMap((frame) => frame.event.kind === "terminal"
    ? [{ stream: frame.event.stream, data: frame.event.data }]
    : []);
}

async function readTerminalChunks(
  env: Env,
  identity: { ownerId: string; sessionId: string; runId: string },
): Promise<{ chunks: Array<{ stream: string; data: string }>; incomplete: boolean; frameCount: number }> {
  const room = env.ConversationRoom.getByName(runRoomName(identity.ownerId, identity.sessionId));
  const chunks: Array<{ stream: string; data: string }> = [];
  let after = 0;
  let incomplete = false;
  let frameCount = 0;
  for (let page = 0; page < MAX_EVENT_PAGES; page += 1) {
    const replay = await room.readRunEvents(identity, after, 256);
    incomplete ||= replay.gap;
    frameCount += replay.frames.length;
    chunks.push(...terminalChunks(replay.frames));
    if (!replay.hasMore) return { chunks, incomplete, frameCount };
    if (!Number.isSafeInteger(replay.nextCursor) || replay.nextCursor <= after) {
      incomplete = true;
      break;
    }
    after = replay.nextCursor;
  }
  return { chunks, incomplete: true, frameCount };
}

function teamScoped(run: DelegatedRun): boolean {
  const record = run as DelegatedRun & Record<string, unknown>;
  return (typeof run.orgId === "string" && run.orgId.startsWith("team:")) ||
    (typeof record.teamWorkspaceId === "string" && record.teamWorkspaceId.length > 0);
}

/**
 * POST `/api/runs/:runId/skill-draft`.
 * Body `{}` returns a preview; `{save:true}` recompiles server-side and saves
 * the resulting draft. Optional name/instructions are human edits shown in the
 * preview, but they still enter the ordinary draft -> review -> activate flow.
 */
export async function handleRecordedSkillDraft(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  const match = url.pathname.match(/^\/api\/runs\/([^/]+)\/skill-draft\/?$/);
  if (!match) return null;
  if (request.method !== "POST") return jsonError("method_not_allowed", 405);
  if (!(await isAuthorizedRequest(request, env))) return jsonError("authentication_required", 401);
  const crossSite = rejectCrossSiteDashboardMutation(request);
  if (crossSite) return crossSite;
  const contentType = requireJsonContentType(request);
  if (contentType) return contentType;
  if (request.headers.has("authorization") || request.headers.has("X-Shiba-Workspace")) {
    return jsonError("dashboard_session_required", 403);
  }
  let runId: string;
  try {
    runId = decodeURIComponent(match[1] ?? "");
  } catch {
    return jsonError("invalid_run_id", 400);
  }
  if (!/^[A-Za-z0-9:_-]{1,200}$/.test(runId)) return jsonError("invalid_run_id", 400);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("invalid_json", 400);
  }
  const input = parseBody(body);
  if (!input) return jsonError("invalid_skill_draft_request", 400);

  const resolved = await resolveRunStoreTarget(request, env, url);
  if ("error" in resolved) return resolved.error;
  if (!env.AGENT_AUDIT) return jsonError("skill_storage_unavailable", 503);

  const lookup = new Request(new URL(`/api/runs/${encodeURIComponent(runId)}`, url), { method: "GET" });
  await signInternalRequest(lookup, env);
  const orchestrator = await getAgentByName(env.CodingOrchestrator, resolved.agentName);
  const found = await orchestrator.fetch(lookup);
  if (!found.ok) return jsonError("run_not_found", 404);
  const payload = await found.json().catch(() => null) as { run?: DelegatedRun } | null;
  const run = payload?.run;
  if (!run || run.runId !== runId || teamScoped(run)) return jsonError("run_not_found", 404);
  if (run.status !== "completed") return jsonError("run_not_completed", 409);

  const session = parseSessionAgentName(resolved.agentName);
  const identity = {
    ownerId: resolved.userId,
    sessionId: session?.sessionId ?? DEFAULT_SESSION_ID,
    runId,
  };
  let terminal: Awaited<ReturnType<typeof readTerminalChunks>>;
  try {
    terminal = await readTerminalChunks(env, identity);
  } catch {
    return jsonError("run_event_log_unavailable", 409);
  }
  const compiled: RecordedSkillDraft = compileRecordedSkillDraft({
    runId,
    task: run.task,
    chunks: terminal.chunks,
    logIncomplete: terminal.incomplete,
  });
  const draft: RecordedSkillDraft = {
    ...compiled,
    name: sanitizeRecordedSkillText(input.name ?? compiled.name),
    instructions: sanitizeRecordedSkillText(input.instructions ?? compiled.instructions),
  };

  if (!input.save) {
    return Response.json({ ok: true, draft }, { headers: { "cache-control": "no-store" } });
  }
  if (draft.actions.length === 0) return jsonError("no_recorded_actions", 409);
  if (draft.instructions.length > MAX_INSTRUCTIONS) return jsonError("compiled_skill_too_large", 409);
  const skill = await createSkill(env, DASHBOARD_ORG_ID, resolved.userId, {
    name: draft.name,
    instructions: draft.instructions,
  });
  return Response.json(
    { ok: true, skill: publicSkill(skill, resolved.userId), draft },
    { status: 201, headers: { "cache-control": "no-store" } },
  );
}
