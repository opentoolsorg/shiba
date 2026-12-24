/**
 * Dashboard routes for the company brain (`/api/brain/*`). Reads go through `BrainReader`,
 * so a viewer sees only claims from sources they can read. Review actions (accept, dismiss,
 * resolve, edit, merge, alias, state a fact, confirm a fact is still true) need a same-origin
 * browser request, a workspace member role, and read access to every claim or record they touch.
 *
 * `/api/brain/settings` reads and sets the workspace switch. Every other route answers 404, with what to do next, until
 * the workspace's owner or admin turns the brain on, the same as when the deployment flag is off.
 * `/api/brain/settings/trusted` lists and sets the sources whose facts skip review (`brain-trusted.ts`).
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
import { DASHBOARD_ORG_ID, resolveOrgForApiRequest } from "../org-request-auth.js";
import {
  requireApplicationJson,
  requireSameOriginBrowserMutation,
  resolveRequestIdentity,
} from "../request-auth.js";
import {
  acceptBrainClaim,
  BrainConfirmError,
  brainClaimEdit,
  confirmEditedBrainClaim,
  reconcileBrainGroup,
  stateBrainFact,
  undoAutoAcceptedBrainClaim,
} from "./brain-confirm.js";
import { canEndOwnership, openHandovers, ownershipPairKey } from "./brain-handover.js";
import {
  companyBrainEnabled,
  companyBrainOnFor,
  readCompanyBrainSwitch,
  setCompanyBrainEnabled,
} from "./brain-ingest.js";
import { BrainReader } from "./brain-read.js";
import type { BrainClaimRow } from "./brain-store.js";
import { brainAliasOf } from "./brain-text.js";
import { canEditBrainSettings, handleBrainTrustedSources } from "./brain-trusted.js";
import { runBrainWrite } from "./brain-writer.js";

/** Facts a merge checks the actor can read; a record with more cannot be merged from the dashboard. */
const MERGE_CHECK_LIMIT = 5000;

const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });

