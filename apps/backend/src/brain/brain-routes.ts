/**
 * Dashboard routes for the company brain (`/api/brain/*`). Reads go through `BrainReader`,
 * so a viewer sees only claims from sources they can read. Review actions (accept, dismiss,
 * resolve, edit, merge, alias, state a fact) need a same-origin browser request, a workspace
 * member role, and read access to every claim or record they touch.
 */

import type { MeetingCaptureStatus } from "@shiba/shared";
import {
  BRAIN_LINK_PREDICATES,
  BRAIN_SINGLE_VALUE_PREDICATES,
  type BrainCorrection,
  brainCorrectionSchema,
  brainEntityKindSchema,
} from "@shiba/shared";
import type { Env } from "../env.js";
import { enqueueIngestion } from "../knowledge/knowledge-ingestion.js";
import { meetingKey } from "../meeting-capture.js";
import { createNote } from "../notes/notes-store.js";
import { resolveOrgForApiRequest } from "../org-request-auth.js";
import { requireSameOriginBrowserMutation, resolveRequestIdentity } from "../request-auth.js";
import {
  acceptBrainClaim,
  BrainConfirmError,
  embedClaimText,
  reconcileBrainGroup,
  stateBrainFact,
} from "./brain-confirm.js";
import { companyBrainEnabled } from "./brain-ingest.js";
import { BrainReader } from "./brain-read.js";
import { brainAliasOf } from "./brain-text.js";

const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });

async function applyCorrection(
  env: Env,
  reader: BrainReader,
  actor: string,
  correction: BrainCorrection,
): Promise<Response> {
  const { store, workspaceId } = reader;
  const visibleClaim = async (claimId: string) => {
    const claim = await store.claim(workspaceId, claimId);
    return claim && (await reader.access.canSee(claim)) ? claim : null;
  };
  try {
    switch (correction.action) {
      case "accept_claim": {
        if (!(await visibleClaim(correction.claimId)))
          return json({ error: "Fact not found." }, 404);
        await acceptBrainClaim(env, store, workspaceId, correction.claimId, actor);
        break;
      }
      case "dismiss_claim": {
        const claim = await visibleClaim(correction.claimId);
        if (!claim) return json({ error: "Fact not found." }, 404);
        if (claim.confirmed_at !== null && claim.status !== "conflict")
          return json({ error: "A confirmed fact can be edited, not dismissed." }, 409);
        await store.dismissClaim(workspaceId, correction.claimId, actor);
        // A dismissed side of a disagreement leaves the other value current again.
        if (claim.entity_id)
          await reconcileBrainGroup(store, workspaceId, claim.entity_id, claim.predicate);
        break;
      }
      case "merge": {
        if (correction.entityId === correction.intoEntityId)
          return json({ error: "Pick two different records." }, 400);
        const from = await store.resolve(workspaceId, correction.entityId);
        const into = await store.resolve(workspaceId, correction.intoEntityId);
        if (
          !from ||
          !into ||
          !(await reader.entityKnown(from.id)) ||
          !(await reader.entityKnown(into.id))
        )
          return json({ error: "Record not found." }, 404);
        if (from.id === into.id) return json({ error: "Pick two different records." }, 400);
        if (from.kind !== into.kind)
          return json({ error: "Only records of the same kind can be merged." }, 400);
        if (!(await store.mergeEntities(workspaceId, from.id, into.id)))
          return json({ error: "One of these records changed. Reload and try again." }, 409);
        // The merged record's single values now compete with the surviving record's.
        for (const predicate of BRAIN_SINGLE_VALUE_PREDICATES)
          await reconcileBrainGroup(store, workspaceId, into.id, predicate);
        break;
      }
      case "resolve_claim": {
        const claim = await visibleClaim(correction.claimId);
        const entity = await store.resolve(workspaceId, correction.entityId);
        if (
          !claim ||
          claim.status !== "unresolved" ||
          !entity ||
          !(await reader.entityKnown(entity.id))
        )
          return json({ error: "Fact or record not found." }, 404);
        await store.resolveClaim(workspaceId, claim.id, entity.id);
        const alias = brainAliasOf(claim.subject);
        // The person's answer becomes an alias, so the next mention of this name matches directly.
        if (alias) await store.addAlias(workspaceId, alias, entity.id);
        // Picking the record is the person's acceptance of the fact.
        await acceptBrainClaim(env, store, workspaceId, claim.id, actor);
        break;
      }
      case "edit_claim": {
        const claim = await visibleClaim(correction.claimId);
        if (!claim || !["pending", "current", "conflict"].includes(claim.status))
          return json({ error: "Fact not found." }, 404);
        // A linked fact points at the record its new value names, or at none.
        let objectEntityId: string | null = null;
        if (
          claim.object_entity_id &&
          (BRAIN_LINK_PREDICATES as readonly string[]).includes(claim.predicate)
        ) {
          const old = await store.entity(workspaceId, claim.object_entity_id);
          const hits = old
            ? await store.entitiesByName(workspaceId, correction.value, old.kind)
            : [];
          objectEntityId = hits.length === 1 ? (hits[0]?.id ?? null) : null;
        }
        await store.editClaimValue(workspaceId, claim.id, correction.value, objectEntityId);
        if (claim.status === "pending")
          await acceptBrainClaim(env, store, workspaceId, claim.id, actor);
        else {
          // An edit of a live fact is the person's word: keep its status, mark it confirmed, embed the new text.
          const edited = (await store.claim(workspaceId, claim.id))!;
          await store.confirmClaim(workspaceId, claim.id, actor, {
            status: "current",
            invalidAt: edited.invalid_at,
            supersedes: edited.supersedes,
          });
          if (claim.entity_id)
            await reconcileBrainGroup(store, workspaceId, claim.entity_id, claim.predicate);
          await embedClaimText(env, store, edited);
        }
        break;
      }
      case "add_alias": {
        const entity = await store.resolve(workspaceId, correction.entityId);
        const alias = brainAliasOf(correction.alias);
        if (!entity || !alias || !(await reader.entityKnown(entity.id)))
          return json({ error: "Record not found." }, 404);
        await store.addAlias(workspaceId, alias, entity.id);
        break;
      }
      case "state_fact": {
        const claim = await stateBrainFact(env, store, workspaceId, actor, correction.fact);
        await store.recordCorrection(workspaceId, actor, correction.action, correction);
        return json({ ok: true, claimId: claim.id, status: claim.status });
      }
    }
  } catch (error) {
    if (error instanceof BrainConfirmError) {
      // Name only the records this viewer can already see.
      const candidates = [];
      for (const candidate of error.candidates ?? [])
        if (await reader.entityKnown(candidate.entityId)) candidates.push(candidate);
      return json(
        { error: error.message, ...(error.candidates ? { candidates } : {}) },
        error.status,
      );
    }
    throw error;
  }
  await store.recordCorrection(workspaceId, actor, correction.action, correction);
  return json({ ok: true });
}

