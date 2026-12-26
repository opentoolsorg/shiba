/** Read-only library: files, notes, pages, finished jobs, the output of runs and saved employee files, each under its own access rule. */
import type { DelegatedRun, LibraryGroup, LibraryItem, LibraryResponse } from "@shiba/shared";
import { libraryFileTypeFor } from "@shiba/shared";
import { getAgentByName } from "agents/routing";
import type { Env } from "./env.js";
import { resolveRequestIdentity } from "./request-auth.js";
import { DASHBOARD_ORG_ID, resolveOrgForApiRequest, type ResolvedOrgAuth } from "./org-request-auth.js";
import { orchestratorNames } from "./operational-inbox-routes.js";
import { clip } from "./operational-inbox.js";
import { listCustomAgents } from "./custom-agents-store.js";
import { filterEmployeesByAccess, visibleEmployees } from "./governance/employee-access.js";
import { listSavedFiles, type SavedFilesOverview } from "./employee-files.js";
import { JobsStore } from "./jobs/jobs-store.js";
import { generatedDocumentKind } from "./knowledge/knowledge-outputs-routes.js";
import { listNotes } from "./notes/notes-store.js";
import { hostedPagesEnabled } from "./pages/hosted-pages-access.js";
import { listHostedPages } from "./pages/hosted-pages-store.js";
import { runAttachmentObjectKey } from "./run-attachments.js";
import { GENERATED_DOCUMENT_PREFIX } from "./tools/document-gen.js";
import { parseSessionAgentName, DEFAULT_SESSION_ID } from "./web-sessions.js";
import { orchestratorNameFor } from "./platform/do-resolver.js";
import { ORCHESTRATOR_NAME } from "./slack-routes.js";
import { isApprover, parseApproverAllowlist } from "./slack-approval.js";
import { readRoutines, routineMetadata } from "./routine-metadata.js";
import { deliverableResponse, deliverableViewOptions } from "./deliverable-response.js";
import { isTeamScopedRecord, resolveRunStoreTarget } from "./runs-routes.js";
import { ownedLiveArchiveSql, resolveNativeArchiveOwner } from "./run-output-archive-routes.js";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
/** Generated items and all other items each have this limit, so many new uploads cannot hide what an employee made. */
const LIBRARY_ITEM_LIMIT = 500;
const ARCHIVE_TYPE = "application/json";

type RunRecord = Pick<DelegatedRun, "runId" | "task" | "status" | "createdAt" | "updatedAt" | "archivedAt" | "sandboxId" | "customAgentId" | "routineRun" | "attachments" | "deliverables" | "artifactBundle" | "expectedDeliverables" | "screenshotUrl" | "orgId"> & { teamWorkspaceId?: string };
type LibraryRun = RunRecord & { sessionId?: string; byteLinks?: boolean };
type IncompleteSource = NonNullable<LibraryResponse["incompleteSources"]>[number];
type FileRow = { id: string; r2_key: string; prompt: string | null; folder_id: string | null; folder_name?: string | null; name: string; mime: string; size: number; sha256: string; created_at: number; updated_at: number; archived_at: number | null };

async function identity(request: Request, env: Env): Promise<{ error: Response } | { userId: string; org: ResolvedOrgAuth }> {
  const resolved = await resolveRequestIdentity(request, env);
  if (!resolved.authorized || !resolved.userId) return { error: json({ error: "Authentication required." }, 401) };
  const org = await resolveOrgForApiRequest(request, env);
  if (org instanceof Response) return { error: org };
  return { userId: resolved.userId, org };
}

function sessionForAgent(name: string, owner: string, sharedName: string, teamScope: boolean): string | undefined {
  if (teamScope) return undefined;
  const parsed = parseSessionAgentName(name);
  if (parsed) return parsed.sessionId;
  if (name === owner || name === sharedName || name === ORCHESTRATOR_NAME) return DEFAULT_SESSION_ID;
  return undefined;
}