/** One review action. Runs inside the workspace's writer (`brain-writer.ts`), or inline without it. */
export async function applyCorrection(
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
  let previousValue: string | undefined;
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
        // A dismissed side of a disagreement leaves the other value current again. A merge
        // can move the claim during the dismissal, so both records it was on are recomputed.
        const entityIds = await store.dismissClaim(workspaceId, correction.claimId, actor);
        if (!entityIds)
          return json({ error: "This fact was accepted meanwhile. Reload to see it." }, 409);
        for (const entityId of entityIds)
          await reconcileBrainGroup(store, workspaceId, entityId, claim.predicate);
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
        // A merge moves every fact on the record, so the person merging must be able to read
        // all of them; otherwise they would change facts they cannot see.
        const moving = await store.anyEntityClaims(workspaceId, from.id, MERGE_CHECK_LIMIT + 1);
        if (
          moving.length > MERGE_CHECK_LIMIT ||
          (await reader.access.filter(moving)).length !== moving.length
        )
          return json(
            {
              error:
                "This record has facts from sources you cannot open, so you cannot merge it. Ask someone who can see all of them.",
            },
            403,
          );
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
        // It belongs to this fact: people who cannot open its source do not see the name.
        if (alias) await store.addAlias(workspaceId, alias, entity.id, { claimId: claim.id });
        // Picking the record is the person's acceptance of the fact.
        await acceptBrainClaim(env, store, workspaceId, claim.id, actor);
        break;
      }
      case "edit_claim": {
        const claim = await visibleClaim(correction.claimId);
        if (!claim || !["pending", "current", "conflict"].includes(claim.status))
          return json({ error: "Fact not found." }, 404);
        if (correction.expectedValue !== undefined && correction.expectedValue !== claim.value)
          return json({ error: "This fact changed. Reload and try again." }, 409);
        previousValue = claim.value;
        // A linked fact points at the one record its new value names, or at none: of the old
        // record's kind when there was one, otherwise of any kind.
        let objectEntityId: string | null = null;
        if ((BRAIN_LINK_PREDICATES as readonly string[]).includes(claim.predicate)) {
          const old = claim.object_entity_id
            ? await store.entity(workspaceId, claim.object_entity_id)
            : null;
          const kinds = old ? [old.kind] : brainEntityKindSchema.options;
          const hits = (
            await Promise.all(
              kinds.map((kind) => store.entitiesByName(workspaceId, correction.value, kind)),
            )
          ).flat();
          objectEntityId = hits.length === 1 ? (hits[0]?.id ?? null) : null;
        }
        // The new value lands only together with its confirmation, so a stale edit changes nothing.
        const edit = await brainClaimEdit(workspaceId, claim, correction.value, objectEntityId);
        if (claim.status === "pending")
          await acceptBrainClaim(env, store, workspaceId, claim.id, actor, edit);
        else await confirmEditedBrainClaim(env, store, workspaceId, claim.id, actor, edit);
        break;
      }
      case "add_alias": {
        const entity = await store.resolve(workspaceId, correction.entityId);
        const alias = brainAliasOf(correction.alias);
        if (!entity || !alias || !(await reader.entityKnown(entity.id)))
          return json({ error: "Record not found." }, 404);
        await store.addAlias(workspaceId, alias, entity.id, { addedBy: actor });
        break;
      }
      case "verify_claim": {
        const claim = await visibleClaim(correction.claimId);
        if (!claim) return json({ error: "Fact not found." }, 404);
        // Only a current fact can be checked; the store guards this again in its UPDATE, so a
        // check that races an edit or a dismissal changes nothing.
        if (claim.status !== "current" || !(await store.verifyClaim(workspaceId, claim.id)))
          return json({ error: "This fact changed. Reload and try again." }, 409);
        break;
      }
      case "keep_ownership":
      case "end_ownership": {
        const [older, newer] = await Promise.all([
          visibleClaim(correction.claimId),
          visibleClaim(correction.newerClaimId),
        ]);
        if (!older || !newer) return json({ error: "Fact not found." }, 404);
        if (!canEndOwnership({ older, newer }) || !older.object_entity_id)
          return json({ error: "The newer fact cannot end this one. Reload and try again." }, 409);
        const evidence = await reader.access.filter(await store.ownershipsOf(workspaceId, older.object_entity_id));
        // Another owner may have been accepted since the person opened the page. The second look
        // leaves out the "Still true" checks, so a person can still change that answer.
        const pairKey = ownershipPairKey({ older, newer });
        const asks = (rows: BrainClaimRow[]) =>
          openHandovers(rows).some((pair) => ownershipPairKey(pair) === pairKey);
        if (!asks(evidence) && !asks(evidence.map((row) => ({ ...row, verified_at: row.confirmed_at }))))
          return json({ error: "The ownership evidence changed. Reload and try again." }, 409);
        const olderIds = evidence.filter((row) =>
          row.entity_id === older.entity_id && canEndOwnership({ older: row, newer }),
        ).map((row) => row.id);
        if (!(await store.answerOwnership(workspaceId, actor, older, newer, correction, olderIds, pairKey)))
          return json({ error: "The ownership evidence changed. Reload and try again." }, 409);
        return json({ ok: true });
      }
      case "undo_auto_accept": {
        if (!(await visibleClaim(correction.claimId)))
          return json({ error: "Fact not found." }, 404);
        await undoAutoAcceptedBrainClaim(store, workspaceId, correction.claimId);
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
      // Name only the records this viewer can already see, by names they can see.
      const candidates = await reader.knownCandidates(error.candidates ?? []);
      return json(
        { error: error.message, ...(error.candidates ? { candidates } : {}) },
        error.status,
      );
    }
    throw error;
  }
  // A correction keeps the value it replaced, so the log shows what was fixed.
  await store.recordCorrection(
    workspaceId,
    actor,
    correction.action,
    previousValue === undefined ? correction : { ...correction, previousValue },
  );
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
    return json(
      { error: "The company brain is off on this deployment.", code: "brain_off_deployment" },
      404,
    );
  const { userId, authorized } = await resolveRequestIdentity(request, env);
  if (!authorized || !userId) return json({ error: "Authentication required." }, 401);
  // Members may send corrections; the role check below keeps guests out.
  const org = await resolveOrgForApiRequest(request, env, { allowMemberWrite: true });
  if (org instanceof Response) return org;
  // The brain is a dashboard surface. An API credential picks its own workspace and scopes,
  // while the actor here comes from the dashboard session, so the two could disagree: one
  // request could then correct, or keep a meeting in, a workspace the actor is not in.
  if (org.principal)
    return json({ error: "The company brain is managed from a signed-in dashboard session." }, 403);
  const workspaceId = org.workspace?.workspaceId ?? org.orgId.replace(/^team:/, "");
  const path = url.pathname;

  // The workspace switch is read and set here, before the gate below, so an owner can turn it on.
  if (path === "/api/brain/settings") {
    // Owners and admins of a team workspace, or the personal dashboard user, decide; members read.
    const canEdit = org.workspace
      ? org.workspace.role === "owner" || org.workspace.role === "admin"
      : org.orgId === DASHBOARD_ORG_ID;
    if (request.method === "GET") {
      const enabled = await readCompanyBrainSwitch(env, workspaceId).catch(() => null);
      if (enabled === null)
        return json({ error: "The setting could not be read. Try again." }, 503);
      return json({ enabled, canEdit });
    }
    if (request.method !== "PUT") return json({ error: "Method not allowed." }, 405);
    const blocked = requireSameOriginBrowserMutation(request);
    if (blocked) return blocked;
    if (!canEdit)
      return json({ error: "Workspace owner or admin permission is required." }, 403);
    const contentError = requireApplicationJson(request);
    if (contentError) return contentError;
    const body = (await request.json().catch(() => null)) as { enabled?: unknown } | null;
    if (typeof body?.enabled !== "boolean")
      return json({ error: "enabled must be true or false." }, 400);
    await setCompanyBrainEnabled(env, workspaceId, body.enabled, userId);
    return json({ enabled: await companyBrainOnFor(env, workspaceId), canEdit });
  }

  if (!(await companyBrainOnFor(env, workspaceId)))
    return json(
      {
        error:
          "The company brain is off for this workspace. A workspace owner or admin can turn it on in workspace settings.",
        code: "brain_off_workspace",
      },
      404,
    );
  const reader = new BrainReader(env, userId, workspaceId);

  if (path === "/api/brain/settings/trusted")
    return handleBrainTrustedSources(request, env, {
      userId,
      workspaceId,
      canEdit: canEditBrainSettings(org),
    });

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
    // Writes to one workspace run one at a time, as this actor in this workspace.
    return runBrainWrite(env, workspaceId, {
      kind: "correction",
      actor: userId,
      correction: parsed.data,
    });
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