/** Keep a meeting summary in the brain: it becomes a note (personal by default), which brain extraction then reads. */
async function keepMeeting(
  env: Env,
  request: Request,
  userId: string,
  workspaceId: string,
  meetingId: string,
): Promise<Response> {
  if (!env.ATTACHMENTS) return json({ error: "Attachment storage is not configured." }, 503);
  const statusObject = await env.ATTACHMENTS.get(meetingKey(meetingId, "status.json"));
  if (!statusObject) return json({ error: "Meeting not found." }, 404);
  const status = JSON.parse(await statusObject.text()) as MeetingCaptureStatus;
  if (status.ownerId.trim().toLowerCase() !== userId.trim().toLowerCase())
    return json({ error: "Meeting not found." }, 404);
  if (!status.summary) return json({ error: "Meeting summary draft is not ready." }, 409);
  const markdownObject = await env.ATTACHMENTS.get(meetingKey(meetingId, "summary-draft.md"));
  if (!markdownObject) return json({ error: "Meeting summary artifact is missing." }, 404);
  const body = (await request.json().catch(() => ({}))) as { scope?: unknown };
  const scope = body.scope === "workspace" ? "workspace" : "personal";
  const note = await createNote(env, {
    workspaceId,
    scope,
    title: `Meeting: ${status.title}`.slice(0, 200),
    markdown: await markdownObject.text(),
    createdBy: userId,
  });
  await enqueueIngestion(env, {
    sourceKind: "note",
    sourceId: note.id,
    workspaceId,
    scope,
    sha256: note.sha256,
    version: note.version,
    r2Key: note.r2Key,
    mime: "text/markdown",
  });
  return json({ ok: true, noteId: note.id, scope }, 201);
}

export async function handleBrain(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/brain/")) return null;
  if (!env.AGENT_AUDIT || !companyBrainEnabled(env))
    return json({ error: "The company brain is off on this deployment." }, 404);
  const { userId, authorized } = await resolveRequestIdentity(request, env);
  if (!authorized || !userId) return json({ error: "Authentication required." }, 401);
  // Members may send corrections; the role check below keeps guests out.
  const org = await resolveOrgForApiRequest(request, env, { allowMemberWrite: true });
  if (org instanceof Response) return org;
  const workspaceId = org.workspace?.workspaceId ?? org.orgId.replace(/^team:/, "");
  const reader = new BrainReader(env, userId, workspaceId);
  const path = url.pathname;

  if (path === "/api/brain/corrections") {
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
    const blocked = requireSameOriginBrowserMutation(request);
    if (blocked) return blocked;
    if (org.workspace && !["owner", "admin", "member"].includes(org.workspace.role))
      return json({ error: "Only workspace members can correct the company brain." }, 403);
    const body = await request.json().catch(() => null);
    const parsed = brainCorrectionSchema.safeParse(body);
    if (!parsed.success)
      return json({ error: parsed.error.issues[0]?.message ?? "Invalid correction." }, 400);
    return applyCorrection(env, reader, userId, parsed.data);
  }

  const keep = /^\/api\/brain\/meetings\/(mtg_[a-f0-9]{32})\/keep$/.exec(path);
  if (keep) {
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
    const blocked = requireSameOriginBrowserMutation(request);
    if (blocked) return blocked;
    return keepMeeting(env, request, userId, workspaceId, keep[1]!);
  }

  if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
  if (path === "/api/brain/entities") {
    const kindRaw = url.searchParams.get("kind");
    const kind = kindRaw ? brainEntityKindSchema.safeParse(kindRaw) : null;
    if (kind && !kind.success) return json({ error: "Unknown kind." }, 400);
    return json({ entities: await reader.listEntities(kind?.data) });
  }
  const pageMatch = /^\/api\/brain\/entities\/([A-Za-z0-9_-]{1,80})\/page$/.exec(path);
  if (pageMatch) {
    const markdown = await reader.page(pageMatch[1]!);
    return markdown === null ? json({ error: "Record not found." }, 404) : json({ markdown });
  }
  const entityMatch = /^\/api\/brain\/entities\/([A-Za-z0-9_-]{1,80})$/.exec(path);
  if (entityMatch) {
    const detail = await reader.detail(entityMatch[1]!, url.searchParams.get("history") === "1");
    return detail ? json(detail) : json({ error: "Record not found." }, 404);
  }
  if (path === "/api/brain/search") {
    const query = url.searchParams.get("q") ?? "";
    if (!query.trim()) return json({ error: "q is required." }, 400);
    return json({ query, results: await reader.search(query, undefined, 20) });
  }
  if (path === "/api/brain/open-items") return json(await reader.openItems());
  return json({ error: "Not found." }, 404);
}