async function readRunStates(env: Env, names: string[], owner: string, sharedName: string, teamScope: boolean, orgId: string) {
  const states = await Promise.all(names.map(async (name) => {
    try {
      const stub = await getAgentByName(env.WorkOrchestrator, name);
      const response = await stub.fetch(new Request("https://internal/internal/operational-state"));
      if (!response.ok) return { runs: [] as RunRecord[], failed: true };
      const body = await response.json().catch(() => ({})) as { runs?: RunRecord[] };
      const sessionId = sessionForAgent(name, owner, sharedName, teamScope);
      const byteLinks = !teamScope && (name === owner || parseSessionAgentName(name)?.userId === owner);
      const visible = (body.runs ?? []).filter((run) => teamScope ? run.orgId === orgId || (run.teamWorkspaceId !== undefined && `team:${run.teamWorkspaceId}` === orgId) : !isTeamScopedRecord(run));
      return { runs: visible.map((run): LibraryRun => ({ ...run, sessionId, byteLinks })), failed: false };
    } catch {
      return { runs: [] as RunRecord[], failed: true };
    }
  }));
  const byId = new Map<string, LibraryRun>();
  let failed = false;
  for (const state of states) {
    failed ||= state.failed;
    for (const run of state.runs) if (!run.archivedAt && !byId.get(run.runId)?.byteLinks) byId.set(run.runId, run);
  }
  return { runs: [...byId.values()], failed };
}

function runContext(run: LibraryRun, agents: Map<string, string>, automations: Map<string, string>) {
  const agentName = run.customAgentId ? agents.get(run.customAgentId) : undefined;
  const workflowId = run.routineRun?.automationId;
  return {
    agentId: run.customAgentId,
    agentName,
    workflowId,
    workflowName: workflowId ? automations.get(workflowId) ?? `Workflow ${workflowId}` : undefined,
  };
}

/** Personal library reads use the same shared-registry boundary as run reads; team workspace membership scopes the shared team store. */
function libraryOrchestratorNames(names: string[], userId: string, orgId: string, env: Env): string[] {
  if (orgId !== DASHBOARD_ORG_ID) return names;
  if (isApprover(userId, parseApproverAllowlist(env.DASHBOARD_APPROVERS))) return names;
  const owner = userId.trim() || ORCHESTRATOR_NAME;
  return names.filter((name) => name === owner || parseSessionAgentName(name)?.userId === owner);
}

function artifactItems(runs: LibraryRun[], agents: Map<string, string>, automations: Map<string, string>, now: number): LibraryItem[] {
  const items: LibraryItem[] = [];
  for (const run of runs) {
    const context = runContext(run, agents, automations);
    const sourceBase = {
      runId: run.runId,
      ...(run.sessionId ? { sessionId: run.sessionId } : {}),
      ...(context.agentId ? { agentId: context.agentId } : {}),
      ...(context.agentName ? { agentName: context.agentName } : {}),
      ...(context.workflowId ? { workflowId: context.workflowId } : {}),
      ...(context.workflowName ? { workflowName: context.workflowName } : {}),
    };
    const contextText = clip(run.task, 110) || `Run ${run.runId}`;
    for (const [index, attachment] of (run.attachments ?? []).entries()) {
      const query = run.sessionId ? `?session=${encodeURIComponent(run.sessionId)}` : "";
      items.push({
        id: `run-attachment:${run.runId}:${index}`,
        type: libraryFileTypeFor("", attachment.name),
        title: attachment.name,
        mime: "",
        bytes: attachment.size,
        sha256: attachment.sha256,
        createdAt: run.createdAt,
        updatedAt: run.updatedAt,
        description: `Attached to run: ${contextText}`,
        ...(!run.byteLinks ? {} : { downloadPath: `/api/library/run-attachments/${encodeURIComponent(run.runId)}/${index}${query}`, previewPath: `/api/library/run-attachments/${encodeURIComponent(run.runId)}/${index}${query}` }),
        source: { kind: "run-attachment", label: "Run attachment", ...sourceBase },
      });
    }
    for (const [index, deliverable] of (run.deliverables ?? []).entries()) {
      const query = run.sessionId ? `?session=${encodeURIComponent(run.sessionId)}` : "";
      const path = !run.byteLinks ? undefined : `/api/runs/${encodeURIComponent(run.runId)}/deliverables/${index}${query}`;
      items.push({
        id: `run-deliverable:${run.runId}:${index}`,
        type: libraryFileTypeFor(deliverable.mediaType, deliverable.path),
        title: deliverable.path.split("/").pop() ?? deliverable.path,
        mime: deliverable.mediaType,
        bytes: deliverable.bytes,
        sha256: deliverable.sha256,
        createdAt: run.updatedAt,
        updatedAt: run.updatedAt,
        description: `Produced by run: ${contextText}`,
        generated: true,
        ...(path ? { downloadPath: path, previewPath: path } : {}),
        source: { kind: "run-deliverable", label: "Run deliverable", ...sourceBase },
      });
    }
    // The picture is stored by sandbox. Its route checks the owner of the run again.
    if (run.screenshotUrl && run.byteLinks) {
      const path = `/api/screenshots/${encodeURIComponent(run.sandboxId)}`;
      items.push({
        id: `run-preview:${run.runId}`,
        type: "images",
        title: "Page preview.png",
        mime: "image/png",
        createdAt: run.updatedAt,
        updatedAt: run.updatedAt,
        description: `Page made by run: ${contextText}`,
        generated: true,
        downloadPath: path,
        previewPath: path,
        source: { kind: "run-preview", label: "Page preview", ...sourceBase },
      });
    }
    if (run.artifactBundle && run.artifactBundle.expiresAt > now) {
      items.push({
        id: `workspace-archive:${run.runId}`,
        type: "other",
        title: run.artifactBundle.path,
        mime: run.artifactBundle.mediaType,
        bytes: run.artifactBundle.bytes,
        sha256: run.artifactBundle.sha256,
        createdAt: run.updatedAt,
        updatedAt: run.updatedAt,
        description: `Workspace output archive from run: ${contextText}`,
        ...(run.byteLinks ? { downloadPath: run.artifactBundle.downloadUrl } : {}),
        source: { kind: "workspace-archive", label: "Workspace archive", ...sourceBase },
      });
    }
  }
  return items;
}

/** Uploads, and what a tool made in a chat, on the Outputs page or on a cloud computer. */
async function fileItems(env: Env, workspaceId: string, userId: string, generated: boolean): Promise<{ items: LibraryItem[]; truncated: boolean }> {
  const { results } = await env.AGENT_AUDIT!.prepare(
    `SELECT f.id,f.r2_key,f.folder_id,fo.name AS folder_name,f.name,f.mime,f.size,f.sha256,f.created_at,f.updated_at,f.archived_at,m.prompt
     FROM files f LEFT JOIN folders fo ON fo.id=f.folder_id
     LEFT JOIN media_generations m ON m.file_id=f.id AND m.workspace_id=f.workspace_id
     WHERE f.workspace_id=? AND (f.scope='workspace' OR f.created_by=?)
       AND (m.file_id IS NOT NULL OR instr(f.r2_key,?)=1 OR instr(f.r2_key,?)=1)=?
     ORDER BY COALESCE(f.archived_at,f.updated_at) DESC LIMIT ?`,
  ).bind(workspaceId, userId, GENERATED_DOCUMENT_PREFIX, `files/${encodeURIComponent(workspaceId)}/computer-`, generated ? 1 : 0, LIBRARY_ITEM_LIMIT + 1).all<FileRow>();
  const items = results.slice(0, LIBRARY_ITEM_LIMIT).map((row): LibraryItem => {
    const kind = !generated ? "file" : row.r2_key.startsWith(GENERATED_DOCUMENT_PREFIX) ? generatedDocumentKind(row.mime) ?? "document" : row.mime.startsWith("image/") ? "image" : "video";
    const noun = `${kind[0]!.toUpperCase()}${kind.slice(1)}`;
    const path = `/api/files/${encodeURIComponent(row.id)}/download`;
    return {
      id: `knowledge-file:${row.id}`,
      type: libraryFileTypeFor(row.mime, row.name),
      title: row.name,
      mime: row.mime,
      bytes: row.size,
      sha256: row.sha256,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      ...(row.archived_at ? { deletedAt: row.archived_at } : {}),
      folderId: row.folder_id,
      ...(row.folder_name ? { folderName: row.folder_name } : {}),
      description: row.folder_name ? `${noun} in ${row.folder_name}` : noun,
      ...(generated ? { generated } : {}),
      ...(row.prompt ? { prompt: clip(row.prompt, 300) } : {}),
      ...(row.archived_at ? {} : { downloadPath: path, previewPath: path }),
      source: { kind: "knowledge-file", label: "File" },
    };
  });
  return { items, truncated: results.length > LIBRARY_ITEM_LIMIT };
}

/** The download route sends these as attachments only, so they have no preview. */
function savedFileItems({ employees }: SavedFilesOverview, agents: Map<string, string>): LibraryItem[] {
  return employees.flatMap(({ employeeId, files, updatedAt }) => {
    const agentName = agents.get(employeeId);
    return files.map((file): LibraryItem => ({
      id: `saved-file:${employeeId}:${file.path}`,
      type: libraryFileTypeFor("", file.path),
      title: file.path.split("/").pop()!,
      mime: "",
      bytes: file.bytes,
      createdAt: updatedAt ?? 0,
      description: file.path.includes("/") ? file.path : "",
      generated: true,
      downloadPath: `/api/custom-agents/${encodeURIComponent(employeeId)}/files?path=${encodeURIComponent(file.path)}`,
      source: { kind: "saved-file", label: `Saved by ${agentName ?? "an AI employee"}`, agentId: employeeId, ...(agentName ? { agentName } : {}) },
    }));
  });
}

function countGroups(items: LibraryItem[], key: "agentId" | "workflowId", known: Map<string, string>, fallbackName: (id: string) => string): LibraryGroup[] {
  const groups = new Map<string, { name: string; count: number }>([...known].map(([id, name]) => [id, { name, count: 0 }]));
  for (const item of items) {
    const id = item.source[key];
    if (!id) continue;
    const group = groups.get(id) ?? { name: item.source[key === "agentId" ? "agentName" : "workflowName"] ?? fallbackName(id), count: 0 };
    group.count += 1;
    groups.set(id, group);
  }
  return [...groups.entries()].map(([id, group]) => ({ id, ...group })).sort((a, b) => a.name.localeCompare(b.name));
}

/** What a person wrote or got in the dashboard. Each store applies the same rule as its own page. */
async function savedWork(env: Env, auth: { userId: string; org: ResolvedOrgAuth }, workspaceId: string, failed: (source: "notes" | "pages" | "results") => void): Promise<LibraryItem[]> {
  const { userId, org } = auth;
  const read = <T>(source: "notes" | "pages" | "results", rows: Promise<T[]>) => rows.catch((): T[] => {
    failed(source);
    return [];
  });
  // Pages and jobs belong to a signed-in person, so a scoped API key gets neither.
  const person = !org.principal;
  const [own, shared, pages, jobs] = await Promise.all([
    read("notes", listNotes(env, workspaceId, "personal", userId)),
    read("notes", listNotes(env, workspaceId, "workspace", userId)),
    person && hostedPagesEnabled(env) ? read("pages", listHostedPages(env, workspaceId, org.workspace ? undefined : userId)) : [],
    person ? read("results", new JobsStore(env.AGENT_AUDIT!, { orgId: org.orgId, userId: userId.trim().toLowerCase() }).list()) : [],
  ]);
  return [
    ...[...own, ...shared].map((note): LibraryItem => ({
      id: `note:${note.id}`, type: "notes", title: note.title || "Untitled", mime: "text/markdown", createdAt: note.createdAt, updatedAt: note.updatedAt,
      description: note.scope === "workspace" ? "Shared note" : "Your note", source: { kind: "note", label: "Note" }, open: { view: "notes", id: note.id, scope: note.scope },
    })),
    ...pages.map((page): LibraryItem => ({
      id: `page:${page.pageId}`, type: "pages", title: page.title, mime: "text/html", createdAt: page.createdAt, updatedAt: page.updatedAt,
      description: page.publishedVersion === null ? "Page for this workspace" : "Page with a public link", source: { kind: "page", label: "Page" }, open: { view: "pages", id: page.pageId },
    })),
    ...jobs.filter((job) => job.status === "ready").map((job): LibraryItem => ({
      id: `job:${job.id}`, type: "results", title: job.title, mime: "", createdAt: job.createdAt, updatedAt: job.updatedAt,
      description: "Result of a job. Only you can see it.", source: { kind: "job", label: "Job result" }, open: { view: "jobs", id: job.id },
    })),
  ];
}

export async function handleLibrary(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/library")) return null;
  const auth = await identity(request, env);
  if ("error" in auth) return auth.error;
  if (!env.AGENT_AUDIT) return json({ error: "Library storage is unavailable." }, 503);
  const workspaceId = auth.org.workspace?.workspaceId ?? auth.org.orgId.replace(/^team:/, "");
  const teamScope = Boolean(auth.org.workspace);

  const attachmentMatch = /^\/api\/library\/run-attachments\/([^/]+)\/([0-7])$/.exec(url.pathname);
  if (attachmentMatch) {
    if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
    if (teamScope) return json({ error: "Attachment not found. Use its shared room." }, 404);
    let runId: string;
    try { runId = decodeURIComponent(attachmentMatch[1]!); } catch { return json({ error: "Attachment not found." }, 404); }
    const target = await resolveRunStoreTarget(request, env, url, auth.userId);
    if ("error" in target) return target.error;
    const stub = await getAgentByName(env.WorkOrchestrator, target.agentName);
    const stateResponse = await stub.fetch(new Request("https://internal/internal/operational-state"));
    if (!stateResponse.ok) return json({ error: "Attachment not found." }, 404);
    const state = await stateResponse.json().catch(() => ({})) as { runs?: RunRecord[] };
    const index = Number(attachmentMatch[2]);
    const run = state.runs?.find((item) => item.runId === runId);
    const attachment = run?.attachments?.[index];
    if (!run || !attachment || isTeamScopedRecord(run)) return json({ error: "Attachment not found." }, 404);
    const object = await env.ATTACHMENTS.get(runAttachmentObjectKey(target.agentName, attachment.sha256));
    if (!object || object.size !== attachment.size) return json({ error: "Attachment not found." }, 404);
    const bytes = await object.arrayBuffer();
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("");
    if (digest !== attachment.sha256) return json({ error: "Attachment integrity check failed." }, 409);
    return deliverableResponse(attachment.name, bytes, deliverableViewOptions(url));
  }

  if (url.pathname !== "/api/library") return json({ error: "Not found." }, 404);
  if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);

  const incompleteSources = new Set<IncompleteSource>();
  const now = Date.now();
  const items: LibraryItem[] = [];
  const deletedItems: LibraryItem[] = [];
  let truncated = false;
  // The same rule as the page of the employee: a signed-in person, their own files, and never a team or an API key.
  const savedFiles = teamScope || auth.org.principal || request.headers.has("authorization") ? undefined : listSavedFiles(env, auth.org.orgId, auth.userId);

  try {
    for (const files of await Promise.all([fileItems(env, workspaceId, auth.userId, true), fileItems(env, workspaceId, auth.userId, false)])) {
      truncated ||= files.truncated;
      for (const item of files.items) (item.deletedAt ? deletedItems : items).push(item);
    }
  } catch {
    incompleteSources.add("files");
  }

  items.push(...await savedWork(env, auth, workspaceId, (source) => incompleteSources.add(source)));

  const agentRead = (options?: { archived?: boolean; deleted?: boolean }) => listCustomAgents(env, auth.org.orgId, options).catch(() => {
    incompleteSources.add("agents");
    return [];
  });
  const [activeAgents, archivedAgents, softDeletedAgents] = await Promise.all([agentRead(), agentRead({ archived: true }), agentRead({ deleted: true })]);
  // In a team, an employee that this person cannot see stays out, with its results. A failed check hides them all.
  const existingAgents = [...activeAgents, ...archivedAgents];
  const visibleAgents = teamScope ? await visibleEmployees(env, workspaceId, auth.userId, existingAgents).catch(() => {
    incompleteSources.add("agents");
    return [];
  }) : existingAgents;
  const visibleAgentIds = new Set(visibleAgents.map((agent) => agent.id));
  const softDeletedAgentIds = new Set(softDeletedAgents.map((agent) => agent.id));
  // Deleted employees no longer participate in normal access resolution. Until historical
  // access is available, only workspace owners/admins may see their run metadata.
  const canSeeDeletedAgents = !teamScope || auth.org.workspace?.role === "owner" || auth.org.workspace?.role === "admin";
  const agentNames = new Map([...visibleAgents, ...(canSeeDeletedAgents ? softDeletedAgents : [])].map((agent) => [agent.id, agent.config.name]));
  const routines = await readRoutines(env, auth.org.orgId);
  const automations = new Map(routines.flatMap((routine) => {
    const metadata = routineMetadata(routine);
    return metadata ? [[metadata.id, metadata.name] as const] : [];
  }));

  const discovery = await orchestratorNames(env, auth.userId, auth.org.orgId);
  const sharedName = orchestratorNameFor(env, { workspaceId: auth.org.orgId });
  const state = await readRunStates(env, libraryOrchestratorNames(discovery.names, auth.userId, auth.org.orgId, env), auth.userId.trim() || ORCHESTRATOR_NAME, sharedName, teamScope, auth.org.orgId);
  if (discovery.failed || state.failed) incompleteSources.add("runs");
  truncated ||= discovery.truncated;
  const readableRuns = teamScope ? await filterEmployeesByAccess(env, { workspaceId, userId: auth.userId }, state.runs.filter((run) => !run.customAgentId || !softDeletedAgentIds.has(run.customAgentId) || canSeeDeletedAgents), "view",
    (run) => run.customAgentId && !softDeletedAgentIds.has(run.customAgentId) ? run.customAgentId : null).catch(() => {
    incompleteSources.add("runs");
    return [];
  }) : state.runs;
  items.push(...artifactItems(readableRuns, agentNames, automations, now));
  const saved = await savedFiles;
  if (saved) {
    if (saved.incomplete) incompleteSources.add("saved files");
    items.push(...savedFileItems(saved, agentNames));
  }
  const deletedAgentIds = new Set([...archivedAgents, ...softDeletedAgents].map((agent) => agent.id));
  for (const item of items) if (item.source.agentId && deletedAgentIds.has(item.source.agentId)) item.source.agentDeleted = true;

  // Same owner/account/native predicate as the archive route, so every listed archive is one its download accepts.
  if (!teamScope) try {
    const owner = await resolveNativeArchiveOwner(request, env);
    const archives = owner ? await env.AGENT_AUDIT.prepare(
      `SELECT r.id,r.run_id,r.session_id,r.created_at FROM run_output_archive_reservations r WHERE ${ownedLiveArchiveSql} ORDER BY r.created_at DESC LIMIT 40`,
    ).bind(owner.ownerId, owner.accountId, now).all<{ id: string; run_id: string; session_id: string; created_at: number }>() : { results: [] };
    for (const row of archives.results) {
      items.push({
        id: `output-archive:${row.id}`,
        type: "other",
        title: `terminal-output-${row.run_id}.json`,
        mime: ARCHIVE_TYPE,
        createdAt: row.created_at,
        description: `Captured terminal output for run ${row.run_id}`,
        downloadPath: `/api/run-output-archives/${row.id}`,
        source: { kind: "output-archive", label: "Output archive", runId: row.run_id, sessionId: row.session_id },
      });
    }
  } catch {
    incompleteSources.add("archives");
  }

  items.sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt));
  deletedItems.sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0));
  const room = { generated: LIBRARY_ITEM_LIMIT, other: LIBRARY_ITEM_LIMIT };
  const active = items.filter((item) => room[item.generated ? "generated" : "other"]-- > 0);
  truncated ||= active.length < items.length;
  const roster = active.filter((item) => !item.source.agentDeleted);
  const recentCutoff = now - 7 * 24 * 60 * 60 * 1000;
  const typeCounts = { images: 0, documents: 0, code: 0, spreadsheets: 0, "audio-video": 0, notes: 0, pages: 0, results: 0, other: 0 };
  for (const item of active) typeCounts[item.type] += 1;
  const response: LibraryResponse = {
    generatedAt: now,
    counts: {
      all: active.length,
      recent: active.filter((item) => (item.updatedAt ?? item.createdAt) >= recentCutoff).length,
      notInFolder: active.filter((item) => item.source.kind === "knowledge-file" && !item.folderId).length,
      deleted: deletedItems.length,
      deletedAgents: active.length - roster.length,
      types: typeCounts,
    },
    agents: countGroups(roster, "agentId", new Map(activeAgents.filter((agent) => visibleAgentIds.has(agent.id)).map((agent) => [agent.id, agent.config.name])), (id) => `Agent ${id}`),
    workflows: countGroups(active, "workflowId", automations, (id) => `Workflow ${id}`),
    items: active,
    deletedItems,
    truncated,
    incomplete: incompleteSources.size > 0,
    ...(incompleteSources.size ? { incompleteSources: [...incompleteSources] } : {}),
  };
  return json(response);
}
